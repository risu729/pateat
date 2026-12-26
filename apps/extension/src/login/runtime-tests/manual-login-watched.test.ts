import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LoginStep } from "@pateat/contracts";
import type { ManualOfferResponse } from "../manual-wire";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, itemId, target, recipe, uriMatch, harness } = createRuntimeTestHarness(fake);

const popup = {
  id: "synthetic-extension",
  url: "chrome-extension://synthetic-extension/popup.html",
} as never;

// A login that stopped at a step of the person's, as an approval in an app, runs nothing,
// so the person may start over from the popup (ADR 0088 amendment of 2026-12-26).
describe("Log in now over a login that waits for the person", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.badges = {};
    fake.state.reconnects = [];
    fake.state.onReconnect = undefined;
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.tabUrls = {};
    fake.state.incognito = new Set();
    fake.state.observed = ["unique", "missing"];
    fake.state.unusable = new Set();
    fake.state.unobservable = new Set();
    fake.state.awaited = { ok: true };
    fake.state.gone = new Set();
    fake.state.extracted = {};
    fake.state.signs = undefined;
    shows("/signin", ["password", "login"]);
  });
  afterEach(() => {
    vi.useRealTimers();
    for (const listener of fake.state.removed.splice(0))
      for (const tabId of [1, 2]) listener(tabId);
  });

  const waits = parseLoginRecipe({
    ...recipe,
    completion: [{ target: target("logout") }],
    handlers: [{ kind: "passkey", path: "/approve", target: target("use-passkey") }],
  });
  const status = () =>
    fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[] | undefined;
  function shows(path: string, present: string[]) {
    fake.state.pageUrl = `${origin}${path}`;
    fake.state.observedPath = path;
    fake.state.present = new Set(present);
  }
  async function until(check: () => boolean, maxMs = 60_000) {
    for (let spent = 0; !check(); spent += 100) {
      if (spent > maxMs) throw new Error("Condition not reached in fake time");
      // eslint-disable-next-line no-await-in-loop
      await vi.advanceTimersByTimeAsync(100);
    }
  }
  const answers = (path: string, present: string[]) => {
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as { step: LoginStep };
      if (step.kind === "click") shows(path, present);
    };
  };

  it("starts over in the tab, and signs in", async () => {
    const h = harness(
      {},
      {
        allowedOrigins: [],
        uris: async () => ({ ok: true, data: uriMatch() }),
        passkeys: vi.fn(async () => ({ passkey: false, discoverable: false })),
      },
    );
    h.recipes.recipe.mockResolvedValue(waits);
    answers("/approve", ["use-passkey"]);
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => status()?.[0]?.["state"] === "watching");
    expect(status()).toMatchObject([{ outcome: "challenge" }]);
    const { id } = status()![0]!;

    // The site goes back to its form in place, so the watched login's page stays.
    shows("/signin", ["password", "login"]);
    answers("/home", ["logout"]);
    fake.state.onReconnect = () => h.hello();
    const offer = (await h.login.handle(
      { version: 1, type: "login.manual.get", tabId: 1 },
      popup,
    )) as ManualOfferResponse;
    if (!offer.ok) throw new Error("No offer");
    expect(offer.reason).toBeUndefined();
    const [page] = offer.targets;
    expect(
      await h.login.handle(
        {
          version: 1,
          type: "login.manual.start",
          requestId: "manual-request",
          document: page!.document,
          scope: page!.scope,
          connectionId: page!.candidates[0]!.connectionId,
          itemId,
        },
        popup,
      ),
    ).toMatchObject({ ok: true });
    await until(() => status()?.[0]?.["state"] === "authenticated");
    expect(status()).toHaveLength(1);
    expect(status()![0]!["id"]).not.toBe(id);
  });
});
