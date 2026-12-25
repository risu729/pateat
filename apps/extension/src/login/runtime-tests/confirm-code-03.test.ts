// What a wait for a code of a page after the login stands on, and that it ends once that
// changes: the settings, the vault, its time, the worker, and the bound of the waits the
// person does not see (ADR 0035 amendment of 2026-12-25).
import { describe, expect, it, vi } from "vitest";
import { parseLoginRecipe } from "@pateat/contracts";
import { CODE_WAIT_CLOCK_SLACK_MS, type CodeWaitRegistration } from "../../service/code-waits";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { code, confirmCodeFixture } = await import("./confirm-code-fixture");
const { MAX_FIRST_CODE_WAITS } = await import("../runtime/sent-code-register");
const {
  recipe,
  itemId,
  otherItemId,
  uriMatch,
  harness,
  uris,
  sessionKey,
  service,
  signedIn,
  page,
  status,
  fill,
  stopWait,
  typed,
  waitReports,
  waiting,
  holding,
  quiet,
} = confirmCodeFixture(fake);

type Setup = Awaited<ReturnType<typeof signedIn>>;
const lastReport = (setup: Setup) => waitReports(setup.reports).at(-1);
const noSigns = {
  password: false,
  code: true,
  captcha: false,
  invalid: false,
  alert: false,
  username: false,
};

/** Pateat's settings change under the wait, or the person locks the vault. */
const changes = {
  "an exclusion rule of the site": ({ h }: Setup) => {
    h.settings.settings.excludedSites = [{ hostname: "login.example", includeSubdomains: false }];
    h.settings.revision += 1;
    h.login.settingsChanged("saved");
  },
  "confirm: off": ({ h }: Setup) => {
    h.settings.settings.pagePermissionDefaults = {
      "sign-in": "auto",
      confirm: "off",
      "personal-details": "fill",
    };
    h.settings.revision += 1;
    h.login.settingsChanged("synced");
  },
  "a vault lock": async ({ h }: Setup) => {
    const handle = h.store.handle.getMockImplementation()!;
    h.store.handle.mockImplementation(async () => {
      const response = await handle();
      if (response.ok) response.catalog.connections[0]!.state = "locked";
      return response;
    });
    await h.login.vaultStateMayChange();
  },
};
const each = Object.keys(changes).map((name) => ({ name: name as keyof typeof changes }));

describe("a change of what a wait for a code after the login stands on", () => {
  it.each(each)("ends a wait the person does not see yet at $name", async ({ name }) => {
    const setup = await signedIn();
    const first = page(setup.h, "device", "/device");
    await first.announce();
    await first.press();
    await vi.waitFor(() => expect(lastReport(setup)).toBe("registered confirm-press"));
    await changes[name](setup);
    await vi.waitFor(() => expect(lastReport(setup)).toMatch(/^ended /u));
    expect(setup.waits.removeCodeWait).toHaveBeenCalledOnce();
    // The code's page is the person's from here on.
    const verify = page(setup.h, "device-code", "/device/code");
    await verify.announce();
    await verify.field();
    await quiet();
    expect(setup.waits.registerCodeWait).toHaveBeenCalledOnce();
    expect(typed()).toEqual([]);
  });

  it.each(each)("ends a wait the person sees at $name", async ({ name }) => {
    const setup = await signedIn();
    await waiting(setup);
    await changes[name](setup);
    await vi.waitFor(() => expect(lastReport(setup)).toMatch(/^ended /u));
    expect(setup.waits.removeCodeWait).toHaveBeenCalledOnce();
    expect((await status(setup.h)).codeWait).toBeUndefined();
    await setup.come();
    await quiet();
    expect(typed()).toEqual([]);
  });

  it.each(each)("drops a code held for the person's press at $name", async ({ name }) => {
    const setup = await signedIn();
    const { id } = await holding(setup);
    await changes[name](setup);
    await vi.waitFor(async () => expect((await status(setup.h)).codeWait).toBeUndefined());
    expect(await fill(setup.h, id)).toEqual({ ok: false, reason: "no-code" });
    expect(typed()).toEqual([]);
  });

  it.each(each)("types nothing when the code comes before $name is told", async ({ name }) => {
    const setup = await signedIn();
    await waiting(setup);
    const { login } = setup.h;
    // The service's answer arrives between the change and its notice.
    vi.spyOn(login, "settingsChanged").mockImplementation(() => undefined);
    vi.spyOn(login, "vaultStateMayChange").mockResolvedValue(undefined);
    await changes[name](setup);
    await setup.come();
    await vi.waitFor(() => expect(lastReport(setup)).toMatch(/^ended /u));
    expect(typed()).toEqual([]);
  });

  it.each(each)("drops a registration under way at $name", async ({ name }) => {
    const setup = await signedIn();
    const answer = Promise.withResolvers<CodeWaitRegistration>();
    setup.waits.registerCodeWait.mockReturnValueOnce(answer.promise);
    const verify = page(setup.h, "verify", "/verify");
    await verify.announce();
    const said = verify.field();
    await vi.waitFor(() => expect(setup.waits.registerCodeWait).toHaveBeenCalledOnce());
    await changes[name](setup);
    answer.resolve({
      kind: "registered",
      handle: {
        id: "synthetic-late",
        expires: Date.now() + 600_000,
        site: "login.example",
        channel: "any",
        kind: "code",
      },
    });
    await said;
    await vi.waitFor(() => expect(setup.waits.removeCodeWait).toHaveBeenCalledOnce());
    expect((await status(setup.h)).codeWait).toBeUndefined();
  });

  it("keeps the wait through a change that leaves the page and its account alone", async () => {
    const setup = await signedIn();
    await waiting(setup);
    setup.h.settings.settings.excludedSites = [
      { hostname: "elsewhere.example", includeSubdomains: true },
    ];
    setup.h.settings.revision += 1;
    setup.h.login.settingsChanged("saved");
    await setup.h.login.vaultStateMayChange();
    await quiet();
    expect((await status(setup.h)).codeWait).toBeDefined();
    await setup.come();
    await vi.waitFor(() => expect(typed()).toHaveLength(1));
  });

  it("keeps a registration under way through such a change too", async () => {
    const setup = await signedIn();
    const register = setup.waits.registerCodeWait.getMockImplementation()!;
    const answer = Promise.withResolvers<void>();
    setup.waits.registerCodeWait.mockImplementationOnce(async (request) => {
      await answer.promise;
      return register(request);
    });
    const verify = page(setup.h, "verify", "/verify");
    await verify.announce();
    const said = verify.field();
    await vi.waitFor(() => expect(setup.waits.registerCodeWait).toHaveBeenCalledOnce());
    // As after a vault sync that changed nothing of the item.
    await setup.h.login.vaultStateMayChange();
    answer.resolve();
    await said;
    await vi.waitFor(async () => expect((await status(setup.h)).codeWait).toBeDefined());
  });

  it("waits for nothing for an item that asks for the master password", async () => {
    const setup = await signedIn({ reprompt: true });
    setup.h.settings.settings.repromptSites = [
      { hostname: "login.example", includeSubdomains: false },
    ];
    const verify = page(setup.h, "verify", "/verify");
    await verify.announce();
    await verify.field();
    await verify.press();
    await quiet();
    expect(setup.waits.registerCodeWait).not.toHaveBeenCalled();
  });

  it("waits for nothing in a private window where automatic login is off", async () => {
    const setup = await signedIn({}, { tab: { id: 1, incognito: true } });
    fake.state.incognito = new Set([1]);
    delete setup.h.settings.settings.loginInPrivateWindows;
    const verify = page(setup.h, "verify", "/verify");
    expect(await verify.announce()).not.toHaveProperty("codes");
    await verify.field();
    await verify.press();
    await quiet();
    expect(setup.waits.registerCodeWait).not.toHaveBeenCalled();
  });
});

describe("a change while a wait stands on the page's only matching account", () => {
  /** A tab without a login, whose page shows a signed-in marker and no username. */
  async function only() {
    const { waits, come } = service();
    const reports: LoginReport[] = [];
    const matching = [itemId];
    const h = harness(
      {},
      {
        username: true,
        otherUsername: true,
        codeWaits: waits,
        report: (entry) => reports.push(entry),
        uris: async (_connection, url) => ({
          ok: true as const,
          data: uriMatch({
            targetOrigin: new URL(url).origin,
            candidates: matching.map((id) => ({
              itemId: id,
              matches: [{ uriIndex: 0, match: 0 }],
            })),
          }),
        }),
      },
    );
    h.recipes.recipe.mockResolvedValue(undefined);
    h.recipes.routes.mockResolvedValue([recipe]);
    h.fields.mockImplementation(async ({ account }) =>
      account.itemId === otherItemId ? "other@mail.example" : "holder@mail.example",
    );
    fake.state.signs = noSigns;
    const verify = page(h, "verify", "/verify");
    fake.state.present = new Set(["authenticated"]);
    await verify.announce();
    await verify.field();
    await vi.waitFor(async () => expect((await status(h)).codeWait).toBeDefined());
    /** A save of the settings that says nothing of the page. */
    const save = () => {
      h.settings.revision += 1;
      h.login.settingsChanged("synced");
    };
    return { h, reports, matching, come, save };
  }

  it("keeps the wait, and types its code, while that account is the only one", async () => {
    const { h, reports, come, save } = await only();
    save();
    await quiet();
    save();
    await quiet();
    expect(waitReports(reports)).toEqual(["registered confirm-field"]);
    await come();
    await vi.waitFor(() => expect(typed()).toHaveLength(1));
    await vi.waitFor(() => expect(waitReports(reports).at(-1)).toBe("ended filled"));
    expect((await status(h)).codeWait).toBeUndefined();
  });

  it("types a code that comes before the change is told", async () => {
    const { h, come } = await only();
    h.settings.revision += 1;
    await come();
    await vi.waitFor(() => expect(typed()).toHaveLength(1));
  });

  it.each([
    { name: "a second account matches too", now: [itemId, otherItemId] },
    { name: "another account is the only one", now: [otherItemId] },
  ])("ends the wait once $name", async ({ now }) => {
    const { reports, matching, come, save } = await only();
    matching.splice(0, matching.length, ...now);
    save();
    await vi.waitFor(() => expect(waitReports(reports).at(-1)).toBe("ended settings"));
    await come();
    await quiet();
    expect(typed()).toEqual([]);
  });

  it("types nothing when a second account matches before the change is told", async () => {
    const { h, reports, matching, come } = await only();
    matching.push(otherItemId);
    h.settings.revision += 1;
    await come();
    await vi.waitFor(() => expect(waitReports(reports).at(-1)).toMatch(/^ended (?!filled)/u));
    expect(typed()).toEqual([]);
  });
});

describe("the time of a wait for a code after the login", () => {
  /** From here on the test's clock runs only as it says. */
  const clock = () =>
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
    });
  // The fixture's service ends a wait after ten minutes.
  const minutes = (count: number) => vi.advanceTimersByTimeAsync(count * 60_000);

  it.each([
    { name: "a wait the person does not see yet", shown: false },
    { name: "a wait the person sees", shown: true },
  ])("ends $name", async ({ shown }) => {
    const setup = await signedIn();
    clock();
    if (shown) await waiting(setup);
    else {
      const first = page(setup.h, "device", "/device");
      await first.announce();
      await first.press();
      await vi.waitFor(() => expect(lastReport(setup)).toBe("registered confirm-press"));
    }
    await minutes(9);
    expect(waitReports(setup.reports)).toHaveLength(1);
    await minutes(1);
    await vi.advanceTimersByTimeAsync(CODE_WAIT_CLOCK_SLACK_MS + 1_000);
    expect(lastReport(setup)).toBe("ended expired");
    expect(setup.waits.removeCodeWait).toHaveBeenCalledOnce();
    expect((await status(setup.h)).codeWait).toBeUndefined();
    expect(typed()).toEqual([]);
  });

  it("drops a code whose Fill the person never pressed, and says so", async () => {
    const setup = await signedIn();
    clock();
    const { id } = await holding(setup);
    await minutes(10);
    await vi.advanceTimersByTimeAsync(CODE_WAIT_CLOCK_SLACK_MS + 1_000);
    expect(lastReport(setup)).toBe("ended expired");
    const after = await status(setup.h);
    expect(after.codeWait).toBeUndefined();
    expect(after).toMatchObject({ codeNotice: { reason: "not-filled" } });
    expect(await fill(setup.h, id)).toEqual({ ok: false, reason: "no-code" });
    expect(typed()).toEqual([]);
  });

  it.each(["expired", "ambiguous", "spoiled", "gone"] as const)(
    "ends once the service answers %s",
    async (answer) => {
      const setup = await signedIn();
      const verify = await waiting(setup);
      await setup.come({ status: answer });
      await vi.waitFor(() => expect(lastReport(setup)).toBe(`ended ${answer}`));
      expect((await status(setup.h)).codeWait).toBeUndefined();
      // The page's one automatic wait is spent.
      await verify.field();
      await quiet();
      expect(setup.waits.registerCodeWait).toHaveBeenCalledOnce();
      expect(typed()).toEqual([]);
    },
  );
});

describe("a worker that restarts while a page after the login waits for its code", () => {
  /** The worker as it starts again beside the tab, with a service of its own to ask. */
  function restarted() {
    const { waits, come } = service();
    const reports: LoginReport[] = [];
    fake.state.openTabs = [1];
    fake.state.messages = [];
    const h = harness(
      {},
      { username: true, uris, codeWaits: waits, report: (entry) => reports.push(entry) },
    );
    h.fields.mockImplementation(async (read) =>
      read.fieldId === "login.username" ? "holder@mail.example" : "synthetic-secret",
    );
    return { h, waits, come, reports };
  }

  it("waits again at the page's next announcement, of the login that is still proven", async () => {
    await waiting(await signedIn());
    const { h, waits, come, reports } = restarted();
    // The wait's key was only in memory.
    expect((await status(h)).codeWait).toBeUndefined();
    const again = page(h, "verify", "/verify");
    expect(await again.announce()).toMatchObject({ codes: {} });
    await again.field();
    await vi.waitFor(() => expect(waits.registerCodeWait).toHaveBeenCalledOnce());
    await come();
    await vi.waitFor(() => expect(typed()).toMatchObject([{ values: [`sent-code ${code}`] }]));
    await vi.waitFor(() =>
      expect(waitReports(reports)).toEqual([
        "registered confirm-field",
        "arrived confirm-field",
        "ended filled",
      ]),
    );
  });

  it("has lost a code that was held for the person's press", async () => {
    const { id } = await holding(await signedIn());
    const { h, waits } = restarted();
    await page(h, "verify", "/verify").announce();
    expect((await status(h)).codeWait).toBeUndefined();
    expect(await fill(h, id)).toEqual({ ok: false, reason: "no-code" });
    expect(waits.registerCodeWait).not.toHaveBeenCalled();
    expect(typed()).toEqual([]);
  });

  it("waits for nothing once the browser restarted, as the tab's login is proven no more", async () => {
    await signedIn();
    expect(fake.state.session).toHaveProperty([sessionKey]);
    fake.state.session = {};
    const { h, waits } = restarted();
    // The page even shows the site's signed-in marker: the tab has a login of the origin.
    h.recipes.routes.mockResolvedValue([recipe]);
    fake.state.signs = noSigns;
    const verify = page(h, "verify", "/verify");
    fake.state.present = new Set(["authenticated"]);
    await verify.announce();
    await verify.field();
    await verify.press();
    await quiet();
    expect(waits.registerCodeWait).not.toHaveBeenCalled();
  });
});

describe("waits for a code after the login that the person does not see yet", () => {
  it("shows none of them on the badge or in the popup, and has nothing to stop", async () => {
    const setup = await signedIn();
    const first = page(setup.h, "device", "/device");
    await first.announce();
    await first.press();
    await vi.waitFor(() => expect(lastReport(setup)).toBe("registered confirm-press"));
    await quiet();
    expect((await status(setup.h)).codeWait).toBeUndefined();
    expect(JSON.stringify(fake.state.badges)).not.toContain("✉");
    expect(await stopWait(setup.h)).toEqual({ ok: false, reason: "no-wait" });
    const verify = page(setup.h, "device-code", "/device/code");
    await verify.announce();
    await verify.field({});
    await vi.waitFor(() => expect(fake.state.badges[1]?.text).toBe("✉"));
    expect(await stopWait(setup.h)).toEqual({ ok: true });
    await vi.waitFor(() => expect(fake.state.badges[1]?.text).not.toBe("✉"));
    expect(lastReport(setup)).toBe("ended stopped");
  });

  it("holds at most the bound of them in the browser, until one's page shows its field", async () => {
    const { waits } = service();
    const h = harness({}, { username: true, uris, codeWaits: waits });
    // Each tab shows another site, whose signed-in marker and only account it has.
    h.recipes.recipe.mockResolvedValue(undefined);
    h.recipes.routes.mockImplementation(async (at) => [
      parseLoginRecipe({ ...recipe, origin: at }),
    ]);
    fake.state.signs = noSigns;
    const tabs = Array.from({ length: MAX_FIRST_CODE_WAITS + 1 }, (_, index) => {
      const tabId = index + 1;
      const open = () => {
        const shown = page(h, `site-${tabId}`, "/device", `https://site${tabId}.example`, tabId);
        fake.state.present = new Set(["authenticated"]);
        return shown;
      };
      return { open, tabId };
    });
    for (const { open } of tabs) {
      const shown = open();
      // eslint-disable-next-line no-await-in-loop
      expect(await shown.announce()).toHaveProperty("codes");
      // eslint-disable-next-line no-await-in-loop
      await shown.press();
    }
    await quiet();
    expect(waits.registerCodeWait).toHaveBeenCalledTimes(MAX_FIRST_CODE_WAITS);
    const seen = tabs[0]!.open();
    await seen.field();
    await vi.waitFor(async () => expect((await status(h, 1)).codeWait).toBeDefined());
    await tabs.at(-1)!.open().press();
    await vi.waitFor(() =>
      expect(waits.registerCodeWait).toHaveBeenCalledTimes(MAX_FIRST_CODE_WAITS + 1),
    );
    // The page's own origin is what the service is asked with.
    expect(waits.registerCodeWait.mock.lastCall![0]).toMatchObject({
      origin: `https://site${MAX_FIRST_CODE_WAITS + 1}.example`,
    });
    for (const { tabId } of tabs) for (const listener of fake.state.removed) listener(tabId);
  });
});
