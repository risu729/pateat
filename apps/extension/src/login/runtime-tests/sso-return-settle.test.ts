// An RP page that stays after an IdP that showed no page and proves nothing (#2374): the
// flow lets go of the site, signed in but unconfirmed, instead of waiting ten minutes.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
const { installSsoLifecycle, ssoAdmit, ssoWaiting } = await import("../runtime/sso/flow");
const { SSO_RETURN_SETTLE_MS } = await import("../runtime/sso/settle");
const { ssoDescribed } = await import("../runtime/sso/moved");
const { heldElsewhere } = await import("../runtime/hold");
const { rp, idp, target, delivery, identities, blanks, harness } = ssoReturnFixture(fake, io);

const waiting = { ok: false, reason: "sso-in-progress" };
/** Changes what the tab's pages answer to one message. */
const answers = (type: string, change: (reply: never) => unknown) => {
  const base = delivery.getMockImplementation()!;
  delivery.mockImplementation(async (tabId, message, ...rest) => {
    const reply = await base(tabId, message, ...rest);
    return message["type"] === type ? change(reply as never) : reply;
  });
};
const settle = () => vi.advanceTimersByTimeAsync(SSO_RETURN_SETTLE_MS);

/** A flow whose entry was pressed and whose tab came straight back to the site's `/home`. */
async function cameBack(path = "/home") {
  const h = await harness();
  const home = h.page(rp, "rp-home", path);
  return { ...h, home, admitted: await ssoAdmit(h.rt, home.ctx) };
}

beforeEach(() => vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] }));
afterEach(() => vi.useRealTimers());

describe("an RP page that stays and proves nothing before the IdP was seen", () => {
  it("ends the flow signed in, unconfirmed, and lets go of both sites", async () => {
    const h = await cameBack();
    expect(h.admitted).toEqual(waiting);
    await vi.advanceTimersByTimeAsync(SSO_RETURN_SETTLE_MS - 1);
    expect(h.work.ended).toBe(false);
    expect(heldElsewhere(h.rt, 8, rp)).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.work.parent).toMatchObject({
      state: "authenticated",
      outcome: "authenticated",
      unconfirmed: true,
    });
    expect(h.rt.sso.flows.has(7)).toBe(false);
    expect(h.rt.sso.interrupted.has(7)).toBe(false);
    expect(heldElsewhere(h.rt, 8, rp)).toBe(false);
    expect(heldElsewhere(h.rt, 8, idp)).toBe(false);
    // Nothing is saved for an account nothing confirmed.
    expect(h.rt.confirmFill.proofs).toEqual([]);
    expect(h.home.live.reason).toBeUndefined();
  });
  it("records the sign-in as confirmed once the page shows the selected identity", async () => {
    const h = await cameBack();
    identities.set("rp-home", "match");
    await settle();
    expect(h.work.parent?.state).toBe("authenticated");
    expect(h.work.parent?.unconfirmed).toBeUndefined();
  });
  it("has a page that waited for the birth date looked at again (ADR 0035)", async () => {
    const h = await cameBack();
    h.rt.birthDates.waiting.set(7, { documentId: "rp-home", reason: "busy", looks: 1 });
    const look = vi.spyOn(h.rt.birthDates, "look");
    identities.set("rp-home", "match");
    await settle();
    expect(look.mock.calls).toEqual([[7]]);
  });
  /** The page shows the SSO layout's marker, or the pressed entry, among what it reads. */
  const shows = (id: string) => {
    const base = delivery.getMockImplementation()!;
    delivery.mockImplementation(async (tabId, message, ...rest) => {
      const reply = (await base(tabId, message, ...rest)) as { targets?: string[] };
      return message["type"] === "login.observe"
        ? {
            ...reply,
            targets: (message["targets"] as { value?: string }[]).map((entry) =>
              entry.value === id ? "unique" : "missing",
            ),
          }
        : reply;
    });
  };
  const withMarker = (h: Awaited<ReturnType<typeof harness>>) => {
    h.ssoRecipe.sso.layouts[0]!.completion = [{ target: target("signed-in") }];
    shows("signed-in");
  };
  it("no longer waits on a bracket-form method whose page shows a marker alone", async () => {
    const h = await harness();
    withMarker(h);
    const home = h.page(rp, "rp-home", "/home");
    expect(await ssoAdmit(h.rt, home.ctx)).toEqual(waiting);
    await settle();
    expect(h.work.parent).toMatchObject({ state: "authenticated", unconfirmed: true });
  });
  it("keeps waiting on a page that shows a marker and asks for the account", async () => {
    const h = await harness();
    withMarker(h);
    const home = h.page(rp, "rp-home", "/email");
    expect(await ssoAdmit(h.rt, home.ctx)).toEqual(waiting);
    answers("login.observe", (reply: { signIn?: object }) =>
      reply.signIn ? { ...reply, signIn: { ...reply.signIn, signInIdentifier: true } } : reply,
    );
    await settle();
    expect(h.work.ended).toBe(false);
  });
  it.each(["the pressed entry", "another account", "an HTTP error"])(
    "ends the flow unsigned when the page shows %s by then",
    async (what) => {
      const h = await cameBack();
      if (what === "the pressed entry") shows("idp-entry");
      else if (what === "another account") identities.set("rp-home", "different");
      else answers("login.state", (reply: object) => ({ ...reply, errorStatus: 500 }));
      await settle();
      expect(h.work.endReason).toBe("sso-return-unconfirmed");
      expect(h.work.parent?.state).toBe("blocked");
    },
  );
  it("reads a page that is still loading once more", async () => {
    const h = await cameBack();
    let loaded = false;
    answers("login.state", (reply: object) => ({ ...reply, loaded }));
    await settle();
    expect(h.work.ended).toBe(false);
    loaded = true;
    await settle();
    expect(h.work.parent).toMatchObject({ state: "authenticated", unconfirmed: true });
  });
  it("reads a page that announces while it is read again after that reading", async () => {
    const h = await cameBack();
    const gate = Promise.withResolvers<void>();
    const base = delivery.getMockImplementation()!;
    delivery.mockImplementation(async (tabId, message, ...rest) => {
      if (message["type"] === "login.state") await gate.promise;
      return base(tabId, message, ...rest);
    });
    await settle();
    expect(h.work.reading).toBeDefined();
    expect(ssoWaiting(h.rt, h.home.live, h.work.parent!)).toBe(false);
    const again = h.page(rp, "rp-home", "/home");
    const admitted = ssoAdmit(h.rt, again.ctx);
    gate.resolve();
    expect(await admitted).toEqual(waiting);
    expect(h.work.ended).toBe(false);
    await settle();
    expect(h.work.parent).toMatchObject({ state: "authenticated", unconfirmed: true });
  });
  it("goes on at the IdP when the page was the site's own way there", async () => {
    const h = await cameBack("/redirecting");
    const idpPage = h.page(idp, "idp-page", "/authsvc");
    await settle();
    expect(h.work.ended).toBe(false);
    expect(h.work.parent?.state).toBe("reconciling");
    expect(h.rt.documents.get("7:0")).toBe(idpPage.live);
  });
  it("counts from the page the tab went on to", async () => {
    const h = await cameBack("/callback");
    await vi.advanceTimersByTimeAsync(SSO_RETURN_SETTLE_MS - 1);
    const next = h.page(rp, "rp-next", "/home");
    expect(await ssoAdmit(h.rt, next.ctx)).toEqual(waiting);
    await vi.advanceTimersByTimeAsync(SSO_RETURN_SETTLE_MS - 1);
    expect(h.work.ended).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(h.work.parent).toMatchObject({ state: "authenticated", unconfirmed: true });
  });
  it.each([
    [
      "asks for the account, as for the work email to find the provider",
      { signInIdentifier: true },
    ],
    ["shows nothing", { blank: true }],
  ])("keeps waiting on a page that %s", async (_name, signIn) => {
    const h = await cameBack();
    answers("login.observe", (reply: { signIn?: object }) =>
      reply.signIn ? { ...reply, signIn: { ...reply.signIn, ...signIn } } : reply,
    );
    await settle();
    expect(h.work.ended).toBe(false);
    expect(h.rt.sso.flows.get(7)).toBe(h.work);
  });
  it("asks an empty page to say once it describes something", async () => {
    const h = await cameBack();
    blanks.add("rp-home");
    await settle();
    expect(delivery).toHaveBeenCalledWith(
      7,
      expect.objectContaining({ type: "login.extract.watch", shown: true }),
      expect.objectContaining({ documentId: "rp-home" }),
    );
    expect(h.work.ended).toBe(false);
    delivery.mockClear();
    expect(ssoDescribed(h.rt, h.home.live.document, h.home.live.token)).toBe(true);
    expect(delivery).toHaveBeenCalledWith(
      7,
      expect.objectContaining({ type: "login.reconnect" }),
      expect.objectContaining({ documentId: "rp-home" }),
    );
  });
  it.each(["code", "captcha"])("keeps waiting on a page with a %s", async (sign) => {
    const h = await cameBack();
    answers("login.state", (reply: { signs: object }) => ({
      ...reply,
      signs: { ...reply.signs, [sign]: true },
    }));
    await settle();
    expect(h.work.ended).toBe(false);
  });
  it("ends the flow unsigned when the page shows a password form by then", async () => {
    const h = await cameBack();
    answers("login.state", (reply: { signs: object }) => ({
      ...reply,
      signs: { ...reply.signs, password: true },
    }));
    await settle();
    expect(h.work.endReason).toBe("sso-return-unconfirmed");
    expect(h.work.parent).toMatchObject({ state: "blocked", outcome: "cancelled" });
  });
  it("never records an entry pressed for its label alone, whose IdP was never seen", async () => {
    const h = await harness();
    h.work.entry = {
      path: "/login",
      target: { by: "id", value: "idp-entry" },
      labeled: true,
    };
    const home = h.page(rp, "rp-home", "/home");
    expect(await ssoAdmit(h.rt, home.ctx)).toEqual(waiting);
    await settle();
    expect(h.work.endReason).toBe("sso-idp-unseen");
    expect(h.work.parent?.state).toBe("blocked");
  });
  it("asks a page that changed its URL in place to announce again", async () => {
    const h = await cameBack("/callback");
    installSsoLifecycle(h.rt);
    delivery.mockClear();
    fake.state.tabUrls[7] = `${rp}/home`;
    fake.emitUpdated(7, { url: `${rp}/home` });
    await vi.waitFor(() =>
      expect(delivery).toHaveBeenCalledWith(
        7,
        expect.objectContaining({ type: "login.reconnect" }),
        expect.objectContaining({ documentId: "rp-home" }),
      ),
    );
    expect(h.work.ended).toBe(false);
  });
});

describe("an RP page after the IdP that is only a robot check", () => {
  it.each([
    ["the page it stands in for", { robotCheck: true, captchaUnsolved: true }, true],
    ["nothing, for the site's own page with a CAPTCHA", {}, false],
  ])("waits for %s", async (_label, more, waits) => {
    const h = await harness();
    h.work.phase = "at-idp";
    answers("login.state", (reply: { signs: object }) => ({
      ...reply,
      signs: { ...reply.signs, captcha: true, ...more },
    }));
    const page = h.page(rp, "rp-check", "/home");
    const answer = await ssoAdmit(h.rt, page.ctx);
    expect(h.work.ended).toBe(!waits);
    if (!waits) return;
    expect(answer).toEqual(waiting);
    expect(page.ctx.refuse).toHaveBeenCalledWith("sso-in-progress", "rp-return:captcha");
  });
});
