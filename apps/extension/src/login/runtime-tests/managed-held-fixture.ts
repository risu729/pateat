import { vi } from "vitest";
import {
  createSettingsStore,
  type LoginStep,
  type SettingsResponse,
  type SettingsSnapshot,
} from "@pateat/contracts";
import { login as managedItem } from "../../vault/__fixtures__/recludat";
import type { RecludatItem } from "../../vault/recludat";
import type { createRecludatLogin } from "../../vault/recludat-login";
import type { createBrowserFake } from "./browser-fake";
import type { createRuntimeTestHarness } from "./harness";
import { keyGeneration, registered } from "./managed-host";

/** The managed browser with one connection and its held metadata, for one browser fake. */
export function createHeldFixture(
  fake: ReturnType<typeof createBrowserFake>,
  {
    harness,
    origin,
    connectionId,
    itemId,
    userId,
    liveAccountPolicy,
    sender,
  }: ReturnType<typeof createRuntimeTestHarness>,
  createLogin: typeof createRecludatLogin,
) {
  type Live = NonNullable<Parameters<typeof harness>[1]>;
  const loginItem = (changes: Partial<RecludatItem> = {}) =>
    managedItem({
      id: itemId,
      uris: [{ uri: `${origin}/`, match: null }],
      fields: [],
      credentials: [],
      ...changes,
    });

  /**
   * The one connection of Lustret's browser. Each request to it reads the whole vault anew.
   * `live` adds options of the login runtime.
   */
  function fixture(
    items = [loginItem()],
    live: Live = {},
    settings: NonNullable<Parameters<typeof harness>[0]> = {},
  ) {
    const vault = registered({ connectionId, userId }, items);
    const { server } = vault.host;
    const registration = { connectionId, server, userId, keyGeneration };
    const launch = { ready: true, connections: [registration] };
    const heldSettings = vi.fn(async (since?: number): Promise<SettingsResponse | undefined> => {
      const snapshot = await stored.read();
      const catalog = await managed.heldCatalog(snapshot, since);
      return catalog && { version: 1, ok: true, snapshot, catalog };
    });
    const h = harness(
      { accountPolicies: [liveAccountPolicy()], ...settings },
      {
        uris: (...args) => managed.uris(...args),
        usernames: (...args) => managed.usernames(...args),
        heldSettings: (since) => heldSettings(since),
        ...live,
      },
    );
    const managed = createLogin({
      hosts: [vault.host],
      launch: async () => structuredClone(launch),
      settings: async () => (await stored.readStored()).settings,
      regex: { run: async () => new Map() },
    });
    // The settings store as the managed build has it, over the harness's settings.
    const stored = createSettingsStore(
      {
        read: async () => structuredClone(h.settings),
        write: async (snapshot: SettingsSnapshot) => void Object.assign(h.settings, snapshot),
      },
      managed.metadata.catalog,
      undefined,
      { slowCatalog: true },
    );
    // Every request of the login runtime to the store is this one.
    h.store.handle.mockImplementation(() => stored.handle({ version: 1, type: "settings.get" }));
    h.fields.mockImplementation(managed.fields);
    /**
     * Runs `event` right after a check with the held metadata: the first one, which comes
     * before the wait for the step's elements, or the first one while `due`.
     */
    const afterCheck = (event: () => unknown, due = () => true) => {
      const read = heldSettings.getMockImplementation()!;
      let done = false;
      heldSettings.mockImplementation(async (since) => {
        const now = !done && due();
        done ||= now;
        const held = await read(since);
        if (now) await event();
        return held;
      });
    };
    return { ...h, stored, vault, managed, launch, heldSettings, afterCheck };
  }

  const recorded = () =>
    (fake.state.storage["pateat.login-attempts.v5"] ?? []) as Record<string, unknown>[];
  const sent = () => fake.state.messages.filter((message) => message.type === "login.execute");

  /** Asks whether the step still holds, as the page does before it runs it. */
  function ask(h: ReturnType<typeof fixture>, message: Record<string, unknown>) {
    const { attemptId, operationId } = message["operation"] as Record<string, string>;
    const type = "login.operation.authorize";
    return h.login.handle(
      { version: 1, type, token: "synthetic-token", attemptId, operationId },
      sender(),
    );
  }
  /** The page runs a step only once it asked, as the real one does; `acts` is what it does. */
  function pageAsks(h: ReturnType<typeof fixture>, acts?: (step: LoginStep) => void) {
    const answers: unknown[] = [];
    const ran: string[] = [];
    fake.state.onExecute = async (message) => {
      const allowed = await ask(h, message);
      answers.push(allowed);
      fake.state.executeReply =
        allowed === true
          ? undefined
          : { ok: false, reason: "cancelled", detail: "not-authorized", mutation: "none" };
      if (allowed !== true) return;
      const { step } = message["operation"] as { step: LoginStep };
      ran.push(step.kind);
      acts?.(step);
    };
    return { answers, ran };
  }

  function reset() {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.messages = [];
    fake.state.present = undefined;
    fake.state.signs = undefined;
    fake.state.pageChanges = undefined;
    fake.state.onExecute = undefined;
    fake.state.executeReply = undefined;
    fake.state.observedPath = "/signin";
  }
  return { fixture, loginItem, recorded, sent, ask, pageAsks, reset };
}
