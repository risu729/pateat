// The RP page an SSO flow comes back to asks for the item's second password (#2262): the
// flow proves no sign-in there and ends, and the page goes on as a verification.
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
const { recordFor } = await import("../runtime/hold");
const { rp, target, delivery, harness } = ssoReturnFixture(fake, io);

const field = { id: "second", role: "password", target: target("second"), label: "Second" };
const press = { id: "go", role: "button", target: target("go"), label: "Verify" };
const user = { id: "user", role: "username", target: target("user"), label: "User" };

/** The tab came back to `/verify`, which shows `candidates`, one of them a password input. */
async function returnTo(
  candidates: unknown[],
  options: { secret?: string; phase?: "at-idp" | "entering-idp" } = {},
) {
  const h = await harness(options.secret === undefined ? {} : { secret: options.secret });
  h.work.phase = options.phase ?? "at-idp";
  // The page came back as a verification before, so it is filled now.
  h.rt.recipes.routes = async () => [
    { pageKind: "confirm", steps: [{ kind: "fill", path: "/verify", fields: [] }] } as never,
  ];
  const base = delivery.getMockImplementation()!;
  delivery.mockImplementation(async (tabId, message, from) => {
    if (message["type"] === "login.state")
      return {
        ok: true,
        loaded: true,
        signs: {
          password: true,
          code: false,
          captcha: false,
          invalid: false,
          alert: false,
          username: false,
        },
      };
    if (message["type"] === "login.extract")
      return {
        ok: true,
        observation: {
          version: 1,
          origin: rp,
          path: "/verify",
          language: "en",
          complete: true,
          candidates,
        },
      };
    return base(tabId, message, from);
  });
  const { ctx } = h.page(rp, "rp-verify", "/verify");
  return { ...h, ctx };
}

describe("an SSO flow's return to a page that asks for a second password", () => {
  it.each(["at-idp", "entering-idp"] as const)(
    "ends the flow and goes on with the page as a verification, from %s",
    async (phase) => {
      const h = await returnTo([field, press], { secret: "Second", phase });
      expect(await ssoAdmit(h.rt, h.ctx)).toBeUndefined();
      expect(h.ctx.ssoAsksAgain).toBe(true);
      expect(h.ctx.refuse).not.toHaveBeenCalled();
      // The flow signed in nothing it could prove, and holds the tab's other pages.
      expect(h.work.ended).toBe(true);
      expect(h.work.parent).toMatchObject({ state: "blocked", outcome: "cancelled" });
      expect(h.rt.sso.interrupted.get(7)).toMatchObject({ id: h.work.id });
      expect(recordFor(h.rt, 7, rp)).toBeUndefined();
      expect(delivery).not.toHaveBeenCalledWith(
        7,
        expect.objectContaining({ type: "login.cancel" }),
        expect.objectContaining({ documentId: "rp-verify" }),
      );
    },
  );

  it.each([
    ["the page asks for the account as well", [user, field, press], "Second"],
    ["the item holds a password of its own", [field, press], undefined],
  ])("ends as before when %s", async (_, candidates, secret) => {
    const h = await returnTo(candidates, secret === undefined ? {} : { secret });
    expect(await ssoAdmit(h.rt, h.ctx)).toEqual({ ok: false, reason: "sso-return-unconfirmed" });
    expect(h.ctx.ssoAsksAgain).toBeUndefined();
    expect(h.work.ended).toBe(true);
    expect(recordFor(h.rt, 7, rp)).toMatchObject({ state: "blocked", outcome: "cancelled" });
  });
});
