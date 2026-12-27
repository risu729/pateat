// The shared setup of the tests of a login that starts at a code page (ADR 0049 amendment of
// 2026-12-24): a recipe with code handlers on `/verify`, the page that shows them and a
// paired service that brings the mailed code.
import { afterEach, beforeEach, expect, vi } from "vitest";
import {
  handlerStartSteps,
  parseLoginRecipe,
  type LoginRecipe,
  type LoginStep,
} from "@pateat/contracts";
import type { CodeWaitHandle, CodeWaitResult, CodeWaits } from "../../service/code-waits";
import type { LoginReport } from "../runtime/report";
import { handlerReadiness, type LoginReadiness } from "../wire";
import type { createBrowserFake } from "./browser-fake";
import { createRuntimeTestHarness } from "./harness";

export type StepMessage = {
  operation: { step: LoginStep };
  values?: { slot: string; value: string }[];
};

export function codeStartFixture(fake: ReturnType<typeof createBrowserFake>) {
  const {
    origin,
    connectionId,
    itemId,
    otherItemId,
    target,
    recipe,
    savedBinding,
    harness,
    sender,
    setPause,
    uriMatch,
  } = createRuntimeTestHarness(fake);
  const verify = { by: "text" as const, value: "Verify" };
  const sentHandler = {
    kind: "sent-code" as const,
    path: "/verify",
    field: target("code"),
    target: target("confirm"),
    channel: "email" as const,
  };
  const totpHandler = {
    kind: "totp" as const,
    path: "/verify",
    field: target("code"),
    target: target("confirm"),
  };
  const passkeyHandler = { kind: "passkey" as const, path: "/verify", target: verify };
  const withCode = (handlers: unknown[], changes: Record<string, unknown> = {}) =>
    parseLoginRecipe({ ...recipe, handlers, ...changes });

  const status = () =>
    (fake.state.storage["pateat.login-attempts.v5"] ?? []) as Record<string, unknown>[];
  const executes = () =>
    fake.state.messages.filter(
      (entry) => entry.type === "login.execute",
    ) as unknown as StepMessage[];
  /** Each step sent to the page: a click's element, or the slots and values a fill typed. */
  const executed = () =>
    executes().map(({ operation: { step }, values = [] }) =>
      step.kind === "click"
        ? `click:${step.target.value}`
        : values.map(({ slot, value }) => `${slot}:${value}`).join(" "),
    );
  const refusals = (reports: LoginReport[]) =>
    reports.flatMap((entry) =>
      entry.type === "refused" ? [`${entry.reason} ${"detail" in entry ? entry.detail : ""}`] : [],
    );
  const codePage = ["code", "confirm"];
  const noSigns = {
    password: false,
    code: false,
    captcha: false,
    invalid: false,
    alert: false,
  };
  /** The sites held after a login that started at a code page. */
  const holds = () => fake.state.session["pateat.login-code-starts.v1"] as unknown[];
  const popup = {
    id: "synthetic-extension",
    url: "chrome-extension://synthetic-extension/popup.html",
  };

  /** The page at `path` shows these elements; a press of a named button leads to `pages`. */
  function shows(
    path: string,
    shown: string[],
    pages: Record<string, { path: string; shown: string[] }> = {
      confirm: { path: "/home", shown: ["authenticated"] },
      login: { path: "/home", shown: ["authenticated"] },
      Verify: { path: "/home", shown: ["authenticated"] },
    },
  ) {
    fake.state.pageUrl = `${origin}${path}`;
    fake.state.observedPath = path;
    fake.state.present = new Set(shown);
    // The page's own reading names no code field, as of a plain text input: only the login's
    // own check of the field it started at tells that the page still asks.
    fake.state.signs = noSigns;
    fake.state.awaitReply = (readiness) => {
      const { targets, button } = readiness as unknown as LoginReadiness;
      return {
        ok: [...targets, ...(button ? [button] : [])].every((entry) =>
          fake.state.present!.has((entry as { value: string }).value),
        ),
      };
    };
    fake.state.onExecute = async (message) => {
      const { step } = (message as unknown as StepMessage).operation;
      const next = step.kind === "click" ? pages[step.target.value] : undefined;
      if (!next) return;
      fake.state.observedPath = next.path;
      fake.state.present = new Set(next.shown);
    };
  }

  /** A fake paired service, whose held request brings the emailed code at once by default. */
  function codeWaits(
    answer: () => Promise<CodeWaitResult> = async () => ({
      kind: "code",
      value: "482913",
      recipient: "person@example.com",
      sender: "mailer.example",
      channel: "email",
      via: "site",
    }),
  ) {
    const handle: CodeWaitHandle = {
      id: "synthetic-wait",
      expires: Date.now() + 10 * 60_000,
      site: "login.example",
      channel: "email",
      kind: "code",
    };
    return {
      // What was sent to the page before each wait was registered.
      sentAtRegister: [] as string[][],
      registerCodeWait: vi.fn<CodeWaits["registerCodeWait"]>(async function (this: {
        sentAtRegister: string[][];
      }) {
        this.sentAtRegister.push(executed());
        return {
          kind: "registered",
          handle: { ...handle, expires: Date.now() + 10 * 60_000 },
        };
      }),
      awaitCodeWait: vi.fn<CodeWaits["awaitCodeWait"]>(async () => answer()),
      ackCodeWait: vi.fn<CodeWaits["ackCodeWait"]>(async () => undefined),
      removeCodeWait: vi.fn<CodeWaits["removeCodeWait"]>(async () => false),
      removeLeftoverCodeWaits: vi.fn<CodeWaits["removeLeftoverCodeWaits"]>(async () => []),
    };
  }

  type Live = NonNullable<Parameters<typeof harness>[1]>;
  function start(
    recipes: LoginRecipe[],
    live: Live = {},
    { totp = true } = {},
    settings: Parameters<typeof harness>[0] = {},
  ) {
    const reports: LoginReport[] = [];
    const waits = codeWaits();
    const h = harness(
      { bindings: recipes.map((used) => ({ ...savedBinding, recipeId: used.id })), ...settings },
      {
        username: true,
        passkeys: vi.fn(async () => ({ passkey: true, discoverable: false })),
        codeWaits: waits,
        report: (entry) => reports.push(entry),
        ...live,
      },
    );
    const catalog = h.store.handle.getMockImplementation()!;
    h.store.handle.mockImplementation(async () => {
      const response = await catalog();
      if (totp && response.ok)
        response.catalog.connections[0]!.items[0]!.fields.push({
          id: "login.totp-code",
          label: "Verification code",
          name: null,
          kind: "otp",
        } as never);
      return response;
    });
    h.fields.mockImplementation(async ({ fieldId }) =>
      fieldId === "login.username"
        ? "person@example.com"
        : fieldId === "login.totp-code"
          ? "012345"
          : "synthetic-secret",
    );
    h.recipes.recipe.mockImplementation(async (_at, _path, ...[id]: unknown[]) =>
      recipes.length === 1 ? recipes[0] : recipes.find((used) => used.id === id),
    );
    h.recipes.starts.mockResolvedValue(
      recipes.map((used) => ({
        path: used.steps[0]!.path,
        steps: [used.steps[0]!],
        handlers: handlerStartSteps(used).map(handlerReadiness),
      })),
    );
    Object.assign(h.recipes, {
      handlers: vi.fn(async (_origin: string, path: string) =>
        recipes.filter((used) => handlerStartSteps(used).some(({ step }) => step.path === path)),
      ),
    });
    /** The document reports that it shows only a handler of this kind. */
    const handlerHello = (kind = "sent-code", from: Record<string, unknown> = {}) =>
      h.login.handle(
        {
          version: 1,
          type: "login.document.ready",
          token: "synthetic-token",
          start: { path: "/verify", handler: kind },
        },
        sender(from),
      );
    return { h, reports, waits, handlerHello };
  }
  const settled = (expected: Record<string, unknown>) =>
    vi.waitFor(() => expect(status()).toMatchObject([expected]), { timeout: 10_000 });
  /** Runs the login in fake time until `check` holds. */
  async function until(check: () => boolean, maxMs = 200_000) {
    for (let spent = 0; !check(); spent += 100) {
      if (spent > maxMs) throw new Error("Condition not reached in fake time");
      // eslint-disable-next-line no-await-in-loop
      await vi.advanceTimersByTimeAsync(100);
    }
  }
  /** The tab goes to its next page. */
  const inTab = (id: number, documentId: string, incognito = false) => ({
    tab: { id, incognito },
    documentId,
  });

  afterEach(() => {
    vi.useRealTimers();
    for (const listener of fake.state.removed.splice(0))
      for (const tabId of [1, 2, 3]) listener(tabId);
    fake.state.awaitReply = undefined;
  });
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.badges = {};
    fake.state.reconnects = [];
    fake.state.onReconnect = undefined;
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.tabUrls = {};
    fake.state.incognito = new Set();
    fake.state.openTabs = undefined;
    fake.state.unusable = new Set();
    fake.state.ambiguous = new Set();
    fake.state.codeSent = new Set(["code"]);
    fake.state.unobservable = new Set();
    fake.state.disabled = new Set();
    fake.state.awaited = { ok: true };
    fake.state.onAwait = undefined;
    fake.state.executeReply = undefined;
    fake.state.gone = new Set();
    fake.state.extracted = {};
    fake.state.signs = undefined;
    fake.state.loaded = true;
    shows("/verify", codePage);
    // The hold is a time: only a poll of `vi.waitFor` or `pass` moves the clock here.
    vi.setTimerTickMode("manual");
  });

  /** Starts a code login in tab 1 that types nothing, as its page shows another account. */
  async function failedStart(run: ReturnType<typeof start>, kind = "sent-code", incognito = false) {
    shows("/verify", codePage);
    fake.state.executeReply = { ok: false, reason: "wrong-account" };
    if (incognito) fake.state.incognito.add(1);
    expect(await run.handlerHello(kind, inTab(1, "first", incognito))).toEqual({ ok: true });
    await settled({ state: "blocked", outcome: "wrong-account" });
    fake.state.executeReply = undefined;
    expect(executes()).toHaveLength(1);
    fake.state.messages = [];
  }
  const pass = (minutes: number) => vi.setSystemTime(Date.now() + minutes * 60_000);

  return {
    origin,
    connectionId,
    itemId,
    otherItemId,
    target,
    recipe,
    harness,
    sender,
    setPause,
    uriMatch,
    sentHandler,
    totpHandler,
    passkeyHandler,
    withCode,
    executes,
    executed,
    refusals,
    codePage,
    holds,
    popup,
    shows,
    start,
    settled,
    until,
    inTab,
    failedStart,
    pass,
    status,
  };
}
