// The shared setup of the tests of an authenticator app's code on another origin of a login's
// site (ADR 0022 amendment of 2026-12-25): a login whose password was just sent and whose tab
// moves to a page of the site that asks for the code, as the content script reports it.
import { beforeEach, expect, vi } from "vitest";
import { parseLoginRecipe, type LoginOperation, type MovedCode } from "@pateat/contracts";
import type { LoginGeneration } from "../runtime/deps";
import type { LoginReport } from "../runtime/report";
import type { createBrowserFake } from "./browser-fake";
import { createRuntimeTestHarness } from "./harness";

export const app = "https://app.login.example";
export const mfa = `${app}/auth/mfa`;
export const code = "012345";

export function movedCodeFixture(fake: ReturnType<typeof createBrowserFake>) {
  const base = createRuntimeTestHarness(fake);
  const { origin, recipe, harness, sender } = base;
  type H = ReturnType<typeof harness>;
  type Live = NonNullable<Parameters<typeof harness>[1]>;
  type Settings = NonNullable<Parameters<typeof harness>[0]>;
  const movedCode: MovedCode = {
    origin: app,
    path: "/auth/mfa",
    field: { by: "name", value: "code" },
    target: { by: "text", value: "Verify" },
  };
  const known = parseLoginRecipe({ ...recipe, movedCodes: [movedCode] });
  const learned = parseLoginRecipe({ ...known, revision: recipe.revision + 1 });
  const quiet = { password: false, code: false, captcha: false, invalid: false, alert: false };
  const asking = { ...quiet, code: true };
  /** How the page of the other origin shows the recipe's code input and button. */
  const kept = { states: ["unique", "unique"] };

  beforeEach(() => {
    kept.states = ["unique", "unique"];
    fake.state.openTabs = undefined;
    fake.state.appCode = new Set();
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.badges = {};
    fake.state.reconnects = [];
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.pageUrl = `${origin}/signin`;
    fake.state.tabUrls = {};
    fake.state.observed = ["unique", "missing"];
    fake.state.observedPath = "/signin";
    fake.state.present = undefined;
    fake.state.awaited = { ok: true };
    fake.state.onAwait = undefined;
    fake.state.executeReply = undefined;
    fake.state.onExecute = undefined;
    fake.state.gone = new Set();
    fake.state.signs = undefined;
    fake.state.loaded = true;
    fake.state.codeGone = undefined;
    fake.state.extracted = {
      "signed-in": {
        ok: true,
        observation: {
          version: 1,
          origin: app,
          path: "/auth/mfa",
          language: "en",
          complete: true,
          candidates: [{ id: "c1", role: "button", target: movedCode.target, label: "Verify" }],
        },
      },
    };
  });

  type Attempt = { state: string; outcome?: string; account: { origin: string } };
  const attempts = () => (fake.state.storage["pateat.login-attempts.v5"] ?? []) as Attempt[];
  const attempt = () => attempts().find((entry) => entry.account.origin === origin);
  type Executed = {
    operation: LoginOperation;
    values: { slot: string; value: string }[];
    account?: { username: string };
    codeStart?: string;
    codeSubmit?: boolean;
  };
  /** What the page of the other origin was told to do. */
  const executed = () =>
    (
      fake.state.messages.filter((entry) => entry.type === "login.execute") as unknown as Executed[]
    ).filter(({ operation }) => operation.document.origin !== origin);
  const did = () =>
    executed().map(({ operation: { step }, values }) =>
      step.kind === "click"
        ? `press ${step.target.value}`
        : values.map(({ slot, value }) => `${slot} ${value}`).join(" "),
    );

  /** The page asks whether it may do what it was told, as the content script does first. */
  const authorize = (h: H, operation: LoginOperation, from: Record<string, unknown> = {}) =>
    h.login.handle(
      {
        version: 1,
        type: "login.operation.authorize",
        token: "synthetic-token",
        attemptId: operation.attemptId,
        operationId: operation.operationId,
      },
      sender({ documentId: operation.document.documentId, url: fake.state.tabUrls[1], ...from }),
    );

  /** A judge that names the page's code input, which the service keeps in the recipe. */
  const judgeOf = (answer: unknown = { verdict: "challenge", recipe: learned }) =>
    vi.fn<LoginGeneration["judge"]>(async (...args) => {
      args[4]?.();
      return answer as Awaited<ReturnType<LoginGeneration["judge"]>>;
    });

  /** A worker with an item whose authenticator app's code is `code`. */
  function worker(
    options: {
      /** The recipe the login runs, which knows the code page unless a test says. */
      runs?: typeof recipe;
      settings?: Settings;
      live?: Live;
      judge?: ReturnType<typeof judgeOf>;
      /** The item holds no authenticator key, or an empty one. */
      totp?: false | "empty";
      /** What the page of the other origin does with a step it may take. */
      acts?: (step: LoginOperation["step"], h: H) => unknown;
      /** What the login's own page does with a click; it never answers one unless a test says. */
      own?: (step: LoginOperation["step"]) => unknown;
    } = {},
  ) {
    const { runs = known, judge = judgeOf(), totp, acts } = options;
    const { own = () => new Promise(() => undefined) } = options;
    const reports: LoginReport[] = [];
    const h = harness(options.settings ?? {}, {
      username: true,
      allowedOrigins: [origin, app],
      report: (entry) => reports.push(entry),
      generation: {
        available: vi.fn<LoginGeneration["available"]>(async () => "sent"),
        generate: vi.fn<LoginGeneration["generate"]>(),
        generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
        judge,
        slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
      },
      ...options.live,
    });
    if (totp !== false) {
      const original = h.store.handle.getMockImplementation()!;
      h.store.handle.mockImplementation(async () => {
        const answer = await original();
        if (answer.ok)
          for (const { items } of answer.catalog.connections)
            for (const item of items)
              item.fields.push({
                id: "login.totp-code",
                label: "Verification code",
                name: null,
                kind: "otp",
                ...(totp === "empty" ? { empty: true as const } : {}),
              });
        return answer;
      });
    }
    h.fields.mockImplementation(async ({ fieldId, code: asCode }) =>
      fieldId === "login.username"
        ? "holder@mail.example"
        : asCode || fieldId === "login.totp-code"
          ? code
          : "synthetic-secret",
    );
    h.recipes.recipe.mockImplementation(async (at: string, path: string, ...[id]: unknown[]) =>
      at === origin && (path === "/signin" || id === runs.id) ? runs : undefined,
    );
    fake.state.onExecute = async (message) => {
      const { operation } = message as unknown as Executed;
      fake.state.executeReply = undefined;
      if (operation.document.origin === origin) {
        if (operation.step.kind === "click") await own(operation.step);
        return;
      }
      if ((await authorize(h, operation)) !== true)
        fake.state.executeReply = {
          ok: false,
          reason: "cancelled",
          detail: "not-authorized",
          mutation: "none",
        };
      else await acts?.(operation.step, h);
    };
    const codeReads = () => h.fields.mock.calls.filter(([read]) => read.code === true).length;
    const outcomes = () =>
      reports.flatMap((entry) =>
        entry.type === "moved-code"
          ? [`${entry.outcome}${entry.reason === undefined ? "" : ` ${entry.reason}`}`]
          : [],
      );
    return { h, judge, reports, outcomes, codeReads };
  }

  /** The same, after a login in tab 1 whose password was just sent; its press never answers. */
  async function submitted({
    before,
    ...options
  }: NonNullable<Parameters<typeof worker>[0]> & {
    /** Runs before the login's own page announces itself. */
    before?: (h: H) => void;
  } = {}) {
    const setup = worker(options);
    before?.(setup.h);
    expect(await setup.h.hello()).toEqual({ ok: true });
    await vi.waitFor(() =>
      expect(
        fake.state.messages.filter(({ type }) => type === "login.execute").length,
      ).toBeGreaterThanOrEqual(2),
    );
    setup.h.fields.mockClear();
    return setup;
  }

  /** The tab shows `url`, a new document that announces itself, with these `signs`. */
  function moveTo(
    h: H,
    url: string,
    documentId: string,
    signs: NonNullable<typeof fake.state.signs> = asking,
    from: Record<string, unknown> = {},
  ) {
    fake.state.tabUrls[1] = url;
    fake.state.observedPath = new URL(url).pathname;
    fake.state.signs = signs;
    if (new URL(url).origin !== origin) fake.state.observed = kept.states;
    return h.hello({ documentId, url, ...from }, false);
  }

  /** The worker stops, and with it its timers; a new one finds the tab still open. */
  function restart(options?: Parameters<typeof worker>[0]) {
    // Clearing the timers sets their clock back, which a hold's time would not outlive.
    const now = Date.now();
    vi.clearAllTimers();
    vi.setSystemTime(now);
    fake.state.openTabs = [1];
    fake.state.messages = [];
    return worker(options);
  }

  return {
    ...base,
    restart,
    movedCode,
    known,
    learned,
    quiet,
    asking,
    kept,
    attempt,
    executed,
    did,
    authorize,
    judgeOf,
    worker,
    submitted,
    moveTo,
  };
}
