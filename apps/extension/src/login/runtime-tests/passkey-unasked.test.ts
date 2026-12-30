import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe } from "@pateat/contracts";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, target, recipe, harness } = createRuntimeTestHarness(fake);

/** ADR 0034 amendment of 2026-12-25; the page follows AirAsia MOVE's of that day. */
describe("a passkey button whose press leads to no passkey request", () => {
  const button = { by: "text" as const, value: "Sign in with a passkey" };
  const learned = parseLoginRecipe({
    ...recipe,
    id: "synthetic-passkey-button",
    passkey: { path: "/signin", target: button },
    completion: [{ target: target("logout") }],
  });
  const form = ["password", "login", button.value];
  const noSigns = { password: true, code: false, captcha: false, invalid: false, alert: false };

  beforeEach(() => {
    vi.useFakeTimers();
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.pageUrl = "https://login.example/signin";
    fake.state.observedPath = "/signin";
    fake.state.present = new Set(form);
    fake.state.unusable = new Set();
    fake.state.signs = noSigns;
    fake.state.loaded = true;
    fake.state.responses = undefined;
    fake.state.awaitReply = undefined;
    fake.state.onAwait = undefined;
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as { step: { kind: string; target?: typeof button } };
      if (step.kind !== "click" || step.target?.value !== "login") return;
      fake.state.observedPath = "/home";
      fake.state.present = new Set(["logout"]);
    };
  });
  afterEach(() => {
    vi.useRealTimers();
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });

  const page = {
    id: "synthetic-extension",
    frameId: 0,
    documentId: "synthetic-document",
    origin,
    url: `${origin}/signin`,
    tab: { id: 1, incognito: false, active: true, url: `${origin}/signin` },
  };
  const status = () =>
    (fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[] | undefined)?.[0];
  const executed = () => fake.state.messages.filter((entry) => entry.type === "login.execute");
  const steps = () =>
    executed().map(
      (entry) =>
        (entry as unknown as { operation: { step: { kind: string; target?: typeof button } } })
          .operation.step,
    );
  const fills = () => steps().filter((step) => step.kind === "fill").length;
  const until = async (check: () => boolean, maxMs = 5_000) => {
    for (let spent = 0; !check(); spent += 100) {
      if (spent > maxMs) throw new Error("Condition not reached in fake time");
      // eslint-disable-next-line no-await-in-loop
      await vi.advanceTimersByTimeAsync(100);
    }
  };
  const press = async (options: Parameters<typeof harness>[1] = {}) => {
    const report = vi.fn<(report: LoginReport) => void>();
    const h = harness(
      {},
      { passkeys: vi.fn(async () => ({ passkey: true, discoverable: true })), report, ...options },
    );
    h.recipes.recipe.mockResolvedValue(learned);
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => steps().length === 1);
    expect(steps()[0]).toMatchObject({ kind: "click", target: button });
    return { h, report };
  };

  it("goes on to the password once the site's own answer is an error and the page stays quiet", async () => {
    const { report } = await press();
    expect(executed()[0]).toMatchObject({ responses: "login.example" });
    expect(status()).toMatchObject({ route: "passkey", variant: 0 });
    // The error came, but the page may still ask.
    fake.state.responses = { quietMs: 2_900 };
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fills()).toBe(0);
    fake.state.responses = { quietMs: 3_000 };
    await until(() => status()?.["state"] === "authenticated");
    expect(status()).toMatchObject({ route: "password", variant: 0, passkeyLeft: true });
    expect(fills()).toBe(1);
    // The page's requests are followed from this press and from the one that sends the
    // password (ADR 0029 amendment of 2026-12-30), not from the steps between.
    expect(executed().map((entry) => "responses" in entry)).toEqual([true, false, true]);
    expect(
      report.mock.calls.flatMap(([entry]) =>
        entry.type === "attempt" && entry.routeChange ? [entry.routeChange] : [],
      ),
    ).toEqual(["request-missing"]);
  });

  it("goes on when the hold ran out, without any answer of the site", async () => {
    await press();
    await vi.advanceTimersByTimeAsync(115_000);
    expect(fills()).toBe(0);
    await until(() => status()?.["state"] === "authenticated", 10_000);
    expect(status()).toMatchObject({ route: "password" });
  });

  it.each([
    [
      "a passkey request, a conditional one included",
      (h) => h.login.passkeyAsked(1, origin, false),
    ],
    [
      "a step of the person's own",
      (h) =>
        h.login.handle(
          {
            version: 1,
            type: "login.document.person-step",
            token: "synthetic-token",
            path: "/signin",
          },
          page as never,
        ),
    ],
    ["a page that changed since", () => (fake.state.responses = { quietMs: 9_000, changed: true })],
    [
      "a tab the page opened",
      () => fake.browser.tabs.onCreated.emit({ id: 2, openerTabId: 1, url: origin }),
    ],
    ["a popup window", () => fake.browser.windows.onCreated.emit({ type: "popup" })],
    [
      "the form went and only the button stayed",
      () => (fake.state.awaitReply = () => ({ ok: false, reason: "timeout" })),
    ],
    [
      "the form asks for an identifier the login would not type",
      () =>
        (fake.state.awaitReply = (readiness) =>
          "alone" in readiness ? { ok: false, reason: "timeout", miss: "identifier" } : undefined),
    ],
    ["a CAPTCHA", () => (fake.state.signs = { ...noSigns, captcha: true, captchaUnsolved: true })],
    [
      "a failure beside the form",
      () => (fake.state.signs = { ...noSigns, invalid: true, alert: true }),
    ],
    ["a page still loading", () => (fake.state.loaded = false)],
  ] as [string, (h: Awaited<ReturnType<typeof press>>["h"]) => unknown][])(
    "types no password after %s",
    async (_name, happens) => {
      const { h } = await press();
      fake.state.responses = { quietMs: 9_000 };
      await happens(h);
      await until(() => status()?.["state"] === "watching", 130_000);
      expect(fills()).toBe(0);
    },
  );

  // Once the site asked, nothing more goes to the page, whenever the request comes: a modal
  // one, or one the browser got unread.
  it.each([
    ["while the password field is waited for", "await", 0, 0],
    ["while the password is read from the vault", "read", 0, 0],
    ["while the password is typed", "fill", 1, 0],
    ["while the submit button is waited for", "click-await", 1, 0],
    ["just before the submit button is pressed", "click", 1, 0],
  ] as const)("stops when the page asks after all %s", async (_name, when, filled, submitted) => {
    const { h } = await press();
    const ask = () => h.login.passkeyAsked(1, origin, true);
    const { onExecute } = fake.state;
    fake.state.onExecute = async (message, tabId) => {
      const { step } = message["operation"] as { step: { kind: string } };
      if (step.kind === "fill" && when === "fill") ask();
      return onExecute?.(message, tabId);
    };
    fake.state.onAwait = () => {
      if (status()?.["route"] !== "password") return;
      if (when === (fills() ? "click-await" : "await")) ask();
    };
    const settings = h.store.handle.getMockImplementation();
    h.store.handle.mockImplementation(async (...args) => {
      if (when === "click" && fills() && status()?.["state"] === "submit-intent") ask();
      return settings!(...args);
    });
    const read = h.fields.getMockImplementation();
    h.fields.mockImplementation(async (...args) => {
      if (when === "read") ask();
      return read!(...args);
    });
    fake.state.responses = { quietMs: 3_000 };
    await until(() => ["blocked", "watching"].includes(status()?.["state"] as string));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fills()).toBe(filled);
    // The press of the passkey button is the only other click.
    expect(steps().filter((step) => step.kind === "click")).toHaveLength(1 + submitted);
    expect(["blocked", "watching"]).toContain(status()?.["state"]);
  });

  it("goes on when a sign-in form asks for its autofill alone after the switch", async () => {
    const { h } = await press();
    fake.state.onAwait = () => {
      if (status()?.["route"] === "password") h.login.passkeyAsked(1, origin, false);
    };
    fake.state.responses = { quietMs: 3_000 };
    await until(() => status()?.["state"] === "authenticated");
    expect(fills()).toBe(1);
  });
});
