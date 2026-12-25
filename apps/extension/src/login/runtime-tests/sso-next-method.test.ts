import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import {
  createDefaultSettings,
  type SettingsResponse,
  type SsoRecipeDocument,
  type VaultConnectionMetadata,
} from "@pateat/contracts";
import { setAccountPolicy } from "../../vault/__fixtures__/policy";
import type { AdmitContext } from "../runtime/admit-context";
import type { LoginGeneration } from "../runtime/deps";
import type { LiveDocument } from "../runtime/types";
import type { SsoCandidate } from "../sso-vault";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
const io = vi.hoisted(() => ({
  getItem: vi.fn(),
  setItem: vi.fn(),
  getItems: vi.fn(),
  setItems: vi.fn(),
}));
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.mock("wxt/utils/storage", () => ({ storage: io }));
const { createRuntimeState } = await import("../runtime/state");
const { offerSso } = await import("../runtime/sso/entry");
const { cancelSso, ssoAdmit } = await import("../runtime/sso/flow");
const { authorizeSso } = await import("../runtime/sso-effects");
const { createLoginSites } = await import("../sites");
const { createLoginBadge, memoryBadgeStorage } = await import("../badge");

// An account that signs in with either of two providers, as a game's site with a Google and
// a Steam button: `SSO` = `[First] …`, `SSO 2` = `[Second] …`.
const rp = "https://rp.example.test";
const idps = ["https://login.first.test", "https://login.second.test"] as const;
const ids = {
  rp: "a0000000-0000-4000-8000-000000000001",
  first: "a0000000-0000-4000-8000-000000000002",
  second: "a0000000-0000-4000-8000-000000000003",
};
const entries = ["First", "Second"];
const snapshotId = "b0000000-0000-4000-8000-000000000001";
const sourceEvidence = "E".repeat(43);
const connection = (id: keyof typeof ids, ...origins: string[]): VaultConnectionMetadata => ({
  id,
  label: "Synthetic " + id,
  provider: "bitwarden",
  server: "cloud-us",
  userId: ids[id],
  snapshotId,
  state: "ready",
  groups: [],
  items: [
    {
      id: ids[id],
      label: "Synthetic " + id,
      allowedOrigins: origins,
      groupIds: [],
      fields: [
        { id: "login.username", label: "Username", name: null, kind: "text" },
        { id: "login.password", label: "Password", name: null, kind: "hidden" },
        ...(id === "rp"
          ? ["SSO", "SSO 2"].map((name, index) => ({
              id: "custom." + snapshotId + "." + String(index),
              label: name,
              name,
              kind: "text" as const,
            }))
          : []),
      ],
    },
  ],
});
const delivery = vi.spyOn(fake.browser.tabs, "sendMessage");
const cleanup: ReturnType<typeof createRuntimeState>[] = [];
/** `label`: how the page names a provider's button, by default 「Sign in with First」. */
type Page = {
  entries: string[];
  label?: (entry: string) => string;
  passkey?: boolean;
  /** Its other links' texts. */
  others?: string[];
  /** The page has drawn no button or link yet. */
  empty?: boolean;
  /** The page shows more controls than a reading holds. */
  unread?: boolean;
  /** What discovery finds for a method without a saved mapping. */
  accounts?: SsoCandidate[];
  /** Ends a wait for the page's next change. */
  changed?: () => void;
};

/** `labels`: the providers whose entry the site's SSO recipe already holds. */
async function harness(
  mapped: readonly number[] = [1, 2],
  labels = ["First", "Second"],
  origins = [rp],
) {
  const catalog = {
    connections: [
      connection("rp", ...origins),
      connection("first", idps[0]),
      connection("second", idps[1]),
    ],
  };
  const settings = createDefaultSettings(catalog);
  for (const value of catalog.connections) setAccountPolicy(settings, value);
  const portable = (itemId: string) => ({
    provider: "bitwarden" as const,
    server: "cloud-us",
    userId: itemId,
    itemId,
  });
  settings.ssoMappings = mapped.map((method) => ({
    ...portable(ids.rp),
    method,
    idp: { ...portable(method === 1 ? ids.first : ids.second), origin: idps[method - 1]! },
  }));
  const saved: Extract<SettingsResponse, { ok: true }> = {
    version: 1,
    ok: true,
    snapshot: { version: 1, revision: 3, settings },
    catalog,
  };
  const recipe: SsoRecipeDocument = {
    version: 1,
    id: "synthetic-sso",
    revision: 1,
    origin: rp,
    sso: {
      path: "/signin",
      layouts: [
        {
          key: "1000",
          createdAt: 1000,
          entries: labels.map((label) => ({
            label,
            target: { by: "id" as const, value: "entry-" + entries.indexOf(label) },
          })),
        },
      ],
    },
  };
  /** What the site's or the IdP's page now shows. */
  const page: Page = { entries: ["First", "Second"] };
  const generateSso = vi.fn(async () => ({ outcome: "refused" as const, reason: "abstained" }));
  const passkeys = vi.fn(async () => ({ passkey: true, discoverable: true }));
  const rt = createRuntimeState(
    { handle: vi.fn(async () => structuredClone(saved)), update: vi.fn() },
    {
      fields: vi.fn(async () => "Synthetic value"),
      sites: createLoginSites({ read: async () => structuredClone(saved.snapshot) }),
      recipes: {
        recipe: async () => undefined,
        starts: async () => [],
        entries: async () => [],
        sso: async () => [recipe],
        ssoFence: async () => () => true,
      },
      sso: {
        describe: async () => ({
          ok: true as const,
          data: {
            sourceEvidence,
            policyRevision: 3,
            methods: ["First", "Second"].map((label, index) => ({
              method: { number: index + 1 },
              form: "bracket" as const,
              automatic: index === 0,
              label,
            })),
          },
        }),
        candidates: async () => ({
          ok: true as const,
          data: { sourceEvidence, policyRevision: 3, candidates: page.accounts ?? [] },
        }),
        validate: async () => ({
          ok: true as const,
          data: { sourceEvidence, policyRevision: 3, candidates: [] },
        }),
      },
      bindingSnapshotCurrent: () => true,
      generation: { generateSso } as unknown as LoginGeneration,
      uris: async (id, url) => {
        const { origin } = new URL(url);
        const { items, userId } = catalog.connections.find((entry) => entry.id === id)!;
        return {
          ok: true as const,
          data: {
            connectionId: id,
            userId: userId!,
            snapshotId,
            targetOrigin: origin,
            candidates: items
              .filter((item) => item.allowedOrigins.includes(origin))
              .map((item) => ({ itemId: item.id, matches: [{ uriIndex: 0, match: 0 }] })),
            unavailableUris: [],
            unavailableItemIds: [],
          },
        };
      },
      badge: createLoginBadge({ setBadge: vi.fn(), storage: memoryBadgeStorage() }),
    },
  );
  cleanup.push(rt);
  rt.attemptRecords.write = vi.fn(async () => undefined);
  rt.vars.sessionLoaded = Promise.resolve();
  let count = 0;
  /** The tab's new top document, admitted as an announcement is: the flow first, then an offer. */
  const open = (origin: string = rp) => {
    count += 1;
    const live: LiveDocument = {
      document: { origin, tabId: 7, frameId: 0, documentId: "document-" + String(count) },
      token: "token-" + String(count),
      url: origin + "/signin",
      path: "/signin",
      incognito: false,
      seenAt: Date.now(),
      timing: { since: Date.now(), serviceMs: 0, networkMs: 0, personMs: 0 },
    };
    rt.documents.set("7:0", live);
    fake.state.tabUrls[7] = live.url;
    return {
      document: live.document,
      live,
      key: "7:0",
      incognito: false,
      paused: false,
      signIn: { path: live.path },
      refuse: vi.fn(async (reason: string) => ({ ok: false as const, reason })),
    } as unknown as AdmitContext;
  };
  const admit = async (ctx: AdmitContext) => (await ssoAdmit(rt, ctx)) ?? offerSso(rt, ctx);
  const running = () => rt.sso.flows.get(7)?.source.method.number;
  delivery.mockImplementation(async (_tabId, message) => {
    const live = rt.documents.get("7:0")!;
    if (message["type"] === "login.sso.inspect" || message["type"] === "login.sso.prepare") {
      const { value } = message["target"] as { value: string };
      const entry = entries[Number(value.replace("entry-", ""))]!;
      return page.entries.includes(entry)
        ? {
            ok: true,
            url: live.url,
            destinations: [idps[entries.indexOf(entry)] + "/login"],
            ...(message["type"] === "login.sso.prepare" ? { handle: "prepared-entry" } : {}),
          }
        : { ok: false, reason: "missing" };
    }
    if (message["type"] === "login.sso.commit") {
      const sender = {
        id: fake.browser.runtime.id,
        tab: { id: 7, incognito: false },
        frameId: 0,
        documentId: live.document.documentId,
        origin: rp,
        url: live.url,
      } as never;
      const pointer = await authorizeSso(
        rt,
        { ...message, type: "login.sso.authorize", phase: "pointer" },
        sender,
      );
      return pointer.ok
        ? authorizeSso(rt, { ...message, type: "login.sso.authorize", phase: "click" }, sender)
        : pointer;
    }
    if (message["type"] === "login.sso.return") return { ok: true, identity: "absent" };
    if (message["type"] === "login.sso.controls") {
      if (message["changeWithinMs"])
        await new Promise<void>((resolve) => {
          const bound = setTimeout(resolve, message["changeWithinMs"] as number);
          page.changed = () => {
            clearTimeout(bound);
            resolve();
          };
        });
      return {
        ok: true,
        complete: page.unread !== true,
        controls: page.empty
          ? []
          : [
              { role: "button", label: "Log in" },
              ...(page.others ?? []).map((label) => ({ role: "link", label })),
              ...page.entries.map((entry) => ({
                role: "button",
                label: page.label?.(entry) ?? "Sign in with " + entry,
              })),
              ...(page.passkey ? [{ role: "button", label: "Sign in with a passkey" }] : []),
            ],
      };
    }
    if (message["type"] === "login.extract")
      return {
        ok: true,
        observation: {
          version: 1,
          origin: live.document.origin,
          path: live.path,
          language: "en",
          complete: true,
          candidates: [
            { id: "password", role: "password", target: { by: "id", value: "password" } },
            ...page.entries.map((entry) => ({
              id: "entry-" + entry,
              role: "button",
              target: { by: "id", value: "entry-" + entries.indexOf(entry) },
              label: page.label?.(entry) ?? "Sign in with " + entry,
            })),
            ...(page.passkey
              ? [
                  {
                    id: "passkey",
                    role: "button",
                    target: { by: "id", value: "key" },
                    label: "Sign in with a passkey",
                  },
                ]
              : []),
          ],
        },
      };
    if (message["type"] === "login.state")
      return {
        ok: true,
        loaded: true,
        signs: { password: false, code: false, captcha: false, invalid: false, alert: false },
      };
    if (message["type"] === "login.observe")
      return {
        path: live.path,
        targets: (message["targets"] as { value?: string }[]).map((target) =>
          page.entries.some((entry) => target.value === "entry-" + entries.indexOf(entry))
            ? "unique"
            : "missing",
        ),
      };
    return { ok: true };
  });
  await Promise.all([rt.sso.loaded, rt.confirmFill.loaded]);
  return { rt, page, passkeys, generateSso, open, admit, running };
}
beforeEach(() => {
  io.getItem.mockReset().mockResolvedValue(null);
  io.setItem.mockReset().mockResolvedValue(undefined);
  io.getItems
    .mockReset()
    .mockImplementation(async (keys: string[]) => keys.map((key) => ({ key, value: null })));
  io.setItems.mockReset().mockResolvedValue(undefined);
  delivery.mockReset();
  fake.state.tabUrls = {};
  fake.state.incognito = new Set();
  fake.state.granted = true;
});
afterEach(() => {
  for (const rt of cleanup.splice(0)) cancelSso(rt, 7, "synthetic-test-finished");
});
const progress = { ok: false, reason: "sso-in-progress" };
const held = { ok: false, reason: "sso-interrupted" };

const taken = (h: Awaited<ReturnType<typeof harness>>) => h.rt.sso.native.get(7)?.route;

describe("the item's next way to sign in, by what the page shows (ADR 0085, amended 2026-12-25)", () => {
  it("presses SSO while its button shows, and nothing after that login failed", async () => {
    const h = await harness();
    expect(await h.admit(h.open())).toEqual(progress);
    expect(h.running()).toBe(1);
    // The site shows its sign-in page again, with SSO 2's button on it.
    expect(await h.admit(h.open())).toEqual({ ok: false, reason: "sso-return-unconfirmed" });
    expect(await h.admit(h.open())).toEqual(held);
    expect(h.running()).toBeUndefined();
    expect(taken(h)).toBeUndefined();
  });
  describe("once the hold of a login that failed has ended", () => {
    /** SSO was pressed and did not sign in; the tab then left the site and came back. */
    const failed = async (origins = [rp]) => {
      const h = await harness([1, 2], ["First", "Second"], origins);
      expect(await h.admit(h.open())).toEqual(progress);
      cancelSso(h.rt, 7, "sso-stopped");
      expect(await h.admit(h.open())).toEqual(held);
      await h.admit(h.open("https://elsewhere.example.test"));
      expect(h.rt.sso.interrupted.has(7)).toBe(false);
      return h;
    };
    it.each([rp, "https://login.rp.example.test"])(
      "presses no other method where the page now shows only its button (%s)",
      async (origin) => {
        const h = await failed([rp, "https://login.rp.example.test"]);
        h.page.entries = ["Second"];
        expect(await h.admit(h.open(origin))).toEqual(held);
        expect(h.running()).toBeUndefined();
        expect(io.setItem).toHaveBeenCalledWith("session:pateat.sso-tried.v1", [
          expect.objectContaining({ tabId: 7, method: 1 }),
        ]);
      },
    );
    it("takes the page's own first way again after an hour", async () => {
      const h = await failed();
      const clock = Date.now;
      const later = vi.spyOn(Date, "now").mockImplementation(() => clock() + 60 * 60_000);
      onTestFinished(() => later.mockRestore());
      h.page.entries = ["Second"];
      expect(await h.admit(h.open())).toEqual(progress);
      expect(h.running()).toBe(2);
    });
    it("may take the same one again", async () => {
      const h = await failed();
      expect(await h.admit(h.open())).toEqual(progress);
      expect(h.running()).toBe(1);
    });
    it("remembers it across a worker restart", async () => {
      io.getItem.mockImplementation(async (key: string) =>
        key === "session:pateat.sso-tried.v1"
          ? [
              {
                tabId: 7,
                account: { origin: rp, connectionId: "rp", itemId: ids.rp },
                method: 1,
                at: Date.now(),
              },
            ]
          : null,
      );
      const h = await harness();
      h.page.entries = ["Second"];
      expect(await h.admit(h.open())).toEqual(held);
    });
  });
  it("presses nothing over a passkey Pateat answered the page with, nor after it", async () => {
    const h = await harness();
    const ctx = h.open();
    const answer = { rpId: "rp.example.test", signedIn: ctx.document.documentId };
    h.rt.passkeyAnswers.set("7 " + rp, { ...answer, at: Date.now() });
    expect(await h.admit(ctx)).toEqual({ ok: false, reason: "passkey-signed-in" });
    h.rt.passkeyAnswers.set("7 " + rp, { ...answer, at: Date.now() - 16_000 });
    expect(await h.admit(ctx)).toEqual({ ok: false, reason: "passkey-signed-in" });
    expect(h.running()).toBeUndefined();
  });
  it("waits for the buttons of a page that shows none yet", async () => {
    const h = await harness();
    h.page.entries = [];
    h.page.empty = true;
    const admitted = h.admit(h.open());
    await vi.waitFor(() => expect(h.page.changed).toBeDefined());
    delete h.page.empty;
    h.page.entries = ["Second"];
    h.page.changed!();
    expect(await admitted).toEqual(progress);
    expect(h.running()).toBe(2);
  });
  it("asks the service about a link that only names SSO before it presses SSO 2", async () => {
    const h = await harness([1, 2], ["Second"]);
    h.page.entries = ["Second"];
    h.page.others = ["First"];
    expect(await h.admit(h.open())).toEqual(progress);
    expect(h.generateSso).toHaveBeenCalledOnce();
    expect(h.running()).toBe(2);
  });
  it("presses SSO 2 where the page shows no button of SSO", async () => {
    const h = await harness();
    h.page.entries = ["Second"];
    expect(await h.admit(h.open())).toEqual(progress);
    expect(h.running()).toBe(2);
    expect(h.generateSso).not.toHaveBeenCalled();
  });
  it("goes on at once when the page draws the button after its form", async () => {
    const h = await harness();
    h.page.entries = ["Second"];
    const admitted = h.admit(h.open());
    await vi.waitFor(() => expect(h.page.changed).toBeDefined());
    h.page.entries = ["First", "Second"];
    const started = Date.now();
    h.page.changed!();
    expect(await admitted).toEqual(progress);
    expect(Date.now() - started).toBeLessThan(500);
    expect(h.running()).toBe(1);
  });
  it("does not wait for SSO 2's button while SSO's shows", async () => {
    const h = await harness();
    h.page.entries = ["First"];
    expect(await h.admit(h.open())).toEqual(progress);
    expect(h.running()).toBe(1);
    expect(h.page.changed).toBeUndefined();
  });
  it.each(["abstained", "sent", "unavailable"])(
    "takes the password where neither button is found (%s)",
    async (reason) => {
      const h = await harness();
      h.page.entries = [];
      h.generateSso.mockResolvedValue({ outcome: "refused", reason });
      const ctx = h.open();
      expect(await h.admit(ctx)).toBeUndefined();
      expect(taken(h)).toBe("password");
      // The service looked once, for the first method, and the page was never told to stop.
      expect(h.generateSso).toHaveBeenCalledTimes(1);
      expect(ctx.refuse).not.toHaveBeenCalled();
      expect(delivery.mock.calls.some(([, message]) => message["type"] === "login.cancel")).toBe(
        false,
      );
    },
  );
  it.each(["abstained", "sent"])(
    "passes over a provider the page only names, on a later visit too (%s)",
    async (reason) => {
      const h = await harness([1], []);
      h.page.entries = [];
      h.page.others = ["Get it on First Play", "First Privacy Policy"];
      h.generateSso.mockResolvedValue({ outcome: "refused", reason });
      expect(await h.admit(h.open())).toBeUndefined();
      expect(taken(h)).toBe("password");
    },
  );
  it("takes a button the page drew while the service looked at it", async () => {
    const h = await harness();
    h.page.entries = [];
    h.generateSso.mockImplementation(async () => {
      h.page.entries = ["First"];
      return { outcome: "refused", reason: "abstained" };
    });
    expect(await h.admit(h.open())).toEqual(progress);
    expect(h.running()).toBe(1);
  });
  it("does not go back to a passkey that could not answer when no button is found", async () => {
    const h = await harness();
    h.rt.options.passkeys = h.passkeys;
    h.page.passkey = true;
    h.page.entries = [];
    h.rt.sso.passkeyRefused.set(7, { origin: rp, connectionId: "rp", itemId: ids.rp });
    expect(await h.admit(h.open())).toBeUndefined();
    expect(taken(h)).toBe("password");
    expect(h.rt.sso.native.get(7)).toMatchObject({ passkeyRefused: true });
  });
  it("stops at an entry the service found that cannot be pressed", async () => {
    const h = await harness([1, 2], []);
    h.page.entries = [];
    h.generateSso.mockResolvedValue({
      outcome: "recipe",
      recipe: {
        version: 1,
        id: "synthetic-sso",
        revision: 2,
        origin: rp,
        sso: {
          path: "/signin",
          layouts: [
            {
              key: "2000",
              createdAt: 2000,
              entries: [{ label: "First", target: { by: "id", value: "entry-0" } }],
            },
          ],
        },
      },
    } as never);
    expect(await h.admit(h.open())).toEqual({ ok: false, reason: "sso-entry-missing" });
    expect(taken(h)).toBeUndefined();
  });
  it.each(["abstained", "failed", "sent", "unavailable"])(
    "stops when the service cannot name about a button the page names (%s)",
    async (reason) => {
      const h = await harness([1, 2], ["Second"]);
      h.generateSso.mockResolvedValue({ outcome: "refused", reason });
      expect(await h.admit(h.open())).toEqual({ ok: false, reason: "sso-generation-refused" });
      expect(h.running()).toBeUndefined();
      expect(taken(h)).toBeUndefined();
    },
  );
  it("finds a button named in other words by the entry the site's recipe holds", async () => {
    const h = await harness();
    h.page.label = () => "続ける";
    expect(await h.admit(h.open())).toEqual(progress);
    expect(h.running()).toBe(1);
  });
  it("waits for the person at a shown button without a saved mapping", async () => {
    const h = await harness([2]);
    const waiting = h.admit(h.open());
    await vi.waitFor(async () =>
      expect(await h.rt.ssoChoices!.get(7)).toMatchObject({
        ok: true,
        offer: { reason: "mapping-required" },
      }),
    );
    expect(h.running()).toBeUndefined();
    h.rt.ssoChoices!.invalidateTab(7, "cancelled");
    expect(await waiting).toMatchObject({ ok: false, reason: "cancelled" });
  });
  describe("without a saved mapping, where one saved account fits the label (#2052)", () => {
    const only = async () => {
      const h = await harness([]);
      h.page.accounts = [
        {
          account: { connectionId: "first", itemId: ids.first },
          snapshotId,
          origins: [idps[0]],
        },
      ];
      return h;
    };
    it("presses the button the page shows", async () => {
      const h = await only();
      expect(await h.admit(h.open())).toEqual(progress);
      expect(h.running()).toBe(1);
      expect(h.rt.sso.flows.get(7)?.selected).toMatchObject({ origin: idps[0] });
    });
    it("takes the password where the page names no provider and has no other button", async () => {
      const h = await only();
      h.page.entries = [];
      expect(await h.admit(h.open())).toBeUndefined();
      expect(h.running()).toBeUndefined();
      expect(h.generateSso).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ labels: ["First"], unnamed: true }),
      );
      expect(taken(h)).toBe("password");
    });
    it.each([
      ["it cannot read", { unread: true }],
      ["of a signed-in account", { label: (entry: string) => `Disconnect ${entry}` }],
    ])("leaves a page %s to the person", async (_, page) => {
      const h = await only();
      Object.assign(h.page, page);
      const waiting = h.admit(h.open());
      await vi.waitFor(async () =>
        expect(await h.rt.ssoChoices!.get(7)).toMatchObject({
          offer: { reason: "mapping-required" },
        }),
      );
      h.rt.ssoChoices!.invalidateTab(7, "cancelled");
      await waiting;
      expect(h.generateSso).not.toHaveBeenCalled();
    });
  });
  // "Student Login" of a university's housing portal (#2351): the service tells the button by
  // the page's words, and nothing says which provider it leads to.
  describe("a button that names no provider", () => {
    const target = { by: "id", value: "entry-0" } as const;
    const recipe = (entry: object = { unnamed: true }): SsoRecipeDocument => ({
      version: 1,
      id: "synthetic-sso",
      revision: 2,
      origin: rp,
      sso: {
        path: "/signin",
        layouts: [
          { key: "2000", createdAt: 2000, entries: [{ label: "First", target, ...entry }] },
        ],
      },
    });
    const portal = async (mapped: readonly number[] = []) => {
      const h = await harness(mapped, []);
      h.page.entries = ["First"];
      h.page.label = () => "Student Login";
      h.page.accounts = [
        { account: { connectionId: "first", itemId: ids.first }, snapshotId, origins: [idps[0]] },
      ];
      return h;
    };
    const learned = (idp: string) =>
      io.getItem.mockImplementation(async (key: string) =>
        key === "local:pateat.login.sso-entries.v1"
          ? [{ origin: rp, path: "/signin", target, idp }]
          : null,
      );
    it.each([{ mapped: [] }, { mapped: [1] }])(
      "is found by the service and pressed (%j)",
      async ({ mapped }) => {
        const h = await portal(mapped);
        h.generateSso.mockImplementation((async () => {
          h.rt.recipes.sso = async () => [recipe()];
          return { outcome: "recipe", recipe: recipe() };
        }) as never);
        expect(await h.admit(h.open())).toEqual(progress);
        expect(h.generateSso).toHaveBeenCalledExactlyOnceWith(
          expect.objectContaining({ labels: ["First"], unnamed: true }),
        );
        const read = delivery.mock.calls.find(
          ([, message]) => message["type"] === "login.extract" && message["signOn"],
        );
        expect(read?.[1]).toMatchObject({ page: "login" });
        // The tab must be seen at the IdP before the return counts.
        expect(h.rt.sso.flows.get(7)).toMatchObject({
          selected: { origin: idps[0] },
          entry: { path: "/signin", target, labeled: true },
        });
      },
    );
    it("is not looked for when two items could be the account, and the choice says so", async () => {
      const h = await portal();
      h.page.accounts = [ids.first, ids.second].map((itemId) => ({
        account: { connectionId: "first", itemId },
        snapshotId,
        origins: [idps[0]],
      }));
      await h.admit(h.open());
      expect(h.generateSso).not.toHaveBeenCalled();
      expect(h.rt.sso.native.get(7)).toMatchObject({ route: "password", ssoMiss: "items-2" });
    });
    it("is pressed again from the recipe, without the service", async () => {
      const h = await portal();
      h.rt.recipes.sso = async () => [recipe()];
      learned(idps[0]);
      expect(await h.admit(h.open())).toEqual(progress);
      expect(h.generateSso).not.toHaveBeenCalled();
      const { entry } = h.rt.sso.flows.get(7)!;
      expect(entry).toEqual({ path: "/signin", target });
    });
    // One the model said names the provider is stored without the mark, as a label it reads
    // that the device does not.
    it("is found again by a stored entry without the mark", async () => {
      const h = await portal();
      h.rt.recipes.sso = async () => [recipe({})];
      expect(await h.admit(h.open())).toEqual(progress);
      expect(h.rt.sso.flows.get(7)?.entry).toBeUndefined();
    });
    it("is a later method's where the site's recipe holds it for that one", async () => {
      const h = await portal();
      h.rt.recipes.sso = async () => [recipe({ label: "Second", unnamed: true })];
      expect(await h.admit(h.open())).toEqual(progress);
      expect(h.running()).toBe(2);
    });
    it("is not looked for beside another method's button", async () => {
      const h = await portal([2]);
      h.page.entries = ["First", "Second"];
      h.page.label = (entry) => (entry === "First" ? "Student Login" : "Sign in with Second");
      h.rt.recipes.sso = async () => [
        recipe({ label: "Second", target: { by: "id", value: "entry-1" } }),
      ];
      expect(await h.admit(h.open())).toEqual(progress);
      expect(h.running()).toBe(2);
      expect(h.generateSso).not.toHaveBeenCalled();
    });
    it("is pressed from the recipe on a page that cannot be read", async () => {
      const h = await portal([1]);
      h.page.unread = true;
      h.rt.recipes.sso = async () => [recipe()];
      expect(await h.admit(h.open())).toEqual(progress);
      expect(h.generateSso).not.toHaveBeenCalled();
      expect(h.rt.sso.flows.get(7)?.entry).toMatchObject({ labeled: true });
    });
    it("is asked for where the person picks the method", async () => {
      const h = await portal([1]);
      h.page.accounts = [];
      h.page.others = ["Sign in with Second"];
      const waiting = h.admit(h.open());
      const offer = await vi.waitFor(async () => {
        const answer = await h.rt.ssoChoices!.get(7);
        if (!answer.ok || !answer.offer) throw new Error("no offer yet");
        return answer.offer;
      }, 3000);
      const { method, selectedId } = offer.methods[0]!;
      await h.rt.ssoChoices!.choose({
        tabId: 7,
        offerId: offer.id,
        selection: { kind: "sso", method, candidateId: selectedId! },
      });
      expect(await waiting).toEqual({ ok: false, reason: "sso-generation-refused" });
      expect(h.generateSso).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ labels: ["First"], unnamed: true }),
      );
    });
    it.each(["refused", "named again"])(
      "is not pressed once it led to another provider, and the password follows (%s)",
      async (answer) => {
        const h = await portal();
        h.rt.recipes.sso = async () => [recipe()];
        if (answer === "named again")
          h.generateSso.mockResolvedValue({ outcome: "recipe", recipe: recipe() } as never);
        learned(idps[1]);
        expect(await h.admit(h.open())).toBeUndefined();
        expect(h.running()).toBeUndefined();
        expect(taken(h)).toBe("password");
      },
    );
    it("is not looked for without exactly one saved account", async () => {
      const h = await portal();
      h.page.accounts = [];
      expect(await h.admit(h.open())).toBeUndefined();
      expect(h.generateSso).not.toHaveBeenCalled();
      expect(taken(h)).toBe("password");
    });
  });
  it("takes the passkey only where the page offers one", async () => {
    const h = await harness();
    h.rt.options.passkeys = h.passkeys;
    h.page.passkey = true;
    expect(await h.admit(h.open())).toBeUndefined();
    expect(taken(h)).toBe("passkey");
    h.rt.sso.native.clear();
    h.page.passkey = false;
    expect(await h.admit(h.open())).toEqual(progress);
    expect(h.running()).toBe(1);
  });
  it("leaves nothing out of a page it cannot read", async () => {
    const h = await harness();
    h.rt.options.passkeys = h.passkeys;
    h.page.unread = true;
    expect(await h.admit(h.open())).toBeUndefined();
    expect(taken(h)).toBe("passkey");
  });
});
