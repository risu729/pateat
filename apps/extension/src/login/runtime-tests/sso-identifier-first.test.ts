import { createHash } from "node:crypto";
import * as v from "valibot";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";
import {
  parseLoginRecipe,
  type LoginAttemptMetadata,
  type LoginRecipe,
  type LoginStep,
  type LoginTarget,
  type SsoRecipeDocument,
} from "@pateat/contracts";
import { createRecipeRepairs } from "../repair";
import { ssoResponseSchema } from "../sso-wire";
import { manualOfferResponseSchema } from "../manual-wire";
import type { LoginGeneration } from "../runtime/deps";
import type { GenerationOutcome, LoginReport } from "../runtime/report";
import type { LiveUriMatcher } from "../../vault/site-candidates";
import type { SsoState } from "../runtime/sso-state";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
// The runtime's SSO state, and a login a test says runs in the tab, as the runtime reads it.
const states = vi.hoisted(() => [] as SsoState[]);
const running = vi.hoisted(() => ({ attempt: undefined as LoginAttemptMetadata | undefined }));
vi.mock("../runtime/sso-state", async (original) => {
  const actual = await original<typeof import("../runtime/sso-state")>();
  return {
    ...actual,
    createSsoState: () => {
      const state = actual.createSsoState();
      states.push(state);
      return state;
    },
  };
});
vi.mock("../runtime/hold", async (original) => {
  const actual = await original<typeof import("../runtime/hold")>();
  return {
    ...actual,
    tabAttempt: (...args: Parameters<typeof actual.tabAttempt>) =>
      running.attempt ?? actual.tabAttempt(...args),
  };
});
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const {
  origin,
  connectionId,
  itemId,
  otherItemId,
  userId,
  uriMatch,
  startsOf,
  target,
  sender,
  harness,
} = createRuntimeTestHarness(fake);

// An SSO item's sign-in on a site that asks first for the account's email on its own
// page, before any entry for the IdP shows (owner, 2026-11-28 07:42 UTC, ADR 0085
// amendment of that day, #1847): the site's identifier page (`origin`) sends the tab to a
// broker page of another site, whose provider entry leads on to the IdP.
const broker = "https://broker.example";
const idp = "https://idp.example";
const popup = {
  id: "synthetic-extension",
  url: "chrome-extension://synthetic-extension/popup.html",
};
const evidence = "E".repeat(43);
const page = (at: string, path: string, candidates: unknown[]) => ({
  ok: true,
  observation: { version: 1, origin: at, path, language: "en", complete: true, candidates },
});
const email = { id: "c1", role: "email", target: target("email"), label: "Email" };
const next = { id: "c2", role: "button", target: target("next"), label: "Continue" };
const identifierPage = (extra: unknown[] = []) => page(origin, "/signin", [email, next, ...extra]);
const acme: LoginTarget = { by: "id", value: "sign-in-acme" };
const brokerPage = page(broker, "/login", [
  { ...email, id: "b1" },
  { id: "b2", role: "button", target: acme, label: "Sign in with Acme" },
  { id: "b3", role: "button", target: target("submit"), label: "Continue" },
]);
const identifierFirst = parseLoginRecipe({
  version: 1,
  id: "gen-identifier",
  revision: 3,
  origin,
  pageKind: "sign-in",
  slots: ["username"],
  steps: [
    { kind: "fill", path: "/signin", fields: [{ slot: "username", target: target("email") }] },
    { kind: "click", path: "/signin", target: target("next"), purpose: "advance" },
  ],
  maxSubmissions: 1,
});
const original = fake.browser.tabs.sendMessage;
const delivery = vi.spyOn(fake.browser.tabs, "sendMessage");
const prepared = () =>
  delivery.mock.calls.filter(
    ([, message]) => (message as { type?: string }).type === "login.sso.prepare",
  );
/** Where an entry goes, by its id: the page's own origin unless a test says. */
let destinations: Record<string, string> = {};
const executed = () =>
  fake.state.messages
    .filter((entry) => entry.type === "login.execute")
    .map((entry) => (entry as unknown as { operation: { step: LoginStep } }).operation.step);
const records = () =>
  (fake.state.storage["pateat.login-attempts.v5"] as LoginAttemptMetadata[] | undefined) ?? [];
async function until(check: () => boolean, maxMs = 30_000) {
  for (let spent = 0; !check(); spent += 100) {
    if (spent > maxMs) throw new Error("Condition not reached in fake time");
    // eslint-disable-next-line no-await-in-loop
    await vi.advanceTimersByTimeAsync(100);
  }
}

/**
 * The site item ("Acme work account"): an empty password, the IdP account's username as its
 * Username and a URL-form `SSO` field, mapped to the IdP item ("Acme") at `idp`.
 */
function setup(
  options: {
    mapped?: false;
    username?: "empty";
    recipe?: LoginRecipe | null;
    custom?: { name: string; kind: "text" }[];
    overrides?: Parameters<typeof harness>[0];
    generate?: (request: unknown) => Promise<GenerationOutcome>;
  } = {},
) {
  const idpItem = {
    account: { connectionId, itemId: otherItemId },
    snapshotId: "b0000000-0000-4000-8000-000000000001",
    origins: [idp],
  };
  const sso = {
    describe: vi.fn(async () => ({
      ok: true as const,
      data: {
        sourceEvidence: evidence,
        policyRevision: 1,
        methods: [{ method: { number: 1 }, form: "url", automatic: true }],
      },
    })),
    candidates: vi.fn(async () => ({
      ok: true as const,
      data: {
        sourceEvidence: evidence,
        policyRevision: 1,
        candidates:
          options.mapped === false
            ? [idpItem, { ...idpItem, account: { connectionId, itemId: "other-idp" } }]
            : [idpItem],
      },
    })),
    validate: vi.fn(async () => ({
      ok: true as const,
      data: { sourceEvidence: evidence, policyRevision: 1, candidates: [] },
    })),
  };
  const uris = vi.fn<LiveUriMatcher>(async (_connection, url) => ({
    ok: true,
    data: uriMatch({ targetOrigin: new URL(url).origin }),
  }));
  let heads: SsoRecipeDocument[] = [];
  const generation = {
    available: vi.fn<LoginGeneration["available"]>(async () => true),
    generate: vi.fn<LoginGeneration["generate"]>(async (request, sent) => {
      sent?.();
      return (await options.generate?.(request)) ?? { outcome: "abstained", reason: "ambiguous" };
    }),
    generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
    judge: vi.fn<LoginGeneration["judge"]>(async () => ({ verdict: "unclear" })),
    slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
    // The broker page has no SSO layout yet: the press generates one for its entry.
    generateSso: vi.fn(async (request: { labels: string[] }) => {
      const recipe: SsoRecipeDocument = {
        version: 1,
        id: "synthetic-sso",
        revision: 1,
        origin: broker,
        sso: {
          path: "/login",
          layouts: [
            {
              key: "1000",
              createdAt: 1000,
              entries: [{ label: request.labels[0]!, target: acme }],
            },
          ],
        },
      };
      heads = [recipe];
      return { outcome: "recipe" as const, recipe };
    }),
  };
  const report = vi.fn<(entry: LoginReport) => void>();
  const repairs = createRecipeRepairs({
    read: async () => fake.state.storage["repairs"],
    write: async (value) => {
      fake.state.storage["repairs"] = value;
    },
  });
  const h = harness(options.overrides ?? {}, {
    allowedOrigins: [origin, broker],
    uris,
    custom: options.custom ?? [{ name: "SSO", kind: "text" }],
    username: true,
    otherUsername: true,
    otherLabel: "Acme",
    sso: sso as never,
    generation: generation as never,
    repairs,
    report,
  });
  // The site item holds no password, and with `username` none for its Username either.
  const handle = h.store.handle.getMockImplementation()!;
  h.store.handle.mockImplementation(async () => {
    const response = await handle();
    if (response.ok)
      for (const field of response.catalog.connections[0]!.items[0]!.fields)
        if (
          field.id === "login.password" ||
          (field.id === "login.username" && options.username === "empty")
        )
          field.empty = true;
    return response;
  });
  if (options.mapped !== false) {
    const account = { provider: "bitwarden", server: "cloud-us", userId };
    h.settings.settings.ssoMappings = [
      { ...account, itemId, method: 1, idp: { ...account, itemId: otherItemId, origin: idp } },
    ];
  }
  if (options.recipe !== null) {
    const recipe = options.recipe ?? identifierFirst;
    h.recipes.recipe.mockImplementation(async (at, path) =>
      at === origin && path === "/signin" ? recipe : undefined,
    );
    h.recipes.starts.mockImplementation(async (at) =>
      at === origin ? startsOf([recipe.steps[0]!]) : [],
    );
  } else {
    h.recipes.recipe.mockResolvedValue(undefined);
    h.recipes.starts.mockResolvedValue([]);
  }
  const recipes = h.recipes as typeof h.recipes & Record<string, unknown>;
  recipes["sso"] = vi.fn(async () => heads);
  recipes["ssoFence"] = vi.fn(async () => () => true);
  fake.state.extracted = { login: identifierPage() };
  /** A document of the tab announces itself at `url`, as its content script does. */
  const announce = (
    url: string,
    documentId: string,
    kind: "start" | "signIn" | "plain" = "start",
    frame: Record<string, unknown> = {},
  ) => {
    fake.state.pageUrl = url;
    fake.state.tabUrls[1] = url;
    const path = new URL(url).pathname;
    return h.login.handle(
      {
        version: 1,
        type: "login.document.ready",
        token: "synthetic-token",
        ...(kind === "start" ? { start: { path } } : kind === "signIn" ? { signIn: { path } } : {}),
      },
      sender({ documentId, url, ...frame }),
    );
  };
  const methods = async () =>
    v.parse(
      ssoResponseSchema,
      await h.login.handle({ version: 1, type: "login.sso.get", tabId: 1 }, popup),
    );
  /** The person cancels the waiting method offer. */
  const cancel = async () => {
    const shown = await methods();
    if (!shown.ok || !shown.offer) throw new Error("No offer");
    return h.login.handle(
      { version: 1, type: "login.sso.cancel", tabId: 1, offerId: shown.offer.id },
      popup,
    );
  };
  const refusals = () =>
    report.mock.calls.flatMap(([entry]) => (entry.type === "refused" ? [entry] : []));
  return { h, sso, generation, report, refusals, announce, methods, cancel };
}
const handoffKey = "pateat.login-sso-handoffs.v1";
/** The answers of Continue presses still pending. */
const releases: (() => void)[] = [];

beforeEach(() => {
  vi.setTimerTickMode("manual");
  // Log in now's page fingerprint is a SHA-256 digest. `crypto.subtle` answers in real time,
  // outside the fake time `until` advances, so on a loaded machine the login's bounds ran
  // out before the digest came back; the same digest, answered at once, keeps it in step.
  const digest = crypto.subtle.digest.bind(crypto.subtle);
  vi.spyOn(crypto.subtle, "digest").mockImplementation(async (algorithm, data) => {
    const name = typeof algorithm === "string" ? algorithm : algorithm.name;
    if (name.toUpperCase() !== "SHA-256") return digest(algorithm, data);
    const bytes = createHash("sha256")
      .update(
        ArrayBuffer.isView(data)
          ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
          : new Uint8Array(data),
      )
      .digest();
    return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
  });
  destinations = {};
  delivery.mockClear();
  delivery.mockImplementation(async (tabId, message, frame) => {
    const { type, target: pressed } = message as { type?: string; target?: LoginTarget };
    // The press itself is not under test: the flow stops at its preparation.
    if (type === "login.sso.prepare") return { ok: false, reason: "synthetic-stop" };
    if (type === "login.sso.inspect")
      return {
        ok: true,
        url: fake.state.pageUrl,
        destinations: [
          destinations[(pressed as { value?: string } | undefined)?.value ?? ""] ??
            `${new URL(fake.state.pageUrl).origin}/lookup`,
        ],
      };
    return original(tabId, message, frame);
  });
  fake.state.storage = {};
  fake.state.session = {};
  fake.state.badges = {};
  fake.state.reconnects = [];
  fake.state.onReconnect = undefined;
  fake.state.messages = [];
  fake.state.granted = true;
  fake.state.pageUrl = `${origin}/signin`;
  fake.state.tabUrls = {};
  fake.state.observed = ["unique", "missing"];
  fake.state.observedPath = "/signin";
  fake.state.present = new Set(["email", "next"]);
  fake.state.unusable = new Set();
  fake.state.awaited = { ok: true };
  fake.state.executeReply = undefined;
  fake.state.gone = new Set();
  fake.state.goneFrames = new Set();
  fake.state.signs = undefined;
  fake.state.loaded = true;
  fake.state.incognito = new Set();
  fake.state.openTabs = undefined;
  running.attempt = undefined;
  // Continue answers only once released: the site sends the tab on meanwhile.
  fake.state.onExecute = (message) => {
    const step = (message["operation"] as { step: LoginStep }).step;
    return step.kind === "click"
      ? new Promise<void>((resolve) => {
          releases.push(resolve);
        })
      : Promise.resolve();
  };
});
afterEach(() => {
  for (const listener of fake.state.removed.splice(0)) for (const tabId of [1, 2]) listener(tabId);
  fake.state.replaced.length = 0;
  fake.state.updated.length = 0;
});

describe("an identifier page before the IdP's entry (#1847)", () => {
  it("types the Username, presses Continue, and the broker page presses the IdP's entry", async () => {
    const s = setup();
    void s.announce(`${origin}/signin`, "signin-document");
    await until(() => executed().length === 2);
    expect(executed().map((step) => step.kind)).toEqual(["fill", "click"]);
    // Only the item's own Username is read, never its password or `SSO` field.
    expect(s.h.fields.mock.calls.map(([read]) => read.fieldId)).toEqual(["login.username"]);
    expect(records()[0]).toMatchObject({ ssoHandoff: true, state: "submit-intent" });
    expect(fake.state.session[handoffKey]).toEqual([[`1 ${origin}/signin`, "typed"]]);
    // The site sends the tab to the broker page, whose own SSO offer presses the entry
    // named for the IdP item.
    fake.state.extracted = { login: brokerPage };
    void s.announce(`${broker}/login`, "broker-document", "signIn");
    await until(() => prepared().length === 1);
    expect(prepared()[0]![1]).toMatchObject({ target: acme });
    const handoff = records().find((record) => record.account.origin === origin)!;
    expect(handoff).toMatchObject({ outcome: "left-origin", ssoHandoff: true });
    // Nothing more was typed, on either page.
    expect(executed()).toHaveLength(2);
    expect(s.generation.generate).not.toHaveBeenCalled();
  });

  it("watches a page announced before it renders, and hands off once its form shows (#1879)", async () => {
    const s = setup();
    // No offer waits for an entry the page does not show: the page watches instead.
    const watches = async (extracted: Record<string, unknown>) => {
      fake.state.extracted = extracted;
      const answer = await s.announce(`${origin}/signin`, "signin-document", "plain");
      expect(answer).toMatchObject({
        ok: false,
        reason: "form-not-ready",
        starts: [expect.objectContaining({ path: "/signin" })],
        generate: true,
      });
      expect(await s.methods()).toEqual({ ok: true });
    };
    // Nothing to read yet, then a read that finds nothing at all.
    await watches({});
    await watches({ login: page(origin, "/signin", []) });
    expect(s.refusals()).toEqual([]);
    // The form renders, and the page announces its first step.
    fake.state.extracted = { login: identifierPage() };
    void s.announce(`${origin}/signin`, "signin-document", "start");
    await until(() => executed().length === 2);
    expect(records()[0]).toMatchObject({ ssoHandoff: true });
    // A first visit with no generation still watches for its sign-in input.
    const first = setup({ recipe: null });
    first.generation.available.mockResolvedValue("not-connected");
    fake.state.extracted = {};
    expect(await first.announce(`${origin}/signin`, "new-document", "plain")).toMatchObject({
      reason: "form-not-ready",
      starts: [],
      generate: true,
    });
  });

  it("never types again after Back to the identifier page, until Log in now", async () => {
    const s = setup();
    void s.announce(`${origin}/signin`, "signin-document");
    await until(() => executed().length === 2);
    fake.state.extracted = { login: brokerPage };
    void s.announce(`${broker}/login`, "broker-document", "signIn");
    await until(() => prepared().length === 1);
    for (const release of releases.splice(0)) release();
    // Back: a new document of the identifier page, and the restored one.
    fake.state.extracted = { login: identifierPage() };
    void s.announce(`${origin}/signin`, "signin-again");
    await vi.waitFor(async () =>
      expect(await s.methods()).toMatchObject({ offer: { reason: "entry-required" } }),
    );
    expect(await s.cancel()).toEqual({ ok: true });
    await until(() =>
      s.refusals().some((entry) => entry.detail === "entry-required:identifier:typed"),
    );
    void s.announce(`${origin}/signin`, "signin-document");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(executed()).toHaveLength(2);
    // The person's own Log in now on the page hands off once more.
    const offered = v.parse(
      manualOfferResponseSchema,
      await s.h.login.handle({ version: 1, type: "login.manual.get", tabId: 1 }, popup),
    );
    if (!offered.ok || !offered.targets[0]) throw new Error("No target");
    const { documentId } = offered.targets[0].document;
    fake.state.onReconnect = () => s.announce(`${origin}/signin`, documentId);
    void s.h.login.handle(
      {
        version: 1,
        type: "login.manual.start",
        requestId: "manual-request",
        document: offered.targets[0].document,
        scope: offered.targets[0].scope,
        connectionId,
        itemId,
      },
      popup,
    );
    await until(() => executed().length === 4);
    expect(
      executed()
        .slice(2)
        .map((step) => step.kind),
    ).toEqual(["fill", "click"]);
  });

  it("presses an entry the identifier page shows for the IdP instead", async () => {
    const s = setup();
    const entry = { id: "c3", role: "button", target: acme, label: "Sign in with Acme" };
    destinations["sign-in-acme"] = `${idp}/authorize`;
    fake.state.extracted = { login: identifierPage([entry]) };
    void s.announce(`${origin}/signin`, "signin-document");
    await until(() => prepared().length === 1);
    expect(prepared()[0]![1]).toMatchObject({ target: acme });
    expect(executed()).toEqual([]);
  });

  it.each([
    [
      "the page shows a password field",
      {},
      [{ id: "c3", role: "password", target: target("password"), label: "Password" }],
      "entry-required:identifier:password-field",
    ],
    [
      "the page asks for two fields",
      {},
      [{ id: "c3", role: "text", target: target("company"), label: "Company" }],
      "entry-required:identifier:fields",
    ],
    [
      "the item's Username is empty",
      { username: "empty" as const },
      [],
      "entry-required:identifier:no-username",
    ],
  ])(
    "waits for the person's choice, typing nothing, when %s",
    async (_, options, extra, detail) => {
      const s = setup(options);
      fake.state.extracted = { login: identifierPage(extra) };
      void s.announce(`${origin}/signin`, "signin-document");
      await vi.waitFor(async () =>
        expect(await s.methods()).toMatchObject({ offer: { reason: "entry-required" } }),
      );
      expect(await s.cancel()).toEqual({ ok: true });
      await until(() => s.refusals().some((entry) => entry.detail === detail));
      expect(executed()).toEqual([]);
      expect(s.h.fields).not.toHaveBeenCalled();
      expect(fake.state.session[handoffKey] ?? []).toEqual([]);
    },
  );

  it.each([
    [
      "the IdP is excluded",
      { excludedSites: [{ hostname: "idp.example", includeSubdomains: true }] },
    ],
    [
      "the IdP's sign-in is not automatic",
      {
        sitePagePermissions: [
          {
            hostname: "idp.example",
            includeSubdomains: true,
            permissions: { "sign-in": "fill" as const },
          },
        ],
      },
    ],
  ])("waits for the person's choice, typing nothing, when %s", async (_, overrides) => {
    const s = setup({ overrides });
    void s.announce(`${origin}/signin`, "signin-document");
    await vi.waitFor(async () =>
      expect(await s.methods()).toMatchObject({ offer: { reason: "entry-required" } }),
    );
    expect(await s.cancel()).toEqual({ ok: true });
    await until(() =>
      s.refusals().some((entry) => entry.detail === "entry-required:identifier:idp-scope"),
    );
    expect(executed()).toEqual([]);
    expect(s.h.fields).not.toHaveBeenCalled();
  });

  it("waits, typing nothing, where the page shows two entries reaching the IdP", async () => {
    const s = setup();
    destinations["sign-in-acme"] = `${idp}/authorize`;
    destinations["sign-in-acme-2"] = `${idp}/authorize`;
    fake.state.extracted = {
      login: identifierPage([
        { id: "c3", role: "button", target: acme, label: "Sign in with Acme" },
        {
          id: "c4",
          role: "button",
          target: { by: "id", value: "sign-in-acme-2" },
          label: "Acme workforce",
        },
      ]),
    };
    void s.announce(`${origin}/signin`, "signin-document");
    await vi.waitFor(async () =>
      expect(await s.methods()).toMatchObject({ offer: { reason: "entry-required" } }),
    );
    expect(await s.cancel()).toEqual({ ok: true });
    await until(() => s.refusals().some((entry) => entry.detail === "entry-required"));
    expect(executed()).toEqual([]);
    expect(prepared()).toEqual([]);
    expect(s.h.fields).not.toHaveBeenCalled();
  });

  it("decides again when the same document later shows the IdP's entry", async () => {
    // No recipe yet, and its generation abstains: the hand-off types nothing this time.
    const s = setup({ recipe: null });
    expect(await s.announce(`${origin}/signin`, "signin-document", "plain")).toMatchObject({
      generate: true,
    });
    void s.announce(`${origin}/signin`, "signin-document", "signIn");
    await until(() => s.generation.generate.mock.calls.length === 1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(executed()).toEqual([]);
    // A modal of the same document shows the IdP's entry now.
    destinations["sign-in-acme"] = `${idp}/authorize`;
    fake.state.extracted = {
      login: identifierPage([
        { id: "c3", role: "button", target: acme, label: "Sign in with Acme" },
      ]),
    };
    void s.announce(`${origin}/signin`, "signin-document", "signIn");
    await until(() => prepared().length === 1);
    expect(prepared()[0]![1]).toMatchObject({ target: acme });
    expect(executed()).toEqual([]);
  });

  it("fences a page whose recipe refused the hand-off, so it waits for the person next", async () => {
    const s = setup({
      recipe: parseLoginRecipe({
        ...identifierFirst,
        slots: ["username", "password"],
        steps: [
          {
            kind: "fill",
            path: "/signin",
            fields: [
              { slot: "username", target: target("email") },
              { slot: "password", target: target("secret") },
            ],
          },
          identifierFirst.steps[1]!,
        ],
      }),
    });
    void s.announce(`${origin}/signin`, "signin-document");
    await until(() => s.refusals().some((entry) => entry.detail === "sso-identifier:fills-other"));
    expect(fake.state.session[handoffKey]).toEqual([
      [`1 ${origin}/signin`, "no-route:sso-identifier:fills-other"],
    ]);
    void s.announce(`${origin}/signin`, "signin-document");
    await vi.waitFor(async () =>
      expect(await s.methods()).toMatchObject({ offer: { reason: "entry-required" } }),
    );
    expect(await s.cancel()).toEqual({ ok: true });
    await until(() =>
      s
        .refusals()
        .some(
          (entry) =>
            entry.detail === "entry-required:identifier:no-route:sso-identifier:fills-other",
        ),
    );
    expect(
      s.refusals().filter((entry) => entry.detail === "sso-identifier:fills-other"),
    ).toHaveLength(1);
    expect(executed()).toEqual([]);
  });

  it("waits for the person's mapping when two IdP items qualify, typing nothing", async () => {
    const s = setup({ mapped: false });
    void s.announce(`${origin}/signin`, "signin-document");
    await vi.waitFor(async () =>
      expect(await s.methods()).toMatchObject({ offer: { reason: "mapping-required" } }),
    );
    await vi.advanceTimersByTimeAsync(5_000);
    expect(executed()).toEqual([]);
    expect(s.h.fields).not.toHaveBeenCalled();
  });

  it("types nothing in a frame", async () => {
    const s = setup();
    const top = `${origin}/account`;
    fake.state.tabUrls[1] = top;
    fake.state.pageUrl = `${origin}/signin`;
    await s.h.login.handle(
      {
        version: 1,
        type: "login.document.ready",
        token: "synthetic-token",
        start: { path: "/signin" },
      },
      sender({ frameId: 3, documentId: "frame-document", tab: { id: 1, url: top } }),
    );
    await vi.advanceTimersByTimeAsync(5_000);
    expect(executed()).toEqual([]);
    expect(s.h.fields).not.toHaveBeenCalled();
  });

  it.each([
    ["paused", { excludedSites: [{ hostname: "login.example", includeSubdomains: true }] }],
    [
      "Fill-only",
      {
        pagePermissionDefaults: {
          "sign-in": "fill" as const,
          confirm: "fill" as const,
          "personal-details": "fill" as const,
        },
      },
    ],
  ])("types nothing on a %s page", async (_, overrides) => {
    const s = setup({ overrides });
    await s.announce(`${origin}/signin`, "signin-document");
    await vi.advanceTimersByTimeAsync(5_000);
    expect(executed()).toEqual([]);
    expect(s.h.fields).not.toHaveBeenCalled();
    expect(prepared()).toEqual([]);
  });

  it("generates a first visit's recipe for the Username alone, then types it", async () => {
    const generated = parseLoginRecipe({ ...identifierFirst, id: "gen-first", revision: 1 });
    // The item also offers a custom field, which a hand-off never sends.
    const s = setup({
      recipe: null,
      custom: [
        { name: "SSO", kind: "text" },
        { name: "Branch", kind: "text" },
      ],
      generate: async () => {
        s.h.recipes.recipe.mockImplementation(async (at, path) =>
          at === origin && path === "/signin" ? generated : undefined,
        );
        s.h.recipes.starts.mockImplementation(async (at) =>
          at === origin ? startsOf([generated.steps[0]!]) : [],
        );
        fake.state.onReconnect = () => s.announce(`${origin}/signin`, "signin-document");
        return { outcome: "recipe", recipe: generated };
      },
    });
    expect(await s.announce(`${origin}/signin`, "signin-document", "plain")).toMatchObject({
      generate: true,
    });
    void s.announce(`${origin}/signin`, "signin-document", "signIn");
    await until(() => s.generation.generate.mock.calls.length === 1);
    const [request] = s.generation.generate.mock.calls[0]!;
    expect(request.slots.map((slot) => slot.id)).toEqual(["username"]);
    await until(() => executed().length === 2);
    expect(executed().map((step) => step.kind)).toEqual(["fill", "click"]);
    expect(records()[0]).toMatchObject({ ssoHandoff: true, recipeId: "gen-first" });
  });

  it("sends a stale recipe's start page for repair, for the Username alone", async () => {
    // The page's field took another id since the recipe was made (as `ember9`, which now
    // names a link).
    const stale = parseLoginRecipe({
      ...identifierFirst,
      steps: [
        { kind: "fill", path: "/signin", fields: [{ slot: "username", target: target("ember9") }] },
        identifierFirst.steps[1]!,
      ],
    });
    const s = setup({
      recipe: stale,
      custom: [
        { name: "SSO", kind: "text" },
        { name: "Branch", kind: "text" },
      ],
    });
    fake.state.pageUrl = `${origin}/signin`;
    fake.state.tabUrls[1] = fake.state.pageUrl;
    await s.h.login.handle(
      {
        version: 1,
        type: "login.document.ready",
        token: "synthetic-token",
        shown: { path: "/signin", miss: { missing: [target("ember9")], status: 200 } },
      },
      sender({ documentId: "signin-document" }),
    );
    await until(() => s.generation.generate.mock.calls.length === 1);
    const [request] = s.generation.generate.mock.calls[0]!;
    expect(request).toMatchObject({ repair: { recipeId: stale.id, revision: 3 } });
    expect(request.slots.map((slot) => slot.id)).toEqual(["username"]);
    expect(executed()).toEqual([]);
  });
});

// A single-page site's routing changes the tab's URL in place soon after its load, as HCP
// Terraform's sign-in page did (2026-11-29, #1847): the method offer the change withdrew
// has its document announce again, so the page is read at the path it shows now.
describe("an SSO offer whose page changes its URL in place (#1847)", () => {
  /**
   * Holds the `call`th read of `mock` until the returned release, as a slow vault read. The
   * item's first description is the announcement's own, before any offer, and its second
   * the offer's; a hand-off's third validation is the one its choice is consumed with.
   */
  function holdCall<R>(mock: Mock<() => Promise<R>>, call: number) {
    let release!: () => void;
    const released = new Promise<void>((resolve) => {
      release = resolve;
    });
    const answer = mock.getMockImplementation()!;
    mock.mockImplementation(async () => {
      if (mock.mock.calls.length === call) await released;
      return answer();
    });
    return { release, held: () => mock.mock.calls.length >= call };
  }
  const moveTab = async (s: ReturnType<typeof setup>, url: string) => {
    fake.state.tabUrls[1] = url;
    await s.h.login.tabLoaded({ id: 1, url } as never);
  };
  const signIn = `${origin}/signin`;

  it("asks the document to announce again, and the hand-off goes on at its sign-in path", async () => {
    const s = setup();
    const { release, held } = holdCall(s.sso.describe, 2);
    void s.announce(signIn, "signin-document");
    await until(held);
    // The offer waits: the URL moves to another route and back, in the same document.
    await moveTab(s, `${origin}/signin/sso`);
    await moveTab(s, signIn);
    fake.state.onReconnect = () => s.announce(signIn, "signin-document");
    release();
    await until(() => executed().length === 2);
    expect(s.refusals()).toContainEqual(expect.objectContaining({ reason: "page-changed" }));
    expect(fake.state.reconnects).toEqual([
      { tabId: 1, frameId: 0, documentId: "signin-document" },
    ]);
    expect(executed().map((step) => step.kind)).toEqual(["fill", "click"]);
    expect(records()[0]).toMatchObject({ ssoHandoff: true, state: "submit-intent" });
    // A URL change under the running login withdraws no offer and asks nothing.
    await moveTab(s, `${origin}/elsewhere`);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fake.state.reconnects).toHaveLength(1);
  });

  it("asks again when the URL changes while the hand-off's choice is consumed", async () => {
    const s = setup();
    const { release, held } = holdCall(s.sso.validate, 3);
    void s.announce(signIn, "signin-document");
    await until(held);
    expect(executed()).toEqual([]);
    await moveTab(s, `${origin}/signin/sso`);
    await moveTab(s, signIn);
    fake.state.onReconnect = () => s.announce(signIn, "signin-document");
    release();
    await until(() => executed().length === 2);
    expect(s.refusals()).toContainEqual(
      expect.objectContaining({ reason: "sso-choice-withdrawn" }),
    );
    expect(fake.state.reconnects).toEqual([
      { tabId: 1, frameId: 0, documentId: "signin-document" },
    ]);
    expect(executed().map((step) => step.kind)).toEqual(["fill", "click"]);
  });

  it("asks once per URL change, before the offer is made", async () => {
    const s = setup();
    const { release, held } = holdCall(s.sso.describe, 1);
    void s.announce(signIn, "signin-document");
    await until(held);
    // The tab's URL moves on while the item is still read: no offer waits yet.
    await moveTab(s, `${origin}/lookup`);
    fake.state.onReconnect = () => s.announce(`${origin}/lookup`, "signin-document", "plain");
    release();
    await until(() => fake.state.reconnects.length === 1);
    expect(s.refusals()[0]).toMatchObject({ reason: "page-changed" });
    // Nothing asks again by itself.
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fake.state.reconnects).toHaveLength(1);
    expect(executed()).toEqual([]);
  });

  it.each(["before", "after"] as const)(
    "never asks a new document of the origin, its URL event coming %s it announces",
    async (when) => {
      const s = setup();
      const { release, held } = holdCall(s.sso.describe, 2);
      void s.announce(signIn, "signin-document");
      await until(held);
      fake.state.gone.add("signin-document");
      fake.state.extracted = {};
      if (when === "after") {
        void s.announce(`${origin}/other`, "other-document", "plain");
        await vi.advanceTimersByTimeAsync(0);
      }
      await moveTab(s, `${origin}/other`);
      release();
      await until(() => s.refusals().some((entry) => entry.reason === "page-changed"));
      await vi.advanceTimersByTimeAsync(1_000);
      // Before: only the document the tab left is asked, which cannot answer. After: the
      // new document replaced it, so nothing is asked.
      const asked = delivery.mock.calls.flatMap(([, message, frame]) =>
        (message as { type?: string }).type === "login.reconnect"
          ? [(frame as { documentId?: string } | undefined)?.documentId]
          : [],
      );
      expect(asked).toEqual(when === "before" ? ["signin-document"] : []);
      expect(fake.state.reconnects).toEqual([]);
      expect(executed()).toEqual([]);
    },
  );

  it("asks again past a method choice an earlier document of the tab left", async () => {
    const s = setup();
    // A hand-off no login took up, as after `form-not-ready`, before the page reloaded.
    states.at(-1)!.native.set(1, {
      document: { origin, tabId: 1, frameId: 0, documentId: "earlier-document" },
      account: { origin, connectionId, itemId },
      chosen: { connectionId, itemId, saved: false, source: "match" },
      route: "password",
      handoff: true,
    });
    const { release, held } = holdCall(s.sso.describe, 2);
    void s.announce(signIn, "signin-document");
    await until(held);
    await moveTab(s, `${origin}/signin/sso`);
    await moveTab(s, signIn);
    fake.state.onReconnect = () => s.announce(signIn, "signin-document");
    release();
    await until(() => executed().length === 2);
    expect(fake.state.reconnects).toEqual([
      { tabId: 1, frameId: 0, documentId: "signin-document" },
    ]);
  });

  // A page read before it renders, as its plain announcement, gets no offer, but its
  // move is answered first all the same (#1879).
  it.each(["start", "plain"] as const)(
    "asks again when the URL changed while the page was still admitted (%s)",
    async (kind) => {
      const s = setup();
      const { release, held } = holdCall(s.sso.describe, 1);
      if (kind === "plain") fake.state.extracted = {};
      void s.announce(signIn, "signin-document", kind);
      await until(held);
      // As a change that landed before the document was recorded: no tab event marks it.
      fake.state.tabUrls[1] = `${origin}/signin/sso`;
      fake.state.onReconnect = () => s.announce(`${origin}/signin/sso`, "signin-document", "plain");
      release();
      await until(() => fake.state.reconnects.length === 1);
      expect(s.refusals()[0]).toMatchObject({ reason: "page-changed" });
      await vi.advanceTimersByTimeAsync(5_000);
      expect(fake.state.reconnects).toHaveLength(1);
    },
  );

  it("asks nothing once a login runs in the tab while the offer waits", async () => {
    const s = setup();
    const { release, held } = holdCall(s.sso.describe, 2);
    void s.announce(signIn, "signin-document");
    await until(held);
    // A login of the tab started meanwhile, as one in a frame of the page.
    running.attempt = { ...records()[0], state: "submit-intent" } as LoginAttemptMetadata;
    await moveTab(s, `${origin}/signin/sso`);
    release();
    await until(() => s.refusals().some((entry) => entry.reason === "page-changed"));
    running.attempt = undefined;
    await vi.advanceTimersByTimeAsync(1_000);
    expect(fake.state.reconnects).toEqual([]);
    expect(executed()).toEqual([]);
  });

  it("asks nothing for a Log in now offer the URL change ends", async () => {
    // The IdP is excluded: the automatic offer, and then the person's, wait for a choice.
    const s = setup({
      overrides: { excludedSites: [{ hostname: "idp.example", includeSubdomains: true }] },
    });
    void s.announce(signIn, "signin-document");
    const waiting = async () => {
      const shown = await s.methods();
      return shown.ok ? shown.offer?.id : undefined;
    };
    let automatic: string | undefined;
    await vi.waitFor(async () => expect((automatic = await waiting())).toBeDefined());
    const offered = v.parse(
      manualOfferResponseSchema,
      await s.h.login.handle({ version: 1, type: "login.manual.get", tabId: 1 }, popup),
    );
    if (!offered.ok || !offered.targets[0]) throw new Error("No target");
    fake.state.onReconnect = () => s.announce(signIn, "signin-document");
    void s.h.login.handle(
      {
        version: 1,
        type: "login.manual.start",
        requestId: "manual-request",
        document: offered.targets[0].document,
        scope: offered.targets[0].scope,
        connectionId,
        itemId,
      },
      popup,
    );
    let manual: string | undefined;
    for (let spent = 0; manual === undefined || manual === automatic; spent += 100) {
      if (spent > 30_000) throw new Error("The person's offer did not show");
      // oxlint-disable-next-line no-await-in-loop -- polls the popup's view in fake time
      manual = await waiting();
      // oxlint-disable-next-line no-await-in-loop -- as above
      await vi.advanceTimersByTimeAsync(100);
    }
    const asked = fake.state.reconnects.length;
    await moveTab(s, `${origin}/signin/sso`);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await s.methods()).toEqual({ ok: true });
    expect(fake.state.reconnects).toHaveLength(asked);
    expect(executed()).toEqual([]);
  });

  it("asks nothing when no offer waited for the page", async () => {
    // A Fill-only page makes no SSO offer.
    const s = setup({
      overrides: {
        pagePermissionDefaults: {
          "sign-in": "fill" as const,
          confirm: "fill" as const,
          "personal-details": "fill" as const,
        },
      },
    });
    await s.announce(signIn, "signin-document");
    await moveTab(s, `${origin}/signin/sso`);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(fake.state.reconnects).toEqual([]);
    expect(executed()).toEqual([]);
  });
});
