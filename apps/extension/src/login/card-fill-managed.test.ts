import {
  createDefaultSettings,
  type SettingsResponse,
  type SettingsSnapshot,
} from "@pateat/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { setAccountPolicy } from "../vault/__fixtures__/policy";
import { connection, itemId as cardId, login } from "../vault/__fixtures__/recludat";
import type { RecludatItem } from "../vault/recludat";
import { keyGeneration, registered } from "./runtime-tests/managed-host";

vi.mock("wxt/browser", () => ({ browser: {} }));
const { heldSettings } = await import("../vault/managed");
const { createRecludatLogin } = await import("../vault/recludat-login");
const { CARD, setup, TAB } = await import("./card-fill-fixture");
const { asks, PAGE } = await import("./card-verify-fixture");

// A card verification form after a login (ADR 0035, amendment of 2026-12-25), filled by itself
// from the vault of a managed browser (ADR 0093, amendment of 2026-12-26).

const connectionId = "personal";
const card = (changes: Partial<RecludatItem> = {}): RecludatItem =>
  login({
    id: cardId,
    type: 3,
    username: false,
    password: false,
    totp: false,
    reprompt: false,
    uris: [],
    fields: [],
    credentials: [],
    filled: ["card.number", "card.expMonth", "card.expYear", "card.code"],
    ...changes,
  });

async function managed(item = card()) {
  const { server, userId } = connection;
  const vault = registered({ connectionId, userId }, [item]);
  vault.field.mockImplementation(async (_snapshot, _id, slot) => ({
    kind: "text",
    value: CARD[slot as keyof typeof CARD],
  }));
  const settings = setAccountPolicy(createDefaultSettings({ connections: [] }), connection);
  const snapshot = { version: 1, revision: 1, settings } as unknown as SettingsSnapshot;
  const source = createRecludatLogin({
    hosts: [vault.host],
    launch: async () => ({
      ready: true,
      connections: [{ connectionId, server, userId, keyGeneration }],
    }),
    settings: async () => structuredClone(settings),
    regex: { run: async () => new Map() },
  });
  const store = {
    read: async () => structuredClone(snapshot),
    handle: async (): Promise<SettingsResponse> => ({
      version: 1,
      ok: true,
      snapshot,
      catalog: await source.metadata.catalog(snapshot),
    }),
  };
  const run = setup({
    state: asks(),
    url: PAGE,
    vault: { fields: source.fields, settings: heldSettings(store, source) },
  });
  const fill = () =>
    run.fill.fill(
      { tabId: TAB, documentId: "top-1", connectionId, itemId: cardId },
      { via: "auto", current: async () => true },
    );
  return { ...run, fill, vault, source, snapshot };
}

describe("a card verification form in a managed browser", () => {
  beforeEach(() => vi.clearAllMocks());

  it("gets the expiry date and the security code, and never the number", async () => {
    const h = await managed();
    await expect(h.fill()).resolves.toMatchObject({ ok: true });
    expect(h.vault.field.mock.calls.map(([, id, slot]) => [id, slot])).toEqual([
      [cardId, "card.expMonth"],
      [cardId, "card.expYear"],
      [cardId, "card.code"],
    ]);
    expect(h.got.get("top-1")).toMatchObject({ ok: true });
    expect(JSON.stringify([...h.got.values()])).not.toContain("4111");
  });

  it("reads the vault's metadata once, however often the fill checks it", async () => {
    const h = await managed();
    await h.fill();
    expect(h.vault.scan).toHaveBeenCalledOnce();
  });

  it("gets nothing of a card that asks for the master password", async () => {
    const h = await managed(card({ reprompt: true }));
    await expect(h.fill()).resolves.toEqual({ ok: false, reason: "no-master-password" });
    expect(h.vault.field).not.toHaveBeenCalled();
    expect(h.askMasterPassword).not.toHaveBeenCalled();
  });

  it("gets nothing once Recludat refuses the read, as after a change of the vault", async () => {
    const h = await managed();
    h.vault.field.mockRejectedValue(new Error("synthetic"));
    await expect(h.fill()).resolves.toEqual({ ok: false, reason: "unavailable" });
    expect(h.got.size).toBe(0);
  });
});
