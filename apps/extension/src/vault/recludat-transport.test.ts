import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, it, vi } from "vitest";
import {
  itemId,
  keyGeneration,
  login,
  secondId,
  snapshotId,
  userId,
} from "./__fixtures__/recludat";
import { openRecludatSession, type RecludatRevision } from "./recludat-session";
import { connectRecludat } from "./recludat-transport";

const wasm = createRequire(import.meta.url).resolve("@risu729/recludat-client/wasm");
const module = new WebAssembly.Module(new Uint8Array(readFileSync(wasm)));
const connectionId = "primary";
const stamp = { snapshotId, keyGeneration };
const revision: RecludatRevision = { ...stamp, content: "a".repeat(64) };
const snapshot = { connectionId, userId, ...stamp };
const scan = "66666666-6666-4666-8666-666666666666";
const { signal } = new AbortController();
const items = [login(), login({ id: secondId, credentials: [] })];

/** What Recludat's PateatHost answers, after the browser's host has checked the launch. */
function answer(raw: string) {
  const { v, id, action } = JSON.parse(raw);
  const result =
    action.op === "catalog"
      ? {
          kind: "page",
          total: items.length,
          offset: action.offset,
          items: items.slice(action.offset, action.offset + 1),
          uriContext: { defaultMatch: 0, equivalentDomains: [] },
        }
      : { kind: "text", value: `synthetic ${action.item}` };
  return JSON.stringify({ v, id, connectionId, userId, stamp, result });
}
function vault(body: Record<string, any>): unknown {
  switch (body["op"]) {
    case "session":
      return { connectionId, userId, keyGeneration, region: "eu" };
    case "scan":
      return body["previous"] ? { kind: "unchanged", revision } : { kind: "scan", scan };
    case "page":
    case "exchange":
      return { reply: answer(body["raw"]) };
    case "usernames":
      return { replies: body["raws"].map(answer) };
    default:
      return { revision };
  }
}

async function connected(respond: (body: Record<string, any>) => unknown = vault) {
  const bodies: Record<string, any>[] = [];
  const send = vi.fn<typeof fetch>(async (_input, init) => {
    const body = JSON.parse(init!.body as string);
    bodies.push(body);
    const reply = respond(body);
    return reply instanceof Response ? reply : Response.json(reply);
  });
  return { bodies, send, host: await connectRecludat({ module, signal, fetch: send }) };
}

describe("the managed vault over the browser host's private name", () => {
  it("takes the account from the host and sends nothing that identifies the launch", async () => {
    const { bodies, send, host } = await connected();
    expect(host).toMatchObject({ connectionId, userId, keyGeneration, server: "cloud-eu" });
    expect(bodies).toEqual([{ op: "session" }]);
    expect(send).toHaveBeenCalledWith("http://pateat.invalid/vault", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: '{"op":"session"}',
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal,
    });
  });

  it("names the provider's region", async () => {
    const { host } = await connected((body) => ({ ...(vault(body) as object), region: "us" }));
    expect(host.server).toBe("cloud-us");
  });

  it.each(["cloud-us", "cloud-eu", "https://vault.example.test"])(
    "takes the server %s as it is",
    async (server) => {
      const session = { connectionId, userId, keyGeneration };
      const { host } = await connected(() => ({ ...session, server }));
      expect(host).toMatchObject({ ...session, server });
    },
  );

  it.each([
    { server: "https://vault.example.test/" },
    { server: "http://localhost" },
    { server: "us" },
    { server: "cloud-us", region: "us" },
    { server: "https://vault.example.test", region: "us" },
    {},
  ])("refuses a session that names its server as %j", async (named) => {
    const session = { connectionId, userId, keyGeneration, ...named };
    await expect(connected(() => session)).rejects.toThrow(/^unavailable$/u);
  });

  it("does not repeat a malformed answer in its error", async () => {
    await expect(connected(() => ({ secret: "synthetic" }))).rejects.toThrow(/^unavailable$/u);
    await expect(connected(() => new Response("synthetic"))).rejects.toThrow(/^unavailable$/u);
  });

  it("sends one request at a time", async () => {
    let running = 0;
    const { host } = await connected();
    const slow = vi.fn<typeof fetch>(async (_input, init) => {
      const body = JSON.parse(init!.body as string);
      expect(++running).toBe(1);
      await new Promise((resolve) => setTimeout(resolve));
      running--;
      if (body.raw?.includes(secondId)) return new Response(null, { status: 503 });
      return Response.json(vault(body));
    });
    const queued = await connectRecludat({ module, signal, fetch: slow });
    expect(queued.connectionId).toBe(host.connectionId);
    const read = (id: string) =>
      queued.selection(revision).field(snapshot, id, "login.password", false);
    const settled = await Promise.allSettled([itemId, itemId, secondId, itemId, itemId].map(read));
    expect(settled.map(({ status }) => status)).toEqual([
      "fulfilled",
      "fulfilled",
      "rejected",
      "fulfilled",
      "fulfilled",
    ]);
  });

  it("collects every page before it finishes a scan, and then only asks for changes", async () => {
    const { bodies, host } = await connected();
    expect(await host.scan(null)).toEqual({
      kind: "catalog",
      revision,
      catalog: { ...snapshot, items, uriContext: { defaultMatch: 0, equivalentDomains: [] } },
    });
    expect(bodies.slice(1).map(({ op, scan: id }) => [op, id])).toEqual([
      ["scan", undefined],
      ["page", scan],
      ["page", scan],
      ["finish", scan],
    ]);
    expect(await host.scan(revision)).toEqual({ kind: "unchanged", revision });
    expect(bodies.at(-1)).toEqual({ op: "scan", previous: revision });
  });

  it("binds every value to the revision of the scan", async () => {
    const { bodies, host } = await connected();
    const selected = host.selection(revision);
    const text = (id: string) => ({ kind: "text", value: `synthetic ${id}` });
    expect(await selected.field(snapshot, itemId, "login.password", false)).toEqual(text(itemId));
    expect(bodies.at(-1)).toMatchObject({ op: "exchange", previous: revision, assertion: null });
    expect(await selected.usernames(snapshot, [itemId, secondId])).toEqual([
      text(itemId),
      text(secondId),
    ]);
    expect(bodies.at(-1)).toMatchObject({ op: "usernames", previous: revision });
    await selected
      .assertion(snapshot, itemId, { credentialId: "a" } as never)
      .catch(() => undefined);
    expect(bodies.at(-1)).toMatchObject({ op: "exchange", assertion: '{"credentialId":"a"}' });
  });

  it.each([
    ["a refusal", () => Response.json({ kind: "scan", scan }, { status: 403 })],
    ["another shape", () => ({ kind: "scan", scan, extra: true })],
    ["no JSON", () => new Response("<p>synthetic</p>")],
  ])("ends the scan on %s", async (_, broken) => {
    const { host } = await connected((body) => (body["op"] === "scan" ? broken() : vault(body)));
    await expect(host.scan(null)).rejects.toThrow("unavailable");
  });

  it("does not finish a scan whose page was refused", async () => {
    const { bodies, host } = await connected((body) =>
      body["op"] === "page" ? { reply: null } : vault(body),
    );
    await expect(host.scan(null)).rejects.toThrow("unavailable");
    expect(bodies.map(({ op }) => op)).toEqual(["session", "scan", "page"]);
  });

  it("passes a cancelled read on to the request", async () => {
    const { send, host } = await connected();
    const cancel = new AbortController();
    const selected = host.selection(revision);
    await host.scan(null, cancel.signal);
    await selected.field(snapshot, itemId, "login.password", false, cancel.signal);
    await selected.usernames(snapshot, [itemId], cancel.signal);
    expect(send).toHaveBeenCalledTimes(7);
    for (const [, init] of send.mock.calls.slice(1)) expect(init?.signal).toBe(cancel.signal);
    cancel.abort();
    await expect(host.scan(null, cancel.signal)).rejects.toThrow("unavailable");
    expect(send).toHaveBeenCalledTimes(7);
  });

  it("gives a session its catalog", async () => {
    const { host } = await connected();
    const session = openRecludatSession(host);
    const catalog = await session.client.catalog();
    expect(catalog).toMatchObject({ ...snapshot, items });
    expect(await session.client.catalog()).toBe(catalog);
    session.close();
  });
});
