import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  laterStartSteps,
  parseLoginRecipe,
  type LoginRecipe,
  type LoginStep,
  type SavedLoginBinding,
} from "@pateat/contracts";
import type { LoginReport } from "../runtime/report";
import { loginRecordOf } from "../../service/login-records";
import type { CustomField } from "./harness";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
// The policy check's recheck of the identifier's fills can be passed over, so that the
// check of each field before its value is read is seen on its own.
const bypass = vi.hoisted(() => ({ recheck: false, found: 0 }));
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.mock("../runtime/identifier-first", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../runtime/identifier-first")>();
  return {
    ...actual,
    identifierFirstReadsSecret: (...args: Parameters<typeof actual.identifierFirstReadsSecret>) => {
      if (bypass.recheck) return false;
      const found = actual.identifierFirstReadsSecret(...args);
      if (found) bypass.found += 1;
      return found;
    },
  };
});
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, connectionId, itemId, target, recipe, savedBinding, harness } =
  createRuntimeTestHarness(fake);

// A sign-in page whose passkey button stays disabled until the account identifier is typed
// (ADR 0027 amendment of 2026-12-11), as in identifier-first.test.ts: retries, a restarted
// worker, a binding or vault field that turns secret meanwhile, and the button's layout
// switch after the identifier (ADR 0060 amendment of 2026-11-18). Synthetic values only.
describe("a passkey button that waits for the identifier, further (ADR 0027)", () => {
  afterEach(() => {
    vi.useRealTimers();
    for (const listener of fake.state.removed.splice(0))
      for (const tabId of [1, 2]) listener(tabId);
    fake.state.awaitReply = undefined;
    bypass.recheck = false;
    bypass.found = 0;
  });
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.badges = {};
    fake.state.reconnects = [];
    fake.state.onReconnect = undefined;
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.pageUrl = `${origin}${SIGN_IN}`;
    fake.state.onExecute = undefined;
    fake.state.tabUrls = {};
    fake.state.incognito = new Set();
    fake.state.observed = ["unique", "missing"];
    fake.state.observedPath = SIGN_IN;
    fake.state.unusable = new Set();
    fake.state.disabled = new Set();
    fake.state.unobservable = new Set();
    fake.state.awaited = { ok: true };
    fake.state.onAwait = undefined;
    fake.state.executeReply = undefined;
    fake.state.switchReply = { ok: true };
    fake.state.gone = new Set();
    fake.state.extracted = {};
    fake.state.signs = undefined;
    fake.state.loaded = true;
    fake.state.ambiguous = new Set();
  });
  const SIGN_IN = "/idcs/login";
  const FORM = "1794476533378";
  const STEP = "1794922960578";
  const button = { by: "text" as const, value: "Sign in with a passkey" };
  const choosePassword = { by: "text" as const, value: "Sign in with a password" };
  const { completion: _unlearned, ...bare } = recipe;
  const layout = (overrides: Record<string, unknown> = {}) =>
    parseLoginRecipe({
      ...bare,
      id: "synthetic-identifier-first",
      revision: 2,
      slots: ["username"],
      steps: [
        {
          kind: "fill",
          path: SIGN_IN,
          fields: [{ slot: "username", target: target("account") }],
          effect: "prepare",
        },
        { kind: "click", path: SIGN_IN, target: choosePassword, purpose: "advance" },
      ],
      passkey: { path: SIGN_IN, target: button },
      maxSubmissions: 1,
      ...overrides,
    });
  const status = () =>
    fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[] | undefined;
  const executed = () =>
    fake.state.messages
      .filter((entry) => entry.type === "login.execute")
      .map((entry) => {
        const step = (entry as unknown as { operation: { step: LoginStep } }).operation.step;
        return step.kind === "fill"
          ? `fill:${step.fields.map((field) => field.target.value).join(",")}`
          : `${step.kind}:${step.kind === "click" ? step.target.value : ""}`;
      });
  const pressed = () => executed().filter((entry) => entry === `click:${button.value}`).length;
  /**
   * The page shows the account input and both buttons, the passkey button disabled; a fill
   * of the account enables it unless `stays`, and `clicked` runs on the button's click.
   */
  const shows = ({
    stays = false,
    clicked,
    filled,
  }: { stays?: boolean; clicked?: () => void; filled?: (count: number) => void } = {}) => {
    fake.state.present = new Set(["account", choosePassword.value, button.value]);
    fake.state.disabled = new Set([button.value]);
    fake.state.awaitReply = (readiness) => {
      const targets = (readiness as unknown as { targets: { value: string }[] }).targets;
      const ready = targets.every(
        (entry) => fake.state.present!.has(entry.value) && !fake.state.disabled.has(entry.value),
      );
      return ready ? { ok: true } : { ok: false, reason: "timeout", miss: "not-clickable" };
    };
    let fills = 0;
    fake.state.onExecute = async (message) => {
      const step = (message["operation"] as { step: LoginStep }).step;
      if (step.kind === "fill") {
        filled?.(++fills);
        if (!stays && fake.state.executeReply?.ok !== false) fake.state.disabled = new Set();
      }
      if (step.kind === "click" && step.target.value === button.value) clicked?.();
    };
  };
  function start({
    identifierField = "username" as SavedLoginBinding["slots"][number]["field"],
    recipes = [layout()],
    custom,
  }: {
    identifierField?: SavedLoginBinding["slots"][number]["field"];
    recipes?: LoginRecipe[];
    custom?: CustomField[];
  } = {}) {
    const reports: LoginReport[] = [];
    const binding: SavedLoginBinding = {
      ...savedBinding,
      recipeId: recipes[0]!.id,
      slots: [{ slot: "username", field: identifierField }],
    };
    const h = harness(
      { bindings: [binding] },
      {
        username: true,
        report: (entry) => reports.push(entry),
        passkeys: vi.fn(async () => ({ passkey: true, discoverable: true })),
        ...(custom ? { custom } : {}),
      },
    );
    h.fields.mockImplementation(async ({ fieldId }) =>
      fieldId === "login.password" ? "synthetic-secret" : "synthetic-account",
    );
    const newest = recipes.at(-1)!;
    h.recipes.recipe.mockImplementation(
      async (_origin: string, _path: string, _id?: string, chosen?: string) =>
        chosen === undefined
          ? recipes.length === 1
            ? newest
            : recipes[0]
          : recipes.find((entry) => entry.layout === chosen),
    );
    h.recipes.starts.mockResolvedValue([
      {
        path: SIGN_IN,
        steps: [
          recipes[0]!.steps[0]!,
          { kind: "click", path: SIGN_IN, target: button, purpose: "submit" },
        ],
      },
    ]);
    if (recipes.length > 1)
      Object.assign(h.recipes, {
        later: vi.fn(async () => recipes.filter((entry) => laterStartSteps(entry).length > 0)),
        layouts: vi.fn(async () =>
          recipes.map((entry) => ({ recipe: entry, createdAt: Number(entry.layout) })),
        ),
        layoutsOf: vi.fn(async () => recipes),
      });
    return { h, reports };
  }
  async function until(check: () => boolean, maxMs = 60_000) {
    for (let spent = 0; !check(); spent += 100) {
      if (spent > maxMs) throw new Error("Condition not reached in fake time");
      // eslint-disable-next-line no-await-in-loop
      await vi.advanceTimersByTimeAsync(100);
    }
  }
  const read = (h: ReturnType<typeof start>["h"]) =>
    h.fields.mock.calls.map(([request]) => request.fieldId);
  const named = (reports: LoginReport[]) =>
    reports.filter((entry) => entry.type === "attempt" && entry.routeChange === "identifier-first");
  const ended = (reports: LoginReport[]) =>
    reports.findLast(
      (entry): entry is Extract<LoginReport, { type: "attempt" }> =>
        entry.type === "attempt" && entry.times !== undefined,
    );

  it("signs in with the item's passkey after typing the account", async () => {
    vi.useFakeTimers();
    const { h, reports } = start({
      // A login record names the layout the login ran.
      recipes: [layout({ layout: FORM, completion: [{ target: target("signed-in") }] })],
    });
    let account: unknown;
    shows({
      clicked: () => {
        // The page's request after the click is answered with this login's own item.
        void h.login.loginAccount(1, origin).then((chosen) => (account = chosen));
        h.login.passkeyAnswered(
          1,
          origin,
          "login.example",
          { connectionId, itemId },
          { incognito: false, documentId: "synthetic-document" },
        );
        fake.state.present = new Set(["signed-in"]);
      },
    });
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => status()?.[0]?.["state"] === "authenticated");
    expect(account).toEqual({ connectionId, itemId });
    expect(executed()).toEqual(["fill:account", `click:${button.value}`]);
    expect(status()![0]).toMatchObject({
      route: "passkey",
      identifierFirst: 1,
      stepCount: 2,
      submissions: 1,
    });
    const last = ended(reports)!;
    expect(last).toMatchObject({
      state: "authenticated",
      route: "passkey",
      methods: { route: "passkey", used: "passkey" },
    });
    expect(loginRecordOf(last, "development")).toMatchObject({
      recipeId: "synthetic-identifier-first",
      record: { branch: FORM, outcome: "authenticated", route: "passkey", used: "passkey" },
    });
    expect(named(reports)).toHaveLength(1);
    expect(read(h)).not.toContain("login.password");
  });
  it("types the account first once, and presses once, when its fill is tried again", async () => {
    vi.useFakeTimers();
    const { h, reports } = start();
    shows({
      // The first fill changes nothing on the page; the retry's fill goes through.
      filled: (count) => {
        fake.state.executeReply =
          count === 1 ? { ok: false, reason: "structural-mismatch", mutation: "none" } : undefined;
      },
    });
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => pressed() === 1);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(executed()).toEqual(["fill:account", "fill:account", `click:${button.value}`]);
    expect(status()![0]).toMatchObject({
      route: "passkey",
      identifierFirst: 1,
      stepCount: 2,
      retries: 1,
      submissions: 1,
    });
    expect(named(reports)).toHaveLength(1);
    expect(read(h)).not.toContain("login.password");
  });
  it("never presses a button that stays disabled after the account is typed", async () => {
    vi.useFakeTimers();
    const { h, reports } = start();
    shows({ stays: true });
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => status()?.[0]?.["state"] === "blocked", 120_000);
    expect(status()![0]).toMatchObject({
      route: "passkey",
      identifierFirst: 1,
      stepCount: 2,
      outcome: "retry-limit",
      submissions: 0,
    });
    // The account is typed once; the retries wait for the button again, never typing it
    // first anew, and nothing is pressed.
    expect(named(reports)).toHaveLength(1);
    expect(pressed()).toBe(0);
    expect(executed()).toEqual(["fill:account"]);
    expect(read(h)).not.toContain("login.password");
  });
  it("goes on at the button's click after a worker restart, typing nothing again", async () => {
    vi.useFakeTimers();
    const first = start();
    let left: Record<string, unknown> | undefined;
    shows({ stays: true });
    // The record as the worker left it while it waited for the button after the fill.
    const wait = fake.state.awaitReply!;
    fake.state.awaitReply = (readiness) => {
      if (executed().length === 1 && left === undefined) left = structuredClone(status()![0]);
      return wait(readiness);
    };
    expect(await first.h.hello()).toEqual({ ok: true });
    await until(() => status()?.[0]?.["state"] === "blocked", 120_000);
    expect(left).toMatchObject({ state: "ready", identifierFirst: 1, stepIndex: 1 });
    fake.state.storage["pateat.login-attempts.v5"] = [left];
    fake.state.messages = [];
    // The page kept the typed account, and the button can be pressed now.
    fake.state.disabled = new Set();
    const query = fake.browser.tabs.query;
    fake.browser.tabs.query = async () => [{ id: 1 }] as never;
    try {
      const { h, reports } = start();
      expect(await h.hello()).toEqual({ ok: true });
      await until(() => pressed() === 1);
      expect(executed()).toEqual([`click:${button.value}`]);
      expect(status()![0]).toMatchObject({
        route: "passkey",
        identifierFirst: 1,
        stepIndex: 1,
        stepCount: 2,
        submissions: 1,
      });
      expect(named(reports)).toEqual([]);
      expect(read(h)).toEqual([]);
    } finally {
      fake.browser.tabs.query = query;
    }
  });
  describe("a binding or vault field that turns secret after the account was typed first", () => {
    /** Runs `turn` once the login has recorded that it types the account first. */
    const turnsSecret = (h: ReturnType<typeof start>["h"], turn: () => void) => {
      const original = h.store.handle.getMockImplementation()!;
      h.store.handle.mockImplementation(async () => {
        if (status()?.[0]?.["identifierFirst"] !== undefined) turn();
        return original();
      });
    };
    const refused = (reports: LoginReport[]) =>
      reports.filter(
        (entry) =>
          entry.type === "attempt" &&
          entry.outcome === "policy-changed" &&
          entry.cause === "plan" &&
          entry.reason === "identifier-secret",
      );
    it.each([
      ["the binding now reads the password", false],
      ["the binding now reads the password, past the policy check", true],
    ])("ends the login without typing when %s", async (_label, past) => {
      vi.useFakeTimers();
      bypass.recheck = past;
      const { h, reports } = start();
      shows();
      // The same settings revision, as a binding the person's pick changed in place.
      turnsSecret(h, () => {
        h.settings.settings.bindings = [
          {
            ...savedBinding,
            recipeId: "synthetic-identifier-first",
            slots: [{ slot: "username", field: "password" }],
          },
        ];
      });
      expect(await h.hello()).toEqual({ ok: true });
      await until(() => status()?.[0]?.["state"] === "blocked");
      expect(status()![0]).toMatchObject({
        route: "passkey",
        identifierFirst: 1,
        outcome: "policy-changed",
        submissions: 0,
      });
      expect(named(reports)).toHaveLength(1);
      expect(refused(reports)).toHaveLength(1);
      // The policy check refused it, or past it the check before the field's value is read.
      expect(bypass.found).toBe(past ? 0 : 1);
      expect(executed()).toEqual([]);
      expect(read(h)).toEqual([]);
    });
    it("ends the login without typing when the bound field is now concealed", async () => {
      vi.useFakeTimers();
      const custom: CustomField[] = [{ name: "Account", kind: "text" }];
      const { h, reports } = start({ identifierField: { custom: "Account" }, custom });
      shows();
      // A vault resync that made the field concealed, with no settings change.
      turnsSecret(h, () => void (custom[0]!.kind = "hidden"));
      expect(await h.hello()).toEqual({ ok: true });
      await until(() => status()?.[0]?.["state"] === "blocked");
      expect(status()![0]).toMatchObject({ identifierFirst: 1, outcome: "policy-changed" });
      expect(named(reports)).toHaveLength(1);
      expect(refused(reports)).toHaveLength(1);
      expect(bypass.found).toBe(1);
      expect(executed()).toEqual([]);
      expect(read(h)).toEqual([]);
    });
    it("ends the login without reading when the bound field is now concealed, past the policy check", async () => {
      vi.useFakeTimers();
      bypass.recheck = true;
      const custom: CustomField[] = [{ name: "Account", kind: "text" }];
      const { h, reports } = start({ identifierField: { custom: "Account" }, custom });
      shows();
      turnsSecret(h, () => void (custom[0]!.kind = "hidden"));
      expect(await h.hello()).toEqual({ ok: true });
      await until(() => status()?.[0]?.["state"] === "blocked");
      expect(status()![0]).toMatchObject({
        identifierFirst: 1,
        outcome: "policy-changed",
        submissions: 0,
      });
      expect(named(reports)).toHaveLength(1);
      // The check before the field's value is read refused it on its own.
      expect(refused(reports)).toHaveLength(1);
      expect(bypass.found).toBe(0);
      expect(executed()).toEqual([]);
      expect(h.fields).not.toHaveBeenCalled();
    });
  });
  it("counts the look at the button before its wait as time spent waiting for it", async () => {
    vi.useFakeTimers();
    const { h, reports } = start({
      recipes: [layout({ completion: [{ target: target("signed-in") }] })],
    });
    shows({
      clicked: () => {
        h.login.passkeyAnswered(
          1,
          origin,
          "login.example",
          { connectionId, itemId },
          { incognito: false, documentId: "synthetic-document" },
        );
        fake.state.present = new Set(["signed-in"]);
      },
    });
    // The button can be pressed at once; the page takes 700 ms to answer that first look.
    fake.state.disabled = new Set();
    const send = fake.browser.tabs.sendMessage;
    let slow = 0;
    fake.browser.tabs.sendMessage = (async (...args: Parameters<typeof send>) => {
      const [, message] = args;
      if (
        message["type"] === "login.observe" &&
        message["explain"] === true &&
        (message["targets"] as { value: string }[])[0]?.value === button.value &&
        slow++ === 0
      )
        await new Promise((resolve) => setTimeout(resolve, 700));
      return send(...args);
    }) as typeof send;
    try {
      expect(await h.hello()).toEqual({ ok: true });
      await until(() => status()?.[0]?.["state"] === "authenticated");
    } finally {
      fake.browser.tabs.sendMessage = send;
    }
    expect(slow).toBeGreaterThanOrEqual(1);
    expect(executed()).toEqual([`click:${button.value}`]);
    expect(named(reports)).toEqual([]);
    const last = ended(reports)!;
    expect(last).toMatchObject({ state: "authenticated" });
    expect(last.spans?.awaitMs).toBeGreaterThanOrEqual(700);
  });
  it("switches to the layout asking for the account after typing it and pressing the button", async () => {
    vi.useFakeTimers();
    const form = layout({ layout: FORM });
    const step = parseLoginRecipe({
      ...bare,
      id: "synthetic-identifier-first",
      revision: 2,
      layout: STEP,
      slots: ["username"],
      steps: [
        { kind: "fill", path: SIGN_IN, fields: [{ slot: "username", target: target("member") }] },
        {
          kind: "click",
          path: SIGN_IN,
          target: { by: "text", value: "CONTINUE" },
          purpose: "advance",
        },
      ],
      maxSubmissions: 1,
    });
    const { h, reports } = start({ recipes: [form, step] });
    // The button leads to a step that asks for the account again, then Continue.
    shows({ clicked: () => (fake.state.present = new Set(["member", "CONTINUE"])) });
    expect(await h.hello()).toEqual({ ok: true });
    await until(() => status()?.[0]?.["stepIndex"] === 2);
    expect(executed()).toEqual([
      "fill:account",
      `click:${button.value}`,
      "fill:member",
      "click:CONTINUE",
    ]);
    expect(status()![0]).toMatchObject({
      route: "password",
      variant: 0,
      layout: STEP,
      stepIndex: 2,
      stepCount: 2,
      stopAt: 2,
      passkeyButton: true,
      // The button's click and Continue's; one more is kept for the page's passkey answer.
      submissions: 2,
      maxSubmissions: 3,
    });
    expect(status()![0]!["identifierFirst"]).toBeUndefined();
    expect(named(reports)).toHaveLength(1);
    expect(
      reports.filter((entry) => entry.type === "attempt" && entry.layoutFrom !== undefined),
    ).toEqual([
      expect.objectContaining({ routeChange: "passkey-button", layoutFrom: FORM, branch: STEP }),
    ]);
    expect(read(h)).not.toContain("login.password");
  });
});
