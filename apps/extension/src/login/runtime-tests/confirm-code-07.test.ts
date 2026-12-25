// A code sent to the person after the login (ADR 0035 amendment of 2026-12-25): a press the
// page reports before the worker knows it, the end of a wait that a page after the press does
// not need, and what the person is told of a code that no page took.
import { describe, expect, it, vi } from "vitest";
import type { LoginReport } from "../runtime/report";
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
} = confirmCodeFixture(fake);
type Setup = Awaited<ReturnType<typeof signedIn>>;
const stays = (path: string) => ({
  kind: "fill",
  path,
  values: [`sent-code ${code}`],
  asked: "auto",
});

/** A login whose later pages are admitted only once `admit` is called. */
async function heldAdmission() {
  let held: Promise<unknown> | undefined;
  const setup = await signedIn({
    vault: {
      refreshIfStale: () => undefined,
      enter: async () => {
        await held;
        return () => undefined;
      },
    } as never,
  });
  const gate = Promise.withResolvers<void>();
  return {
    ...setup,
    hold: () => {
      held = gate.promise;
    },
    admit: () => {
      held = undefined;
      gate.resolve();
    },
  };
}

describe("a press the page reports before the worker recorded its document", () => {
  it("starts the wait once the document is recorded", async () => {
    const { h, reports, waits, hold, admit } = await heldAdmission();
    hold();
    const device = page(h, "device", "/device");
    const announced = device.announce();
    const pressed = device.press();
    await quiet();
    expect(waits.registerCodeWait).not.toHaveBeenCalled();
    admit();
    await Promise.all([announced, pressed]);
    expect(waitReports(reports)).toEqual(["registered confirm-press"]);
  });

  it("starts it where the tab moved on before, and types the code there", async () => {
    const { h, reports, come, hold, admit } = await heldAdmission();
    hold();
    const device = page(h, "device", "/device");
    const announced = device.announce();
    const pressed = device.press();
    const next = page(h, "device-code", "/device/code");
    const answer = next.announce();
    const field = next.field();
    admit();
    expect(await announced).toMatchObject({ ok: false, reason: "stale-document" });
    expect(await answer).toHaveProperty("codes");
    await Promise.all([pressed, field]);
    await come();
    await vi.waitFor(() => expect(typed()).toEqual([stays("/device/code")]));
    await vi.waitFor(() =>
      expect(waitReports(reports)).toEqual([
        "registered confirm-press",
        "arrived confirm-press",
        "ended filled",
      ]),
    );
  });

  it("starts it where the recorded document is gone as the press is read", async () => {
    const { h, reports } = await signedIn();
    const device = page(h, "device", "/device");
    await device.announce();
    const pressed = device.press();
    // The tab shows the next page, which has not announced itself.
    device.show("/device/code");
    await pressed;
    expect(waitReports(reports)).toEqual(["registered confirm-press"]);
  });

  it("starts it for a worker that started at the press", async () => {
    await signedIn();
    const { waits } = service();
    const reports: LoginReport[] = [];
    fake.state.openTabs = [1];
    const h = harness(
      {},
      { username: true, uris, codeWaits: waits, report: (entry) => reports.push(entry) },
    );
    h.fields.mockResolvedValue("holder@mail.example");
    await page(h, "device", "/device").press();
    expect(waitReports(reports)).toEqual(["registered confirm-press"]);
  });

  it("starts none on a page whose answer says no codes", async () => {
    const { h, waits, hold, admit } = await heldAdmission();
    const { settings } = h.settings;
    settings.pagePermissionDefaults = {
      "sign-in": "auto",
      confirm: "off",
      "personal-details": "fill",
    };
    hold();
    const device = page(h, "device", "/device");
    const announced = device.announce();
    const pressed = device.press();
    admit();
    expect(await announced).not.toHaveProperty("codes");
    await pressed;
    expect(waits.registerCodeWait).not.toHaveBeenCalled();
  });

  it.each([
    ["left the site", "https://other.example"],
    ["shows no web page", "chrome://newtab"],
  ])("starts none once the tab %s", async (_, at) => {
    const { h, waits } = await signedIn();
    const device = page(h, "device", "/device");
    await device.announce();
    const pressed = device.press();
    fake.state.tabUrls[1] = `${at}/`;
    await pressed;
    expect(waits.registerCodeWait).not.toHaveBeenCalled();
  });

  it("hears no document the tab showed longer ago", async () => {
    const { h, waits } = await signedIn();
    const device = page(h, "device", "/device");
    await device.announce();
    await page(h, "one", "/one").announce();
    await page(h, "two", "/two").announce();
    await device.press();
    expect(waits.registerCodeWait).not.toHaveBeenCalled();
  });
});

/** The verification page, whose form the person sent on. */
async function sent({ h, reports }: Setup, documentId = "password-document") {
  configure(h, cached());
  const shown = page(h, documentId, "/confirm");
  fake.state.present = new Set(["password", "login"]);
  await shown.announce();
  await vi.waitFor(async () => expect(await h.login.active()).toBe(false));
  await shown.press(true);
  await vi.waitFor(() => expect(waitReports(reports)).toEqual(["registered confirm-known"]));
  return shown;
}
const last = ({ reports }: Pick<Setup, "reports">) => waitReports(reports).at(-1);

describe("the wait beside the press on a verification page", () => {
  it("ends at the page after one where the person pressed something beside no field", async () => {
    const setup = await signedIn();
    const verification = await sent(setup);
    // The page of the press itself says so too.
    await verification.settled();
    const next = page(setup.h, "home", "/home");
    await next.announce();
    // It may still draw a code's field.
    await next.settled();
    await quiet();
    expect(last(setup)).toBe("registered confirm-known");
    await page(setup.h, "list", "/list").announce();
    expect(last(setup)).toBe("ended no-field");
    expect(setup.waits.removeCodeWait).toHaveBeenCalledOnce();
  });

  it("types the code into a field that such a page draws after a press", async () => {
    const setup = await signedIn();
    await sent(setup);
    const next = page(setup.h, "code-page", "/confirm/code");
    await next.announce();
    // The person closed a notice above it.
    await next.settled();
    await next.field();
    await setup.come();
    await vi.waitFor(() => expect(typed().at(-1)).toEqual(stays("/confirm/code")));
    await vi.waitFor(() => expect(last(setup)).toBe("ended filled"));
    expect(setup.waits.registerCodeWait).toHaveBeenCalledOnce();
  });

  it("outlasts a page that went on without the person's press, and ends at the third", async () => {
    const setup = await signedIn();
    await sent(setup);
    await page(setup.h, "one", "/one").announce();
    await page(setup.h, "two", "/two").announce();
    expect(last(setup)).toBe("registered confirm-known");
    await page(setup.h, "three", "/three").announce();
    expect(last(setup)).toBe("ended no-field");
  });

  it("ends at the second page the document changed to in place", async () => {
    const setup = await signedIn();
    const verification = await sent(setup);
    verification.show("/home");
    await verification.settled();
    expect(last(setup)).toBe("registered confirm-known");
    verification.show("/list");
    await verification.settled();
    expect(last(setup)).toBe("ended no-field");
  });

  it("goes on at the verification page shown again", async () => {
    const setup = await signedIn();
    await sent(setup);
    const again = page(setup.h, "password-again", "/confirm");
    await again.announce();
    await again.settled();
    await page(setup.h, "next", "/next").announce();
    expect(last(setup)).toBe("registered confirm-known");
  });

  it("does not end one beside a press that names sending a code", async () => {
    const setup = await signedIn();
    const device = page(setup.h, "device", "/device");
    await device.announce();
    await device.press();
    const next = page(setup.h, "terms", "/terms");
    await next.announce();
    await next.settled();
    await page(setup.h, "list", "/list").announce();
    expect(waitReports(setup.reports)).toEqual(["registered confirm-press"]);
  });

  it("tells the person of a code it was given as it ends unseen", async () => {
    const setup = await signedIn();
    await sent(setup);
    setup.waits.removeCodeWait.mockResolvedValue(true);
    const next = page(setup.h, "home", "/home");
    await next.announce();
    await next.settled();
    await page(setup.h, "list", "/list").announce();
    await quiet();
    expect(await status(setup.h)).toHaveProperty("codeNotice", { channel: "any", reason: "ended" });
  });
});

describe("a wait that a stopped worker left", () => {
  it("is told of once where the service had given it a code", async () => {
    await signedIn();
    const { waits } = service();
    waits.removeLeftoverCodeWaits.mockResolvedValue([
      { site: "login.example", channel: "any", kind: "code" },
      { site: "other.example", channel: "email", kind: "link" },
    ]);
    const h = harness({}, { username: true, uris, codeWaits: waits });
    page(h, "home", "/home");
    await quiet();
    expect(new URL(origin).hostname).toMatch(/login\.example$/u);
    expect(await status(h)).toHaveProperty("codeNotice", { channel: "any", reason: "ended" });
    expect(await status(h)).not.toHaveProperty("codeNotice");
  });
});
