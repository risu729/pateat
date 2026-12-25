// A verification page that asks for a second password, on a site whose only item signs in
// through an IdP (#2262): no entry for the IdP is there, so no SSO offer waits on it, and
// the page is classified and then filled as any verification of the only matching account.
import * as v from "valibot";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LoginStep, type SsoRecipeDocument } from "@pateat/contracts";
import { ssoResponseSchema } from "../sso-wire";
import type { LoginGeneration, LoginRecipeStart } from "../runtime/deps";
import type { GenerationOutcome } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { confirmationFixture } = await import("./confirmation-fixture");
const {
  harness,
  attemptKey,
  authenticated,
  origin,
  connectionId,
  itemId,
  otherItemId,
  target,
  uris,
  popup,
  executes,
  confirmations,
  cached,
  settled,
  sender,
} = confirmationFixture(fake);

const idp = "https://idp.example";
const second = "第2パスワード";
const field = { id: "password", role: "password", target: target("password") };
const press = { id: "login", role: "button", target: target("login"), label: "再認証" };
const original = fake.browser.tabs.sendMessage;
let prepared: unknown[] = [];

const shows = (id: string) => ({
  path: "/confirm",
  require: "fillable" as const,
  targets: [target(id)],
});

/** The page's recipe once it came back as a verification: it fills the custom field. */
const verification = () => {
  const recipe = cached();
  return parseLoginRecipe({
    ...recipe,
    slots: [second],
    steps: [
      { kind: "fill", path: "/confirm", fields: [{ slot: second, target: target("password") }] },
      ...recipe.steps.filter((step: LoginStep) => step.kind === "click"),
    ],
  });
};

function setup(
  options: {
    candidates?: unknown[];
    complete?: boolean;
    custom?: NonNullable<Parameters<typeof harness>[1]>["custom"];
    available?: Awaited<ReturnType<LoginGeneration["available"]>>;
    outcome?: GenerationOutcome;
    /** The site's login recipe, with what a login may start at on the page. */
    starts?: LoginRecipeStart[];
  } = {},
) {
  const data = { sourceEvidence: "E".repeat(43), policyRevision: 1 };
  const sso = {
    describe: vi.fn(async () => ({
      ok: true as const,
      data: { ...data, methods: [{ method: { number: 1 }, form: "url", automatic: true }] },
    })),
    candidates: vi.fn(async () => ({
      ok: true as const,
      data: {
        ...data,
        candidates: [
          {
            account: { connectionId, itemId: otherItemId },
            snapshotId: "b0000000-0000-4000-8000-000000000001",
            origins: [idp],
          },
        ],
      },
    })),
    validate: vi.fn(async () => ({ ok: true as const, data: { ...data, candidates: [] } })),
  };
  const generation = {
    available: vi.fn<LoginGeneration["available"]>(async () => options.available ?? true),
    generate: vi.fn<LoginGeneration["generate"]>(async (_request, sent) => {
      sent?.();
      return options.outcome ?? { outcome: "abstained", reason: "ambiguous" };
    }),
    generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
    judge: vi.fn<LoginGeneration["judge"]>(),
    // The recipe's own slot names the custom field it was generated for.
    slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => [
      { slot: second, field: { custom: second } },
    ]),
  };
  const h = harness(
    {},
    {
      uris,
      custom: options.custom ?? [
        { name: "SSO", kind: "text" },
        { name: second, kind: "hidden" },
      ],
      username: true,
      otherUsername: true,
      otherLabel: "Acme",
      sso: sso as never,
      generation,
    },
  );
  // The site's item signs in only through the IdP: it holds no password of its own.
  const handle = h.store.handle.getMockImplementation()!;
  h.store.handle.mockImplementation(async () => {
    const response = await handle();
    if (response.ok)
      for (const entry of response.catalog.connections[0]!.items[0]!.fields)
        if (entry.id === "login.password") entry.empty = true;
    return response;
  });
  h.recipes.recipe.mockResolvedValue(undefined);
  h.recipes.routes.mockResolvedValue([]);
  h.recipes.starts.mockResolvedValue(options.starts ?? []);
  // The page's SSO layout, which holds the entry for the IdP where the page shows one.
  const layout: SsoRecipeDocument = {
    version: 1,
    id: "synthetic-sso",
    revision: 1,
    origin,
    sso: {
      path: "/confirm",
      layouts: [
        {
          key: "1000",
          createdAt: 1000,
          entries: [{ label: "Sign in with Acme", target: target("acme") }],
        },
      ],
    },
  };
  Object.assign(h.recipes, { sso: async () => [layout], ssoFence: async () => () => true });
  fake.state.pageUrl = `${origin}/confirm`;
  fake.state.observedPath = "/confirm";
  fake.state.extracted = {
    login: {
      ok: true,
      observation: {
        version: 1,
        origin,
        path: "/confirm",
        language: "ja",
        complete: options.complete ?? true,
        candidates: options.candidates ?? [field, press],
      },
    },
  };
  /** The page announces its password input, as its content script does. */
  const announce = (told: Record<string, unknown> = { signIn: { path: "/confirm" } }) =>
    h.login.handle(
      {
        version: 1,
        type: "login.document.ready",
        token: "synthetic-token",
        ...told,
      },
      sender({ documentId: "confirmation-document" }),
    );
  fake.state.onReconnect = () => announce();
  // The page shows no account's name.
  fake.state.signs = () => ({
    password: true,
    code: false,
    captcha: false,
    invalid: false,
    alert: false,
    username: false,
  });
  const offer = async () => {
    const answer = v.parse(
      ssoResponseSchema,
      await h.login.handle({ version: 1, type: "login.sso.get", tabId: 1 }, popup),
    );
    return answer.ok ? answer.offer : undefined;
  };
  const waits = () =>
    vi.waitFor(async () => expect(await offer()).toMatchObject({ reason: "entry-required" }));
  return { h, generation, announce, offer, waits };
}

beforeEach(() => {
  prepared = [];
  vi.spyOn(fake.browser.tabs, "sendMessage").mockImplementation(async (tabId, message, frame) => {
    const { type, target: at } = message as { type?: string; target?: { value: string } };
    if (type === "login.sso.prepare") {
      prepared.push(at);
      return { ok: false, reason: "synthetic-stop" };
    }
    if (type === "login.sso.inspect")
      return {
        ok: true,
        url: fake.state.pageUrl,
        destinations: [at?.value === "acme" ? `${idp}/authorize` : `${origin}/confirm`],
      };
    return original(tabId, message, frame);
  });
});

describe("a second password's page on an SSO item's site (#2262)", () => {
  it("is classified instead of waiting for an entry it does not show", async () => {
    const s = setup();
    const answer = Promise.withResolvers<GenerationOutcome>();
    s.generation.generate.mockImplementation(async () => answer.promise);
    // Announced before its input is told, it is offered for generation at once.
    expect(await s.announce({})).toMatchObject({ ok: false, generate: true });
    expect(await s.announce()).toMatchObject({ ok: false, reason: "generating" });
    await vi.waitFor(() => expect(s.generation.generate).toHaveBeenCalledTimes(1));
    // An answer that fills the custom field alone never becomes a sign-in's recipe.
    expect(s.generation.generate.mock.calls[0]![0]).toMatchObject({
      signedIn: false,
      signsInElsewhere: true,
    });
    expect(await s.offer()).toBeUndefined();
    // An announcement meanwhile, as another tab's or a reload's, waits with the offer: only
    // a recipe has it announce again.
    s.generation.available.mockResolvedValue("sending");
    void s.announce();
    await s.waits();
    // It comes back as a verification, and is filled.
    s.h.recipes.routes.mockResolvedValue([verification()]);
    answer.resolve({ outcome: "recipe", recipe: verification() } as never);
    await s.announce();
    await vi.waitFor(() => expect(confirmations()).toHaveLength(1));
    await settled(s.h);
    expect(executes()).toHaveLength(1);
    expect(s.generation.generate).toHaveBeenCalledTimes(1);
    expect(prepared).toEqual([]);
  });

  it.each([
    ["the model abstained", { outcome: "abstained", reason: "ambiguous" }],
    // The service frees the page's claim, so it could be sent again and again.
    ["the service did not answer", { outcome: "failed", reason: "timeout" }],
  ] as const)("gets the offer back when %s", async (_, outcome) => {
    const s = setup({ outcome: outcome as GenerationOutcome });
    expect(await s.announce()).toMatchObject({ reason: "generating" });
    await s.waits();
    expect(s.generation.generate).toHaveBeenCalledTimes(1);
    expect(executes()).toEqual([]);
  });

  it("keeps the offer of a page that told its input while another was classified", async () => {
    const s = setup();
    s.generation.available.mockResolvedValue("sending");
    void s.announce();
    await s.waits();
    // The other request failed, so the path could be sent again, but this page tells its
    // input no second time.
    s.generation.available.mockResolvedValue(true);
    void s.announce({});
    await s.waits();
    expect(s.generation.generate).not.toHaveBeenCalled();
  });

  it("gives the offer after a worker restart, once the page was sent", async () => {
    const first = setup();
    await first.announce();
    await first.waits();
    fake.state.openTabs = [1];
    // The restarted worker's reconnect has the page announce, without its input this time.
    const restarted = setup();
    void restarted.announce({});
    await restarted.waits();
    expect(restarted.generation.generate).not.toHaveBeenCalled();
  });

  it("keeps the choice open in a tab whose login has no proof of its sign-in", async () => {
    // After a restart the login's record is there, and its proof is not.
    const { original: records } = await authenticated();
    fake.state.session = {};
    fake.state.storage = { [attemptKey]: records };
    fake.state.openTabs = [1];
    const s = setup();
    void s.announce();
    await s.waits();
    expect(s.generation.generate).not.toHaveBeenCalled();
  });

  it("is filled from the item's custom field once it is known as a verification", async () => {
    const s = setup();
    s.h.recipes.routes.mockResolvedValue([verification()]);
    await s.announce();
    await vi.waitFor(() => expect(confirmations()).toHaveLength(1));
    await settled(s.h);
    expect(confirmations()[0]).toMatchObject({
      operation: { attemptId: "confirm:only", step: { kind: "fill", effect: "prepare" } },
      values: [{ slot: second }],
    });
    // Nothing is pressed, and the item's `SSO` field is never read.
    expect(executes()).toHaveLength(1);
    const reads = s.h.fields.mock.calls.map(([read]) => read);
    expect(reads.filter((read) => read.fieldId !== "login.username")).toEqual([
      expect.objectContaining({
        account: expect.objectContaining({ itemId }),
        fieldId: expect.stringMatching(/^custom\..*\.1$/),
      }),
    ]);
    expect(s.generation.generate).not.toHaveBeenCalled();
    expect(await s.offer()).toBeUndefined();
  });

  it("still presses the entry for the IdP where the page shows one", async () => {
    const entry = {
      id: "acme",
      role: "button",
      target: target("acme"),
      label: "Sign in with Acme",
    };
    const s = setup({ candidates: [field, press, entry] });
    void s.announce();
    await vi.waitFor(() => expect(prepared).toEqual([target("acme")]));
    expect(s.generation.generate).not.toHaveBeenCalled();
  });

  it.each([
    [
      "it asks for a username as well",
      { candidates: [{ id: "u", role: "username", target: target("username") }, field, press] },
    ],
    ["the item holds no field to answer it", { custom: [{ name: "SSO", kind: "text" as const }] }],
    ["it was sent already and is no known verification", { available: "sent" as const }],
    [
      "it asks for a code",
      { candidates: [{ ...field, autocomplete: "one-time-code" as const }, press] },
    ],
    ["a login's recipe starts there", { starts: [{ path: "/confirm", steps: [] }] }],
    [
      "a login's later step is there",
      { starts: [{ path: "/signin", steps: [], later: [shows("password")] }] },
    ],
    [
      "a login's handler is there",
      { starts: [{ path: "/signin", steps: [], handlers: [shows("password")] }] },
    ],
    ["a login's step is announced", {}, { start: { path: "/confirm" } }],
  ] as [string, Parameters<typeof setup>[0], Record<string, unknown>?][])(
    "keeps the choice open when %s",
    async (_, options, told) => {
      const s = setup(options);
      // The rules above hold for a known verification as well.
      if (options?.starts) s.h.recipes.routes.mockResolvedValue([verification()]);
      void s.announce(told);
      await s.waits();
      expect(s.generation.generate).not.toHaveBeenCalled();
      expect(executes()).toEqual([]);
    },
  );

  it.each([
    ["its step", { start: { path: "/confirm" } }],
    ["its input", { signIn: { path: "/confirm" } }],
    ["both", { start: { path: "/confirm" }, signIn: { path: "/confirm" } }],
  ])("is never submitted by a sign-in's recipe that came of it, told %s", async (_, told) => {
    const signIn = { ...verification(), pageKind: "sign-in" as const };
    const s = setup({ starts: [{ path: "/confirm", steps: [target("password")] }] as never });
    s.h.recipes.recipe.mockResolvedValue(signIn);
    s.h.recipes.routes.mockResolvedValue([signIn]);
    void s.announce(told);
    await s.waits();
    void s.announce(told);
    await s.waits();
    await settled(s.h);
    expect(executes()).toEqual([]);
    expect(prepared).toEqual([]);
  });

  describe("reached by an SSO flow of the tab, which proves no sign-in there", () => {
    /** The flow's journal and its own ended record of the site, as `cancelSso` leaves them. */
    async function flowEnded(documentId = "sign-in-document") {
      const { original: records } = await authenticated();
      const [record] = records as Record<string, unknown>[];
      const document = { ...(record!["document"] as object), documentId };
      const id = "synthetic-flow";
      fake.state.session = {
        "pateat.sso-intents.v1": [
          {
            id,
            document,
            account: record!["account"],
            idp: { connectionId, itemId: otherItemId, origin: idp },
            method: 1,
            sourceEvidence: "E".repeat(43),
            phase: "returning-rp",
            at: Date.now(),
          },
        ],
      };
      fake.state.storage = {
        [attemptKey]: [{ ...record, id, document, state: "blocked", outcome: "cancelled" }],
      };
      // The tab is open, and its page has not announced to the restarted worker yet.
      fake.state.openTabs = [1];
    }
    /** The worker has asked the tab's page, which this test announces by itself, already. */
    const started = async (options?: Parameters<typeof setup>[0]) => {
      const s = setup(options);
      const { onReconnect } = fake.state;
      fake.state.onReconnect = undefined;
      await s.h.login.active();
      await new Promise((resolve) => setTimeout(resolve, 20));
      fake.state.onReconnect = onReconnect;
      return s;
    };

    it("is sent as such a page, and filled once it came back as a verification", async () => {
      await flowEnded();
      const s = await started();
      expect(await s.announce()).toMatchObject({ reason: "generating" });
      await vi.waitFor(() => expect(s.generation.generate).toHaveBeenCalledTimes(1));
      expect(s.generation.generate.mock.calls[0]![0]).toMatchObject({ signsInElsewhere: true });
      // The login that made the fixture's record ran here before.
      const before = executes().length;
      s.h.recipes.routes.mockResolvedValue([verification()]);
      await s.announce();
      await vi.waitFor(() => expect(confirmations()).toHaveLength(1));
      await settled(s.h);
      expect(executes()).toHaveLength(before + 1);
      expect(prepared).toEqual([]);
    });

    it("still waits for the person on any other page of the site", async () => {
      await flowEnded();
      const entry = {
        id: "acme",
        role: "button",
        target: target("acme"),
        label: "Sign in with Acme",
      };
      const s = await started({
        candidates: [
          { id: "u", role: "username", target: target("username") },
          field,
          press,
          entry,
        ],
      });
      expect(await s.announce()).toMatchObject({ ok: false, reason: "sso-interrupted" });
      expect(await s.offer()).toBeUndefined();
      expect(prepared).toEqual([]);
      expect(s.generation.generate).not.toHaveBeenCalled();
    });

    it("presses no entry the page shows beside the secret", async () => {
      await flowEnded();
      const entry = {
        id: "acme",
        role: "button",
        target: target("acme"),
        label: "Sign in with Acme",
      };
      const s = await started({ candidates: [field, press, entry] });
      await s.announce();
      await settled(s.h);
      expect(await s.offer()).toBeUndefined();
      expect(prepared).toEqual([]);
    });

    it("keeps the hold on the page whose entry the flow pressed", async () => {
      await flowEnded("confirmation-document");
      const s = await started();
      expect(await s.announce()).toMatchObject({ ok: false, reason: "sso-interrupted" });
      expect(s.generation.generate).not.toHaveBeenCalled();
    });
  });
});
