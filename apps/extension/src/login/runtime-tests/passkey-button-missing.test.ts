import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe } from "@pateat/contracts";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, target, recipe, uriMatch, harness } = createRuntimeTestHarness(fake);

/**
 * ADR 0034 amendment of 2026-12-30: as on Qantas's sign-in page in a browser without a
 * platform authenticator, the form shows without the passkey button its recipe holds.
 */
describe("a login page that does not show its recipe's passkey button", () => {
  const button = { by: "text" as const, value: "Sign in with a passkey" };
  const learned = parseLoginRecipe({
    ...recipe,
    id: "synthetic-passkey-button",
    passkey: { path: "/signin", target: button },
    completion: [{ target: target("logout") }],
  });
  type Answer = { ok: boolean; reason?: string; miss?: string };
  /** What the page answers when the button, or the password's first step, is waited for. */
  let shows: { button: Answer; form: Answer };
  let controls: { role: string; label: string }[];
  let complete: boolean;
  const { sendMessage } = fake.browser.tabs;

  beforeEach(() => {
    vi.useFakeTimers();
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.pageUrl = "https://login.example/signin";
    fake.state.observedPath = "/signin";
    fake.state.present = new Set(["password", "login"]);
    fake.state.unusable = new Set();
    fake.state.loaded = true;
    fake.state.onAwait = undefined;
    shows = {
      button: { ok: false, reason: "timeout", miss: "missing" },
      form: { ok: true },
    };
    controls = [{ role: "button", label: "Log in" }];
    complete = true;
    const answerTo = (readiness: unknown) =>
      JSON.stringify(readiness).includes(button.value) ? shows.button : shows.form;
    fake.state.awaitReply = answerTo;
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as { step: { kind: string } };
      if (step.kind !== "click") return;
      fake.state.observedPath = "/home";
      fake.state.present = new Set(["logout"]);
    };
    fake.browser.tabs.sendMessage = async (tabId, message, options) => {
      // A wait that runs out takes its time, and so does one for a page that does not change: a
      // login that waits again and again then never keeps a test from its own bound.
      const waits =
        message["type"] === "login.await" && !answerTo(message["readiness"]).ok
          ? message["timeoutMs"]
          : message["changeWithinMs"];
      if (waits) await new Promise((resolve) => setTimeout(resolve, Number(waits)));
      if (message["type"] !== "login.sso.controls") return sendMessage(tabId, message, options);
      return { ok: true, complete, controls };
    };
  });
  afterEach(() => {
    fake.browser.tabs.sendMessage = sendMessage;
    fake.state.awaitReply = undefined;
    vi.useRealTimers();
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });

  const status = () =>
    (fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[] | undefined)?.[0];
  const steps = () =>
    fake.state.messages.flatMap((entry) =>
      entry.type === "login.execute"
        ? [(entry as unknown as { operation: { step: { kind: string } } }).operation.step.kind]
        : [],
    );
  const until = async (check: () => boolean, maxMs = 60_000) => {
    for (let spent = 0; !check(); spent += 100) {
      if (spent > maxMs) throw new Error("Condition not reached in fake time");
      // eslint-disable-next-line no-await-in-loop
      await vi.advanceTimersByTimeAsync(100);
    }
  };
  /** `before`: what happened in the tab before its page announced itself. */
  const start = async (before?: (h: ReturnType<typeof harness>) => void) => {
    const report = vi.fn<(report: LoginReport) => void>();
    const h = harness(
      {},
      { passkeys: vi.fn(async () => ({ passkey: true, discoverable: true })), report },
    );
    h.recipes.recipe.mockResolvedValue(learned);
    before?.(h);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await h.hello()).toEqual({ ok: true });
    return { h, report };
  };
  const reports = (report: Awaited<ReturnType<typeof start>>["report"]) =>
    report.mock.calls.map(([entry]) => entry);

  it("goes on to the password after the button's wait, and logs why", async () => {
    const { report } = await start();
    await until(() => status()?.["state"] === "authenticated");
    expect(status()).toMatchObject({ route: "password", variant: 0, passkeyLeft: true });
    expect(steps()).toEqual(["fill", "click"]);
    const changes = reports(report).flatMap((entry) =>
      entry.type === "attempt" && entry.routeChange ? [entry.routeChange] : [],
    );
    expect(changes).toEqual(["button-missing"]);
    // No try of the step was spent on it.
    expect(
      reports(report).some((entry) => entry.type === "attempt" && entry.state === "retryable"),
    ).toBe(false);
    // The passed-over passkey is named once its second factor can no longer come.
    await vi.advanceTimersByTimeAsync(120_000);
    expect(reports(report)).toContainEqual(
      expect.objectContaining({ type: "route", route: "password", why: "no-passkey-route" }),
    );
  });

  it.each<[string, (h: Awaited<ReturnType<typeof start>>["h"]) => void]>([
    ["shows disabled", () => (shows.button = { ...shows.button, miss: "not-clickable" })],
    ["shows more than once", () => (shows.button = { ...shows.button, miss: "matches-2" })],
    ["is on another path", () => (shows.button = { ...shows.button, miss: "path" })],
    [
      "is missing with the form",
      () => (shows.form = { ok: false, reason: "timeout", miss: "missing" }),
    ],
    [
      "is missing under its name while another passkey button shows",
      () => controls.push({ role: "button", label: "Use a passkey" }),
    ],
    ["may be among what was not read", () => (complete = false)],
    [
      "is missing on a page that asked for a passkey",
      (h) => h.login.passkeyAsked(1, origin, false, "synthetic-document"),
    ],
  ])("types nothing when the button %s", async (_label, change) => {
    const { h } = await start();
    change(h);
    await until(() => status()?.["outcome"] === "retry-limit");
    expect(steps()).toEqual([]);
    expect(status()).toMatchObject({ route: "passkey" });
  });

  it("goes on when only an earlier document of the tab asked for a passkey", async () => {
    await start((h) => h.login.passkeyAsked(1, origin, true, "earlier-document"));
    await until(() => status()?.["state"] === "authenticated");
    expect(steps()).toEqual(["fill", "click"]);
  });

  it("stops when the page asks for a passkey before the password is typed", async () => {
    const { h } = await start();
    fake.state.onAwait = () => {
      if (status()?.["route"] === "password")
        h.login.passkeyAsked(1, origin, true, "synthetic-document");
    };
    await until(() => ["blocked", "watching"].includes(status()?.["state"] as string));
    expect(steps()).toEqual([]);
  });

  it("presses a button that comes while it is waited for", async () => {
    shows.button = { ok: true };
    await start();
    await until(() => steps().length === 1);
    expect(steps()).toEqual(["click"]);
    expect(status()).toMatchObject({ route: "passkey" });
  });

  // An item with an `SSO` field: its chooser took the passkey (ADR 0085), so the login records
  // no password to go on to.
  describe("whose passkey the chooser of the item's SSO methods picked", () => {
    const passkeyButton = { role: "button", label: button.value };
    const described = {
      sourceEvidence: "E".repeat(43),
      policyRevision: 1,
      methods: [
        { method: { number: 1 }, form: "bracket" as const, automatic: true, label: "Provider" },
      ],
    };
    const chooserHarness = () => {
      const report = vi.fn<(report: LoginReport) => void>();
      const h = harness(
        {},
        {
          passkeys: vi.fn(async () => ({ passkey: true, discoverable: true })),
          report,
          uris: async () => ({ ok: true as const, data: uriMatch() }),
          custom: [{ name: "SSO", kind: "text" }],
          sso: {
            describe: async () => ({ ok: true as const, data: described }),
            candidates: async () => ({ ok: true as const, data: { ...described, candidates: [] } }),
            validate: async () => ({ ok: true as const, data: { ...described, candidates: [] } }),
          },
        },
      );
      h.recipes.recipe.mockResolvedValue(learned);
      return { h, report };
    };
    const choose = async () => {
      const { h, report } = chooserHarness();
      const again: unknown[] = [];
      fake.state.onReconnect = async () => {
        again.push(await h.hello());
      };
      // The page still shows its button while the chooser reads it.
      controls.push({ role: "button", label: "Sign in with Provider" }, passkeyButton);
      expect(await h.hello()).toEqual({ ok: true });
      expect(status()).toMatchObject({ route: "passkey" });
      expect(status()).not.toHaveProperty("variant");
      return { report, again };
    };
    beforeEach(() => {
      fake.state.reconnects = [];
    });
    afterEach(() => {
      fake.state.onReconnect = undefined;
    });

    it("goes back to that chooser, which leaves the passkey out, and never to the password", async () => {
      const { report, again } = await choose();
      controls = controls.filter((control) => control !== passkeyButton);
      // The chooser's offer ends unanswered after ten minutes.
      await until(() => again.length > 0, 660_000);
      // The chooser takes the SSO method, whose account nothing names here, over the password.
      expect(again).toEqual([{ ok: false, reason: "expired" }]);
      expect(
        reports(report).flatMap((entry) =>
          entry.type === "refused" ? [[entry.reason, entry.detail]] : [],
        ),
      ).toEqual([["expired", "mapping-required"]]);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(fake.state.reconnects).toHaveLength(1);
      expect(steps()).toEqual([]);
    });

    // The chooser reads the page before any login starts, so it picks the password itself.
    it("types the password on a page that shows neither that button nor the provider's", async () => {
      const { h, report } = chooserHarness();
      const answer = h.hello();
      await vi.advanceTimersByTimeAsync(2_000);
      expect(await answer).toEqual({ ok: true });
      await until(() => status()?.["state"] === "authenticated");
      expect(status()).toMatchObject({ route: "password", variant: 0 });
      expect(steps()).toEqual(["fill", "click"]);
      expect(reports(report).filter((entry) => entry.type === "refused")).toEqual([]);
    });

    it("keeps the passkey while the page shows another passkey button", async () => {
      const { again } = await choose();
      await until(() => status()?.["outcome"] === "retry-limit");
      expect(again).toEqual([]);
      expect(steps()).toEqual([]);
    });
  });
});
