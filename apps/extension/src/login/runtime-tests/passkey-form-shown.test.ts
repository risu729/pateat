import { beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { parseLoginRecipe, type LoginRecipe, type LoginStep } from "@pateat/contracts";
import { createLoginBadge, memoryBadgeStorage } from "../badge";
import type { LoginReport } from "../runtime/report";
import type { Runtime } from "../runtime/state";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
/** The state of the worker the popup last asked. */
const asked = vi.hoisted(() => ({ rt: undefined as Runtime | undefined }));
vi.mock("../runtime/blocked-window", async (original) => {
  const { windowMayBeBlocked } = await original<typeof import("../runtime/blocked-window")>();
  return {
    windowMayBeBlocked: (rt: Runtime, tabId: number) => {
      asked.rt = rt;
      return windowMayBeBlocked(rt, tabId);
    },
  };
});
const { PASSKEY_REFUSED_MS } = await import("../runtime/constants");
const { LOGIN, OTHER, openedTabFixture } = await import("./opened-tab-fixture");
const { origin, target, recipe, until, login, worker, first, settled, open, board } =
  openedTabFixture(fake);

const popup = {
  id: "synthetic-extension",
  url: "chrome-extension://synthetic-extension/popup.html",
} as never;
const form = { password: true, code: false, captcha: false, invalid: false, alert: false };
const { steps, ...rest } = recipe;
const keyed = parseLoginRecipe({
  ...rest,
  slots: ["username", "password"],
  steps: [
    {
      kind: "fill",
      path: "/signin",
      fields: [
        { slot: "username", target: target("username") },
        { slot: "password", target: target("password") },
      ],
    },
    steps![1],
  ],
  passkey: { path: "/signin", target: target("key") },
});
/** The site gets this long to take the passkey, and a button that still shows holds the login. */
const TAKEN_MS = 15_000;
const HELD_MS = 120_000;

// A site that opens its signed-in screen in a window Chrome blocked leaves the form of the
// document the passkey went to (ADR 0029 amendment of 2026-12-26, #2210).
describe("a sign-in form still shown after Pateat's passkey answer", () => {
  let answeredAt = 0;
  beforeEach(() => {
    fake.state.signs = form;
    fake.state.present = new Set(["username", "password", "login", "key"]);
    fake.state.gone = new Set();
    fake.state.modal = false;
  });

  function start(served: LoginRecipe = keyed) {
    const badge = createLoginBadge({
      setBadge: async () => undefined,
      storage: memoryBadgeStorage(),
    });
    const report = vi.fn((entry: LoginReport) => badge.observe(entry));
    const w = worker(
      { passkeys: async () => ({ passkey: true, discoverable: true }), badge, report },
      served,
    );
    const status = async () => {
      const answer = await settled(
        w.h.login.handle({ version: 1, type: "login.status.get", tabId: LOGIN }, popup),
      );
      return (answer as { login?: Record<string, unknown> }).login;
    };
    return { ...w, status, hinted: async () => (await status())?.["passkeyFormShown"] === true };
  }
  type Started = ReturnType<typeof start>;

  /** Pateat's passkey goes back to the page's document. */
  function returnPasskey(w: Started, { documentId = "form", prompts = true } = {}) {
    w.h.login.passkeyAsked(LOGIN, origin, prompts);
    if (prompts) w.h.login.passkeyRequested(LOGIN, origin);
    vi.setSystemTime(Date.now() + 1);
    answeredAt = Date.now();
    w.h.login.passkeyAnswered(LOGIN, origin, "login.example", undefined, {
      incognito: false,
      documentId,
    });
  }
  /** Presses the page's passkey button, with `answer` sending the passkey to the page. */
  async function pressed(w: Started, answer: () => void = () => returnPasskey(w)) {
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as { step: LoginStep };
      expect(step).toMatchObject({ kind: "click", target: { value: "key" } });
      answeredAt = Date.now();
      answer();
    };
    expect(await first(w)).toEqual({ ok: true });
    await until(() => expect(login()).toMatchObject({ route: "passkey", submissions: 1 }));
  }
  /** Lets the time run until `ms` after the answer. */
  const at = (ms: number) => vi.advanceTimersByTimeAsync(answeredAt + ms - Date.now());
  const asksPage = () => fake.state.messages.filter(({ type }) => type === "login.state").length;
  /** The login once the page took its button away and the result settled as unknown. */
  async function unknown() {
    fake.state.present = new Set(["username", "password", "login"]);
    await until(() => expect(login()).toMatchObject({ outcome: "unknown-submit", settled: true }));
  }

  it("tells the popup once the site had its time, also once the hold ended for it", async () => {
    const w = start();
    await pressed(w);
    await at(TAKEN_MS - 100);
    const before = asksPage();
    expect(await w.status()).toEqual({ state: "awaiting-result" });
    // The page is not read before, and the popup reads it only when a window may be blocked.
    expect(asksPage()).toBe(before);
    await at(TAKEN_MS + 1_000);
    expect(login()).toMatchObject({ state: "watching", outcome: "challenge", route: "passkey" });
    const ended = { state: "watching", outcome: "challenge", passkeyFormShown: true };
    expect(await w.status()).toEqual(ended);
    await at(HELD_MS + 1_000);
    expect(await w.status()).toEqual(ended);
  });

  it("tells it during the hold too, of a button that cannot be pressed again yet", async () => {
    const w = start();
    fake.state.disabled = new Set(["key"]);
    onTestFinished(() => void (fake.state.disabled = new Set()));
    await pressed(w);
    await at(TAKEN_MS + 1_000);
    expect(await w.status()).toEqual({ state: "awaiting-result", passkeyFormShown: true });
    const before = asksPage();
    await at(HELD_MS - 1_000);
    // Nobody asked, so the page was not read.
    expect(asksPage()).toBe(before);
    expect(login()).toMatchObject({ state: "awaiting-result" });
    await at(HELD_MS + 1_000);
    expect(login()).toMatchObject({ state: "watching", outcome: "challenge", route: "passkey" });
  });

  it.each([
    ["alone", form],
    ["beside an error text of the site", { ...form, alert: true }],
    ["with an input marked invalid", { ...form, invalid: true }],
  ])("tells it of the form %s once the result settled as unknown", async (_label, signs) => {
    const w = start();
    await pressed(w);
    fake.state.signs = signs;
    await unknown();
    expect(await w.hinted()).toBe(false);
    await at(TAKEN_MS);
    const shown = await w.status();
    expect(shown).toMatchObject({ outcome: "unknown-submit", passkeyFormShown: true });
    // The password was not sent, so its line says nothing here.
    expect(shown).not.toHaveProperty("formShown");
  });

  it.each<[string, () => void]>([
    ["signed in in place", () => (fake.state.present = new Set(["authenticated"]))],
    ["shows a signed-in marker beside it", () => fake.state.present?.add("authenticated")],
    ["asks for a code", () => (fake.state.signs = { ...form, code: true })],
    ["shows a CAPTCHA", () => (fake.state.signs = { ...form, captcha: true })],
    ["shows its passkey button alone", () => (fake.state.present = new Set(["key"]))],
    ["opens a dialog over the form", () => (fake.state.modal = true)],
    ["is gone", () => fake.state.gone.add("form")],
  ])("follows the page: nothing once it %s, during the hold and after", async (_label, show) => {
    for (const ms of [TAKEN_MS, HELD_MS + 1_000]) {
      const present = new Set(fake.state.present);
      const w = start();
      /* eslint-disable no-await-in-loop */
      await pressed(w);
      await at(ms);
      expect(await w.hinted()).toBe(true);
      show();
      expect(await w.hinted()).toBe(false);
      /* eslint-enable no-await-in-loop */
      // The next round's worker starts with a new page.
      for (const listener of fake.state.removed.splice(0)) listener(LOGIN);
      Object.assign(fake.state, { present, signs: form, modal: false, gone: new Set() });
      Object.assign(fake.state, { storage: {}, session: {} });
    }
  });

  it("says nothing once the page asks for another passkey", async () => {
    const w = start();
    await pressed(w);
    await at(TAKEN_MS);
    expect(await w.hinted()).toBe(true);
    w.h.login.passkeyRequested(LOGIN, origin);
    expect(await w.hinted()).toBe(false);
  });

  it("answers without it when the page does not answer in time", async () => {
    const w = start();
    await pressed(w);
    await at(HELD_MS + 1_000);
    const { sendMessage } = fake.browser.tabs;
    const asks: ((gone: Error) => void)[] = [];
    fake.browser.tabs.sendMessage = (tabId, message, options) =>
      message["type"] === "login.state"
        ? new Promise<never>((_resolve, reject) => asks.push(reject))
        : sendMessage(tabId, message, options);
    const from = Date.now();
    expect(await w.status()).toEqual({ state: "watching", outcome: "challenge" });
    expect(Date.now() - from).toBeLessThanOrEqual(1_000);
    // The popup's next questions wait for the same reading.
    expect(await w.hinted()).toBe(false);
    expect(asks).toHaveLength(1);
    asks[0]!(new Error("The document went away"));
    fake.browser.tabs.sendMessage = sendMessage;
    expect(await w.hinted()).toBe(true);
  });

  it("does not take the login's own input for a code input", async () => {
    const w = start();
    await pressed(w);
    await at(TAKEN_MS);
    fake.state.signs = { ...form, code: true };
    const { sendMessage } = fake.browser.tabs;
    fake.browser.tabs.sendMessage = async (tabId, message, options) => {
      const answer = await sendMessage(tabId, message, options);
      return message["type"] === "login.state" && message["own"]
        ? { ...(answer as object), ownCode: true }
        : answer;
    };
    expect(await w.hinted()).toBe(true);
    fake.browser.tabs.sendMessage = sendMessage;
  });

  it("neither ends the watched login nor reads the vault when the settings cannot be read", async () => {
    const w = start();
    await pressed(w);
    await at(HELD_MS + 1_000);
    const record = login();
    const fields = w.h.fields.mock.calls.length;
    w.h.store.handle.mockRejectedValue(new Error("synthetic settings failure"));
    expect(await w.hinted()).toBe(true);
    expect(login()).toEqual(record);
    expect(w.h.fields).toHaveBeenCalledTimes(fields);
  });

  /** The page asked for the passkey, and Pateat's did not go back. */
  const unanswered = (w: Started) => w.h.login.passkeyAsked(LOGIN, origin, true);

  it.each<[string, (w: Started) => void]>([
    ["no passkey of Pateat's went back", unanswered],
    ["it went to another document", (w) => returnPasskey(w, { documentId: "before" })],
  ])("says nothing when %s", async (_label, answer) => {
    const w = start();
    await pressed(w, () => answer(w));
    await at(HELD_MS + 1_000);
    expect(await w.status()).toEqual({ state: "watching", outcome: "challenge" });
  });

  it("says nothing of an answer from before the login's step", async () => {
    const w = start();
    returnPasskey(w);
    await vi.advanceTimersByTimeAsync(PASSKEY_REFUSED_MS);
    await pressed(w, () => unanswered(w));
    await at(TAKEN_MS);
    expect(await w.status()).toEqual({ state: "awaiting-result" });
  });

  it("says nothing of a login on the password route", async () => {
    const { passkey: _none, ...password } = keyed;
    const w = start(parseLoginRecipe(password));
    fake.state.present = new Set(["username", "password", "login"]);
    expect(await first(w)).toEqual({ ok: true });
    await until(() => expect(login()).toMatchObject({ route: "password", submissions: 1 }));
    // The page's own request for its autofill (ADR 0034), which is no prompt.
    returnPasskey(w, { prompts: false });
    await at(TAKEN_MS);
    expect(await w.status()).toMatchObject({ outcome: "unknown-submit" });
    expect(await w.hinted()).toBe(false);
  });

  it("says it beside the failure shown after an answer to the page's own request", async () => {
    // Without a passkey button the page asks by itself (ADR 0034).
    const w = start(recipe);
    const request = w.h.login.conditionalRequest({
      tabId: LOGIN,
      origin,
      documentId: "form",
      signal: new AbortController().signal,
    });
    expect(await first(w)).toEqual({ ok: true });
    const decision = await settled(request);
    if (decision.kind !== "answer") throw new Error("Not answered");
    returnPasskey(w);
    decision.answered(true);
    await unknown();
    await at(TAKEN_MS);
    expect(await w.status()).toMatchObject({
      outcome: "unknown-submit",
      cause: "failure-shown",
      passkeyFormShown: true,
    });
  });

  describe("and a tab the page opened", () => {
    const elsewhere = { path: "/board", origin: "https://board.example" };

    it.each([
      ["during the hold", TAKEN_MS],
      ["after it", HELD_MS + 1_000],
    ])("says nothing once one is seen %s", async (_label, ms) => {
      const w = start();
      await pressed(w);
      await at(ms);
      // Another tab of the person's is none.
      await open(w, elsewhere, { tabId: OTHER, opener: null });
      expect(await w.hinted()).toBe(true);
      await open(w, elsewhere);
      expect(await w.hinted()).toBe(false);
    });

    it("says nothing once a window that was open before shows a new page", async () => {
      const w = start();
      await open(w, elsewhere, { documentId: "before" });
      await open(w, elsewhere, { documentId: "shown" });
      await pressed(w);
      // The person goes back there, which opens nothing.
      await open(w, elsewhere, { documentId: "before" });
      await at(TAKEN_MS);
      expect(await w.hinted()).toBe(true);
      await open(w, elsewhere, { documentId: "after" });
      expect(await w.hinted()).toBe(false);
    });

    it.each([
      ["a tab", () => fake.emitCreated({ id: 9, openerTabId: LOGIN })],
      ["a popup window", () => fake.browser.windows.onCreated.emit({ type: "popup" })],
    ])("says nothing once %s opened whose page is not seen", async (_label, opens) => {
      const w = start();
      await pressed(w);
      await at(TAKEN_MS);
      expect(await w.hinted()).toBe(true);
      opens();
      expect(await w.hinted()).toBe(false);
    });

    it("says nothing when one opens while the page is read", async () => {
      const w = start();
      await pressed(w);
      await at(TAKEN_MS);
      const { sendMessage } = fake.browser.tabs;
      fake.browser.tabs.sendMessage = (tabId, message, options) => {
        if (message["type"] === "login.state") fake.emitCreated({ id: 9, openerTabId: LOGIN });
        return sendMessage(tabId, message, options);
      };
      expect(await w.hinted()).toBe(false);
    });

    it("goes with a login that tab completes", async () => {
      const w = start();
      await pressed(w);
      await at(TAKEN_MS);
      await open(w, board);
      expect(await w.status()).toEqual({ state: "authenticated", outcome: "authenticated" });
    });
  });

  it.each<[string, (rt: Runtime) => void]>([
    [
      "that ended",
      (rt) => Object.assign(rt.attempts.get(LOGIN)!.metadata, { state: "blocked" as const }),
    ],
    [
      "whose own step has not run yet",
      (rt) => Object.assign(rt.effects.get(LOGIN)!, { attemptId: "the login before it" }),
    ],
  ])("says nothing of a login %s", async (_label, change) => {
    const w = start();
    await pressed(w);
    await at(TAKEN_MS);
    expect(await w.hinted()).toBe(true);
    change(asked.rt!);
    expect(await w.hinted()).toBe(false);
  });

  it("says nothing on a later page of the login, though it shows the form too", async () => {
    const w = start();
    await pressed(w);
    await at(HELD_MS + 1_000);
    expect(await w.hinted()).toBe(true);
    await first(w, false, "later");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(login()).toMatchObject({ outcome: "challenge" });
    expect(await w.hinted()).toBe(false);
  });
});
