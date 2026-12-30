import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { parseLoginRecipe, type LocalSettings, type LoginEntryRecipe } from "@pateat/contracts";
import type { LiveUriMatcher } from "../../vault/site-candidates";
import type { PasskeyItem } from "../../passkeys/runtime";
import type { LoginReport } from "../runtime/report";
import type { LoginGeneration } from "../runtime/deps";
import { createRecipeRepairs } from "../repair";

const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const {
  origin,
  connectionId,
  itemId,
  sender,
  target,
  startsOf,
  uriMatch,
  harness,
  realTime,
  setPause,
} = createRuntimeTestHarness(fake);

/**
 * A page that shows only controls, one of which opens the sign-in form in place, as JetBrains
 * Account's "Continue with email" (ADR 0031 amendment of 2026-12-25).
 */
describe("a control that opens the sign-in form in place (ADR 0031 amendment of 2026-12-25)", () => {
  afterEach(() => {
    for (const listener of fake.state.removed.splice(0)) listener(1);
    vi.useRealTimers();
  });
  beforeEach(() => {
    realTime();
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.messages = [];
    fake.state.reconnects = [];
    fake.state.onReconnect = undefined;
    fake.state.onPress = undefined;
    fake.state.granted = true;
    fake.state.pageUrl = `${origin}/login`;
    fake.state.tabUrls = {};
    fake.state.observed = ["missing", "missing"];
    fake.state.observedPath = "/login";
    fake.state.loaded = true;
    fake.state.extracted = { entry: entryPage };
    fake.state.entry = {
      hosts: { ok: true, hosts: ["login.example"] },
      inspect: { ok: true, state: "unique", url: `${origin}/login` },
      press: { ok: true },
      check: { ok: true, signIn: false, start: false, signUp: false },
      pressed: { ok: true, signIn: false, start: true, signUp: false },
    };
  });

  const recipe = parseLoginRecipe({
    version: 1,
    id: "gen-form",
    revision: 10,
    origin,
    pageKind: "sign-in",
    slots: ["username", "password"],
    steps: [
      {
        kind: "fill",
        path: "/login",
        fields: [
          { slot: "username", target: target("email") },
          { slot: "password", target: target("password") },
        ],
      },
      { kind: "click", path: "/login", target: target("continue"), purpose: "submit" },
    ],
    maxSubmissions: 1,
  });
  const entry: LoginEntryRecipe = {
    version: 1,
    id: `gen-${"e".repeat(32)}`,
    revision: 1,
    origin,
    entry: { path: "/login", target: { by: "text", value: "Continue with email" } },
  };
  const button = (id: string, text: string) => ({
    id,
    role: "button",
    target: { by: "text", value: text },
    label: text,
  });
  const entryPage = {
    ok: true,
    observation: {
      version: 1,
      origin,
      path: "/login",
      language: "en",
      complete: true,
      candidates: [button("c1", "Continue with Google"), button("c2", "Continue with email")],
    },
  };
  const uris: LiveUriMatcher = async () => ({ ok: true, data: uriMatch() });

  function setup(
    options: {
      entries?: LoginEntryRecipe[];
      stored?: boolean;
      overrides?: Partial<LocalSettings>;
      uris?: LiveUriMatcher;
      held?: "sent";
      repairs?: boolean;
      answer?: Awaited<ReturnType<LoginGeneration["generateEntry"]>>;
      passkeyItems?: (origin: string) => Promise<readonly PasskeyItem[]>;
    } = {},
  ) {
    const entries = [...(options.entries ?? [])];
    const service = {
      available: vi.fn<LoginGeneration["available"]>(async (_origin, _path, _base, branch) =>
        branch === "entry" ? (options.held ?? true) : true,
      ),
      generate: vi.fn<LoginGeneration["generate"]>(async () => ({
        outcome: "abstained",
        reason: "ambiguous",
      })),
      generateEntry: vi.fn<LoginGeneration["generateEntry"]>(async (_request, sent) => {
        sent?.();
        const answer = options.answer ?? { outcome: "recipe", recipe: entry };
        // In the recipe cache by the time it is answered.
        if (answer.outcome === "recipe") entries.push(answer.recipe);
        return answer;
      }),
      judge: vi.fn<LoginGeneration["judge"]>(async () => ({ verdict: "unclear" })),
      slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
    };
    const report = vi.fn<(report: LoginReport) => void>();
    const h = harness(
      { siteDefaults: [], bindings: [], ...options.overrides },
      {
        allowedOrigins: [],
        uris: options.uris ?? uris,
        username: true,
        custom: [],
        generation: service,
        entries,
        report,
        ...(options.repairs
          ? { repairs: createRecipeRepairs({ read: async () => undefined, write: async () => {} }) }
          : {}),
        ...(options.passkeyItems ? { passkeyItems: options.passkeyItems } : {}),
      },
    );
    h.recipes.entries.mockImplementation(async () => entries);
    if (options.stored === false) {
      h.recipes.recipe.mockResolvedValue(undefined);
      h.recipes.starts.mockResolvedValue(startsOf([]));
    } else {
      h.recipes.recipe.mockResolvedValue(recipe);
      h.recipes.starts.mockResolvedValue(startsOf([recipe.steps[0]!]));
    }
    const announce = (
      members: Record<string, unknown> = {},
      from: Parameters<typeof sender>[0] = {},
    ) =>
      h.login.handle(
        { version: 1, type: "login.document.ready", token: "synthetic-token", ...members },
        sender(from),
      );
    /** The page reports that only controls show. */
    const opens = (more: object = {}, from: Parameters<typeof sender>[0] = {}) =>
      announce({ shown: { path: "/login", opens: more } }, from);
    // The document answers a reconnect as the content script does, without its report.
    fake.state.onReconnect = () => announce();
    const reports = (type: LoginReport["type"]) =>
      report.mock.calls.map(([line]) => line).filter((line) => line.type === type);
    return { h, service, announce, opens, reports };
  }
  const sent = (type: string) =>
    (fake.state.messages as Record<string, unknown>[]).filter((line) => line["type"] === type);
  const presses = () => fake.state.session["pateat.login-entry-presses.v1"];
  const blocks = () => fake.state.storage["pateat.login-entry-blocks.v1"];

  it("asks for the control once, stores it and presses it, though the URL names no path", async () => {
    const { opens, service, reports } = setup();
    expect(await opens()).toMatchObject({ ok: false, reason: "entry", starts: [{}] });
    await vi.waitFor(() =>
      expect(reports("entry")).toEqual([expect.objectContaining({ outcome: "pressed" })]),
    );
    expect(service.generateEntry).toHaveBeenCalledTimes(1);
    expect(service.generateEntry.mock.calls[0]![0]).toEqual({
      version: 1,
      observation: entryPage.observation,
    });
    expect(service.generate).not.toHaveBeenCalled();
    expect(sent("login.entry.press")).toHaveLength(1);
  });

  it("presses a stored one, and passes once its form shows in the same page", async () => {
    const { opens, service, reports } = setup({ entries: [entry] });
    expect(await opens()).toMatchObject({ reason: "entry" });
    await vi.waitFor(() => expect(presses()).toMatchObject([{ checked: true, opened: true }]));
    expect(sent("login.entry.check")).toEqual([
      expect.objectContaining({ pressed: { url: `${origin}/login` }, timeoutMs: 10_000 }),
    ]);
    // The stored first step announces itself, so nothing asks the page to announce.
    expect(fake.state.reconnects).toEqual([]);
    expect(reports("entry")).toHaveLength(1);
    expect(blocks()).toBeUndefined();
    expect(service.generateEntry).not.toHaveBeenCalled();
  });

  it("starts the stored login only after the pressed page was checked", async () => {
    let answer!: (value: unknown) => void;
    fake.state.entry.pressed = new Promise((resolve) => {
      answer = resolve;
    });
    const { opens, announce } = setup({ entries: [entry] });
    await opens();
    await vi.waitFor(() => expect(sent("login.entry.check")).toHaveLength(1));
    let started: unknown;
    const start = announce({ start: { path: "/login" } }).then((value) => (started = value));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(started).toBeUndefined();
    answer({ ok: true, signIn: true, start: true, signUp: false });
    await start;
    expect(started).toMatchObject({ ok: true });
  });

  it("blocks a control that opened a sign-up form, and starts nothing there", async () => {
    fake.state.entry.pressed = { ok: true, signIn: true, start: false, signUp: true };
    const { opens, announce, reports } = setup({ entries: [entry] });
    await opens();
    await vi.waitFor(() =>
      expect(reports("entry")[1]).toMatchObject({ outcome: "blocked", reason: "sign-up" }),
    );
    expect(await announce({ start: { path: "/login" } })).toMatchObject({
      reason: "entry-blocked",
    });
  });

  it("blocks a control that opened nothing, once the press's wait is over", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fake.state.entry.pressed = { ok: true, signIn: false, start: false, signUp: false };
    const { opens, reports } = setup({ entries: [entry] });
    await opens();
    await vi.waitFor(() => expect(sent("login.entry.check")).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(9000);
    expect(reports("entry")).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(2000);
    await vi.waitFor(() =>
      expect(reports("entry")[1]).toMatchObject({ outcome: "blocked", reason: "no-sign-in" }),
    );
  });

  // A robot check in place of the page after the press (ADR 0029 amendment of 2026-12-30).
  describe("a robot check that passes before it is read", () => {
    const url = `${origin}/signin`;
    const signIn = { ok: true, signIn: true, start: true, signUp: false };
    const pressed = async () => {
      fake.state.entry.pressed = { ok: false };
      const context = setup({ entries: [entry] });
      await context.opens();
      await vi.waitFor(() => expect(sent("login.entry.check")).toHaveLength(1));
      fake.state.tabUrls[1] = url;
      return {
        ...context,
        announced: (documentId: string) => context.announce({}, { documentId, url }),
        passed: () => {
          expect(presses()).toMatchObject([{ checked: true }]);
          expect(context.reports("entry")).toHaveLength(1);
          expect(blocks()).toBeUndefined();
        },
      };
    };

    it("blocks nothing once it is gone, and the page after it is checked", async () => {
      const { announced, passed } = await pressed();
      onTestFinished(() => void (fake.state.signs = undefined));
      fake.state.signs = () => {
        throw new Error("Receiving end does not exist.");
      };
      await announced("check-page");
      expect(presses()).not.toMatchObject([{ checked: true }]);
      fake.state.entry.check = signIn;
      await announced("next-page");
      passed();
    });

    it("blocks nothing once the page after it told it to stop", async () => {
      const { announced, passed } = await pressed();
      const answers: ((value: unknown) => void)[] = [];
      const asked = async (documentId: string) => {
        fake.state.entry.check = new Promise((resolve) => answers.push(resolve));
        const before = sent("login.entry.check").length;
        const answer = announced(documentId);
        await vi.waitFor(() => expect(sent("login.entry.check")).toHaveLength(before + 1));
        return answer;
      };
      const check = asked("check-page");
      await vi.waitFor(() => expect(sent("login.entry.check")).toHaveLength(2));
      const next = asked("next-page");
      await vi.waitFor(() => expect(sent("login.entry.check")).toHaveLength(3));
      // It says `ok: false` to the state asked of it, as a page told to stop does.
      answers[0]!({ ...signIn, signIn: false, start: false });
      await check;
      answers[1]!(signIn);
      await next;
      passed();
    });
  });

  it("finds a form that opened while the worker restarted, once the timer comes due", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    fake.state.entry.pressed = { ok: false };
    const { opens, reports } = setup({ entries: [entry] });
    await opens();
    await vi.waitFor(() => expect(sent("login.entry.check")).toHaveLength(1));
    fake.state.entry.pressed = { ok: true, signIn: true, start: true, signUp: false };
    await vi.advanceTimersByTimeAsync(11_000);
    await vi.waitFor(() => expect(presses()).toMatchObject([{ checked: true, opened: true }]));
    expect(sent("login.entry.check")[1]).toMatchObject({ timeoutMs: 0 });
    expect(reports("entry")).toHaveLength(1);
  });

  it("asks the page again after the worker restarted, before the login starts", async () => {
    // The first worker's check never answers.
    fake.state.entry.pressed = new Promise(() => undefined);
    const first = setup({ entries: [entry] });
    await first.opens();
    await vi.waitFor(() => expect(sent("login.entry.check")).toHaveLength(1));
    let answer!: (value: unknown) => void;
    fake.state.entry.pressed = new Promise((resolve) => {
      answer = resolve;
    });
    const { announce, reports } = setup({ entries: [entry] });
    let started: unknown;
    const start = announce({ start: { path: "/login" } }).then((value) => (started = value));
    await vi.waitFor(() => expect(sent("login.entry.check")).toHaveLength(2));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(started).toBeUndefined();
    answer({ ok: true, signIn: true, start: true, signUp: false });
    await start;
    expect(started).toMatchObject({ ok: true });
    expect(reports("entry")).toEqual([]);
    expect(blocks()).toBeUndefined();
  });

  it("asks for no control where the form only loads slowly", async () => {
    let shows!: (value: unknown) => void;
    fake.state.entry.check = new Promise((resolve) => {
      shows = resolve;
    });
    const { opens, service } = setup();
    expect(await opens()).toMatchObject({ reason: "entry", starts: [{}] });
    await vi.waitFor(() =>
      expect(sent("login.entry.check")).toEqual([
        expect.objectContaining({ timeoutMs: 10_000, starts: [expect.anything()] }),
      ]),
    );
    expect(service.generateEntry).not.toHaveBeenCalled();
    shows({ ok: true, signIn: true, start: true, signUp: false });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(service.generateEntry).not.toHaveBeenCalled();
  });

  it("leaves an entry missing here alone, since a signed-in page drops it too", async () => {
    fake.state.entry.inspect = { ok: true, state: "missing", url: `${origin}/login` };
    const { opens, service, reports } = setup({ entries: [entry], repairs: true });
    await opens();
    await vi.waitFor(() =>
      expect(reports("entry")).toEqual([
        expect.objectContaining({ outcome: "refused", reason: "target-missing" }),
      ]),
    );
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(service.generateEntry).not.toHaveBeenCalled();
    expect(reports("repair")).toEqual([]);
  });

  it("leaves a page that shows its sign-in by now to the stored recipe", async () => {
    fake.state.entry.inspect = {
      ok: true,
      state: "unique",
      url: `${origin}/login`,
      shows: "sign-in",
    };
    const { opens, reports } = setup({ entries: [entry] });
    await opens();
    await vi.waitFor(() =>
      expect(reports("entry")).toEqual([
        expect.objectContaining({ outcome: "refused", reason: "sign-in-shown" }),
      ]),
    );
    expect(sent("login.entry.press")).toEqual([]);
    expect(fake.state.reconnects).toEqual([]);
  });

  it("neither asks nor presses within an hour of another tab's login", async () => {
    fake.state.pageUrl = `${origin}/signin`;
    fake.state.tabUrls = { 1: `${origin}/login`, 2: fake.state.pageUrl };
    fake.state.observedPath = "/signin";
    fake.state.observed = ["unique", "missing"];
    const login = harness();
    await login.hello({ tab: { id: 2 }, documentId: "tab-2" });
    await vi.waitFor(() =>
      expect(fake.state.storage["pateat.login-attempts.v5"]).toMatchObject([
        { state: "authenticated", document: { tabId: 2 } },
      ]),
    );
    fake.state.pageUrl = `${origin}/login`;
    fake.state.observedPath = "/login";
    fake.state.observed = ["missing"];
    const query = fake.browser.tabs.query;
    fake.browser.tabs.query = async () => [{ id: 1 }, { id: 2 }] as never;
    onTestFinished(() => {
      fake.browser.tabs.query = query;
    });
    const asking = setup();
    // The worker asks both tabs to announce when it starts; only this tab's report counts.
    fake.state.onReconnect = undefined;
    await asking.opens();
    expect(asking.reports("generation")).toEqual([
      expect.objectContaining({ outcome: "skipped", reason: "signed-in-elsewhere" }),
    ]);
    expect(asking.service.generateEntry).not.toHaveBeenCalled();
    const pressing = setup({ entries: [entry] });
    fake.state.onReconnect = undefined;
    await pressing.opens();
    await vi.waitFor(() =>
      expect(pressing.reports("entry")).toEqual([
        expect.objectContaining({ outcome: "refused", reason: "signed-in-elsewhere" }),
      ]),
    );
    expect(sent("login.entry.press")).toEqual([]);
  });

  it("neither asks nor presses while the tab asks after a rejected login", async () => {
    fake.state.session["pateat.login-rejected-asks.v1"] = [{ tabId: 1, origin }];
    const { opens, service, reports } = setup();
    await opens();
    expect(service.generateEntry).not.toHaveBeenCalled();
    expect(reports("generation")).toEqual([
      expect.objectContaining({ outcome: "skipped", reason: "asking" }),
    ]);
  });

  it("generates a form no recipe knows after the entry of its path opened it", async () => {
    fake.state.pageUrl = `${origin}/login?return_to=%2Fbookmarks`;
    fake.state.entry.inspect = { ok: true, state: "unique", url: fake.state.pageUrl };
    fake.state.entry.pressed = { ok: true, signIn: true, start: false, signUp: false };
    const { announce, reports } = setup({ entries: [entry], stored: false });
    let again: unknown;
    fake.state.onReconnect = async () => (again = await announce());
    expect(await announce()).toMatchObject({ reason: "entry" });
    // Offered for generation as a page without an entry.
    await vi.waitFor(() =>
      expect(again).toEqual({
        ok: false,
        reason: "recipe-not-found",
        starts: [],
        generate: true,
      }),
    );
    expect(reports("entry")).toEqual([expect.objectContaining({ outcome: "pressed" })]);
  });

  const passkeyItem = {
    connectionId,
    itemId,
    passkeys: [{ rpId: "login.example", discoverable: true }],
  } as unknown as PasskeyItem;
  it.each([
    ["the page is the next one after a sign-in form", "after-sign-in", {}, {}],
    [
      "no item matches the page",
      "no-vault-match",
      {},
      {
        uris: async () => ({ ok: true, data: uriMatch({ candidates: [] }) }),
      },
    ],
    ["it was asked for within the retry window", "sent", {}, { held: "sent" }],
    [
      "a matching item holds a passkey the page offers",
      "passkey",
      { passkey: true },
      {
        passkeyItems: async () => [passkeyItem],
      },
    ],
  ] as [string, string, object, Parameters<typeof setup>[0]][])(
    "neither asks nor presses where %s",
    async (_name, reason, more, options) => {
      const { opens, h, service, reports } = setup(options);
      if (reason === "after-sign-in")
        await h.login.handle(
          { version: 1, type: "login.document.submitted", token: "synthetic-token" },
          sender({ documentId: "form" }),
        );
      expect(await opens(more)).toMatchObject({ reason: "form-not-ready", starts: [{}] });
      expect(service.generateEntry).not.toHaveBeenCalled();
      expect(reports("generation")).toEqual([
        expect.objectContaining({ outcome: "skipped", reason, page: "entry" }),
      ]);
    },
  );

  it("asks where no matching item holds the passkey the page offers", async () => {
    const { opens, service } = setup();
    expect(await opens({ passkey: true })).toMatchObject({ reason: "entry" });
    await vi.waitFor(() => expect(service.generateEntry).toHaveBeenCalledTimes(1));
  });

  it("asks nothing on a paused site and presses no stored control there", async () => {
    const asking = setup();
    expect(await setPause(asking.h, true)).toMatchObject({ ok: true });
    await asking.opens();
    expect(asking.service.generateEntry).not.toHaveBeenCalled();
    expect(asking.reports("generation")).toEqual([expect.objectContaining({ reason: "paused" })]);
    const pressing = setup({ entries: [entry] });
    expect(await setPause(pressing.h, true)).toMatchObject({ ok: true });
    await pressing.opens({}, { documentId: "second" });
    await vi.waitFor(() =>
      expect(pressing.reports("entry")).toEqual([
        expect.objectContaining({ outcome: "refused", reason: "paused" }),
      ]),
    );
    expect(sent("login.entry.press")).toEqual([]);
  });

  it("neither asks nor presses on a page that shows a learned signed-in marker", async () => {
    const { opens, h, service, reports } = setup();
    h.recipes.recipe.mockResolvedValue({ ...recipe, completion: [{ target: target("avatar") }] });
    fake.state.present = new Set(["avatar"]);
    await opens();
    fake.state.present = undefined;
    expect(service.generateEntry).not.toHaveBeenCalled();
    expect(reports("generation")).toEqual([expect.objectContaining({ reason: "signed-in" })]);
  });

  it("does nothing for a page in a frame, nor for one that only watches its form", async () => {
    const { opens, announce, service } = setup({ entries: [entry] });
    expect(await announce()).toMatchObject({ reason: "form-not-ready" });
    fake.state.tabUrls = { 1: `${origin}/portal` };
    await opens({}, { frameId: 3, documentId: "frame" });
    expect(service.generateEntry).not.toHaveBeenCalled();
    expect(sent("login.entry.inspect")).toEqual([]);
  });

  it("keeps watching after an abstention, so a form the person opens still starts", async () => {
    const { opens, announce, reports } = setup({
      answer: { outcome: "abstained", reason: "no-login-form" },
    });
    expect(await opens()).toMatchObject({ reason: "entry", starts: [{}] });
    await vi.waitFor(() =>
      expect(reports("generation").at(-1)).toMatchObject({ outcome: "abstained" }),
    );
    expect(await announce({ start: { path: "/login" } })).toMatchObject({ ok: true });
  });
});
