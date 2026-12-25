// A wait for a code of a page after the login beside other waits of its site, on a page that
// draws its field anew or belongs to another account, and with a code it holds (ADR 0035
// amendment of 2026-12-25).
import { describe, expect, it, vi } from "vitest";
import type { LoginOperation } from "@pateat/contracts";
import type { CodeWaitRegistration } from "../../service/code-waits";
import type { Runtime } from "../runtime/state";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const runtimes = vi.hoisted(() => [] as Runtime[]);
vi.mock("../runtime/state", async (importActual) => {
  const actual = await importActual<typeof import("../runtime/state")>();
  return {
    ...actual,
    createRuntimeState: (...args: Parameters<typeof actual.createRuntimeState>) => {
      const rt = actual.createRuntimeState(...args);
      runtimes.push(rt);
      return rt;
    },
  };
});
const { code, codeSentTo, confirmCodeFixture } = await import("./confirm-code-fixture");
const { CODE_PAGES_KEY } = await import("../runtime/code-pages");
const { USED_DOCUMENTS } = await import("../runtime/confirm-code");
const {
  origin,
  recipe,
  itemId,
  otherItemId,
  uriMatch,
  harness,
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
type H = Setup["h"];
const lastReport = (setup: Setup) => waitReports(setup.reports).at(-1);
const stays = `sent-code ${code}`;
const money = { sent: true, money: true, other: true };
const hidden = async (setup: Setup) =>
  expect((await status(setup.h)).codeWait, "the wait is not shown").toBeUndefined();
/** A tab without a login, whose page shows a signed-in marker and no username. */
const marked = (h: H) => {
  h.recipes.routes.mockResolvedValue([recipe]);
  fake.state.signs = {
    password: false,
    code: true,
    captcha: false,
    invalid: false,
    alert: false,
    username: false,
  };
};
/** The page's first press, whose wait the person does not see yet. */
async function pressed(setup: Setup) {
  const first = page(setup.h, "device", "/device");
  await first.announce();
  await first.press();
  await vi.waitFor(() => expect(lastReport(setup)).toBe("registered confirm-press"));
}

describe("the worker while a code waits for the person's press", () => {
  /** What the worker was asked to stay up for, and whether each is over. */
  const awake = () => {
    const kept: { over: boolean }[] = [];
    const keepAlive = (work: Promise<void>) => {
      const entry = { over: false };
      kept.push(entry);
      void work.then(() => {
        entry.over = true;
        return undefined;
      });
    };
    return { kept, keepAlive };
  };

  it.each<{ name: string; end: (setup: Setup, id: string) => unknown }>([
    { name: "the person presses Fill", end: ({ h }, id) => fill(h, id) },
    { name: "the person stops", end: ({ h }) => stopWait(h) },
    { name: "another page loads", end: ({ h }) => page(h, "home", "/home").announce() },
  ])("stays up until $name", async ({ end }) => {
    const { kept, keepAlive } = awake();
    const setup = await signedIn({ keepAlive });
    kept.length = 0;
    const { id } = await holding(setup);
    await quiet();
    expect(kept).toEqual([{ over: false }]);
    await end(setup, id);
    await quiet();
    expect(kept).toEqual([{ over: true }]);
  });

  it("stays up until the wait expires", async () => {
    const { kept, keepAlive } = awake();
    const setup = await signedIn({ keepAlive });
    kept.length = 0;
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
    });
    await holding(setup);
    await vi.advanceTimersByTimeAsync(9 * 60_000);
    expect(kept).toEqual([{ over: false }]);
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(lastReport(setup)).toBe("ended expired");
    expect(kept).toEqual([{ over: true }]);
  });

  it("asks for nothing while no code is held", async () => {
    const { kept, keepAlive } = awake();
    const setup = await signedIn({ keepAlive });
    kept.length = 0;
    await waiting(setup);
    await setup.come();
    await vi.waitFor(() => expect(lastReport(setup)).toBe("ended filled"));
    expect(kept).toEqual([]);
  });
});

describe("a login's wait that is being registered", () => {
  /** A login of the site in tab 2, held at its last press once its wait is asked for. */
  async function pending(setup: Setup) {
    const { h, waits } = setup;
    const register = waits.registerCodeWait.getMockImplementation()!;
    const answer = Promise.withResolvers<void>();
    waits.registerCodeWait.mockImplementationOnce(async (request) => {
      await answer.promise;
      return register(request);
    });
    const click = Promise.withResolvers<void>();
    fake.state.onExecute = async (message) => {
      if ((message["operation"] as LoginOperation).step.kind === "click") await click.promise;
    };
    fake.state.pageUrl = `${origin}/signin`;
    fake.state.tabUrls[2] = `${origin}/signin`;
    fake.state.observedPath = "/signin";
    fake.state.present = new Set(["password", "login"]);
    await h.hello({ tab: { id: 2, incognito: false }, documentId: "login-two" });
    await vi.waitFor(() => expect(waits.registerCodeWait).toHaveBeenCalledOnce());
    return { answer: () => answer.resolve(), click: () => click.resolve() };
  }

  it("keeps a page after the login from starting one, and stands", async () => {
    const setup = await signedIn();
    const login = await pending(setup);
    const verify = page(setup.h, "verify", "/verify");
    await verify.announce();
    await verify.press();
    await verify.field();
    await quiet();
    expect(setup.waits.registerCodeWait).toHaveBeenCalledOnce();
    login.answer();
    await vi.waitFor(() => expect(waitReports(setup.reports)).toEqual(["registered first"]));
    expect(setup.waits.removeCodeWait).not.toHaveBeenCalled();
    login.click();
  });
});

describe("a wait and what starts in its tab while the service registers it", () => {
  it("is dropped once an account switch runs there", async () => {
    const setup = await signedIn();
    const answer = Promise.withResolvers<CodeWaitRegistration>();
    setup.waits.registerCodeWait.mockReturnValueOnce(answer.promise);
    const first = page(setup.h, "device", "/device");
    await first.announce();
    const said = first.press();
    await vi.waitFor(() => expect(setup.waits.registerCodeWait).toHaveBeenCalledOnce());
    // The person switches accounts in the popup.
    runtimes.at(-1)!.switchesRunning.add(1);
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
    expect(waitReports(setup.reports)).toEqual([]);
  });

  it("stands when the press already brought the next page", async () => {
    const setup = await signedIn();
    const register = setup.waits.registerCodeWait.getMockImplementation()!;
    const answer = Promise.withResolvers<void>();
    setup.waits.registerCodeWait.mockImplementationOnce(async (request) => {
      await answer.promise;
      return register(request);
    });
    const first = page(setup.h, "device", "/device");
    await first.announce();
    const said = first.press();
    await vi.waitFor(() => expect(setup.waits.registerCodeWait).toHaveBeenCalledOnce());
    const next = page(setup.h, "device-code", "/device/code");
    await next.announce();
    const shown = next.field({});
    answer.resolve();
    await said;
    await shown;
    await setup.come();
    await vi.waitFor(() => expect(typed()).toMatchObject([{ values: [stays] }]));
  });
});

describe("the account of the page that shows the field", () => {
  /** Two accounts match the site's pages, whose tab has no login of Pateat's. */
  function open(shows: () => string) {
    const { waits, come } = service();
    const reports: Parameters<typeof waitReports>[0] = [];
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
            candidates: [itemId, otherItemId].map((id) => ({
              itemId: id,
              matches: [{ uriIndex: 0, match: 0 }],
            })),
          }),
        }),
      },
    );
    h.recipes.recipe.mockResolvedValue(undefined);
    h.fields.mockImplementation(async ({ account }) =>
      account.itemId === otherItemId ? "other@mail.example" : "holder@mail.example",
    );
    fake.state.signs = (message) => ({
      password: false,
      code: true,
      captcha: false,
      invalid: false,
      alert: false,
      username: (message["account"] as { username?: string } | undefined)?.username === shows(),
    });
    return { h, waits, come, reports };
  }
  const start = async ({ h, reports }: ReturnType<typeof open>) => {
    const first = page(h, "device", "/device");
    await first.announce();
    await first.press();
    await vi.waitFor(() => expect(waitReports(reports)).toEqual(["registered confirm-press"]));
    const next = page(h, "device-code", "/device/code");
    await next.announce();
    return next;
  };

  it("ends the wait when the page is another account's by then", async () => {
    let shown = "holder@mail.example";
    const setup = open(() => shown);
    const next = await start(setup);
    // The person changed accounts on the page between.
    shown = "other@mail.example";
    await next.field({});
    await vi.waitFor(() => expect(waitReports(setup.reports).at(-1)).toBe("ended account"));
    expect((await status(setup.h)).codeWait).toBeUndefined();
    expect(typed()).toEqual([]);
  });

  it("is read for nothing once an account switch runs in the tab", async () => {
    const setup = open(() => "holder@mail.example");
    const first = page(setup.h, "device", "/device");
    await first.announce();
    const username = Promise.withResolvers<string>();
    setup.h.fields.mockClear();
    setup.h.fields.mockReturnValueOnce(username.promise);
    const said = first.press();
    await vi.waitFor(() => expect(setup.h.fields).toHaveBeenCalledOnce());
    runtimes.at(-1)!.switchesRunning.add(1);
    username.resolve("holder@mail.example");
    await said;
    expect(setup.waits.registerCodeWait).not.toHaveBeenCalled();
  });

  it("types the code while it is still the same one's", async () => {
    const setup = open(() => "other@mail.example");
    const next = await start(setup);
    await next.field({});
    await setup.come(codeSentTo("other@mail.example"));
    await vi.waitFor(() => expect(typed()).toMatchObject([{ values: [stays] }]));
  });
});

describe("the first press of a leading page in another tab", () => {
  /** Tab 2 on a page that led to a code page before, where the person presses a button. */
  async function other(setup: Setup) {
    marked(setup.h);
    const lead = page(setup.h, "lead", "/lead", origin, 2);
    fake.state.present = new Set(["authenticated"]);
    expect(await lead.announce()).toHaveProperty("codes", { leads: true });
    await lead.press(true);
    await quiet();
  }
  const signedInLeading = async () => {
    const setup = await signedIn();
    fake.state.storage[CODE_PAGES_KEY] = [{ origin, path: "/lead" }];
    return setup;
  };

  it("takes over a wait that no page asks for yet", async () => {
    const setup = await signedInLeading();
    await pressed(setup);
    await other(setup);
    expect(waitReports(setup.reports)).toEqual([
      "registered confirm-press",
      "ended replaced",
      "registered confirm-known",
    ]);
  });

  it("leaves one whose page shows its field", async () => {
    const setup = await signedInLeading();
    await waiting(setup);
    await other(setup);
    expect(waitReports(setup.reports)).toEqual(["registered confirm-field"]);
  });

  it("leaves one whose code came", async () => {
    const setup = await signedInLeading();
    const { id } = await holding(setup);
    await other(setup);
    expect(await fill(setup.h, id)).toEqual({ ok: true, state: "filled" });
  });
});

describe("a field that the page draws anew", () => {
  it("hides the wait and shows it again with the field", async () => {
    const setup = await signedIn();
    const verify = await waiting(setup);
    await verify.gone();
    await hidden(setup);
    expect(await stopWait(setup.h)).toEqual({ ok: false, reason: "no-wait" });
    await verify.field();
    expect((await status(setup.h)).codeWait).toBeDefined();
    await setup.come();
    await vi.waitFor(() => expect(typed()).toMatchObject([{ values: [stays], asked: "auto" }]));
    expect(setup.waits.registerCodeWait).toHaveBeenCalledOnce();
    expect(setup.waits.awaitCodeWait).toHaveBeenCalledOnce();
    await vi.waitFor(() =>
      expect(waitReports(setup.reports)).toEqual([
        "registered confirm-field",
        "arrived confirm-field",
        "ended filled",
      ]),
    );
  });

  it("types a code that came while the field was away", async () => {
    const setup = await signedIn();
    const verify = await waiting(setup);
    await verify.gone();
    await setup.come();
    await quiet();
    await hidden(setup);
    expect(typed()).toEqual([]);
    await verify.field();
    await vi.waitFor(() => expect(typed()).toMatchObject([{ values: [stays], asked: "auto" }]));
    await vi.waitFor(() => expect(lastReport(setup)).toBe("ended filled"));
  });

  it("types a code whose recipient was being read as the field went away", async () => {
    const setup = await signedIn();
    const verify = await waiting(setup);
    const username = Promise.withResolvers<string>();
    setup.h.fields.mockReturnValueOnce(username.promise);
    await setup.come();
    await vi.waitFor(() => expect(setup.h.fields).toHaveBeenCalledOnce());
    await verify.gone();
    username.resolve("holder@mail.example");
    await quiet();
    expect(typed()).toEqual([]);
    await verify.field();
    await vi.waitFor(() => expect(typed()).toMatchObject([{ values: [stays], asked: "auto" }]));
  });

  it("asks the person again for a page that may move money", async () => {
    const setup = await signedIn();
    const pay = await waiting(setup, money);
    const { id } = (await status(setup.h)).codeWait!.fill!;
    expect(await fill(setup.h, id)).toEqual({ ok: true, state: "waits" });
    await pay.gone();
    // The new field may be another transfer's, whatever its page says by now.
    await pay.field();
    await setup.come();
    await vi.waitFor(async () =>
      expect((await status(setup.h)).codeWait).toMatchObject({ fill: { arrived: true } }),
    );
    expect(typed()).toEqual([]);
    const again = (await status(setup.h)).codeWait!.fill!.id;
    expect(again).not.toBe(id);
    expect(await fill(setup.h, id)).toEqual({ ok: false, reason: "no-code" });
    expect(await fill(setup.h, again)).toEqual({ ok: true, state: "filled" });
  });

  it("keeps a held code for the press through it", async () => {
    const setup = await signedIn();
    const { pay } = await holding(setup);
    await pay.gone();
    await hidden(setup);
    await pay.field(money);
    await vi.waitFor(async () =>
      expect((await status(setup.h)).codeWait).toMatchObject({ fill: { arrived: true } }),
    );
    const { id } = (await status(setup.h)).codeWait!.fill!;
    expect(await fill(setup.h, id)).toEqual({ ok: true, state: "filled" });
    expect(waitReports(setup.reports)).toEqual([
      "registered confirm-field",
      "arrived confirm-money",
      "ended filled",
    ]);
  });

  it("ends as a hidden wait when the field never shows again, and says a code came", async () => {
    const setup = await signedIn();
    const verify = await waiting(setup);
    await verify.gone();
    await setup.come();
    for (const at of ["one", "two"])
      // eslint-disable-next-line no-await-in-loop
      await page(setup.h, `later-${at}`, `/${at}`).announce();
    await quiet();
    expect(lastReport(setup)).toBe("registered confirm-field");
    await page(setup.h, "later-three", "/three").announce();
    await vi.waitFor(() => expect(lastReport(setup)).toBe("ended no-field"));
    expect(typed()).toEqual([]);
    expect(await status(setup.h)).toMatchObject({ codeNotice: { reason: "unwatched" } });
  });
});

describe("the documents that had their automatic wait", () => {
  it("are remembered for the last ones of an open tab only", async () => {
    const { h } = await signedIn();
    const { used } = runtimes.at(-1)!.confirmCodes;
    for (let at = 0; at <= USED_DOCUMENTS; at++) {
      const verify = page(h, `verify-${at}`, "/verify");
      // eslint-disable-next-line no-await-in-loop
      await verify.announce();
      // eslint-disable-next-line no-await-in-loop
      await verify.field();
      // eslint-disable-next-line no-await-in-loop
      await quiet();
    }
    const kept = [...used.get(1)!.keys()];
    expect(kept).toHaveLength(USED_DOCUMENTS);
    expect(kept).not.toContain("verify-0");
    expect(kept).toContain(`verify-${USED_DOCUMENTS}`);
    for (const removed of fake.state.removed) removed(1);
    await vi.waitFor(() => expect(used.size).toBe(0));
  });
});

describe("the log line of a code the person approved before it came", () => {
  it("says that it arrived", async () => {
    const setup = await signedIn();
    await waiting(setup, money);
    const { id } = (await status(setup.h)).codeWait!.fill!;
    expect(await fill(setup.h, id)).toEqual({ ok: true, state: "waits" });
    await setup.come();
    await vi.waitFor(() =>
      expect(waitReports(setup.reports)).toEqual([
        "registered confirm-field",
        "arrived confirm-money",
        "ended filled",
      ]),
    );
  });
});
