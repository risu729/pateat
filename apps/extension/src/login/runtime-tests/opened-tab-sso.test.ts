import { describe, expect, it, vi } from "vitest";
import {
  createAttemptMetadata,
  parseLoginRecipe,
  transitionLoginAttempt,
  type LoginAttemptMetadata,
} from "@pateat/contracts";
import type { AdmitContext } from "../runtime/admit-context";
import type { LiveDocument } from "../runtime/types";
const io = vi.hoisted(() => ({
  getItem: vi.fn(),
  setItem: vi.fn(),
  getItems: vi.fn(),
  setItems: vi.fn(),
}));
vi.mock("wxt/utils/storage", () => ({ storage: io }));
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
const { ssoReturnFixture } = await import("./sso-return-fixture");
const { endOpenersLogin, noteOpenedTab } = await import("../runtime/opened-tab");
const { recordKey } = await import("../runtime/steps");
const { rp, idp, target, delivery, harness, idpChild, step, fill, click } = ssoReturnFixture(
  fake,
  io,
);
type H = Awaited<ReturnType<typeof harness>>;

// A login of an SSO flow never ends in a tab its own tab opened, and a tab that runs a flow
// ends no other tab's login (ADR 0022 amendment of 2026-12-26). The flow runs in tab 7.
describe("a page of an opened tab beside an SSO flow", () => {
  const FLOW = 7;
  /** A page of `origin` in `tabId`, which `opener` opened. */
  function opened(h: H, tabId: number, origin: string, opener: number): LiveDocument {
    const live: LiveDocument = {
      ...h.work.rpLive,
      url: `${origin}/home`,
      path: "/home",
      document: { origin, tabId, frameId: 0, documentId: `opened-${tabId}-${origin}` },
    };
    h.rt.documents.set(`${tabId}:0`, live);
    noteOpenedTab(h.rt, live, opener);
    return live;
  }
  const loginOf = (h: H, tabId: number) =>
    h.rt.openedTabs.get(tabId)?.pages.map(({ attemptId }) => attemptId);

  it("names neither the flow's login nor its identity provider's", async () => {
    const h = await harness();
    // The flow's entry was pressed, which counts as its submission.
    expect(h.work.parent).toMatchObject({ route: "sso", submissions: 1 });
    opened(h, 8, rp, FLOW);
    expect(loginOf(h, 8)).toEqual([undefined]);
    const { live } = h.page(idp, "idp-page", "/authsvc");
    const child = idpChild(h, live);
    step(child, [
      ...fill("user"),
      ...click("next"),
      { type: "OBSERVED", result: "continue" },
      ...fill("password"),
      ...click("submit"),
    ]);
    expect(child.metadata).toMatchObject({ submissions: 2, operationEffect: "submit" });
    opened(h, 9, idp, FLOW);
    expect(loginOf(h, 9)).toEqual([undefined]);
  });

  it("does not end another tab's login on a page the tab's own flow came back to", async () => {
    const h = await harness();
    const recipe = parseLoginRecipe({
      version: 1,
      id: "synthetic-password",
      revision: 1,
      origin: rp,
      pageKind: "sign-in",
      slots: ["password"],
      steps: [
        { kind: "fill", path: "/in", fields: [{ slot: "password", target: target("password") }] },
        { kind: "click", path: "/in", target: target("login"), purpose: "submit" },
      ],
      completion: [{ target: target("signed-in") }],
      maxSubmissions: 1,
    });
    let login: LoginAttemptMetadata = createAttemptMetadata({
      id: "opener-login",
      recipe,
      policyRevision: 3,
      account: h.work.account,
      choice: { route: "password", variant: 0 },
      facts: { password: true, totp: false, passkey: false, discoverablePasskey: false },
      document: { origin: rp, tabId: 5, frameId: 0, documentId: "form" },
      timing: { since: Date.now(), serviceMs: 0, networkMs: 0, personMs: 0, pageMs: 0 },
    });
    for (const event of [{ type: "RESOLVE" }, ...fill("password"), ...click("login")])
      login = transitionLoginAttempt(login, event);
    h.rt.persisted.set(recordKey(5, rp), login);
    h.rt.recipes.recipe = async () => recipe;
    const live = opened(h, FLOW, rp, 5);
    expect(loginOf(h, FLOW)).toEqual(["opener-login"]);
    const refuse = vi.fn();
    const ctx = { document: live.document, live, key: `${FLOW}:0`, refuse } as never;
    delivery.mockClear();
    expect(await endOpenersLogin(h.rt, ctx as AdmitContext, () => true)).toBeUndefined();
    expect(delivery).not.toHaveBeenCalled();
    expect(h.rt.persisted.get(recordKey(5, rp))).toBe(login);
  });
});
