import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type CodeWaitCandidate, type LocalSettings } from "@pateat/contracts";
import type {
  CodeWaitCandidateSeen,
  CodeWaitHandle,
  CodeWaitResult,
  CodeWaits,
} from "../../service/code-waits";
import type { LoginReport } from "../runtime/report";
import { RemoteReadError } from "../vault";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const {
  origin,
  target,
  savedBinding,
  startsOf,
  harness,
  realTime,
  sender: pageSender,
} = createRuntimeTestHarness(fake);

const site = "login.example";
const sender = "mail.sender.example";
/** The token sits in the fragment, as some sites' links carry it. */
const link = "https://app.login.example/magic-link#synthetic-link-token";
const EXPIRES_MS = 10 * 60_000;

// A sign-in link to the login's site in mail of another domain (ADR 0092 amendment of
// 2026-12-24): offered in the popup once the login waits on its link page, opened only by the
// person's press or a sender they chose to always open. Synthetic pages, items and service
// only.
describe("a sign-in link from another domain (ADR 0092, 2026-12-24)", () => {
  afterEach(() => {
    vi.useRealTimers();
    for (const listener of fake.state.removed.splice(0))
      for (const tabId of [1, 2]) listener(tabId);
  });
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.badges = {};
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.pageUrl = `${origin}/signin`;
    fake.state.tabUrls = {};
    fake.state.tabUpdates = [];
    fake.state.inactive = new Set();
    fake.state.incognito = new Set();
    fake.state.observed = ["unique", "missing"];
    fake.state.observedPath = "/signin";
    fake.state.present = new Set(["email", "continue"]);
    fake.state.unusable = new Set();
    fake.state.unobservable = new Set();
    fake.state.disabled = new Set();
    fake.state.awaited = { ok: true };
    fake.state.onAwait = undefined;
    fake.state.executeReply = undefined;
    fake.state.gone = new Set();
    fake.state.extracted = {};
    fake.state.termsHosts = undefined;
    // Continue moves the tab to the page that says a link was sent.
    fake.state.onExecute = async (message) => {
      const step = (message["operation"] as { step: { kind: string; target?: { value: string } } })
        .step;
      if (step.kind !== "click" || step.target?.value !== "continue") return;
      fake.state.observedPath = "/check";
      fake.state.pageUrl = `${origin}/check`;
      fake.state.present = new Set(["resend"]);
    };
  });
  const recipe = parseLoginRecipe({
    version: 1,
    id: savedBinding.recipeId,
    revision: 1,
    origin,
    pageKind: "sign-in",
    slots: ["username"],
    steps: [
      { kind: "fill", path: "/signin", fields: [{ slot: "username", target: target("email") }] },
      { kind: "click", path: "/signin", target: target("continue"), purpose: "submit" },
    ],
    sent: { path: "/signin", target: target("continue") },
    handlers: [{ kind: "link", path: "/check" }],
    completion: [{ target: target("logout") }],
    maxSubmissions: 1,
  });
  const binding = { ...savedBinding, slots: [{ slot: "username", field: "username" as const }] };
  const popupSender = {
    id: "synthetic-extension",
    url: "chrome-extension://synthetic-extension/popup.html",
  };
  const status = () =>
    fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[] | undefined;
  const candidate = (overrides: Partial<CodeWaitCandidate> = {}): CodeWaitCandidate => ({
    kind: "candidate",
    url: link,
    recipient: "Person@Example.com",
    domain: sender,
    ...overrides,
  });
  const linked = (overrides: Partial<Extract<CodeWaitResult, { kind: "link" }>> = {}) =>
    ({
      kind: "link",
      url: "https://login.example/own?token=synthetic-own-token",
      recipient: "person@example.com",
      sender: site,
      channel: "email",
      via: "site",
      ...overrides,
    }) as CodeWaitResult;

  /** The service's side of the wait: the test gives candidates and the answer itself. */
  function codeWaits() {
    const handle: CodeWaitHandle = {
      id: "synthetic-wait",
      expires: Date.now() + EXPIRES_MS,
      site,
      channel: "email",
      kind: "link",
    };
    const answer = Promise.withResolvers<CodeWaitResult>();
    let seen: CodeWaitCandidateSeen | undefined;
    return {
      give: (value: CodeWaitCandidate | undefined) => seen!(value),
      answer: answer.resolve,
      registerCodeWait: vi.fn<CodeWaits["registerCodeWait"]>(async () => ({
        kind: "registered",
        handle,
      })),
      awaitCodeWait: vi.fn<CodeWaits["awaitCodeWait"]>(async (_handle, options) => {
        seen = options?.onCandidate;
        options?.signal?.addEventListener("abort", () => answer.resolve({ status: "stopped" }));
        return answer.promise;
      }),
      ackCodeWait: vi.fn<CodeWaits["ackCodeWait"]>(async () => undefined),
      removeCodeWait: vi.fn<CodeWaits["removeCodeWait"]>(async () => false),
      removeLeftoverCodeWaits: vi.fn<CodeWaits["removeLeftoverCodeWaits"]>(async () => []),
    };
  }

  /** A login that waits for its link on the page that says one was sent. */
  async function waiting(settings: Partial<LocalSettings> = {}) {
    // The clock does not run on to the wait's expiry.
    realTime();
    const waits = codeWaits();
    const report = vi.fn<(report: LoginReport) => void>();
    const signingIn = vi.fn<(login: string, origins: readonly string[]) => void>();
    const h = harness(
      { bindings: [binding], ...settings },
      {
        username: true,
        password: "empty",
        passkeys: vi.fn(async () => ({ passkey: false, discoverable: false })),
        codeWaits: waits,
        report,
        signingIn,
        urls: true,
      },
    );
    h.recipes.recipe.mockResolvedValue(recipe);
    h.recipes.starts.mockImplementation(async (at: string) =>
      at === origin ? startsOf([recipe.steps[0]!]) : [],
    );
    h.fields.mockImplementation(async ({ fieldId }) =>
      fieldId === "login.username" ? "person@example.com" : "synthetic-secret",
    );
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(waits.awaitCodeWait).toHaveBeenCalledOnce(), { timeout: 6_000 });
    const popup = (message: Record<string, unknown>) =>
      h.login.handle({ version: 1, tabId: 1, ...message }, popupSender);
    const codeWait = async () =>
      ((await popup({ type: "login.status.get", pageOrigin: origin })) as { codeWait?: unknown })
        .codeWait as { offer?: Record<string, string> } | undefined;
    /** The offer the popup last showed, which a press names; a made-up one before that. */
    let shown = "0197f0c4-5c1e-7a52-9d3b-000000000009";
    return {
      h,
      waits,
      report,
      signingIn,
      popup,
      codeWait,
      /** The outcomes and reasons logged for the wait. */
      logged: () =>
        report.mock.calls.flatMap(([value]) =>
          value.type === "code-wait" ? [[value.outcome, value.reason]] : [],
        ),
      press: (always = false, named: Record<string, unknown> = {}) =>
        popup({ type: "login.link-offer.open", offer: shown, site, sender, always, ...named }),
      /** Waits for an offer, of the link's `host` when named, and reads it as the popup does. */
      offered: (host?: string) =>
        vi.waitFor(
          async () => {
            const offer = (await codeWait())?.offer;
            expect(offer).toMatchObject(host ? { host } : {});
            shown = offer!["id"]!;
            return shown;
          },
          { timeout: 6_000 },
        ),
      badge: () => fake.state.badges[1],
    };
  }
  const gone = { ok: false, reason: "no-offer" };

  it("asks in the popup and on the badge, and opens it once at the press with its fragment", async () => {
    const w = await waiting();
    w.waits.give(candidate());
    await w.offered();
    expect(await w.codeWait()).toMatchObject({
      kind: "link",
      offer: { id: expect.any(String), host: "app.login.example", site, sender },
    });
    // The popup is told no link and no address.
    expect(JSON.stringify(await w.codeWait())).not.toMatch(/token|magic|person/iu);
    await vi.waitFor(() => expect(w.badge()).toMatchObject({ text: "✉?" }));
    expect(w.badge()?.title).toContain(sender);
    expect(fake.state.tabUpdates).toEqual([]);
    // Two presses at once open it once.
    expect(await Promise.all([w.press(), w.press()])).toEqual([{ ok: true }, { ok: true }]);
    expect(fake.state.tabUpdates).toEqual([{ tabId: 1, url: link }]);
    // The wait is of no more use, and the login goes on watched as after its own link.
    expect(w.waits.removeCodeWait).toHaveBeenCalledOnce();
    expect(status()).toMatchObject([{ route: "sent", state: "watching" }]);
    // The link may sign in, so the service is told of the login once (ADR 0095).
    expect(w.signingIn.mock.calls).toEqual([[expect.any(String), [origin]]]);
    expect(await w.press()).toEqual(gone);
    expect(await w.codeWait()).toBeUndefined();
    await vi.waitFor(() => expect(w.badge()?.text).not.toBe("✉?"));
    expect(fake.state.tabUpdates).toHaveLength(1);
    expect(w.logged().slice(-2)).toEqual([
      ["offered", undefined],
      ["opened", "via-asked"],
    ]);
    // Neither press saved anything, and nothing of the link or its mail is logged.
    expect(w.h.settings.settings.linkSenders).toBeUndefined();
    const logged = JSON.stringify(w.report.mock.calls);
    for (const secret of ["synthetic-link-token", "magic", sender, "xample.com"])
      expect(logged).not.toContain(secret);
  }, 10_000);

  it("saves the sender for the site only at the always press", async () => {
    const w = await waiting();
    w.waits.give(candidate());
    await w.offered();
    expect(await w.press(true)).toEqual({ ok: true, saved: true });
    expect(fake.state.tabUpdates).toEqual([{ tabId: 1, url: link }]);
    expect(w.h.settings.settings.linkSenders).toEqual([
      { site, domain: sender, addedAt: expect.any(String) },
    ]);
    // A choice about links teaches nothing about codes.
    expect(w.h.settings.settings.codeSenders).toBeUndefined();
    expect(w.h.store.update.mock.calls.map(([, cause]) => cause)).toContain("link-sender");
    expect(w.logged().at(-1)).toEqual(["sender-saved", undefined]);
  }, 10_000);

  it("still opens it when the sender could not be saved, and says so", async () => {
    const w = await waiting();
    w.waits.give(candidate());
    await w.offered();
    w.h.store.update.mockRejectedValue(new Error("synthetic storage failure"));
    expect(await w.press(true)).toEqual({ ok: true, saved: false });
    expect(fake.state.tabUpdates).toEqual([{ tabId: 1, url: link }]);
    expect(w.logged().at(-1)).toEqual(["sender-not-saved", "save-failed"]);
  }, 10_000);

  it.each<[string, Partial<CodeWaitCandidate>, string]>([
    ["was sent to another address", { recipient: "other@example.com" }, "recipient-differs"],
    ["has no address to compare", { recipient: null }, "recipient-unknown"],
    ["leads to its sender's own host", { url: `https://${sender}/magic` }, "unreadable"],
    ["is not https", { url: "http://login.example/magic" }, "unreadable"],
    ["holds user info", { url: "https://login.example@login.example/magic" }, "unreadable"],
    ["leads to a look-alike host", { url: "https://login.example.evil.test/m" }, "unreadable"],
  ])(
    "asks nothing about a link that %s",
    async (_, overrides, reason) => {
      // Neither a learned sender of codes nor its host widens what may be asked about.
      const learnedAt = "2026-12-20T00:00:00.000Z";
      const w = await waiting({
        codeSenders: [{ site, channel: "email", sender: "sender.example", learnedAt }],
      });
      w.waits.give(candidate(overrides));
      await vi.waitFor(() => expect(w.logged().at(-1)).toEqual(["not-offered", reason]));
      expect((await w.codeWait())?.offer).toBeUndefined();
      expect(await w.press()).toEqual(gone);
      expect(fake.state.tabUpdates).toEqual([]);
      // The wait goes on, and nothing is said: fumi notifies the person of the mail itself.
      expect(await w.codeWait()).toMatchObject({ kind: "link" });
    },
    10_000,
  );

  it("asks nothing when the username could not be read", async () => {
    const w = await waiting();
    w.h.fields.mockRejectedValue(new RemoteReadError(true));
    w.waits.give(candidate());
    await vi.waitFor(() => expect(w.logged().at(-1)).toEqual(["not-offered", "recipient-unread"]));
    w.h.fields.mockRejectedValue(new Error("synthetic failure"));
    w.waits.give(candidate());
    await vi.waitFor(() => expect(w.logged().at(-1)).toEqual(["not-offered", "recipient-unknown"]));
    expect(await w.press()).toEqual(gone);
    expect(fake.state.tabUpdates).toEqual([]);
  }, 10_000);

  it.each<[string, (w: Awaited<ReturnType<typeof waiting>>) => unknown]>([
    ["the service withdraws it", (w) => w.waits.give(undefined)],
    ["the tab shows another path", () => fake.emitUpdated(1, { url: `${origin}/elsewhere` })],
    ["the tab shows another site", () => fake.emitUpdated(1, { url: "https://other.example/" })],
    [
      "the tab holds a new document of the same page",
      (w) => w.h.hello({ documentId: "reloaded-document", url: `${origin}/check` }, false),
    ],
    [
      "the login ends",
      async (w) => {
        // The person opened the mail's link in another way, and the tab is signed in.
        fake.state.observedPath = "/home";
        fake.state.pageUrl = `${origin}/home`;
        fake.state.present = new Set(["logout"]);
        await w.h.hello({ documentId: "signed-in-document", url: `${origin}/home` }, false);
        await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]));
      },
    ],
    ["the person stops waiting", (w) => w.popup({ type: "login.code-wait.stop" })],
    ["the wait expires", (w) => w.waits.answer({ status: "expired" })],
    ["the tab closes", () => fake.state.removed.forEach((listener) => listener(1))],
  ])(
    "takes the offer off when %s, and a press then opens nothing",
    async (_, change) => {
      const w = await waiting();
      w.waits.give(candidate());
      await w.offered();
      await change(w);
      await vi.waitFor(async () => expect((await w.codeWait())?.offer).toBeUndefined());
      await vi.waitFor(() => expect(w.badge()?.text).not.toBe("✉?"));
      expect(await w.press()).toEqual(gone);
      expect(await w.press(true)).toEqual(gone);
      expect(fake.state.tabUpdates).toEqual([]);
      expect(w.h.settings.settings.linkSenders).toBeUndefined();
    },
    10_000,
  );

  it("lets the site's own link win over the one asked about", async () => {
    const w = await waiting();
    w.waits.give(candidate());
    await w.offered();
    w.waits.answer(linked());
    await vi.waitFor(() => expect(fake.state.tabUpdates).toHaveLength(1));
    expect(fake.state.tabUpdates).toEqual([
      { tabId: 1, url: "https://login.example/own?token=synthetic-own-token" },
    ]);
    expect(await w.press()).toEqual(gone);
    expect(fake.state.tabUpdates).toHaveLength(1);
  }, 10_000);

  it("opens only what the popup named, by its sender and site too", async () => {
    const w = await waiting();
    w.waits.give(candidate());
    await w.offered();
    expect(await w.press(false, { sender: "sender.example" })).toEqual(gone);
    expect(await w.press(false, { site: "other.example" })).toEqual(gone);
    expect(fake.state.tabUpdates).toEqual([]);
    expect(await w.press()).toEqual({ ok: true });
  }, 10_000);

  // Anyone who can send mail from the domain may have a second one sent at the right moment.
  it.each<[string, string]>([
    ["another host", "https://login.example/magic-link#synthetic-newer-token"],
    ["the same host", "https://app.login.example/magic-link#synthetic-newer-token"],
  ])(
    "refuses a press on a link that newer mail of the same domain replaced, to %s",
    async (_, newer) => {
      const w = await waiting();
      w.waits.give(candidate());
      const first = await w.offered();
      w.waits.give(candidate({ url: newer }));
      await vi.waitFor(async () => expect((await w.codeWait())?.offer?.["id"]).not.toBe(first));
      await w.offered(new URL(newer).hostname);
      // The popup still showed the first one: neither press opens or saves anything.
      expect(await w.press(false, { offer: first })).toEqual(gone);
      expect(await w.press(true, { offer: first })).toEqual(gone);
      expect(fake.state.tabUpdates).toEqual([]);
      expect(w.h.settings.settings.linkSenders).toBeUndefined();
      // Once the popup showed the newer one, its press opens that.
      expect(await w.press()).toEqual({ ok: true });
      expect(fake.state.tabUpdates).toEqual([{ tabId: 1, url: newer }]);
    },
    10_000,
  );

  it("opens nothing when the offer goes while the press is checked", async () => {
    const w = await waiting();
    w.waits.give(candidate());
    await w.offered();
    const read = Promise.withResolvers<string>();
    const reads = w.h.fields.mock.calls.length;
    w.h.fields.mockImplementation(async () => read.promise);
    const pressed = w.press(true);
    await vi.waitFor(() => expect(w.h.fields.mock.calls.length).toBeGreaterThan(reads));
    // Mail of a second domain came: the service withdrew the first.
    w.waits.give(undefined);
    read.resolve("person@example.com");
    expect(await pressed).toEqual(gone);
    expect(fake.state.tabUpdates).toEqual([]);
    expect(w.h.settings.settings.linkSenders).toBeUndefined();
  }, 10_000);

  it("is gone with a restarted worker, which holds neither the wait nor its key", async () => {
    const w = await waiting();
    w.waits.give(candidate());
    const offer = await w.offered();
    const restarted = harness({ bindings: [binding] }, { username: true, codeWaits: codeWaits() });
    const popup = (message: Record<string, unknown>) =>
      restarted.login.handle({ version: 1, tabId: 1, ...message }, popupSender);
    expect(
      await popup({ type: "login.link-offer.open", offer, site, sender, always: true }),
    ).toEqual(gone);
    expect(
      ((await popup({ type: "login.status.get", pageOrigin: origin })) as { codeWait?: unknown })
        .codeWait,
    ).toBeUndefined();
    expect(fake.state.tabUpdates).toEqual([]);
  }, 10_000);

  it("answers the press from the popup only", async () => {
    const w = await waiting();
    w.waits.give(candidate());
    const offer = await w.offered();
    const message = { version: 1, type: "login.link-offer.open", tabId: 1, offer, site, sender };
    await w.h.login.handle({ ...message, always: false }, pageSender({ url: `${origin}/check` }));
    expect(fake.state.tabUpdates).toEqual([]);
  }, 10_000);

  // ADR 0092 amendment of 2026-12-25.
  describe("from the domain the sign-in page's terms links name", () => {
    const own = ["www.sender.example", "legal.sender.example"];
    const named = { hosts: own, doubted: [] as string[] };

    it("opens it once without asking, and saves nothing", async () => {
      fake.state.termsHosts = named;
      const w = await waiting();
      w.waits.give(candidate());
      await vi.waitFor(() => expect(fake.state.tabUpdates).toEqual([{ tabId: 1, url: link }]));
      await vi.waitFor(() => expect(w.logged().at(-1)).toEqual(["opened", "via-operator"]));
      expect(w.logged().map(([outcome]) => outcome)).not.toContain("offered");
      expect(w.badge()?.text).not.toBe("✉?");
      expect(w.waits.removeCodeWait).toHaveBeenCalledOnce();
      expect(w.h.settings.settings.linkSenders).toBeUndefined();
      expect(status()).toMatchObject([{ route: "sent", state: "watching" }]);
      // A later mail of the same domain opens nothing more.
      w.waits.give(candidate({ url: "https://login.example/magic-link#synthetic-newer-token" }));
      expect(await w.press()).toEqual(gone);
      expect(fake.state.tabUpdates).toHaveLength(1);
      const logged = JSON.stringify(w.report.mock.calls);
      for (const secret of ["synthetic-link-token", "sender.example", "xample.com"])
        expect(logged).not.toContain(secret);
    }, 10_000);

    it.each<[string, typeof named | undefined]>([
      ["names another domain", { hosts: ["www.other.example"], doubted: [] }],
      ["names a second domain too", { hosts: [...own, "www.other.example"], doubted: [] }],
      ["names the site itself too", { hosts: [...own, "www.login.example"], doubted: [] }],
      ["names it by doubted links alone", { hosts: [], doubted: own }],
      ["has a doubted link elsewhere", { hosts: own, doubted: ["www.other.example"] }],
      ["names no one", { hosts: [], doubted: [] }],
      ["does not answer", undefined],
    ])(
      "asks as before when the page %s",
      async (_, hosts) => {
        fake.state.termsHosts = hosts;
        const w = await waiting();
        w.waits.give(candidate());
        await w.offered();
        expect(fake.state.tabUpdates).toEqual([]);
        expect(await w.press()).toEqual({ ok: true });
      },
      10_000,
    );

    it("asks about mail of a domain that only looks like it", async () => {
      fake.state.termsHosts = named;
      const w = await waiting();
      w.waits.give(candidate({ domain: "mail.sender.example.evil.test" }));
      await vi.waitFor(async () => expect((await w.codeWait())?.offer).toBeDefined());
      expect(fake.state.tabUpdates).toEqual([]);
    }, 10_000);

    it.each<[string, Partial<CodeWaitCandidate>, string]>([
      ["to another address", { recipient: "other@example.com" }, "recipient-differs"],
      ["to an address that cannot be compared", { recipient: null }, "recipient-unknown"],
      ["with a link to its own host", { url: `https://${sender}/magic` }, "unreadable"],
    ])(
      "opens nothing of a mail %s",
      async (_, overrides, reason) => {
        fake.state.termsHosts = named;
        const w = await waiting();
        w.waits.give(candidate(overrides));
        await vi.waitFor(() => expect(w.logged().at(-1)).toEqual(["not-offered", reason]));
        expect(fake.state.tabUpdates).toEqual([]);
      },
      10_000,
    );

    it.each<[string, (w: Awaited<ReturnType<typeof waiting>>) => unknown]>([
      ["the service withdraws it", (w) => w.waits.give(undefined)],
      ["the person stops waiting", (w) => w.popup({ type: "login.code-wait.stop" })],
      ["the tab shows another path", () => fake.emitUpdated(1, { url: `${origin}/elsewhere` })],
    ])(
      "opens nothing when %s while it is checked",
      async (_, change) => {
        fake.state.termsHosts = named;
        const w = await waiting();
        const reads: PromiseWithResolvers<string>[] = [];
        w.h.fields.mockImplementation(async () => {
          const read = Promise.withResolvers<string>();
          reads.push(read);
          return read.promise;
        });
        w.waits.give(candidate());
        // The first check, before the link may be shown, passes; the last one is still open.
        await vi.waitFor(() => expect(reads).toHaveLength(1));
        reads[0]!.resolve("person@example.com");
        await vi.waitFor(() => expect(reads).toHaveLength(2));
        await change(w);
        reads[1]!.resolve("person@example.com");
        await vi.waitFor(async () => expect((await w.codeWait())?.offer).toBeUndefined());
        await new Promise((resolve) => setTimeout(resolve, 50));
        expect(fake.state.tabUpdates).toEqual([]);
      },
      10_000,
    );

    it("shows the popup no question while it opens it, and takes no press", async () => {
      fake.state.termsHosts = named;
      const w = await waiting();
      let reads = 0;
      const last = Promise.withResolvers<string>();
      w.h.fields.mockImplementation(async () =>
        (reads += 1) === 1 ? "person@example.com" : last.promise,
      );
      w.waits.give(candidate());
      await vi.waitFor(() => expect(reads).toBe(2));
      expect((await w.codeWait())?.offer).toBeUndefined();
      expect(await w.press(true)).toEqual(gone);
      last.resolve("person@example.com");
      await vi.waitFor(() => expect(fake.state.tabUpdates).toEqual([{ tabId: 1, url: link }]));
    }, 10_000);

    it("opens only the newer of two links that come one after the other", async () => {
      const newer = "https://login.example/magic-link#synthetic-newer-token";
      fake.state.termsHosts = named;
      const w = await waiting();
      w.waits.give(candidate());
      w.waits.give(candidate({ url: newer }));
      await vi.waitFor(() => expect(fake.state.tabUpdates).toEqual([{ tabId: 1, url: newer }]));
    }, 10_000);
  });

  describe("of a sender the person chose to always open", () => {
    const addedAt = "2026-12-24T00:00:00.000Z";
    const linkSenders = [
      { site, domain: sender, addedAt },
      { site: "other.example", domain: "mail.other.example", addedAt },
    ];
    const chosen = (overrides: Partial<Extract<CodeWaitResult, { kind: "link" }>> = {}) =>
      linked({ url: link, sender, via: "learned", chosen: true, ...overrides });

    it("tells the service the site's own entries alone, and opens the link without a press", async () => {
      const w = await waiting({ linkSenders });
      expect(w.waits.registerCodeWait).toHaveBeenCalledWith(
        expect.objectContaining({ senders: expect.objectContaining({ links: [sender] }) }),
      );
      w.waits.answer(chosen());
      await vi.waitFor(() => expect(fake.state.tabUpdates).toEqual([{ tabId: 1, url: link }]));
      expect(w.logged().at(-1)).toEqual(["opened", "via-chosen"]);
      expect(JSON.stringify(w.report.mock.calls)).not.toContain(sender);
    }, 10_000);

    it.each<[string, Partial<Extract<CodeWaitResult, { kind: "link" }>>, string]>([
      ["an address that cannot be compared", { recipient: null }, "recipient-unknown"],
      ["another address", { recipient: "other@example.com" }, "recipient-differs"],
      ["a host of the sender itself", { url: `https://${sender}/magic` }, "unreadable"],
      ["a sender not on the list", { sender: "sender.example" }, "sender-removed"],
    ])(
      "never opens one with %s",
      async (_, overrides, reason) => {
        const w = await waiting({ linkSenders });
        w.waits.answer(chosen(overrides));
        await vi.waitFor(() => expect(w.logged().at(-1)).toEqual(["ended", reason]));
        expect(fake.state.tabUpdates).toEqual([]);
        // The service claimed the mail, so the popup says why nothing opened.
        expect(await w.popup({ type: "login.status.get", pageOrigin: origin })).toMatchObject({
          codeNotice: { kind: "link", reason },
        });
      },
      10_000,
    );

    it("never opens one whose sender was removed while the login waited", async () => {
      const w = await waiting({ linkSenders });
      delete w.h.settings.settings.linkSenders;
      w.waits.answer(chosen());
      await vi.waitFor(() => expect(w.logged().at(-1)).toEqual(["ended", "sender-removed"]));
      expect(fake.state.tabUpdates).toEqual([]);
    }, 10_000);
  });
});
