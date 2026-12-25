// A code sent to the person that a page asks for on the path of a verification page (ADR 0035
// amendment of 2026-12-25): a bank asks for its second password, and at the press answers on
// the same path with a page that asks for the code it mailed. That page is the code's.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { LoginOperation } from "@pateat/contracts";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { code, confirmCodeFixture } = await import("./confirm-code-fixture");
const {
  origin,
  signedIn,
  harness,
  service,
  uris,
  page,
  status,
  typed,
  waitReports,
  quiet,
  configure,
  cached,
  confirmations,
} = confirmCodeFixture(fake);
const { CODE_PAGES_KEY } = await import("../runtime/code-pages");
type Setup = Awaited<ReturnType<typeof signedIn>>;
type H = Setup["h"];

beforeEach(() => {
  fake.state.awaitReply = undefined;
});
const idle = (h: H) => vi.waitFor(async () => expect(await h.login.active()).toBe(false));
const stays = { kind: "fill", path: "/confirm", values: [`sent-code ${code}`], asked: "auto" };
/** What the verification page's recipe fills and presses. */
const sends = ["password", "login"].map((value) => ({ by: "id", value }));
const refusals = (reports: Setup["reports"]) =>
  reports.flatMap((entry) => (entry.type === "refused" ? [entry.detail] : []));

/** The verification page, filled, whose button the person is to press. */
async function verification({ h }: Pick<Setup, "h">, documentId = "password-document") {
  configure(h, cached());
  const shown = page(h, documentId, "/confirm");
  fake.state.present = new Set(["password", "login"]);
  const answer = await shown.announce();
  await idle(h);
  return { shown, answer };
}
/** The code's page on the same path, whose wait for the recipe's fields ends at `missing`. */
function codePage(h: H, documentId = "code-document") {
  const missing = Promise.withResolvers<void>();
  fake.state.awaitReply = async () => {
    await missing.promise;
    return { ok: false, reason: "timeout", miss: "missing" };
  };
  return { shown: page(h, documentId, "/confirm"), missing: () => missing.resolve() };
}

describe("a code asked for on the path of a verification page", () => {
  it("waits from the press on the verification page and types the code once it came", async () => {
    const setup = await signedIn();
    const { h, reports, waits, come } = setup;
    const { shown, answer } = await verification(setup);
    // The document is told what sends the page's form on: its fields and its button.
    expect(answer).toMatchObject({ reason: "confirm-fill", codes: { sends } });
    expect(answer).not.toHaveProperty("codes.leads");
    expect(confirmations()).toHaveLength(1);
    await shown.press(true);
    await vi.waitFor(() => expect(waitReports(reports)).toEqual(["registered confirm-known"]));
    reports.length = 0;
    const next = codePage(h);
    expect(await next.shown.announce()).toHaveProperty("codes");
    await next.shown.field();
    await vi.waitFor(async () => expect((await status(h)).codeWait).toBeDefined());
    // The code goes in while the recipe's fields are still looked for.
    await come();
    await vi.waitFor(() => expect(typed().at(-1)).toEqual(stays));
    await vi.waitFor(() => expect(waitReports(reports).at(-1)).toBe("ended filled"));
    next.missing();
    await idle(h);
    await quiet();
    expect(waits.registerCodeWait).toHaveBeenCalledOnce();
    // The page is no failed verification.
    expect(refusals(reports)).toEqual([]);
    expect(await status(h)).toHaveProperty("page", { state: "watching" });
    expect(confirmations()).toHaveLength(2);
    expect(typed()).toHaveLength(2);
  });

  it("starts the wait at the field where the press was not heard", async () => {
    const setup = await signedIn();
    const { h, reports, come } = setup;
    await verification(setup);
    reports.length = 0;
    const next = codePage(h);
    await next.shown.announce();
    next.missing();
    await next.shown.field();
    await come();
    await vi.waitFor(() => expect(typed().at(-1)).toEqual(stays));
    await vi.waitFor(() => expect(waitReports(reports)[0]).toBe("registered confirm-field"));
  });

  it("types it for the page's only account in a tab without a login", async () => {
    const { waits, come } = service();
    const h = harness({}, { username: true, codeWaits: waits, uris });
    h.recipes.recipe.mockResolvedValue(undefined);
    h.recipes.routes.mockResolvedValue([cached()]);
    h.fields.mockResolvedValue("holder@mail.example");
    fake.state.signs = {
      password: false,
      code: true,
      captcha: false,
      invalid: false,
      alert: false,
      username: false,
    };
    const next = codePage(h);
    expect(await next.shown.announce()).toHaveProperty("codes", { sends });
    next.missing();
    await next.shown.field();
    await come();
    await vi.waitFor(() => expect(typed()).toEqual([stays]));
  });

  it("keeps the code of a page that may move money for the press in the popup", async () => {
    const setup = await signedIn();
    const { h, come } = setup;
    const { shown } = await verification(setup);
    await shown.press(true);
    const next = codePage(h);
    await next.shown.announce();
    await next.shown.field({ sent: true, money: true, other: true });
    await come();
    await vi.waitFor(async () =>
      expect((await status(h)).codeWait).toMatchObject({ fill: { arrived: true } }),
    );
    next.missing();
    await idle(h);
    expect(typed()).toHaveLength(1);
  });

  it("remembers a page that led to the code on its own path, not the code's page", async () => {
    const { h, waits } = await signedIn();
    const pages = () => fake.state.storage[CODE_PAGES_KEY];
    const visit = async (documentId: string) => {
      const shown = page(h, documentId, "/step");
      const answer = await shown.announce();
      return { shown, answer };
    };
    const reload = await visit("code-opened");
    await reload.shown.field();
    await quiet();
    await (await visit("code-again")).shown.field();
    await quiet();
    expect(waits.registerCodeWait).toHaveBeenCalledTimes(2);
    // The page before the second was the code's own; the first came after the login's page.
    expect(pages()).toEqual([{ origin, path: "/signin" }]);
    await page(h, "elsewhere", "/elsewhere").announce();
    expect((await visit("step")).answer).toHaveProperty("codes", {});
    await (await visit("step-code")).shown.field();
    await vi.waitFor(() => expect(pages()).toMatchObject([{ origin, path: "/step" }, {}]));
  });
});

describe("what a code's page is known by once it announces itself again", () => {
  it("stays the code's page for a verification fill that finds no field", async () => {
    const setup = await signedIn();
    const { h, reports } = setup;
    configure(h, cached());
    const next = codePage(h);
    fake.state.present = new Set();
    await next.shown.announce();
    await next.shown.field();
    // As a worker's reconnect or a change in place makes it do, while the fill still looks.
    await next.shown.announce();
    next.missing();
    await idle(h);
    await quiet();
    expect(refusals(reports)).toEqual([]);
    expect(await status(h)).toHaveProperty("page", { state: "watching" });
  });

  it("is still not remembered as the page that led to itself", async () => {
    const { h } = await signedIn();
    const visit = async (documentId: string) => {
      const shown = page(h, documentId, "/step");
      await shown.announce();
      await shown.field();
      await quiet();
      return shown;
    };
    await (await visit("code-opened")).announce();
    await visit("code-again");
    expect(fake.state.storage[CODE_PAGES_KEY]).toEqual([{ origin, path: "/signin" }]);
  });
});

describe("a verification page that stays one", () => {
  it("fills a page that shows its password again, and keeps the press's wait", async () => {
    const setup = await signedIn();
    const { shown } = await verification(setup);
    await shown.press(true);
    // The site refused the password: a new document of the same page.
    const again = await verification(setup, "password-again");
    expect(confirmations()).toHaveLength(2);
    await again.shown.press(true);
    await quiet();
    expect(setup.waits.registerCodeWait).toHaveBeenCalledOnce();
    expect(waitReports(setup.reports)).toEqual(["registered confirm-known"]);
  });

  it("fills its password where the page also shows a code's field", async () => {
    const setup = await signedIn();
    const { shown } = await verification(setup);
    expect(await status(setup.h)).toHaveProperty("page.reason", "confirm-filled");
    await shown.field();
    await setup.come();
    await vi.waitFor(() => expect(typed().at(-1)).toEqual(stays));
    expect(typed().map(({ values }) => values[0]?.split(" ")[0])).toEqual([
      "password",
      "sent-code",
    ]);
    expect(await status(setup.h)).toHaveProperty("page.reason", "confirm-filled");
  });

  it.each([
    { name: "shows no code's field", present: [], field: false },
    // Its password field shows, but takes no value now.
    { name: "shows its password beside the code", present: ["password"], field: true },
  ])("says that its fill stopped where the page $name", async ({ present, field }) => {
    const setup = await signedIn();
    const { h, reports } = setup;
    configure(h, cached());
    const next = codePage(h);
    fake.state.present = new Set(present);
    await next.shown.announce();
    if (field) await next.shown.field();
    next.missing();
    await idle(h);
    await vi.waitFor(() =>
      expect(refusals(reports)).toEqual(["confirm-fill", "confirm-fill-stopped"]),
    );
    expect(await status(h)).toHaveProperty("page.reason", "confirm-fill-stopped");
    expect(confirmations().filter(isPassword)).toEqual([]);
  });
});

const isPassword = ({ values }: { operation: LoginOperation; values: { slot: string }[] }) =>
  values[0]?.slot === "password";
