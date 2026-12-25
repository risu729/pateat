// When the wait for a code of a page after the login ends, and what it gives way to (ADR 0035
// amendment of 2026-12-25).
import { describe, expect, it, vi } from "vitest";
import { parseLoginRecipe } from "@pateat/contracts";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { confirmCodeFixture } = await import("./confirm-code-fixture");
const { CODE_PAGES_KEY } = await import("../runtime/code-pages");
const {
  origin,
  recipe,
  signedIn,
  page,
  status,
  fill,
  stopWait,
  typed,
  waitReports,
  waiting,
  quiet,
  setPause,
  target,
  trusted,
} = confirmCodeFixture(fake);

type Setup = Awaited<ReturnType<typeof signedIn>>;

const lastReport = (setup: Setup) => waitReports(setup.reports).at(-1);

describe("the end of a wait for a code after the login", () => {
  it.each<{ name: string; reason: string; end: (setup: Setup, verify: Page) => unknown }>([
    { name: "the person types", reason: "typed", end: (_setup, verify) => verify.typed() },
    {
      name: "the field goes away and the page moved on in place",
      reason: "field-gone",
      end: async (_setup, verify) => {
        fake.state.tabUrls[1] = `${origin}/verify/done`;
        await verify.gone();
      },
    },
    {
      name: "another page loads",
      reason: "field-gone",
      end: ({ h }) => page(h, "home", "/home").announce(),
    },
    {
      name: "the tab leaves the site",
      reason: "left-site",
      end: () => fake.emitUpdated(1, { url: "https://elsewhere.test/" }),
    },
    {
      name: "the tab closes",
      reason: "tab-closed",
      end: () => fake.state.removed.forEach((listener) => listener(1)),
    },
    { name: "the person pauses the site", reason: "paused", end: ({ h }) => setPause(h, true) },
  ])("ends once $name", async ({ reason, end }) => {
    const setup = await signedIn();
    const verify = await waiting(setup);
    await end(setup, verify);
    await vi.waitFor(() => expect(lastReport(setup)).toBe(`ended ${reason}`));
    await vi.waitFor(() => expect(setup.waits.removeCodeWait).toHaveBeenCalledOnce());
    await quiet();
    expect(typed()).toEqual([]);
  });

  it("ends when the person turns filling off for pages after the login", async () => {
    const setup = await signedIn();
    await waiting(setup);
    const { settings } = setup.h.settings;
    settings.pagePermissionDefaults = {
      "sign-in": "auto",
      confirm: "off",
      "personal-details": "fill",
    };
    setup.h.login.settingsChanged("saved");
    await vi.waitFor(() => expect(lastReport(setup)).toBe("ended settings"));
  });

  it("stops at the popup's Stop, also once a code of a money page came", async () => {
    const setup = await signedIn();
    await waiting(setup, { sent: true, money: true, other: true });
    await setup.come();
    await vi.waitFor(async () =>
      expect((await status(setup.h)).codeWait).toMatchObject({ fill: { arrived: true } }),
    );
    const { codeWait } = await status(setup.h);
    expect(await stopWait(setup.h)).toEqual({ ok: true });
    expect((await status(setup.h)).codeWait).toBeUndefined();
    expect(await fill(setup.h, codeWait!.fill!.id)).toEqual({ ok: false, reason: "no-code" });
    expect(typed()).toEqual([]);
  });

  it("tells of a money page's code the person never pressed Fill for", async () => {
    const setup = await signedIn();
    await waiting(setup, { sent: true, money: true, other: true });
    await setup.come();
    await vi.waitFor(async () =>
      expect((await status(setup.h)).codeWait).toMatchObject({ fill: { arrived: true } }),
    );
    await page(setup.h, "home", "/home").announce();
    await quiet();
    expect(typed()).toEqual([]);
    expect(await status(setup.h)).toMatchObject({ codeNotice: { reason: "not-filled" } });
  });

  it("types nothing at a press after the page changed in place", async () => {
    const setup = await signedIn();
    const pay = await waiting(setup, { sent: true, money: true, other: true });
    await setup.come();
    await vi.waitFor(async () =>
      expect((await status(setup.h)).codeWait).toMatchObject({ fill: { arrived: true } }),
    );
    const { codeWait } = await status(setup.h);
    pay.show("/transfer/other");
    expect(await fill(setup.h, codeWait!.fill!.id)).toEqual({ ok: false, reason: "no-code" });
    expect(typed()).toEqual([]);
    expect(await status(setup.h)).toHaveProperty("codeNotice");
  });

  it("ends a hidden wait at the third later page without a code's field", async () => {
    const setup = await signedIn();
    const first = page(setup.h, "device", "/device");
    await first.announce();
    await first.press();
    await vi.waitFor(() =>
      expect(waitReports(setup.reports)).toEqual(["registered confirm-press"]),
    );
    for (const at of ["one", "two"])
      // eslint-disable-next-line no-await-in-loop
      await page(setup.h, `later-${at}`, `/${at}`).announce();
    await quiet();
    expect(waitReports(setup.reports)).toHaveLength(1);
    await page(setup.h, "later-three", "/three").announce();
    await vi.waitFor(() => expect(lastReport(setup)).toBe("ended no-field"));
  });
});

describe("what a wait for a code after the login gives way to", () => {
  it("keeps one wait per site: another tab's press takes it over, its field does not", async () => {
    const setup = await signedIn();
    const { h, waits, reports } = setup;
    await waiting(setup);
    // The other tab's account is the page's only one, whose signed-in marker it shows.
    h.recipes.routes.mockResolvedValue([recipe]);
    const other = page(h, "verify-two", "/verify", origin, 2);
    fake.state.present = new Set(["authenticated"]);
    fake.state.signs = {
      password: false,
      code: true,
      captcha: false,
      invalid: false,
      alert: false,
      username: false,
    };
    expect(await other.announce()).toHaveProperty("codes");
    await other.field();
    await quiet();
    expect(waits.registerCodeWait).toHaveBeenCalledOnce();
    await other.press();
    await vi.waitFor(() => expect(waits.registerCodeWait).toHaveBeenCalledTimes(2));
    expect(waitReports(reports)).toContain("ended replaced");
    expect((await status(h)).codeWait).toBeUndefined();
    await other.field();
    await vi.waitFor(async () => expect((await status(h, 2)).codeWait).toBeDefined());
  });

  it("leaves a page where a login may start at its sent-code handler to that login", async () => {
    const setup = await signedIn();
    const { h, waits } = setup;
    const handled = parseLoginRecipe({
      ...recipe,
      handlers: [
        {
          kind: "sent-code",
          path: "/verify",
          field: target("code"),
          target: target("confirm"),
          channel: "email",
        },
      ],
    });
    Object.assign(h.recipes, { handlers: vi.fn(async () => [handled]) });
    const verify = page(h, "verify", "/verify");
    await verify.announce();
    await verify.field();
    await quiet();
    expect(waits.registerCodeWait).not.toHaveBeenCalled();
    // That login refuses a page that asks for more than a sign-in, which this rule serves.
    await verify.field({ sent: true, other: true });
    await vi.waitFor(() => expect(waits.registerCodeWait).toHaveBeenCalledOnce());
  });

  it("ends when a login of the site starts", async () => {
    const setup = await signedIn();
    await waiting(setup);
    fake.state.pageUrl = `${origin}/signin`;
    fake.state.tabUrls = {};
    fake.state.observedPath = "/signin";
    fake.state.present = new Set(["password", "login"]);
    setup.reports.length = 0;
    fake.state.tabUrls[2] = `${origin}/signin`;
    await setup.h.hello({ tab: { id: 2, incognito: false }, documentId: "login-two" });
    await vi.waitFor(() => expect(waitReports(setup.reports)).toContain("ended login"));
  });

  it("hears nothing of a frame, a forged token or another document", async () => {
    const { h, waits } = await signedIn();
    const verify = page(h, "verify", "/verify");
    await verify.announce();
    await verify.field({ sent: true }, { frameId: 4 });
    await verify.field({ sent: true }, { documentId: "synthetic-other" });
    await h.login.handle(
      { version: 1, type: "login.document.code-press", token: "other-token", path: "/verify" },
      trusted,
    );
    await quiet();
    expect(waits.registerCodeWait).not.toHaveBeenCalled();
  });

  it("holds an automatic card fill off while it types the code", async () => {
    const { h, reports, come } = await signedIn();
    const verify = page(h, "verify", "/verify");
    await verify.announce();
    await verify.field();
    await vi.waitFor(() => expect(waitReports(reports)).toEqual(["registered confirm-field"]));
    const found = (await h.login.card.account(1, `${origin}/verify`))!;
    expect(h.login.card.free(1, "verify", found)).toBe(true);
    const held = Promise.withResolvers<void>();
    fake.state.onExecute = () => held.promise;
    await come();
    await vi.waitFor(() => expect(typed()).toHaveLength(1));
    expect(h.login.card.free(1, "verify", found)).toBe(false);
    held.resolve();
    await vi.waitFor(() => expect(waitReports(reports).at(-1)).toBe("ended filled"));
    expect(h.login.card.free(1, "verify", found)).toBe(true);
  });

  it("types in a private window too, and remembers nothing of it", async () => {
    const setup = await signedIn({}, { tab: { id: 1, incognito: true } });
    fake.state.incognito = new Set([1]);
    await page(setup.h, "account", "/account").announce();
    await waiting(setup);
    await setup.come();
    await vi.waitFor(() => expect(typed()).toHaveLength(1));
    await quiet();
    expect(fake.state.storage[CODE_PAGES_KEY]).toBeUndefined();
  });
});
type Page = ReturnType<typeof page>;
