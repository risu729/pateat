// HCP Terraform in the owner's Chrome on 2026-11-29 (#1847): app.terraform.io's identifier
// page handed the tab to the flow.idp.hashicorp.com broker, whose SSO flow signed in through
// IBMid, and the tab came back signed in on app.terraform.io, another site that the flow's
// RP item is saved for. The tab's move there ended the flow `sso-forbidden-origin` at once,
// so the parent was recorded cancelled although its IdP login ended authenticated.
import { describe, expect, it, vi } from "vitest";
import type { LoginRecipe } from "@pateat/contracts";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
const io = vi.hoisted(() => ({
  getItem: vi.fn(),
  setItem: vi.fn(),
  getItems: vi.fn(),
  setItems: vi.fn(),
}));
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.mock("wxt/utils/storage", () => ({ storage: io }));
const { installSsoLifecycle, ssoAdmit } = await import("../runtime/sso/flow");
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
