import { beforeEach, describe, expect, it, vi } from "vitest";
import { createDefaultSettings, type VaultCatalog } from "@pateat/contracts";
import { RemoteReadError } from "../vault";
import type { LiveDocument } from "./types";
import type { Runtime } from "./state";

const { messages, sendMessage } = vi.hoisted(() => {
  const sent: Record<string, unknown>[] = [];
  return {
    messages: sent,
    sendMessage: async (_tabId: number, message: Record<string, unknown>) => {
      sent.push(message);
      const { observation } = sent as unknown as { observation: unknown };
      if (message["type"] === "login.entry.hosts") return { ok: true, hosts: [] };
      return message["type"] === "login.extract" ? { ok: true, observation } : undefined;
    },
  };
});
vi.mock("wxt/browser", () => ({
  browser: { tabs: { sendMessage }, storage: { session: { set: async () => undefined } } },
}));
const { generateFor } = await import("./generation");
const { generateEntryFor } = await import("./entry-press");

// Which pages are matched anew (ADR 0027 amendment of 2026-12-30), on a runtime built by hand.
// The whole way of a page that is stands in `runtime-tests/managed-changes.test.ts`.
const origin = "https://login.example";
const itemId = "00000000-0000-4000-8000-000000000001";
const document = { tabId: 1, frameId: 0, documentId: "document", origin };
const button = { id: "c1", role: "button", target: { by: "text", value: "Sign in" } };
const password = { id: "c2", role: "password", target: { by: "id", value: "password" } };

/** A page whose usernames cannot be read while the settings change. */
function page(candidates: unknown[]) {
  const path = "/signin";
  const described = { version: 1, origin, path, language: "en", complete: true, candidates };
  Object.assign(messages, { observation: described });
  const live = { document, token: "token", url: `${origin}${path}`, path } as LiveDocument;
  const item = { id: itemId, label: "Login", allowedOrigins: [origin], groupIds: [] };
  const username = { id: "login.username", label: "Username", name: null, kind: "text" as const };
  const connection: VaultCatalog["connections"][number] = {
    id: "00000000-0000-4000-8000-000000000002",
    label: "Vault",
    provider: "bitwarden",
    server: "cloud-us",
    userId: "00000000-0000-4000-8000-000000000003",
    snapshotId: "00000000-0000-4000-8000-000000000004",
    state: "ready",
    groups: [],
    items: [{ ...item, fields: [username] }],
  };
  const catalog = { connections: [connection] };
  const settings = createDefaultSettings(catalog);
  const saved = structuredClone(settings);
  saved.excludedSites.push({ hostname: "other.example", includeSubdomains: false });
  const items = [{ connection, item: connection.items[0]! }];
  const scope = { slots: [], offers: [], items, settings, catalog, complete: true };
  const usernames = vi.fn(async () => {
    throw new RemoteReadError(false);
  });
  const rt = {
    options: {},
    generation: {},
    documents: new Map([["1:0", live]]),
    birthDates: { work: new Map(), waiting: new Map() },
    manualStarts: new Map(),
    picked: new Map(),
    passwordAsks: new Map(),
    repromptAsking: new Map(),
    repromptWaiting: new Map(),
    repromptGrants: new Map(),
    usernames,
    settings: {
      handle: async () => ({
        version: 1,
        ok: true,
        snapshot: { version: 1, revision: 2, settings: saved },
        catalog,
      }),
    },
  } as unknown as Runtime;
  return { rt, live, scope, usernames };
}
type Page = ReturnType<typeof page>;
const reconnects = () => messages.filter(({ type }) => type === "login.reconnect");
const again = [{ version: 1, type: "login.reconnect", fresh: true }];

beforeEach(() => void messages.splice(0));

describe("a page not sent because the settings changed while its usernames were read", () => {
  const repair = { recipeId: "recipe", revision: 1, done: () => undefined };
  const send = (
    { rt, live, scope }: Page,
    repaired?: typeof repair,
    confirmation?: Parameters<typeof generateFor>[7],
  ) => generateFor(rt, live, scope, undefined, undefined, false, repaired, confirmation);
  const popup = ({ rt, live }: Page) => {
    const pick = {};
    rt.picked.set(1, pick as never);
    const status = { requestId: "request", state: "evaluating" };
    const { url, path } = live;
    const expiresAt = Date.now() + 60_000;
    rt.manualStarts.set(1, { document, url, path, pick, status, expiresAt } as never);
  };

  it.each<[string, unknown[], (at: Page) => Promise<void>, unknown[]]>([
    ["offers itself again", [password, button], (at) => send(at), again],
    ["does not as a repair", [password, button], (at) => send(at, repair), []],
    [
      "does not as a confirmation page",
      [password, button],
      (at) =>
        send(at, undefined, { current: async () => true, reconnect: () => expect.unreachable() }),
      [],
    ],
    [
      "does not for a request from the popup",
      [password, button],
      (at) => {
        popup(at);
        return send(at);
      },
      [],
    ],
    [
      "offers itself again as an entry",
      [button],
      ({ rt, live, scope }) => generateEntryFor(rt, live, scope as never),
      again,
    ],
    [
      "does not as an entry's repair",
      [button],
      ({ rt, live, scope }) => generateEntryFor(rt, live, scope as never, repair),
      [],
    ],
  ])("%s", async (_what, candidates, run, expected) => {
    const at = page(candidates);
    await run(at);
    expect(at.usernames).toHaveBeenCalledTimes(1);
    expect(at.live.generationSkip).toBe("username-unread");
    expect(reconnects()).toEqual(expected);
  });
});
