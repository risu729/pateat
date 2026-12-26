import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  parseLoginRecipe,
  type LoginOperation,
  type LoginRecipe,
  type LoginStep,
} from "@pateat/contracts";
import { SITE_MOVE_MS, SITE_WAIT_MS } from "../runtime/constants";
import type { Runtime } from "../runtime/state";
import type { Execution } from "../runtime/types";
import { HELD_CLICK_WAIT_MS } from "../wire";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
/** The state of the worker the popup last asked. */
const asked = vi.hoisted(() => ({ rt: undefined as Runtime | undefined }));
vi.mock("../runtime/blocked-window", () => ({
  windowMayBeBlocked: async (rt: Runtime) => {
    asked.rt = rt;
    return false;
  },
}));
vi.stubEnv("MODE", "production");
const { LOGIN, CHILD, OTHER, openedTabFixture } = await import("./opened-tab-fixture");
const {
  allowWindows,
  createLoginWindows,
  reviewWindows,
  windowsAnswered,
  windowsOver,
  withdrawWindowsPermission,
} = await import("../runtime/login-windows");
const { createWindowSettings } = await import("./window-settings-fake");
const {
  origin,
  target,
  recipe,
  liveAccountPolicy,
  until,
  settled,
  login,
  worker,
  first,
  pressed,
  open,
  board,
  restart,
} = openedTabFixture(fake);
const chrome = createWindowSettings(fake);

const popup = {
  id: "synthetic-extension",
  url: "chrome-extension://synthetic-extension/popup.html",
} as never;
const allow = `allow ${origin}`;
const { steps, ...rest } = recipe;
const keyed = parseLoginRecipe({
  ...rest,
  steps,
  passkey: { path: "/signin", target: target("key") },
});

// The site's windows during Pateat's press (ADR 0009 amendment of 2026-12-26, #2210).
describe("the windows a login may open", () => {
  beforeEach(() => {
    chrome.reset();
    fake.state.gone.clear();
    fake.browser.windows.onCreated.clear();
    fake.browser.tabs.onCreated.clear();
    fake.state.present = new Set(["password", "login", "key"]);
    fake.state.executeReply = undefined;
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as { step: LoginStep };
      chrome.state.calls.push(
        step.kind === "click" ? `press ${step.target.value}` : `${step.kind} step`,
      );
    };
  });

  /** What the worker asked for once it had cleared a stopped one's rules. */
  const calls = () => chrome.state.calls.slice(2);
  const logged = (w: Pick<ReturnType<typeof worker>, "report">) =>
    w.report.mock.calls
      .map(([entry]) => entry)
      .filter((entry) => entry.type === "windows")
      .map(({ outcome, reason }) => (reason ? `${outcome} ${reason}` : outcome));
  /** Leaves the site out in the settings. */
  const exclude = ({ h }: Pick<ReturnType<typeof worker>, "h">) =>
    (h.settings.settings.excludedSites = [{ hostname: "login.example", includeSubdomains: false }]);
  const quiet = () => vi.advanceTimersByTimeAsync(0);
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  /** A tab and a popup window that opened, of the login's tab and of others. */
  function opens() {
    fake.emitCreated({ id: CHILD, openerTabId: LOGIN });
    fake.emitCreated({ id: OTHER });
    fake.browser.windows.onCreated.emit({ type: "popup" });
  }
  async function waiting(served?: LoginRecipe, overrides: Parameters<typeof worker>[0] = {}) {
    const w = worker(overrides, served);
    await pressed(w);
    expect(chrome.allowed()).toEqual([origin]);
    return w;
  }

  it("are allowed just before the press that submits, and for no other step", async () => {
    const w = await waiting();
    expect(chrome.state.calls).toEqual([
      "clear",
      "clear incognito",
      "fill step",
      allow,
      "press login",
    ]);
    expect(logged(w)).toEqual(["allowed"]);
    expect(w.report.mock.calls.map(([entry]) => entry)).toContainEqual({
      type: "windows",
      tabId: LOGIN,
      origin,
      outcome: "allowed",
    });
  });

  describe("while the press asks for a passkey", () => {
    /** The login pressed the passkey button and its page asked; `finish` is the bridge's end. */
    async function asking() {
      const working = { on: true };
      const w = worker(
        {
          passkeys: async () => ({ passkey: true, discoverable: true }),
          passkeyActive: () => working.on,
        },
        keyed,
      );
      expect(await first(w)).toEqual({ ok: true });
      await until(() => expect(login()).toMatchObject({ route: "passkey", submissions: 1 }));
      expect(calls()).toEqual([allow, "press key"]);
      w.h.login.passkeyAsked(LOGIN, origin, true);
      w.h.login.passkeyRequested(LOGIN, origin);
      const finish = (answered: boolean) => {
        if (answered)
          w.h.login.passkeyAnswered(LOGIN, origin, "login.example", undefined, {
            incognito: false,
            documentId: "form",
          });
        working.on = false;
        w.h.login.windowsDue();
        return quiet();
      };
      return { ...w, finish };
    }

    it.each([
      ["a lookup of 6 seconds", 6000],
      ["a person who takes longer than the time after a press", SITE_MOVE_MS + 20_000],
    ])("stay for the site's check after %s", async (_what, lookup) => {
      const w = await asking();
      await pass(lookup);
      expect(chrome.allowed()).toEqual([origin]);
      await w.finish(true);
      opens();
      await pass(SITE_MOVE_MS - 100);
      expect(chrome.allowed()).toEqual([origin]);
      expect(logged(w)).toEqual(["allowed"]);
      await pass(200);
      expect(chrome.allowed()).toEqual([]);
      expect(logged(w)).toEqual(["allowed", "restored timed-out"]);
    });

    it("go once Pateat handed a late request on without an answer", async () => {
      const w = await asking();
      await pass(SITE_MOVE_MS + 5000);
      expect(chrome.allowed()).toEqual([origin]);
      await w.finish(false);
      expect(chrome.allowed()).toEqual([]);
    });

    it("go at the latest bound although the request is still open", async () => {
      await asking();
      await pass(SITE_WAIT_MS - 1000);
      expect(chrome.allowed()).toEqual([origin]);
      await pass(1000);
      expect(chrome.allowed()).toEqual([]);
    });

    it("stay after an answer that came as the login's hold of the button ended", async () => {
      const w = await asking();
      await pass(HELD_CLICK_WAIT_MS + 1000);
      await w.finish(true);
      await pass(20_000);
      expect(chrome.allowed()).toEqual([origin]);
    });

    it("do not stay for a site that asks again and again", async () => {
      const w = await asking();
      for (let spent = 0; spent < HELD_CLICK_WAIT_MS + SITE_MOVE_MS; spent += 10_000) {
        w.h.login.passkeyAnswered(LOGIN, origin, "login.example");
        // eslint-disable-next-line no-await-in-loop
        await pass(10_000);
      }
      expect(chrome.allowed()).toEqual([]);
    });
  });

  it("wait for Chrome's answer before the press", async () => {
    let answer = () => {};
    chrome.state.during = (call) =>
      call === allow ? new Promise<void>((resolve) => (answer = resolve)) : undefined;
    const w = worker();
    const announced = first(w);
    await until(() => expect(chrome.state.calls).toContain(allow));
    await vi.advanceTimersByTimeAsync(500);
    expect(chrome.state.calls).not.toContain("press login");
    answer();
    await announced;
    await until(() => expect(chrome.state.calls.at(-1)).toBe("press login"));
  });

  it("stay for a slow site whose login settled, and for its second window", async () => {
    const w = await waiting();
    await until(() => expect(login()).toMatchObject({ settled: true }));
    await pass(1500);
    opens();
    await pass(100);
    expect(chrome.allowed()).toEqual([origin]);
    opens();
    await pass(SITE_MOVE_MS - 6000);
    expect(login()).toMatchObject({ settled: true });
    expect(chrome.allowed()).toEqual([origin]);
    expect(logged(w)).toEqual(["allowed"]);
  });

  it("wait their time from the press when the page waited for its button", async () => {
    const { onExecute } = fake.state;
    fake.state.onExecute = async (message, tabId) => {
      await new Promise((resolve) => setTimeout(resolve, 9000));
      return onExecute?.(message, tabId);
    };
    await waiting();
    await until(() => expect(login()).toMatchObject({ state: "awaiting-result" }));
    await pass(SITE_MOVE_MS - 100);
    expect(chrome.allowed()).toEqual([origin]);
    await pass(200);
    expect(chrome.allowed()).toEqual([]);
  });

  describe("are taken back", () => {
    it.each<[string, string, (w: ReturnType<typeof worker>) => unknown]>([
      [
        "when the login ended in the tab it opened",
        "login-ended",
        (w) => open(w, board, { opener: LOGIN }),
      ],
      [
        "when the page left its document",
        "page-left",
        (w) => {
          fake.state.present = new Set(["authenticated"]);
          return first(w, false, "next");
        },
      ],
      [
        "when the tab shows another site",
        "page-left",
        (w) =>
          open(w, { path: "/", origin: "https://other.example" }, { tabId: LOGIN, opener: null }),
      ],
      [
        "when the tab closed",
        "tab-closed",
        () => {
          for (const listener of fake.state.removed) listener(LOGIN);
        },
      ],
      [
        "when the browser replaced the tab",
        "page-left",
        () => {
          for (const listener of fake.state.replaced) listener(OTHER, LOGIN);
        },
      ],
      [
        "when the person turned Pateat off for the site",
        "login-ended",
        async (w) => {
          exclude(w);
          w.h.login.settingsChanged("saved");
          await vi.advanceTimersByTimeAsync(1000);
        },
      ],
      ["when nothing ended the login in time", "timed-out", () => pass(SITE_MOVE_MS)],
      [
        "when the settings gave the permission back",
        "permission-removed",
        async (w) => expect(await settled(w.h.login.withdrawWindows())).toBe(true),
      ],
    ])("%s", async (_when, reason, end) => {
      const w = await waiting();
      await end(w);
      await quiet();
      expect(chrome.allowed()).toEqual([]);
      expect(calls().slice(3)).toContain("clear");
      expect(logged(w)).toEqual(["allowed", `restored ${reason}`]);
    });

    it("at once when the press is left to the person under a CAPTCHA", async () => {
      fake.state.onExecute = async (message) => {
        const { step } = message["operation"] as { step: LoginStep };
        fake.state.executeReply =
          step.kind === "click" ? { ok: false, reason: "captcha" } : undefined;
      };
      const w = worker();
      await pressed(w);
      await until(() => expect(login()).toMatchObject({ state: "awaiting-result" }));
      expect(chrome.allowed()).toEqual([]);
      expect(logged(w)).toEqual(["allowed", "restored left-to-person"]);
    });

    it("when the page answered that nothing was pressed", async () => {
      fake.state.onExecute = async (message) => {
        const { step } = message["operation"] as { step: LoginStep };
        fake.state.executeReply =
          step.kind === "click" ? { ok: false, reason: "structural-mismatch" } : undefined;
      };
      const w = worker();
      await first(w);
      await until(() => expect(logged(w).slice(0, 2)).toEqual(["allowed", "restored not-pressed"]));
      await pass(5000);
      expect(chrome.allowed()).toEqual([]);
    });

    it("when the page went away before the press reached it", async () => {
      const w = worker();
      fake.state.onExecute = async (message) => {
        const { step } = message["operation"] as { step: LoginStep };
        if (step.kind !== "click") return;
        expect(chrome.allowed()).toEqual([origin]);
        fake.state.gone.add("form");
        throw new Error("Could not establish connection. Receiving end does not exist.");
      };
      await first(w);
      await until(() => expect(logged(w)).toEqual(["allowed", "restored page-left"]));
      expect(chrome.allowed()).toEqual([]);
    });

    it("as soon as the next page announces itself, however long its admission takes", async () => {
      const w = await waiting();
      w.h.recipes.recipe.mockImplementation(() => new Promise(() => {}));
      void w.h.hello({ documentId: "next", tab: { id: LOGIN, incognito: false } }, false);
      await quiet();
      expect(chrome.allowed()).toEqual([]);
      expect(logged(w)).toEqual(["allowed", "restored page-left"]);
    });

    /** Runs `stop` once Chrome allowed them, just before the last checks. */
    async function stopped(stop: (w: ReturnType<typeof worker>) => void, reason: string) {
      const w = worker();
      chrome.state.during = (call) => {
        if (call === allow) stop(w);
      };
      await settled(
        w.h.login.handle({ version: 1, type: "login.status.get", tabId: LOGIN }, popup),
      );
      void first(w);
      await until(() => expect(logged(w)).toEqual(["allowed", `restored ${reason}`]));
      expect(chrome.state.calls).not.toContain("press login");
      expect(chrome.allowed()).toEqual([]);
    }

    it("when the last check ended the login before the press", () =>
      stopped(({ h }) => {
        // Newer settings that no longer plan the login's account (ADR 0027).
        h.settings.revision += 1;
        h.settings.settings.accountPolicies = [liveAccountPolicy({ enabled: false })];
      }, "login-ended"));

    it("when the person's own login of the site took its place before the press", () =>
      stopped(() => {
        const rt = asked.rt!;
        const run = rt.attempts.get(LOGIN)!;
        const document = { ...run.live.document, tabId: OTHER };
        const metadata = { ...run.metadata, id: "the person's own", document };
        rt.picked.set(OTHER, { manual: true, attemptId: metadata.id } as never);
        rt.attempts.set(OTHER, { ...run, metadata, live: { ...run.live, document } });
      }, "not-pressed"));
  });

  it("are cleared by the alarm when the worker stopped", async () => {
    const alarm = vi.fn((when: number | undefined) => {
      chrome.state.calls.push(when === undefined ? "no alarm" : "alarm");
    });
    const w = await waiting(undefined, { windowsEnd: alarm });
    // Set before the rule, for the shortest delay Chrome keeps.
    expect(calls().slice(1, 3)).toEqual(["alarm", allow]);
    const at = alarm.mock.lastCall![0]!;
    expect(at - Date.now()).toBeGreaterThan(SITE_MOVE_MS - 1000);
    expect(at - Date.now()).toBeLessThanOrEqual(SITE_MOVE_MS);
    expect(logged(w)).toEqual(["allowed"]);
    restart();
    await pass(at - Date.now());
    expect(chrome.allowed()).toEqual([origin]);
    // The alarm starts a worker, whose start alone clears them.
    const again = worker({ windowsEnd: alarm });
    again.h.login.windowsDue();
    await quiet();
    expect(chrome.allowed()).toEqual([]);
  });

  it("clear the alarm once their rule is gone, and are not allowed without one", async () => {
    const alarm = vi.fn(async (when: number | undefined) => {
      chrome.state.calls.push(when === undefined ? "no alarm" : "alarm");
    });
    const w = await waiting(undefined, { windowsEnd: alarm });
    await open(w, board, { opener: LOGIN });
    expect(calls().slice(-2)).toEqual(["clear", "no alarm"]);
    chrome.reset();
    restart();
    fake.state.storage = {};
    fake.state.session = {};
    const refused = worker({ windowsEnd: async () => Promise.reject(new Error("refused")) });
    await pressed(refused);
    expect(logged(refused)).toEqual(["failed allow"]);
    expect(chrome.state.calls).not.toContain(allow);
  });

  it("are cleared when a worker starts, and not allowed again for a login that waits", async () => {
    await waiting();
    restart();
    chrome.leave(origin, "incognito_session_only");
    expect(login()).toMatchObject({ submissions: 1 });
    const again = worker();
    await first(again, false);
    expect(chrome.allowed()).toEqual([]);
    expect(chrome.allowed("incognito_session_only")).toEqual([]);
    expect(logged(again)).toEqual([]);
  });

  describe("in a private window", () => {
    it("are allowed there only", async () => {
      const w = worker();
      fake.state.incognito.add(LOGIN);
      const sender = { documentId: "form", tab: { id: LOGIN, incognito: true } };
      expect(await settled(w.h.hello(sender))).toEqual({ ok: true });
      await until(() => expect(calls()).toContain("press login"));
      expect(calls().slice(1, 3)).toEqual([`${allow} incognito`, "press login"]);
      expect(chrome.allowed()).toEqual([]);
      expect(chrome.allowed("incognito_session_only")).toEqual([origin]);
      await pass(SITE_MOVE_MS);
      expect(chrome.allowed("incognito_session_only")).toEqual([]);
    });
  });

  describe("do not change what the login does", () => {
    it.each<[string, string[], () => void]>([
      ["without the permission", [], () => (chrome.state.permitted = false)],
      ["in a build that never asks for it", [], () => chrome.reset(false)],
      [
        "when Chrome refuses to allow them",
        ["failed allow"],
        () => (chrome.state.fails = (call) => call === allow),
      ],
      [
        "when Chrome refuses to clear them",
        ["failed allow"],
        () => (chrome.state.fails = (call) => call === "clear"),
      ],
      [
        "when the person allowed the site's pop-ups",
        ["kept site-allowed"],
        () => (chrome.state.person[origin] = "allow"),
      ],
      [
        "when the person blocked this site's pop-ups only",
        ["kept site-blocked"],
        () => {
          chrome.state.everywhere = "allow";
          chrome.state.person[origin] = "block";
        },
      ],
    ])("%s", async (_when, log, set) => {
      set();
      const w = worker();
      await pressed(w);
      expect(chrome.state.calls.at(-1)).toBe("press login");
      expect(chrome.allowed()).toEqual([]);
      expect(logged(w)).toEqual(log);
      await open(w, board);
      expect(login()).toMatchObject({ state: "authenticated", openedTab: true });
      expect(logged(w)).toEqual(log);
    });
  });

  describe("when the settings give the permission back", () => {
    it("clears the rules before the permission goes, which Chrome would keep", async () => {
      const w = await waiting();
      expect(await settled(w.h.login.withdrawWindows())).toBe(true);
      expect(calls().slice(-3)).toEqual(["clear", "clear incognito", "remove"]);
      expect(chrome.allowed()).toEqual([]);
      expect(login()).toMatchObject({ submissions: 1 });
    });

    it("keeps the permission while Chrome cannot clear the rules", async () => {
      const w = await waiting();
      chrome.state.fails = (call) => call.startsWith("clear");
      expect(await settled(w.h.login.withdrawWindows())).toBe(false);
      expect(chrome.state.permitted).toBe(true);
      expect(calls()).not.toContain("remove");
    });

    it("takes a permission that is gone already as given back", async () => {
      const { h } = worker();
      chrome.state.permitted = false;
      expect(await settled(h.login.withdrawWindows())).toBe(true);
      expect(calls()).not.toContain("remove");
    });
  });
});

// One login of a site runs at a time unless the person starts another, so these name the
// presses themselves.
describe("the windows of logins at the same time", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    chrome.reset();
  });
  afterEach(() => vi.useRealTimers());

  const elsewhere = "https://other.example";
  const third = "https://third.example";
  function runtime() {
    const logs: string[] = [];
    const alarms: (number | undefined)[] = [];
    const rt = {
      loginWindows: createLoginWindows(),
      attempts: new Map(),
      documents: new Map(),
      persisted: new Map(),
      passkeyAnswers: new Map(),
      passkeyRequests: new Map(),
      options: {
        windowsEnd: (when: number | undefined) => void alarms.push(when),
        report: ({ tabId, outcome, reason }: { tabId: number; outcome: string; reason?: string }) =>
          logs.push([tabId, outcome, reason].filter(Boolean).join(" ")),
      },
    } as unknown as Runtime;
    /** A press in tab `tabId` of `at`, with what the runtime keeps of its login. */
    function press(
      tabId: number,
      at = origin,
      more: {
        frameId?: number;
        incognito?: true;
        route?: string;
        step?: object;
        name?: string;
      } = {},
    ) {
      const {
        frameId = 0,
        route = "password",
        step = recipe.steps![1],
        name = String(tabId),
        ...live
      } = more;
      const document = { tabId, origin: at, documentId: `page ${tabId}`, frameId };
      const metadata = {
        id: `login ${name}`,
        operationId: `press ${name}`,
        state: "submit-intent",
        route,
        handlers: [],
      };
      const run = { live: { document, ...live }, metadata, recipe } as unknown as Execution;
      rt.attempts.set(tabId, run);
      rt.persisted.set(`${tabId} ${at}`, metadata as never);
      rt.documents.set(`${tabId}:0`, run.live);
      return allowWindows(rt, run, {
        operationId: metadata.operationId,
        step,
        stepIndex: 1,
      } as unknown as LoginOperation);
    }
    const done = (tabId: number, name = String(tabId)) =>
      windowsOver(rt, tabId, `press ${name}`, "page-left");
    const idle = () => rt.loginWindows.queue;
    return { rt, logs, alarms, press, done, idle };
  }

  it("keep one site's rule until its last press is over", async () => {
    const { logs, press, done, idle } = runtime();
    await Promise.all([press(1), press(2)]);
    expect(chrome.state.calls).toEqual(["clear", allow]);
    done(1);
    await idle();
    expect(chrome.allowed()).toEqual([origin]);
    done(2);
    // A second sign of the same end changes nothing.
    done(2);
    await idle();
    expect(chrome.allowed()).toEqual([]);
    expect(chrome.state.calls).toEqual(["clear", allow, "clear"]);
    expect(logs).toEqual(["1 allowed", "2 allowed", "1 kept other-login", "2 restored page-left"]);
  });

  it("allow the other sites again when one site's rule goes", async () => {
    const { press, done, idle } = runtime();
    await press(1);
    await press(2, elsewhere);
    await press(3, third);
    done(1);
    await idle();
    expect(chrome.allowed()).toEqual([elsewhere, third]);
    expect(chrome.state.calls.slice(-3)).toEqual(["clear", `allow ${elsewhere}`, `allow ${third}`]);
    done(2);
    done(3);
    await idle();
    expect(chrome.allowed()).toEqual([]);
  });

  it("never allow a site whose press was over before Chrome was asked", async () => {
    const { press, done, idle } = runtime();
    const answered = press(1);
    done(1);
    await answered;
    await idle();
    expect(chrome.state.calls).not.toContain(allow);
    expect(chrome.allowed()).toEqual([]);
  });

  it("take a rule back that Chrome set after the press was over", async () => {
    const { press, done, idle } = runtime();
    chrome.state.during = (call) => (call === allow ? done(1) : undefined);
    await press(1);
    await idle();
    expect(chrome.state.calls).toEqual(["clear", allow, "clear"]);
    expect(chrome.allowed()).toEqual([]);
  });

  it("never allow a site whose press was over while the alarm was set", async () => {
    const { rt, alarms, press, done, idle } = runtime();
    rt.options.windowsEnd = (when) => {
      alarms.push(when);
      if (when !== undefined) done(1);
    };
    await press(1);
    await idle();
    expect(chrome.state.calls).not.toContain(allow);
    // The alarm goes with it, also without a record written meanwhile.
    expect(alarms.at(-1)).toBeUndefined();
  });

  it("take back what the press before allowed when Chrome refuses the next alarm", async () => {
    const { rt, press } = runtime();
    await press(1);
    await vi.advanceTimersByTimeAsync(1000);
    rt.options.windowsEnd = () => Promise.reject(new Error("synthetic refusal"));
    await press(1, origin, { name: "next" });
    expect(chrome.allowed()).toEqual([]);
  });

  it("wait for no passkey request that the page made before the press", async () => {
    const { rt, press, idle } = runtime();
    rt.passkeyRequests.set(`1 ${origin}`, Date.now());
    rt.options.passkeyActive = () => true;
    await vi.advanceTimersByTimeAsync(1000);
    await press(1);
    await vi.advanceTimersByTimeAsync(SITE_MOVE_MS);
    await idle();
    expect(chrome.allowed()).toEqual([]);
  });

  it("end when another login took the tab", async () => {
    const { rt, logs, press, idle } = runtime();
    await press(1);
    const run = rt.attempts.get(1)!;
    rt.attempts.set(1, { ...run, metadata: { ...run.metadata, id: "another" } });
    reviewWindows(rt);
    await idle();
    expect(chrome.allowed()).toEqual([]);
    expect(logs).toEqual(["1 allowed", "1 restored login-ended"]);
  });

  it("clear with the next press what Chrome refused to take back", async () => {
    const { logs, press, done, idle } = runtime();
    await press(1);
    chrome.state.fails = (call) => call === "clear";
    done(1);
    await idle();
    expect(chrome.allowed()).toEqual([origin]);
    chrome.state.fails = undefined;
    await press(2, elsewhere);
    expect(chrome.allowed()).toEqual([elsewhere]);
    expect(logs).toEqual(["1 allowed", "1 failed page-left", "2 allowed"]);
  });

  it("allow a site again whose rule may have gone in a failed take-back", async () => {
    const { press, done, idle } = runtime();
    await press(1);
    chrome.state.fails = (call) => call === "clear";
    done(1);
    await idle();
    chrome.state.fails = undefined;
    await press(1);
    expect(chrome.state.calls.slice(-2)).toEqual(["clear", allow]);
    expect(chrome.allowed()).toEqual([origin]);
  });

  it("stay for a newer login in the tab when an older run of it ends", async () => {
    const { rt, logs, press, done, idle } = runtime();
    await press(1, origin, { name: "older" });
    await press(1, origin, { name: "newer" });
    done(1, "older");
    windowsOver(rt, 1, undefined, "page-left");
    windowsAnswered(rt, 1, "press older", { ok: false, reason: "captcha" } as never);
    await idle();
    expect(chrome.allowed()).toEqual([origin]);
    done(1, "newer");
    await idle();
    expect(chrome.allowed()).toEqual([]);
    expect(logs).toEqual(["1 allowed", "1 allowed", "1 restored page-left"]);
  });

  it.each([
    ["the login waits to be tried again", { state: "retryable" }],
    ["the login is watched", { state: "watching" }],
    ["the login settled", { state: "reconciling", settled: true }],
    ["the login prepares its next step", { operationId: "next" }],
  ])("stay while %s", async (_when, changed) => {
    const { rt, press, idle } = runtime();
    await press(1);
    Object.assign(rt.attempts.get(1)!.metadata, changed);
    reviewWindows(rt);
    await idle();
    expect(chrome.allowed()).toEqual([origin]);
  });

  it.each([
    ["fill", []],
    ["click", []],
    ["wait", [origin]],
  ])("after a next step that is a %s", async (kind, left) => {
    const { logs, press, idle } = runtime();
    await press(1);
    await press(1, origin, { step: { kind, purpose: "advance", effect: "prepare" }, name: "next" });
    await idle();
    expect(chrome.allowed()).toEqual(left);
    expect(logs.slice(1)).toEqual(left.length ? [] : ["1 restored step-ended"]);
  });

  it("each end at their own time, with the alarm for the first", async () => {
    const { logs, alarms, press, idle } = runtime();
    const start = Date.now();
    await press(1);
    await vi.advanceTimersByTimeAsync(10_000);
    await press(2, elsewhere);
    expect(alarms).toEqual([start + SITE_MOVE_MS]);
    await vi.advanceTimersByTimeAsync(SITE_MOVE_MS - 10_000);
    await idle();
    expect(chrome.allowed()).toEqual([elsewhere]);
    expect(alarms.slice(1)).toEqual([start + 10_000 + SITE_MOVE_MS]);
    await vi.advanceTimersByTimeAsync(10_000);
    await idle();
    expect(chrome.allowed()).toEqual([]);
    expect(alarms.slice(2)).toEqual([undefined]);
    expect(logs.slice(2)).toEqual(["1 restored timed-out", "2 restored timed-out"]);
  });

  it("end when the clock is set back", async () => {
    const { rt, press, idle } = runtime();
    await press(1);
    vi.setSystemTime(Date.now() - 60_000);
    reviewWindows(rt);
    await idle();
    expect(chrome.allowed()).toEqual([]);
  });

  it("are allowed for a click that leads on only when it asks for a passkey", async () => {
    const { press } = runtime();
    const step = { ...recipe.steps![1], purpose: "advance" };
    await press(1, origin, { step });
    expect(chrome.state.calls).toEqual([]);
    await press(1, origin, { step, route: "passkey" });
    expect(chrome.allowed()).toEqual([origin]);
  });

  it("allow no window for a press in a frame", async () => {
    const { press } = runtime();
    await press(1, origin, { frameId: 4 });
    expect(chrome.state.calls).toEqual([]);
  });

  it("keep an ordinary window's rule and a private window's apart", async () => {
    const { press, done, idle } = runtime();
    // A private window inherits the ordinary rule, which its own login still outlives.
    await press(1);
    await press(2, origin, { incognito: true });
    expect(chrome.allowed("incognito_session_only")).toEqual([origin]);
    done(1);
    await idle();
    expect(chrome.allowed()).toEqual([]);
    expect(chrome.allowed("incognito_session_only")).toEqual([origin]);
    done(2);
    await idle();
    expect(chrome.allowed("incognito_session_only")).toEqual([]);
  });

  it("end together when the settings give the permission back", async () => {
    const { rt, logs, press, idle } = runtime();
    await press(1);
    await press(2, elsewhere);
    // One that Chrome has not answered yet sets no rule once the permission is gone.
    const late = press(3, third);
    expect(await withdrawWindowsPermission(rt)).toBe(true);
    await late;
    await idle();
    expect(chrome.allowed()).toEqual([]);
    expect(chrome.state.calls.at(-1)).toBe("remove");
    expect(logs).toContain("1 restored permission-removed");
    expect(logs).toContain("2 restored permission-removed");
  });
});
