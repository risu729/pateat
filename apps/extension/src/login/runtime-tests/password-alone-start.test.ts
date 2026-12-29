import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  fillsNoIdentifier,
  parseLoginRecipe,
  startRoutes,
  type LoginRecipe,
  type LoginStep,
} from "@pateat/contracts";
import * as v from "valibot";
import { manualOfferResponseSchema } from "../manual-wire";
import { createRecipeRepairs } from "../repair";
import type { LoginGeneration } from "../runtime/deps";
import type { GenerationOutcome, LoginReport } from "../runtime/report";
import { passkeyInstead, type LoginReadiness } from "../wire";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const {
  origin,
  connectionId,
  itemId,
  otherItemId,
  target,
  uriMatch,
  harness,
  shownHello,
  realTime,
  sender,
} = createRuntimeTestHarness(fake);

// JAL's sign-in pages share one path (#2342): a page that asks for the member number first, one
// that asks for a remembered member's password alone, a code page that reuses the password
// field's ID, and the ordinary form with the number above the password, whose number input
// has another ID. The recipe's three layouts were learned on the first three.
const id = "gen-0123456789abcdef0123456789abcdef";
const layoutOf = (layout: string, fields: [slot: string, at: string][], button: string) =>
  parseLoginRecipe({
    version: 1,
    id,
    revision: 5,
    origin,
    pageKind: "sign-in",
    layout,
    slots: fields.map(([slot]) => slot),
    steps: [
      {
        kind: "fill",
        path: "/signin",
        fields: fields.map(([slot, at]) => ({ slot, target: target(at) })),
      },
      {
        kind: "click",
        path: "/signin",
        target: target(button),
        purpose: fields.some(([slot]) => slot !== "username") ? "submit" : "advance",
      },
    ],
    maxSubmissions: 1,
  });
const code = layoutOf("1000", [["totp", "password"]], "send");
const number = layoutOf("2000", [["username", "number"]], "login");
const passwordOnly = layoutOf("3000", [["password", "password"]], "login");
const whole = layoutOf(
  "4000",
  [
    ["username", "number-1"],
    ["password", "password"],
  ],
  "login",
);

describe("a layout that types a password and no identifier (ADR 0049, #2342)", () => {
  afterEach(() => {
    for (const listener of fake.state.removed.splice(0)) listener(1);
    fake.state.awaitReply = undefined;
    fake.state.onExecute = undefined;
  });
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.badges = {};
    fake.state.reconnects = [];
    fake.state.onReconnect = undefined;
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.pageUrl = "https://login.example/signin";
    fake.state.tabUrls = {};
    fake.state.observedPath = "/signin";
    fake.state.unusable = new Set();
    fake.state.unobservable = new Set();
    fake.state.awaited = { ok: true };
    fake.state.gone = new Set();
    fake.state.signs = undefined;
    fake.state.loaded = true;
    fake.state.disabled = new Set();
    fake.state.responses = undefined;
    fake.state.tabUrls = {};
    fake.state.extracted = {
      login: {
        ok: true,
        observation: {
          version: 1,
          origin,
          path: "/signin",
          language: "ja",
          complete: true,
          candidates: [
            { id: "c1", role: "text", target: target("number-1"), autocomplete: "username" },
            { id: "c2", role: "password", target: target("password") },
            { id: "c3", role: "button", target: target("login"), label: "ログイン" },
          ],
        },
      },
    };
  });

  /** The page shows `present`; `asks` when an identifier input stands empty above its password. */
  const shows = (present: string[], asks: boolean) => {
    fake.state.present = new Set(present);
    fake.state.awaitReply = (asked) => {
      const { targets, alone, orPasskey } = asked as unknown as LoginReadiness;
      const pressable = (value: string) =>
        fake.state.present!.has(value) && !fake.state.disabled.has(value);
      if (!targets.every((entry) => fake.state.present!.has(entry.value)))
        return { ok: false, reason: "timeout", miss: "missing" };
      const passkey =
        orPasskey?.known.some((entry) => pressable(entry.value)) ||
        (orPasskey?.learn && pressable("passkey-button"));
      return alone && asks && !passkey
        ? { ok: false, reason: "timeout", miss: "identifier" }
        : { ok: true };
    };
  };
  const formPage = () => shows(["number-1", "password", "login"], true);
  const passwordPage = () => shows(["password", "login"], false);

  function setup(
    layouts: LoginRecipe[],
    answer?: () => GenerationOutcome,
    {
      passkey = false,
      totp = true,
      onStart,
      ...given
    }: { passkey?: boolean; totp?: boolean; onStart?: () => void } & Parameters<
      typeof harness
    >[1] = {},
  ) {
    const reports: LoginReport[] = [];
    const generation = {
      available: vi.fn<LoginGeneration["available"]>(async () => true),
      generate: vi.fn<LoginGeneration["generate"]>(async (_request, sent) => {
        sent?.();
        return answer?.() ?? { outcome: "abstained", reason: "ambiguous" };
      }),
      generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
      judge: vi.fn<LoginGeneration["judge"]>(async () => ({ verdict: "unclear" })),
      slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
    };
    const h = harness(
      { siteDefaults: [], bindings: [] },
      {
        allowedOrigins: [],
        username: true,
        report: (entry) => {
          reports.push(entry);
          if (entry.type === "start") onStart?.();
        },
        passkeys: async () => ({ passkey, discoverable: passkey }),
        generation,
        repairs: createRecipeRepairs({
          read: async () => fake.state.storage["repairs"],
          write: async (value) => {
            fake.state.storage["repairs"] = value;
          },
        }),
        uris: async () => ({ ok: true as const, data: uriMatch() }),
        ...given,
      },
    );
    // The item also makes the codes the code page's layout types.
    const original = h.store.handle.getMockImplementation()!;
    h.store.handle.mockImplementation(async () => {
      const response = await original();
      if (response.ok && totp)
        response.catalog.connections[0]!.items[0]!.fields.push({
          id: "login.totp-code",
          label: "Verification code",
          name: null,
          kind: "otp",
        } as never);
      return response;
    });
    const hold = (held: LoginRecipe[]) => {
      h.recipes.recipe.mockImplementation(
        async (at: string, path: string, _id?: string, layout?: string) =>
          at === origin && path === "/signin"
            ? (held.find((entry) => entry.layout === layout) ?? held.at(-1))
            : undefined,
      );
      const routes = held.flatMap(startRoutes);
      const orPasskey = passkeyInstead(
        held.filter((recipe) => startRoutes(recipe).some(fillsNoIdentifier)),
        "/signin",
      );
      h.recipes.starts.mockResolvedValue([
        {
          path: "/signin",
          steps: routes.filter((steps) => !fillsNoIdentifier(steps)).map((steps) => steps[0]!),
          alone: routes.filter(fillsNoIdentifier).map((steps) => steps[0]!),
          ...(orPasskey ? { orPasskey } : {}),
        },
      ]);
      Object.assign(h.recipes, {
        layouts: vi.fn(async () =>
          held.map((recipe) => ({ recipe, createdAt: Number(recipe.layout) })),
        ),
        layoutsOf: vi.fn(async () => held),
      });
    };
    hold(layouts);
    return { h, hold, generation, reports };
  }
  const executed = () =>
    fake.state.messages
      .filter((entry) => entry.type === "login.execute")
      .map((entry) => {
        const { step } = (entry as unknown as { operation: { step: LoginStep } }).operation;
        return step.kind === "fill"
          ? `fill:${step.fields.map((field) => `${field.slot}@${field.target.value}`).join(",")}`
          : `click:${step.kind === "click" ? step.target.value : ""}`;
      });
  const started = (reports: LoginReport[]) =>
    reports.flatMap((entry) => (entry.type === "start" ? [entry.layout] : []));

  it("starts none of them on the form with the number, sends it for repair and signs in with the answer", async () => {
    formPage();
    const { h, hold, generation, reports } = setup([code, number, passwordOnly], () => {
      // Three layouts at most: the least recently used, here the code page's, goes.
      const repaired = [number, passwordOnly, whole].map((layout) => ({ ...layout, revision: 6 }));
      hold(repaired);
      return { outcome: "recipe", recipe: repaired[2]! };
    });
    // The page shows no ready step: it reports what it missed after the step wait.
    const answer = await shownHello(
      h,
      {},
      { miss: { missing: [target("number")], identifier: true, status: 200 } },
    );
    expect(answer).toMatchObject({ ok: false, reason: "form-not-ready" });
    const watched = (answer as { starts: LoginReadiness[] }).starts;
    expect(watched.map((start) => [start.targets[0]!.value, start.alone])).toEqual([
      ["number", undefined],
      ["password", true],
      ["password", true],
    ]);
    await vi.waitFor(() =>
      expect(fake.state.messages.map((entry) => entry.type)).toContain("login.reconnect"),
    );
    expect(generation.generate).toHaveBeenCalledOnce();
    expect(generation.generate.mock.calls[0]![0]).toMatchObject({ repair: { recipeId: id } });
    expect(reports).toContainEqual(expect.objectContaining({ type: "repair", outcome: "due" }));
    expect(reports).toContainEqual(
      expect.objectContaining({ detail: "first-step-missing", startMiss: "identifier" }),
    );
    expect(executed()).toEqual([]);
    // The page announces again: the layout with both fields runs, though the other's password
    // field and button show too.
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() =>
      expect(executed()).toEqual(["fill:username@number-1,password@password", "click:login"]),
    );
    expect(started(reports)).toEqual(["4000"]);
  });

  it("keeps the day's repair while the saved username is too long for the number's input (#2541)", async () => {
    formPage();
    const [input] = (fake.state.extracted["login"] as { observation: { candidates: object[] } })
      .observation.candidates;
    Object.assign(input!, { maxLength: 7 });
    const { h, generation, reports } = setup([passwordOnly], undefined, {
      totp: false,
      custom: [],
    });
    const username = vi.fn(() => "user@login.example");
    h.fields.mockImplementation(async ({ fieldId }) =>
      fieldId === "login.username" ? username() : "synthetic-secret",
    );
    const visit = (documentId: string) =>
      shownHello(h, { documentId }, { miss: { missing: [], identifier: true, status: 200 } });
    await visit("document-1");
    await vi.waitFor(() =>
      expect(reports).toContainEqual({
        type: "generation",
        tabId: 1,
        origin,
        outcome: "skipped",
        reason: "username-too-long",
        page: "repair",
        usernameTooLong: { length: 18, maxLength: 7 },
      }),
    );
    expect(generation.generate).not.toHaveBeenCalled();
    // Corrected in the vault: the page's next load the same day is sent.
    username.mockReturnValue("0001234");
    await visit("document-2");
    await vi.waitFor(() => expect(generation.generate).toHaveBeenCalledOnce());
    expect(generation.generate.mock.calls[0]![0]).toMatchObject({
      repair: { recipeId: id },
      slots: [{ id: "username", valueShape: { length: 7 } }, { id: "password" }],
    });
  });

  it.each([
    ["before", false],
    ["after", true],
  ])(
    "keeps it also when Log in now is pressed %s the page's own report (#2541)",
    async (_when, reported) => {
      realTime();
      formPage();
      const [input] = (fake.state.extracted["login"] as { observation: { candidates: object[] } })
        .observation.candidates;
      Object.assign(input!, { maxLength: 7 });
      const { h, generation, reports } = setup([passwordOnly], undefined, {
        totp: false,
        custom: [],
      });
      const popup = {
        id: "synthetic-extension",
        url: "chrome-extension://synthetic-extension/popup.html",
      };
      const visit = () =>
        shownHello(h, {}, { miss: { missing: [], identifier: true, status: 200 } });
      await (reported ? visit() : h.hello());
      if (reported)
        await vi.waitFor(() =>
          expect(reports).toContainEqual(expect.objectContaining({ reason: "username-too-long" })),
        );
      const get = async () =>
        v.parse(
          manualOfferResponseSchema,
          await h.login.handle({ version: 1, type: "login.manual.get", tabId: 1 }, popup),
        );
      const offered = await get();
      if (!offered.ok || !offered.targets[0]) throw new Error("No offered page");
      fake.state.onReconnect = visit;
      const { document, scope } = offered.targets[0];
      await h.login.handle(
        {
          version: 1,
          type: "login.manual.start",
          requestId: "manual-request",
          document,
          scope,
          connectionId,
          itemId,
        },
        popup,
      );
      await vi.waitFor(async () =>
        expect(await get()).toMatchObject({
          status: { state: "blocked", reason: "username-too-long" },
        }),
      );
      expect(generation.generate).not.toHaveBeenCalled();
      expect(fake.state.storage["repairs"]).toEqual({
        version: 1,
        recipes: [{ recipeId: id, revision: 5, documentId: "synthetic-document" }],
      });
    },
  );

  it("still starts it on the page that asks for the password alone", async () => {
    passwordPage();
    const { h, reports } = setup([code, passwordOnly, whole]);
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(executed()).toEqual(["fill:password@password", "click:login"]));
    expect(started(reports)).toEqual(["3000"]);
  });

  it("does not rank it first when the other layout's button is reworded", async () => {
    // One element of the layout with both fields is missing and none of the other's.
    formPage();
    const reworded = {
      ...whole,
      steps: [whole.steps[0]!, { ...whole.steps[1]!, target: target("old-login") }],
    } as LoginRecipe;
    const { h, reports } = setup([code, passwordOnly, reworded]);
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(started(reports)).toEqual(["4000"]));
    await vi.waitFor(() => expect(executed()[0]).toBe("fill:username@number-1,password@password"));
  });

  it("waits once and types nothing when the form asks for the number after the login started", async () => {
    // The page announced its password alone and showed the number input before the fill.
    passwordPage();
    const { h, generation, reports } = setup([passwordOnly], undefined, { onStart: formPage });
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() =>
      expect(Object.values(fake.state.storage).flat()).toContainEqual(
        expect.objectContaining({ state: "blocked", outcome: "retry-limit" }),
      ),
    );
    expect(
      reports.filter((entry) => entry.type === "attempt" && entry.cause === "elements-timeout"),
    ).toEqual([expect.objectContaining({ reason: "identifier" })]);
    expect(executed()).toEqual([]);
    expect(JSON.stringify(reports)).not.toContain("credential-rejected");
    // The page goes for repair as one that never showed a ready first step.
    await vi.waitFor(() => expect(generation.generate).toHaveBeenCalledOnce());
    expect(generation.generate.mock.calls[0]![0]).toMatchObject({ repair: { recipeId: id } });
    // The page stays the ended login's.
    expect(Object.values(fake.state.storage).flat()).toContainEqual(
      expect.objectContaining({ state: "blocked", outcome: "retry-limit" }),
    );
  });

  it("keeps the day's repair for a username too long also once the login started (#2541)", async () => {
    passwordPage();
    const [input] = (fake.state.extracted["login"] as { observation: { candidates: object[] } })
      .observation.candidates;
    Object.assign(input!, { maxLength: 7 });
    const { h, generation, reports } = setup([passwordOnly], undefined, {
      totp: false,
      custom: [],
      onStart: formPage,
    });
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() =>
      expect(reports).toContainEqual(
        expect.objectContaining({ outcome: "skipped", reason: "username-too-long" }),
      ),
    );
    expect(generation.generate).not.toHaveBeenCalled();
    expect(executed()).toEqual([]);
  });

  describe("sends nothing of a page the number shows on once the login started", () => {
    const signs = { password: true, code: false, captcha: false, invalid: false, alert: false };
    const skipped = async (
      reason: string,
      {
        recipe = passwordOnly,
        meanwhile,
        ...given
      }: { recipe?: LoginRecipe; meanwhile: Meanwhile } & Parameters<typeof setup>[2],
    ) => {
      passwordPage();
      const run = setup([recipe], undefined, {
        ...given,
        onStart: () => {
          formPage();
          void meanwhile(run.h);
        },
      });
      expect(await run.h.hello()).toEqual({ ok: true });
      await vi.waitFor(() =>
        expect(run.reports.filter((entry) => entry.type === "repair")).toEqual([
          expect.objectContaining({ outcome: "skipped", reason }),
        ]),
      );
      expect(run.generation.generate).not.toHaveBeenCalled();
      expect(executed()).toEqual([]);
      // A page left to the person does not spend the document's one repair.
      if (reason !== "no-vault-match") expect(fake.state.storage["repairs"]).toBeUndefined();
    };
    type Meanwhile = (h: ReturnType<typeof setup>["h"]) => unknown;

    it("after a step of the person's own", () =>
      skipped("person-step", {
        meanwhile: (h) =>
          h.login.handle(
            {
              version: 1,
              type: "login.document.person-step",
              token: "synthetic-token",
              path: "/signin",
            },
            sender(),
          ),
      }));

    it("when the login's own item no longer matches, as its username would not be hidden", () => {
      let moved = false;
      return skipped("no-vault-match", {
        uris: async () => ({
          ok: true as const,
          data: uriMatch(
            moved
              ? { candidates: [{ itemId: otherItemId, matches: [{ uriIndex: 0, match: 0 }] }] }
              : {},
          ),
        }),
        meanwhile: () => void (moved = true),
      });
    });

    it("under a CAPTCHA the person has not solved", () =>
      skipped("captcha", {
        meanwhile: () => {
          fake.state.signs = { ...signs, captcha: true, captchaUnsolved: true };
        },
      }));
  });

  it("types nothing when a login resumed in a new document finds the form with the number", async () => {
    passwordPage();
    const { h, reports } = setup([passwordOnly], undefined, {
      onStart: () => void fake.state.gone.add("synthetic-document"),
    });
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(started(reports)).toEqual(["3000"]));
    formPage();
    expect(await h.hello({ documentId: "second-document" })).toEqual({ ok: true });
    await vi.waitFor(() =>
      expect(Object.values(fake.state.storage).flat()).toContainEqual(
        expect.objectContaining({ state: "blocked", outcome: "retry-limit", stepIndex: 0 }),
      ),
    );
    expect(reports).toContainEqual(
      expect.objectContaining({ cause: "elements-timeout", reason: "identifier" }),
    );
    expect(started(reports)).toEqual(["3000"]);
    expect(executed()).toEqual([]);
  });

  describe("while the tab asks for an account (ADR 0021 D)", () => {
    beforeEach(() => {
      fake.state.session["pateat.login-stopped-asks.v1"] = [{ tabId: 1, origin }];
    });

    it("fills the page that asks for the password alone", async () => {
      passwordPage();
      const { h } = setup([passwordOnly]);
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() => expect(executed()).toEqual(["fill:password@password"]));
    });

    it.each([false, true])(
      "fills nothing on the form with the number (passkey: %s)",
      async (passkey) => {
        shows(["number-1", "password", "login", "passkey-button"], true);
        const { h, reports } = setup([passwordOnly], undefined, { passkey });
        const answer = (await h.hello()) as { starts: LoginReadiness[] };
        expect(answer).toMatchObject({ ok: false, reason: "form-not-ready" });
        expect(answer.starts).toEqual([expect.objectContaining({ alone: true })]);
        expect(started(reports)).toEqual([]);
        expect(executed()).toEqual([]);
      },
    );

    it("fills the layout that types both", async () => {
      formPage();
      const { h } = setup([passwordOnly, whole]);
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() =>
        expect(executed()).toEqual(["fill:username@number-1,password@password"]),
      );
    });
  });

  describe("in a frame of the tab's page (ADR 0086)", () => {
    const top = "https://portal.example/account";
    const frame = { frameId: 3, documentId: "frame-one", tab: { id: 1, url: top } };
    // Both the frame's and the tab's URL match the item.
    const uris = async (_connection: string, url: string) => ({
      ok: true as const,
      data: uriMatch({ targetOrigin: new URL(url).origin }),
    });
    beforeEach(() => {
      fake.state.tabUrls[1] = top;
    });

    it("starts the password alone where the form asks for no number", async () => {
      passwordPage();
      const { h } = setup([passwordOnly], undefined, { uris });
      await h.hello({ documentId: "page-one", url: top }, false);
      expect(await h.hello(frame)).toEqual({ ok: true });
      await vi.waitFor(() => expect(executed()).toEqual(["fill:password@password", "click:login"]));
    });

    it.each([
      [
        "bars a button its account cannot take",
        { passkey: { path: "/signin", target: target("passkey-button") } },
        false,
        [
          ["passkey-button", true],
          ["password", undefined],
        ],
      ],
      // A login presses a button in place of its password only in the tab's own page.
      [
        "presses no button in place of the password",
        {
          handlers: [{ kind: "passkey", path: "/signin", target: target("passkey-button") }],
        },
        true,
        [["password", undefined]],
      ],
    ])("starts nothing beside the number, and %s", async (_, more, passkey, watched) => {
      shows(["number-1", "password", "login", "passkey-button"], true);
      const layout = parseLoginRecipe({ ...passwordOnly, ...more });
      const { h, reports } = setup([layout], undefined, { passkey, uris });
      await h.hello({ documentId: "page-one", url: top }, false);
      const answer = (await h.hello(frame)) as { starts: LoginReadiness[] };
      expect(answer).toMatchObject({ ok: false, reason: "form-not-ready" });
      expect(answer.starts.map((start) => [start.targets[0]!.value, start.barred])).toEqual(
        watched,
      );
      expect(answer.starts.some((start) => start.orPasskey)).toBe(false);
      expect(started(reports)).toEqual([]);
      expect(executed()).toEqual([]);
    });
  });

  describe("beside a passkey button a login presses first (ADR 0036)", () => {
    const button = target("passkey-button");
    const handler = { kind: "passkey" as const, path: "/signin", target: button };
    const known = parseLoginRecipe({ ...passwordOnly, handlers: [handler] });
    const page = () => shows(["number-1", "password", "login", button.value], true);
    const signsIn = () => {
      fake.state.onExecute = async (message) => {
        const { step } = message["operation"] as { step: LoginStep };
        if (step.kind !== "click" || step.target.value !== button.value) return;
        fake.state.observedPath = "/home";
        fake.state.present = new Set(["logout"]);
      };
    };
    const blocked = () =>
      vi.waitFor(() =>
        expect(Object.values(fake.state.storage).flat()).toContainEqual(
          expect.objectContaining({ state: "blocked", outcome: "retry-limit" }),
        ),
      );
    const describesButton = () => {
      const { login } = fake.state.extracted as Record<
        string,
        { ok: true; observation: { candidates: unknown[] } }
      >;
      const { observation } = login!;
      fake.state.extracted["signed-in"] = {
        ok: true,
        observation: {
          ...observation,
          candidates: [
            ...observation.candidates,
            { id: "c4", role: "button", target: button, label: "パスキーでログイン" },
          ],
        },
      };
    };

    it("presses the recipe's handler and types nothing", async () => {
      page();
      signsIn();
      const { h, generation, reports } = setup([code, number, known], undefined, { passkey: true });
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() => expect(executed()).toEqual([`click:${button.value}`]));
      expect(started(reports)).toEqual(["3000"]);
      expect(generation.judge.mock.calls.filter((call) => call[7] === true)).toEqual([]);
      expect(generation.generate).not.toHaveBeenCalled();
    });

    it("learns a button the recipe does not know, and presses it", async () => {
      page();
      signsIn();
      describesButton();
      const { h, generation } = setup([passwordOnly], undefined, { passkey: true });
      generation.judge.mockResolvedValue({
        verdict: "challenge",
        recipe: { ...known, revision: 6 },
      });
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() => expect(executed()).toEqual([`click:${button.value}`]));
      expect(generation.judge).toHaveBeenCalled();
    });

    it("ends as the form it is, and sends it for repair, when it learns none", async () => {
      page();
      describesButton();
      const { h, generation, reports } = setup([passwordOnly], undefined, { passkey: true });
      expect(await h.hello()).toEqual({ ok: true });
      await blocked();
      expect(generation.judge).toHaveBeenCalledOnce();
      expect(executed()).toEqual([]);
      expect(reports).toContainEqual(
        expect.objectContaining({ cause: "elements-timeout", reason: "identifier" }),
      );
      await vi.waitFor(() => expect(generation.generate).toHaveBeenCalledOnce());
      expect(generation.generate.mock.calls[0]![0]).toMatchObject({ repair: { recipeId: id } });
    });

    it("ends so, too, when the button went once the login started", async () => {
      page();
      const { h, generation } = setup([known], undefined, { passkey: true, onStart: formPage });
      expect(await h.hello()).toEqual({ ok: true });
      await blocked();
      expect(executed()).toEqual([]);
      await vi.waitFor(() => expect(generation.generate).toHaveBeenCalledOnce());
    });

    it("still types the password where the form asks for no number and the button is disabled", async () => {
      shows(["password", "login", button.value], false);
      fake.state.disabled = new Set([button.value]);
      const { h } = setup([known], undefined, { passkey: true });
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() => expect(executed()).toEqual(["fill:password@password", "click:login"]));
    });

    it.each([
      ["holds no passkey", { passkey: false, discoverable: false }, false],
      ["holds one the page must ask for by the account", { passkey: true, discoverable: false }],
      ["finds the button disabled", { passkey: true, discoverable: true }, true],
    ] as const)("starts nothing for an item that %s", async (_, facts, disabled = false) => {
      page();
      if (disabled) fake.state.disabled = new Set([button.value]);
      const { h, generation, reports } = setup([number, known], undefined, {
        passkeys: async () => facts,
      });
      const answer = (await h.hello()) as { starts: LoginReadiness[] };
      expect(answer).toMatchObject({ ok: false, reason: "form-not-ready" });
      // The page announces the button no more, and reports the number it asks for.
      expect(answer.starts.map((start) => [start.targets[0]!.value, start.orPasskey])).toEqual([
        ["number", undefined],
        ["password", undefined],
      ]);
      expect(started(reports)).toEqual([]);
      await shownHello(
        h,
        {},
        { miss: { missing: [target("number")], identifier: true, status: 200 } },
      );
      await vi.waitFor(() => expect(generation.generate).toHaveBeenCalledOnce());
      expect(executed()).toEqual([]);
    });

    it.each([
      ["a handler", known],
      [
        "the layout's own route",
        parseLoginRecipe({
          ...passwordOnly,
          passkey: { path: "/signin", target: button },
        }),
      ],
    ])(
      "ends as the form it is when the press of %s leads to no passkey request",
      async (_, recipe) => {
        page();
        fake.state.signs = {
          password: true,
          code: false,
          captcha: false,
          invalid: false,
          alert: false,
        };
        const { h, generation, reports } = setup([number, recipe], undefined, { passkey: true });
        expect(await h.hello()).toEqual({ ok: true });
        await vi.waitFor(() => expect(executed()).toEqual([`click:${button.value}`]));
        fake.state.responses = { quietMs: 3_000 };
        await vi.waitFor(() =>
          expect(Object.values(fake.state.storage).flat()).toContainEqual(
            expect.objectContaining({ state: "watching" }),
          ),
        );
        expect(reports).toContainEqual(
          expect.objectContaining({ cause: "elements-timeout", reason: "identifier" }),
        );
        await vi.waitFor(() => expect(generation.generate).toHaveBeenCalledOnce());
        expect(generation.generate.mock.calls[0]![0]).toMatchObject({ repair: { recipeId: id } });
        expect(executed()).toEqual([`click:${button.value}`]);
      },
    );
  });

  it("lets the refusal of a layout whose own first step shows stand", async () => {
    // The item has no username field, so the layout that fits the page cannot run.
    const button = target("passkey-button");
    const withButton = parseLoginRecipe({
      ...passwordOnly,
      layout: "5000",
      passkey: { path: "/signin", target: button },
    });
    shows(["number-1", "password", "login", button.value], true);
    const { h, generation, reports } = setup([whole, withButton], undefined, { username: false });
    expect(await h.hello()).toEqual({ ok: false, reason: "field-missing" });
    expect(started(reports)).toEqual([]);
    expect(executed()).toEqual([]);
    expect(generation.generate).not.toHaveBeenCalled();
  });

  describe("beside a later step of another layout on the same page", () => {
    /** Asks for the email first, then in place for `fields`. */
    const afterEmail = (layout: string, fields: [slot: string, at: string][]) => {
      const last = layoutOf(layout, fields, "login");
      return parseLoginRecipe({
        ...last,
        slots: ["username", "password"],
        steps: [...layoutOf(layout, [["username", "email"]], "next").steps, ...last.steps],
        maxSubmissions: 2,
      });
    };
    const both = afterEmail("6000", [
      ["username", "number-1"],
      ["password", "password"],
    ]);
    const start = (layouts: LoginRecipe[], onStart?: () => void) => {
      const run = setup(layouts, undefined, onStart ? { onStart } : {});
      Object.assign(run.h.recipes, { later: vi.fn(async () => layouts) });
      return run;
    };

    it("starts at the later step that types both, though its first step is there", async () => {
      formPage();
      const { h, reports } = start([passwordOnly, both]);
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() =>
        expect(executed()[0]).toBe("fill:username@number-1,password@password"),
      );
      expect(reports.find((entry) => entry.type === "start")).toMatchObject({
        layout: "6000",
        startStep: 2,
      });
    });

    it("does not go on with a layout that types a password alone where the login started", async () => {
      formPage();
      // The page renders its number input anew, under another ID, once the login started.
      const { h, reports } = start([afterEmail("5500", [["password", "password"]]), both], () =>
        shows(["number-2", "password", "login"], true),
      );
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() =>
        expect(Object.values(fake.state.storage).flat()).toContainEqual(
          expect.objectContaining({ layout: "6000", startStep: 2, outcome: "retry-limit" }),
        ),
      );
      expect(executed()).toEqual([]);
      expect(
        reports.filter((entry) => entry.type === "attempt" && entry.layoutFrom !== undefined),
      ).toEqual([]);
    });
  });

  describe("beside a passkey button the page shows too", () => {
    const button = target("passkey-button");
    const withButton = parseLoginRecipe({
      ...passwordOnly,
      layout: "5000",
      passkey: { path: "/signin", target: button },
    });
    const both = () => shows(["number-1", "password", "login", button.value], true);

    it("starts nothing for an item without a passkey, and sends the page for repair", async () => {
      both();
      const { h, hold, generation, reports } = setup([withButton], () => {
        hold([withButton, whole].map((layout) => ({ ...layout, revision: 6 })));
        return { outcome: "recipe", recipe: { ...whole, revision: 6 } };
      });
      // The button is a ready first step, so the page announces a start.
      const answer = (await h.hello()) as { starts: LoginReadiness[] };
      expect(answer).toMatchObject({ ok: false, reason: "form-not-ready" });
      // The account cannot take the button's route: the page announces it no more, and
      // reports it missing once the step wait passed.
      expect(answer.starts).toEqual([
        expect.objectContaining({ targets: [button], barred: true }),
        expect.objectContaining({ targets: [target("password")], alone: true }),
      ]);
      expect(answer.starts[1]).not.toHaveProperty("barred");
      expect(started(reports)).toEqual([]);
      expect(generation.generate).not.toHaveBeenCalled();
      await shownHello(h, {}, { miss: { missing: [button], identifier: true, status: 200 } });
      await vi.waitFor(() =>
        expect(fake.state.messages.map((entry) => entry.type)).toContain("login.reconnect"),
      );
      expect(generation.generate).toHaveBeenCalledOnce();
      expect(reports).toContainEqual(
        expect.objectContaining({ detail: "first-step-missing", startMiss: "identifier" }),
      );
      expect(executed()).toEqual([]);
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() =>
        expect(executed()).toEqual(["fill:username@number-1,password@password", "click:login"]),
      );
    });

    it("leaves the page to the layout that types both", async () => {
      both();
      const { h, reports } = setup([number, whole, withButton]);
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() =>
        expect(executed()).toEqual(["fill:username@number-1,password@password", "click:login"]),
      );
      expect(started(reports)).toEqual(["4000"]);
    });

    it("leaves it so also when more of its own elements show", async () => {
      shows(["number-1", "password", "keep", "login", button.value], true);
      const keeping = parseLoginRecipe({
        ...withButton,
        steps: [
          withButton.steps[0]!,
          { kind: "click", path: "/signin", target: target("keep"), purpose: "advance" },
          withButton.steps[1]!,
        ],
        maxSubmissions: 2,
      });
      const { h, reports } = setup([number, whole, keeping]);
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() =>
        expect(executed()[0]).toBe("fill:username@number-1,password@password"),
      );
      expect(started(reports)).toEqual(["4000"]);
    });

    it("starts no other layout whose own first step does not show", async () => {
      both();
      const { h, reports } = setup([number, withButton]);
      const answer = (await h.hello()) as { starts: LoginReadiness[] };
      expect(answer).toMatchObject({ ok: false, reason: "form-not-ready" });
      // Its step is one the account can take, once it shows.
      expect(answer.starts.map((start) => [start.targets[0]!.value, start.barred])).toEqual([
        ["number", undefined],
        [button.value, true],
        ["password", undefined],
      ]);
      expect(started(reports)).toEqual([]);
    });

    it("sends the page for repair, too, when the number shows once the login started", async () => {
      // The button of the layout's own route shows, and is no step this account may take.
      shows(["password", "login", button.value], false);
      const { h, generation, reports } = setup([withButton], undefined, { onStart: both });
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() => expect(generation.generate).toHaveBeenCalledOnce());
      expect(generation.generate.mock.calls[0]![0]).toMatchObject({ repair: { recipeId: id } });
      expect(started(reports)).toEqual(["5000"]);
      expect(reports.filter((entry) => entry.type === "repair")).toEqual([
        expect.objectContaining({ outcome: "due" }),
      ]);
      expect(Object.values(fake.state.storage).flat()).toContainEqual(
        expect.objectContaining({ state: "blocked", outcome: "retry-limit" }),
      );
      expect(executed()).toEqual([]);
    });

    it("lets no refusal stand for the button alone", async () => {
      // The item makes no codes and holds no passkey, so the code page's layout cannot run.
      const codeButton = parseLoginRecipe({
        ...code,
        passkey: { path: "/signin", target: button },
      });
      both();
      const { h, generation, reports } = setup([passwordOnly, codeButton], undefined, {
        totp: false,
      });
      const answer = (await h.hello()) as { starts: LoginReadiness[] };
      expect(answer).toMatchObject({ ok: false, reason: "form-not-ready" });
      expect(started(reports)).toEqual([]);
      await shownHello(h, {}, { miss: { missing: [button], identifier: true, status: 200 } });
      await vi.waitFor(() => expect(generation.generate).toHaveBeenCalledOnce());
      expect(generation.generate.mock.calls[0]![0]).toMatchObject({ repair: { recipeId: id } });
      expect(executed()).toEqual([]);
    });

    it("still presses it for an item that holds a passkey", async () => {
      both();
      const { h, reports } = setup([number, whole, withButton], undefined, { passkey: true });
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() => expect(executed()[0]).toBe(`click:${button.value}`));
      expect(started(reports)).toEqual(["5000"]);
    });
  });
});
