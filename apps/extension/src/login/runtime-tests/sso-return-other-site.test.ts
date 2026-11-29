// HCP Terraform in the owner's Chrome on 2026-11-29 (#1847): app.terraform.io's identifier
// page handed the tab to the flow.idp.hashicorp.com broker, whose SSO flow signed in through
// IBMid, and the tab came back signed in on app.terraform.io, another site that the flow's
// RP item is saved for. The tab's move there ended the flow `sso-forbidden-origin` at once,
// so the parent was recorded cancelled although its IdP login ended authenticated.
import { describe, expect, it, vi } from "vitest";
import type { LoginRecipe } from "@pateat/contracts";
import type { SsoWork } from "../runtime/sso-state";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
const io = vi.hoisted(() => ({
  getItem: vi.fn(),
  setItem: vi.fn(),
  getItems: vi.fn(),
  setItems: vi.fn(),
}));
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.mock("wxt/utils/storage", () => ({ storage: io }));
/** Item checks held until released, by URL: the next check of each waits once. */
const held = vi.hoisted(() => new Map<string, { reached: () => void; release: Promise<void> }>());
vi.mock("../runtime/plan", async (original) => {
  const actual = await original<typeof import("../runtime/plan")>();
  return {
    ...actual,
    itemMatchesUrl: async (...args: Parameters<typeof actual.itemMatchesUrl>) => {
      const waiting = held.get(args[3]);
      held.delete(args[3]);
      if (waiting) {
        waiting.reached();
        await waiting.release;
      }
      return actual.itemMatchesUrl(...args);
    },
  };
});
/** Holds the next item check of `url`: `reached` once it waits, `release` lets it answer. */
function hold(url: string) {
  const reached = Promise.withResolvers<void>();
  const release = Promise.withResolvers<void>();
  held.set(url, { reached: reached.resolve, release: release.promise });
  return { reached: reached.promise, release: release.resolve };
}
const { cancelSso, installSsoLifecycle, ssoAdmit } = await import("../runtime/sso/flow");
const { ssoReturnFixture } = await import("./sso-return-fixture");
const {
  idp,
  app,
  target,
  delivery,
  idpReadings,
  identities,
  harness,
  idpChild,
  step,
  click,
  fill,
} = ssoReturnFixture(fake, io);

/** The flow with the IdP's own login past its password, the lifecycle listening. */
async function submitted() {
  const h = await harness();
  installSsoLifecycle(h.rt);
  const form = h.page(idp, "idp-form", "/authsvc", "?txn=1");
  idpReadings.set("idp-form", { kind: "native" });
  const run = idpChild(h, form.live);
  expect(await ssoAdmit(h.rt, form.ctx)).toBeUndefined();
  step(run, [
    ...fill("username"),
    ...click("next"),
    { type: "OBSERVED", result: "continue" },
    ...fill("password"),
    ...click("submit"),
  ]);
  return h;
}
type Line = Record<string, unknown>;
const lines = (h: Awaited<ReturnType<typeof harness>>) =>
  h.report.mock.calls.map(([line]) => line as Line);

describe("an RP return on another site the RP item matches", () => {
  it("goes on through the tab's move there and completes on the page's evidence", async () => {
    const h = await submitted();
    // The app's identifier page this tab's hand-off typed on, fenced since.
    h.rt.ssoHandoffs.set("7 " + app + "/session", "typed");
    // The tab lands on the app: its navigation ends nothing while the RP item is checked.
    fake.emitUpdated(7, { url: app + "/app/organizations" });
    expect(h.work.ended).toBe(false);
    await vi.waitFor(() => expect(h.work.returnOrigins?.has(app)).toBe(true));
    expect(h.work.ended).toBe(false);
    identities.set("app-home", "match");
    const home = h.page(app, "app-home", "/app/organizations");
    expect(await ssoAdmit(h.rt, home.ctx)).toEqual({ ok: false, reason: "sso-completed" });
    // The record stays on the RP's own document, as its account's origin.
    expect(h.work.parent).toMatchObject({
      state: "authenticated",
      outcome: "authenticated",
      document: h.work.rpLive.document,
    });
    expect(lines(h)).toContainEqual(
      expect.objectContaining({ ssoChild: true, state: "authenticated", reason: "sso-released" }),
    );
    expect(lines(h).some((line) => line["outcome"] === "cancelled")).toBe(false);
    // The app signed in: its page may hand off again.
    expect(h.rt.ssoHandoffs.has("7 " + app + "/session")).toBe(false);
    // The app's page was only read and told the result: nothing was typed or pressed there.
    const sent = delivery.mock.calls.filter(
      ([, , options]) =>
        (options as { documentId?: string } | undefined)?.documentId === "app-home",
    );
    expect(new Set(sent.map(([, message]) => (message as Line)["type"]))).toEqual(
      new Set(["login.sso.return", "login.state", "login.observe", "login.status"]),
    );
  });
  it("completes on a marker the app's own login learned, admitted before its navigation's check", async () => {
    const h = await submitted();
    const appRecipe: LoginRecipe = {
      version: 1,
      id: "native-app",
      revision: 1,
      origin: app,
      pageKind: "sign-in",
      slots: ["username"],
      steps: [
        {
          kind: "fill",
          effect: "prepare",
          path: "/session",
          fields: [{ slot: "username", target: target("email") }],
        },
        { kind: "click", path: "/session", target: target("continue"), purpose: "advance" },
      ],
      completion: [{ target: target("app-signed-in") }],
      maxSubmissions: 1,
    };
    h.rt.recipes.routes = async (origin) => (origin === app ? [appRecipe] : []);
    const base = delivery.getMockImplementation()!;
    delivery.mockImplementation(async (tabId, message, options) =>
      message["type"] === "login.observe" && !message["signIn"]
        ? {
            path: "/app/organizations",
            targets: (message["targets"] as { value?: string }[]).map((entry) =>
              entry.value === "app-signed-in" ? "unique" : "missing",
            ),
          }
        : base(tabId, message, options),
    );
    const home = h.page(app, "app-home", "/app/organizations");
    expect(await ssoAdmit(h.rt, home.ctx)).toEqual({ ok: false, reason: "sso-completed" });
    expect(h.work.parent).toMatchObject({ state: "authenticated", outcome: "authenticated" });
  });
  it("ends unconfirmed, as on the RP's own origin, when the page proves nothing", async () => {
    const h = await submitted();
    const home = h.page(app, "app-home", "/app/organizations");
    expect(await ssoAdmit(h.rt, home.ctx)).toEqual({ ok: false, reason: "sso-return-unconfirmed" });
    expect(h.work.parent).toMatchObject({ state: "blocked", outcome: "cancelled" });
  });
  it("still ends the flow on another site the RP item does not match", async () => {
    const h = await submitted();
    fake.emitUpdated(7, { url: "https://other.elsewhere.test/home" });
    // The item is checked first, and its miss ends the flow as before.
    await vi.waitFor(() => expect(h.work.endReason).toBe("sso-forbidden-origin"));
    await vi.waitFor(() =>
      expect(lines(h)).toContainEqual(
        expect.objectContaining({
          route: "sso",
          outcome: "cancelled",
          reason: "sso-forbidden-origin",
        }),
      ),
    );
    // Its page's admission alone ends the flow the same way, and the page is then admitted
    // as one with no flow, as after the navigation's own end.
    const other = await submitted();
    const page = other.page("https://other.elsewhere.test", "other-home", "/home");
    expect(await ssoAdmit(other.rt, page.ctx)).toBeUndefined();
    expect(other.work.endReason).toBe("sso-forbidden-origin");
    expect(other.work.parent?.state).not.toBe("authenticated");
  });
  it("admits the page as with no flow when the flow ends during its item check", async () => {
    const h = await submitted();
    identities.set("app-home", "match");
    const home = h.page(app, "app-home", "/app/organizations");
    const check = hold(home.live.url);
    const admitted = ssoAdmit(h.rt, home.ctx);
    await check.reached;
    cancelSso(h.rt, 7, "sso-expired");
    check.release();
    // The app is neither the RP's nor the IdP's origin, so no interrupted hold keeps it.
    expect(await admitted).toBeUndefined();
    expect(home.ctx.refuse).not.toHaveBeenCalled();
    expect(h.work.parent).toMatchObject({ state: "blocked", outcome: "cancelled" });
    expect(h.work.endReason).toBe("sso-expired");
  });
  it("reads the page with the tab's new flow when one replaced it during the item check", async () => {
    const h = await submitted();
    identities.set("app-home", "match");
    const home = h.page(app, "app-home", "/app/organizations");
    const check = hold(home.live.url);
    const admitted = ssoAdmit(h.rt, home.ctx);
    await check.reached;
    cancelSso(h.rt, 7, "sso-expired");
    // A new flow of the tab whose entry is still being pressed: an RP page waits for it.
    const next: SsoWork = {
      ...h.work,
      id: "replacement",
      ended: false,
      abort: new AbortController(),
      phase: "entering-idp",
      operation: { ...h.work.operation!, stage: "intent" },
    };
    delete next.endReason;
    delete next.returnOrigins;
    h.rt.sso.flows.set(7, next);
    check.release();
    expect(await admitted).toEqual({ ok: false, reason: "sso-in-progress" });
    // The page was checked for the new flow and kept it running; nothing completed.
    expect(next.ended).toBe(false);
    expect(h.rt.sso.flows.get(7)).toBe(next);
    expect(h.rt.sso.flows.get(7)?.returnOrigins?.has(app)).toBe(true);
    expect(next.parent?.state).not.toBe("authenticated");
    expect(h.work.parent?.state).toBe("blocked");
    cancelSso(h.rt, 7, "synthetic-test-finished");
  });
  it("keeps no item match that answers after the flow ended", async () => {
    const h = await submitted();
    const url = app + "/app/organizations";
    const check = hold(url);
    fake.emitUpdated(7, { url });
    await check.reached;
    cancelSso(h.rt, 7, "sso-expired");
    check.release();
    // The late match adds no return origin and brings nothing back, once every queued
    // continuation of the check has run.
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(h.work.returnOrigins).toBeUndefined();
    expect(h.rt.sso.flows.has(7)).toBe(false);
    expect(h.work).toMatchObject({ ended: true, endReason: "sso-expired" });
    expect(h.work.parent?.state).toBe("blocked");
  });
  it("never takes an http page of an https RP, even one the RP item matches", async () => {
    const h = await submitted();
    const plain = "http://app.elsewhere.test";
    h.work.saved.catalog.connections[0]!.items[0]!.allowedOrigins.push(plain);
    fake.emitUpdated(7, { url: plain + "/app/organizations" });
    // Refused at once, with no item check.
    expect(h.work.endReason).toBe("sso-forbidden-origin");
    expect(h.work.returnOrigins).toBeUndefined();
  });
});
