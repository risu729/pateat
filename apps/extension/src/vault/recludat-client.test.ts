import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";
import { INITIAL_PASSKEY_POLICY } from "@risu729/recludat-provider/webauthn";
import { createManagedRecludatBackend } from "./recludat-client";
import {
  connectionId,
  credentialId,
  itemId,
  keyGeneration,
  login,
  managedContext,
  origin,
  request,
  secondId,
  server,
  signed,
  snapshotId,
  userId,
} from "./__fixtures__/recludat";

// Exercise the installed client and its own Rust parser. Only the host's private
// exchange is synthetic. No URL, provider token or local unlock path is involved.
const wasm = createRequire(import.meta.url).resolve("@risu729/recludat-client/wasm");
const module = new WebAssembly.Module(new Uint8Array(readFileSync(wasm)));
const stamp = { snapshotId, keyGeneration };
const password = { kind: "field" as const, slot: "login.password", code: false };
const text = { kind: "text", value: "synthetic field" };
const unavailable = { kind: "unavailable" };
type Query = {
  v: number;
  id: string;
  userId: string;
  connectionId: string;
  stamp: typeof stamp | null;
  action:
    | { op: "catalog"; offset: number }
    | { op: "field"; item: string; slot: string; code: boolean }
    | { op: "assertion"; item: string; credential: string };
};

function host(transform: (query: Query, reply: string) => string | null = (_, reply) => reply) {
  // Short pages matter. The provider can hit its byte limit before the 64th item.
  const items = [login(), login({ id: secondId, name: "Second", credentials: [] })];
  const calls: Query[] = [];
  const exchange = vi.fn(async (raw: string, _assertion?: string, _signal?: AbortSignal) => {
    const query: Query = JSON.parse(raw);
    calls.push(query);
    const { v, id, action } = query;
    const result =
      action.op === "catalog"
        ? {
            kind: "page",
            total: items.length,
            offset: action.offset,
            items: items.slice(action.offset, action.offset + 1),
            uriContext: { defaultMatch: 0, equivalentDomains: [] },
          }
        : action.op === "assertion"
          ? await signed()
          : text;
    const reply = JSON.stringify({ v, id, connectionId, userId, stamp, result });
    return transform(query, reply);
  });
  const exchangeUsernames = vi.fn(async (requests: readonly string[], signal?: AbortSignal) => {
    const replies = await Promise.all(requests.map((raw) => exchange(raw, undefined, signal)));
    return replies.every((reply) => reply !== null) ? replies : null;
  });
  const backend = createManagedRecludatBackend({
    connectionId,
    userId,
    server,
    module,
    exchange,
    exchangeUsernames,
    current: async () => managedContext(),
  });
  return { backend, calls, exchange, exchangeUsernames };
}

describe("managed injection with the installed Recludat client", () => {
  it("checks every page before selecting and again before returning one field", async () => {
    const { backend, calls, exchange } = host();
    const { signal } = new AbortController();
    const result = await backend.candidates(password, signal);
    if (result.kind !== "ready") throw new Error("Expected both synthetic choices");
    expect(result.choices).toEqual([
      { id: itemId, label: "First" },
      { id: secondId, label: "Second" },
    ]);
    expect(result.preferred).toBeUndefined();
    const scan = [
      { stamp: null, action: { op: "catalog", offset: 0 } },
      { stamp, action: { op: "catalog", offset: 1 } },
    ];
    expect(calls).toMatchObject(scan);
    const selected = result.choices[1]!;
    expect(await backend.use(selected)).toEqual(text);
    expect(await backend.use(selected)).toEqual(unavailable);
    expect(calls).toMatchObject([
      ...scan,
      ...scan,
      { stamp, action: { op: "field", item: secondId, slot: "login.password", code: false } },
    ]);
    expect(new Set(calls.map(({ id }) => id)).size).toBe(5);
    for (const query of calls) expect(query).toMatchObject({ v: 1, connectionId, userId });
    for (const [, input, forwarded] of exchange.mock.calls) {
      expect(input).toBeUndefined();
      expect(forwarded).toBe(signal);
    }
  });

  it("sends the usernames compared with a page in one exchange", async () => {
    const { backend, calls, exchangeUsernames } = host();
    const connection = {
      id: connectionId,
      label: "Synthetic",
      provider: "bitwarden" as const,
      server,
      userId,
      snapshotId,
      state: "ready" as const,
      groups: [],
      items: [],
    };
    const reads = [secondId, itemId].map((id) => ({ connection, itemId: id }));
    expect(await backend.pageUsernames(reads)).toEqual(["synthetic field", "synthetic field"]);
    expect(exchangeUsernames).toHaveBeenCalledTimes(1);
    const asked = calls.filter(({ action }) => action.op === "field");
    expect(asked.map(({ action }) => action)).toEqual(
      [itemId, secondId].map((item) => ({
        op: "field",
        item,
        slot: "login.username",
        code: false,
      })),
    );
    exchangeUsernames.mockResolvedValueOnce(null);
    await expect(backend.pageUsernames(reads)).rejects.toThrow("unavailable");
  });

  it("keeps the WebAuthn request separate from the selected credential on the wire", async () => {
    const { backend, calls, exchange } = host();
    const result = await backend.candidates({ kind: "assertion", request, userActivation: false });
    if (result.kind !== "ready" || !result.preferred)
      throw new Error("Expected a single eligible passkey");
    expect(await backend.use(result.preferred)).toMatchObject({ kind: "assertion", credentialId });
    expect(calls.at(-1)).toEqual({
      v: 1,
      id: expect.any(String),
      connectionId,
      userId,
      stamp,
      action: { op: "assertion", item: itemId, credential: credentialId },
    });
    expect(JSON.parse(exchange.mock.calls.at(-1)![1]!)).toEqual({
      origin,
      request,
      userActivation: false,
      credentialId,
      policy: INITIAL_PASSKEY_POLICY,
    });
  });

  it.each([
    ["a different generation", (reply: string) => reply.replace(keyGeneration, secondId)],
    ["a repeated item", (reply: string) => reply.replace(secondId, itemId)],
    [
      "a changed match context",
      (reply: string) => reply.replace('"defaultMatch":0', '"defaultMatch":1'),
    ],
    ["an unknown envelope property", (reply: string) => '{"extra":true,' + reply.slice(1)],
    // JSON.parse would keep only the final v. The client rejects the ambiguous envelope.
    ["a repeated header", (reply: string) => '{"v":1,' + reply.slice(1)],
  ] as const)("rejects %s on a later page without offering the first item", async (_, corrupt) => {
    const { backend, calls } = host(({ action }, reply) =>
      action.op === "catalog" && action.offset > 0 ? corrupt(reply) : reply,
    );
    expect(await backend.candidates(password)).toEqual(unavailable);
    expect(calls.map(({ action }) => action.op)).toEqual(["catalog", "catalog"]);
  });

  it.each(["id", "connectionId", "userId", "snapshotId", "keyGeneration"] as const)(
    "never delivers a field correlated to another %s",
    async (key) => {
      const { backend, calls } = host((query, reply) =>
        query.action.op === "field" ? reply.replace({ ...query, ...stamp }[key], secondId) : reply,
      );
      const result = await backend.candidates(password);
      if (result.kind !== "ready") throw new Error("Missing synthetic choices");
      expect(await backend.use(result.choices[0]!)).toEqual(unavailable);
      expect(calls.at(-1)?.action.op).toBe("field");
    },
  );

  it("discards a refused field request and requires a fresh selection after access returns", async () => {
    let revoked = false;
    const { backend, calls } = host(({ action }, reply) =>
      revoked && action.op === "field" ? null : reply,
    );
    const before = await backend.candidates(password);
    if (before.kind !== "ready") throw new Error("Missing synthetic choices");
    const old = before.choices[0]!;
    revoked = true;
    expect(await backend.use(old)).toEqual(unavailable);
    revoked = false;
    expect(await backend.use(old)).toEqual(unavailable);
    expect(calls.filter(({ action }) => action.op === "field")).toHaveLength(1);
    const after = await backend.candidates(password);
    if (after.kind !== "ready") throw new Error("Missing refreshed choices");
    expect(await backend.use(after.choices[0]!)).toEqual(text);
  });

  it("stops an aborted scan without asking for the next page", async () => {
    const controller = new AbortController();
    const { backend, calls } = host((_, reply) => {
      controller.abort();
      return reply;
    });
    expect(await backend.candidates(password, controller.signal)).toEqual(unavailable);
    expect(calls).toHaveLength(1);
  });
});
