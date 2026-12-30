// A code sent to the person that a page asks for after the login (ADR 0035 amendment of
// 2026-12-25; owner, 2026-12-25 12:08 UTC): what starts a wait for it, whose code it is, and
// that Pateat types it and sends nothing.
import { describe, expect, it, vi } from "vitest";
import { RemoteReadError } from "../vault";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { code, codeSentTo, confirmCodeFixture } = await import("./confirm-code-fixture");
const {
  origin,
  signedIn,
  service,
  harness,
  uris,
  page,
  status,
  fill,
  typed,
  waitReports,
  quiet,
  recipe,
  uriMatch,
  readsWithPage,
} = confirmCodeFixture(fake);
const { CODE_PAGES_KEY } = await import("../runtime/code-pages");
const stays = `sent-code ${code}`;

describe("a code a page asks for after the login: what starts the wait", () => {
  it("waits from the press that names sending a code and types the code on the next page", async () => {
    const { h, reports, waits, come } = await signedIn();
    const first = page(h, "device", "/device");
    expect(await first.announce()).toMatchObject({ codes: {} });
    await first.press();
    await vi.waitFor(() => expect(waits.registerCodeWait).toHaveBeenCalledOnce());
    // No title: a signed-in page's can name the person.
    expect(waits.registerCodeWait).toHaveBeenCalledWith(
      expect.objectContaining({ origin, title: "", channel: "any", kind: "code" }),
    );
    await quiet();
    expect((await status(h)).codeWait).toBeUndefined();
    const next = page(h, "device-code", "/device/code");
    expect(await next.announce()).toMatchObject({ codes: {} });
    // Its own words do not say that the code was sent: the press does.
    await next.field({});
    await vi.waitFor(async () => expect((await status(h)).codeWait).toBeDefined());
    await come();
    await vi.waitFor(() =>
      expect(typed()).toEqual([
        { kind: "fill", path: "/device/code", values: [stays], asked: "auto" },
      ]),
    );
    await vi.waitFor(() =>
      expect(waitReports(reports)).toEqual([
        "registered confirm-press",
        "arrived confirm-press",
        "ended filled",
      ]),
    );
    expect(waits.ackCodeWait).toHaveBeenCalledOnce();
    expect((await status(h)).codeWait).toBeUndefined();
    expect(JSON.stringify(reports)).not.toMatch(/482913|mail\.example/u);
  });

  it("waits from the first press of a page that led to a code page before", async () => {
    const { h, reports, waits, come } = await signedIn();
    const first = page(h, "account", "/account");
    expect(await first.announce()).toHaveProperty("codes", {});
    // Nothing is known of the page yet, so its button is no reason to wait.
    await first.press(true);
    const verify = page(h, "account-code", "/account/code");
    await verify.announce();
    await verify.field();
    await vi.waitFor(() =>
      expect(fake.state.storage[CODE_PAGES_KEY]).toEqual([{ origin, path: "/account" }]),
    );
    await come();
    await vi.waitFor(() => expect(typed()).toHaveLength(1));
    await vi.waitFor(() => expect(waitReports(reports).at(-1)).toBe("ended filled"));
    waits.registerCodeWait.mockClear();
    reports.length = 0;
    const again = page(h, "account-again", "/account");
    expect(await again.announce()).toHaveProperty("codes", { leads: true });
    await again.press(true);
    await vi.waitFor(() => expect(waitReports(reports)).toEqual(["registered confirm-known"]));
    const code2 = page(h, "account-code-again", "/account/code");
    await code2.announce();
    await code2.field();
    await come();
    await vi.waitFor(() => expect(typed()).toHaveLength(2));
    expect(waits.registerCodeWait).toHaveBeenCalledOnce();
  });

  it("waits once a field shows whose page says the code was sent, and once per page", async () => {
    const { h, reports, waits, come } = await signedIn();
    const verify = page(h, "verify", "/verify");
    await verify.announce();
    // A code's field alone could be a coupon's or an app's.
    await verify.field({});
    await quiet();
    expect(waits.registerCodeWait).not.toHaveBeenCalled();
    await verify.field({ sent: true, length: 6 });
    await vi.waitFor(() =>
      expect(waits.registerCodeWait).toHaveBeenCalledWith(
        expect.objectContaining({ codeLength: 6 }),
      ),
    );
    await come(codeSentTo("+810000000000", "sms"));
    await vi.waitFor(() => expect(typed()).toHaveLength(1));
    await vi.waitFor(() => expect(waitReports(reports).at(-1)).toBe("ended filled"));
    // The page empties the field: only a new press or a new document waits again.
    await verify.field();
    await quiet();
    expect(waits.registerCodeWait).toHaveBeenCalledOnce();
    await verify.press();
    await vi.waitFor(() => expect(waits.registerCodeWait).toHaveBeenCalledTimes(2));
  });

  it("starts none by itself when the person goes back to a document that had one", async () => {
    const { h, reports, waits } = await signedIn();
    const visit = async (documentId: string) => {
      const verify = page(h, documentId, "/verify");
      await verify.announce();
      await verify.field();
      await quiet();
      return verify;
    };
    await visit("verify");
    await page(h, "help", "/help").announce();
    expect(waitReports(reports)).toEqual(["registered confirm-field", "ended field-gone"]);
    // The browser kept the document, which shows its field again.
    await visit("verify");
    expect(waits.registerCodeWait).toHaveBeenCalledOnce();
    // A new document of the path has its own, and a press starts one in any.
    await visit("verify-anew");
    expect(waitReports(reports).at(-1)).toBe("registered confirm-field");
    const back = await visit("verify");
    expect(waitReports(reports).at(-1)).toBe("ended field-gone");
    await back.press();
    await vi.waitFor(() => expect(waitReports(reports).at(-1)).toBe("registered confirm-press"));
    expect(waits.registerCodeWait).toHaveBeenCalledTimes(3);
  });

  it("replaces a wait that is still empty when the person has the code sent again", async () => {
    const { h, reports, waits, come } = await signedIn();
    const verify = page(h, "verify", "/verify");
    await verify.announce();
    await verify.field();
    await vi.waitFor(async () => expect((await status(h)).codeWait).toBeDefined());
    await verify.press();
    await verify.field();
    await vi.waitFor(() => expect(waits.registerCodeWait).toHaveBeenCalledTimes(2));
    await vi.waitFor(async () => expect((await status(h)).codeWait).toBeDefined());
    await come();
    await vi.waitFor(() => expect(typed()).toHaveLength(1));
    expect(waitReports(reports)).toContain("ended replaced");
  });
});

describe("a code a page asks for after the login: whose it is", () => {
  it("takes the login of another host of the site when its item matches the page", async () => {
    const { h, come } = await signedIn();
    const verify = page(h, "trade", "/device/code", "https://trade.login.example");
    expect(await verify.announce()).toMatchObject({ codes: {} });
    await verify.field();
    await come();
    await vi.waitFor(() => expect(typed()).toHaveLength(1));
  });

  it("leaves another site alone", async () => {
    const { h, waits } = await signedIn({
      uris: async (connection, url) =>
        new URL(url).origin === origin
          ? uris(connection, url)
          : {
              ok: true as const,
              data: uriMatch({ targetOrigin: new URL(url).origin, candidates: [] }),
            },
    });
    const verify = page(h, "other", "/verify", "https://other.example");
    expect(await verify.announce()).not.toHaveProperty("codes");
    await verify.field();
    await quiet();
    expect(waits.registerCodeWait).not.toHaveBeenCalled();
  });

  it.each([
    { name: "with a signed-in marker", present: ["authenticated"], waits: 1 },
    { name: "without one", present: [], waits: 0 },
  ])("takes the page's only account $name", async ({ present, waits: count }) => {
    const { waits } = service();
    const h = harness({}, { username: true, uris, codeWaits: waits });
    h.recipes.recipe.mockResolvedValue(undefined);
    fake.state.signs = {
      password: false,
      code: true,
      captcha: false,
      invalid: false,
      alert: false,
      username: false,
    };
    h.recipes.routes.mockResolvedValue([recipe]);
    const verify = page(h, "elsewhere", "/verify");
    fake.state.present = new Set(present);
    await verify.announce();
    await verify.field();
    await quiet();
    expect(waits.registerCodeWait).toHaveBeenCalledTimes(count);
  });

  it.each([
    { name: "another address", recipient: "other@mail.example", reason: "recipient-differs" },
    {
      name: "an unreadable username",
      recipient: "holder@mail.example",
      reason: "recipient-unread",
    },
  ])("types nothing for $name and says so", async ({ recipient, reason }) => {
    const { h, reports, come } = await signedIn();
    if (reason === "recipient-unread") h.fields.mockRejectedValue(new RemoteReadError(false));
    const verify = page(h, "verify", "/verify");
    await verify.announce();
    await verify.field();
    await come(codeSentTo(recipient));
    await vi.waitFor(() => expect(waitReports(reports).at(-1)).toBe(`ended ${reason}`));
    expect(typed()).toEqual([]);
    expect(await status(h)).toMatchObject({ codeNotice: { reason } });
  });

  it("reads the username for the page it types on, which a managed vault asks for", async () => {
    const { h, come } = await signedIn();
    const pages = readsWithPage(h, { "login.username": "holder@mail.example" });
    const verify = page(h, "verify", "/verify");
    await verify.announce();
    await verify.field();
    await come();
    await vi.waitFor(() =>
      expect(typed()).toEqual([{ kind: "fill", path: "/verify", values: [stays], asked: "auto" }]),
    );
    expect(pages).toEqual([
      [
        "login.username",
        {
          attemptId: expect.stringMatching(/^confirm:code:/u),
          document: { tabId: 1, frameId: 0, documentId: "verify", origin },
          topDocumentId: "verify",
          url: `${origin}/verify`,
          topUrl: `${origin}/verify`,
          incognito: false,
        },
      ],
    ]);
  });

  it("types nothing when the field goes away while the username is read", async () => {
    const { h, come } = await signedIn();
    const held = Promise.withResolvers<string>();
    let scope: Parameters<typeof h.fields>[1];
    h.fields.mockImplementation(async (_request, given) => {
      scope = given;
      return held.promise;
    });
    const verify = page(h, "verify", "/verify");
    await verify.announce();
    await verify.field();
    await come();
    await vi.waitFor(() => expect(scope?.page()).toMatchObject({ url: `${origin}/verify` }));
    await verify.gone();
    expect(scope!.page()).toBeUndefined();
    held.resolve("holder@mail.example");
    await quiet();
    expect(typed()).toEqual([]);
  });
});

describe("a page after the login that may move money", () => {
  it("keeps the code until the person presses Fill the code", async () => {
    const { h, reports, waits, come } = await signedIn();
    const pay = page(h, "transfer", "/transfer");
    await pay.announce();
    await pay.field({ sent: true, money: true, other: true });
    await vi.waitFor(async () => expect((await status(h)).codeWait?.fill).toBeDefined());
    await come();
    await vi.waitFor(async () =>
      expect((await status(h)).codeWait).toMatchObject({ fill: { arrived: true } }),
    );
    expect(typed()).toEqual([]);
    expect(waitReports(reports)).toEqual(["registered confirm-field", "arrived confirm-money"]);
    const { codeWait } = await status(h);
    // A press for a page the popup showed before is none for this one.
    expect(await fill(h, crypto.randomUUID())).toEqual({ ok: false, reason: "no-code" });
    expect(await fill(h, codeWait!.fill!.id)).toEqual({ ok: true, state: "filled" });
    expect(typed()).toEqual([
      { kind: "fill", path: "/transfer", values: [stays], asked: "person" },
    ]);
    expect(waitReports(reports).at(-1)).toBe("ended filled");
    expect(waits.ackCodeWait).toHaveBeenCalledOnce();
  });

  it("types a code the person approved before it came", async () => {
    const { h, come } = await signedIn();
    const pay = page(h, "transfer", "/transfer");
    await pay.announce();
    await pay.field({ sent: true, money: true, other: true });
    await vi.waitFor(async () => expect((await status(h)).codeWait?.fill).toBeDefined());
    const { codeWait } = await status(h);
    expect(await fill(h, codeWait!.fill!.id)).toEqual({ ok: true, state: "waits" });
    await come();
    await vi.waitFor(() => expect(typed()).toMatchObject([{ asked: "person" }]));
  });

  it("asks once the page came to name money after the wait began", async () => {
    const { h, come } = await signedIn();
    const verify = page(h, "verify", "/verify");
    await verify.announce();
    await verify.field();
    // The page refuses the fill, as its words changed since.
    fake.state.executeReply = { ok: false, reason: "value-mismatch", detail: "code-page" } as never;
    await come();
    await vi.waitFor(async () =>
      expect((await status(h)).codeWait).toMatchObject({ fill: { arrived: true } }),
    );
    fake.state.executeReply = undefined;
    const { codeWait } = await status(h);
    expect(await fill(h, codeWait!.fill!.id)).toEqual({ ok: true, state: "filled" });
    expect(typed().map(({ asked }) => asked)).toEqual(["auto", "person"]);
  });
});
