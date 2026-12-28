// An SSO login tells the service of its site's sign-in as the tab comes back from the IdP
// (ADR 0095): the site's notice of it is sent about then, before the return is confirmed.
import { describe, expect, it, vi } from "vitest";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
const io = vi.hoisted(() => ({
  getItem: vi.fn(),
  setItem: vi.fn(),
  getItems: vi.fn(),
  setItems: vi.fn(),
}));
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.mock("wxt/utils/storage", () => ({ storage: io }));
const { ssoReturnFixture } = await import("./sso-return-fixture");
const { ssoAdmit } = await import("../runtime/sso/flow");
const { rp, idp, portal, delivery, idpReadings, identities, harness, idpChild } = ssoReturnFixture(
  fake,
  io,
);

/** A flow whose entry was pressed, with what it told of since. */
async function pressed() {
  const h = await harness();
  const signingIn = vi.fn<(login: string, origins: readonly string[]) => void>();
  h.rt.options.signingIn = signingIn;
  return { ...h, signingIn };
}
/** `pressed`, with the tab on the IdP's own login page. */
async function atIdp() {
  const h = await pressed();
  const form = h.page(idp, "idp-form", "/authsvc", "?txn=1");
  idpReadings.set("idp-form", { kind: "native" });
  idpChild(h, form.live);
  expect(await ssoAdmit(h.rt, form.ctx)).toBeUndefined();
  expect(h.work.phase).toBe("at-idp");
  return h;
}
/** How often `signingIn` was told by the time the RP page was first read. */
function toldWhenRead(h: Awaited<ReturnType<typeof pressed>>) {
  const told: number[] = [];
  const base = delivery.getMockImplementation()!;
  delivery.mockImplementation(async (tabId, message, options) => {
    if (message["type"] === "login.sso.return") told.push(h.signingIn.mock.calls.length);
    return base(tabId, message, options);
  });
  return told;
}

describe("an SSO login's sign-in reports (ADR 0095)", () => {
  it("tells of the site when the IdP sent the tab straight back, before the page is read", async () => {
    const h = await pressed();
    const told = toldWhenRead(h);
    const home = h.page(rp, "rp-home", "/home");
    expect(await ssoAdmit(h.rt, home.ctx)).toEqual({ ok: false, reason: "sso-in-progress" });
    expect(h.work.phase).toBe("entering-idp");
    expect(h.signingIn.mock.calls).toEqual([[h.work.parent!.id, [rp]]]);
    expect(told[0]).toBe(1);
  });

  it("tells of the site when the tab returns from the IdP's page, and once it signed in", async () => {
    const h = await atIdp();
    expect(h.signingIn).not.toHaveBeenCalled();
    const told = toldWhenRead(h);
    identities.set("rp-home", "match");
    const home = h.page(rp, "rp-home", "/home");
    expect(await ssoAdmit(h.rt, home.ctx)).toEqual({ ok: false, reason: "sso-completed" });
    expect(told[0]).toBe(1);
    // The same site, so the service counts both as one sign-in.
    expect(h.signingIn.mock.calls).toEqual([
      [h.work.parent!.id, [rp]],
      [h.work.parent!.id, [rp]],
    ]);
  });

  it("names the account's own origin for a return on another origin of its site", async () => {
    const h = await atIdp();
    const told = toldWhenRead(h);
    identities.set("portal-home", "match");
    const home = h.page(portal, "portal-home", "/home");
    expect(await ssoAdmit(h.rt, home.ctx)).toEqual({ ok: false, reason: "sso-completed" });
    expect(told[0]).toBe(1);
    expect(h.signingIn.mock.calls[0]).toEqual([h.work.parent!.id, [rp]]);
    expect(h.signingIn.mock.calls.every(([, origins]) => origins[0] === rp)).toBe(true);
  });

  it("tells of nothing while the entry's own page or the IdP's shows", async () => {
    const h = await pressed();
    const login = h.page(rp, h.work.rpLive.document.documentId, "/login");
    expect(await ssoAdmit(h.rt, login.ctx)).toMatchObject({ reason: "sso-in-progress" });
    expect(h.signingIn).not.toHaveBeenCalled();
    await atIdp().then(({ signingIn }) => expect(signingIn).not.toHaveBeenCalled());
  });

  it("completes all the same when the listener throws", async () => {
    const h = await atIdp();
    h.signingIn.mockImplementation(() => {
      throw new Error("synthetic");
    });
    identities.set("rp-home", "match");
    const home = h.page(rp, "rp-home", "/home");
    expect(await ssoAdmit(h.rt, home.ctx)).toEqual({ ok: false, reason: "sso-completed" });
    expect(h.work.parent?.state).toBe("authenticated");
  });
});
