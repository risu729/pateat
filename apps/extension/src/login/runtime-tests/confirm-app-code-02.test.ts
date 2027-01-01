// What keeps an authenticator app's code, or a field whose typing may send the page, from going
// in, and what lets it go in once more (ADR 0035 amendment of 2026-12-31): the time a code is
// held, a card's fields, the account, the person's presses, the next login, and a code sent to
// the person. No value stays anywhere.
import { describe, expect, it, vi } from "vitest";
import { LOGIN_OPERATION_MS, type LoginOperation } from "@pateat/contracts";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { code, codeSentTo, confirmCodeFixture } = await import("./confirm-code-fixture");
const { appCodeFixture } = await import("./confirm-app-code-fixture");
const { pickFixture } = await import("./confirmation-pick-fixture");
const base = confirmCodeFixture(fake);
const { origin, itemId, recipe, confirmations, executes, stored, settled } = base;
const { harness, uris, service, page, quiet, announce, shownHello, cached, sender } = base;
const app = appCodeFixture(fake, base);
const { codeOnly, both, typed, vault, signedIn, show, ended, authorize, sending } = app;
const { load, press, kept } = app;
const { press: fillPress } = pickFixture(fake);
type H = Awaited<ReturnType<typeof signedIn>>["h"];

const may = [
  ["a code", codeOnly],
  ["a field that may send the page", sending],
] as const;
/** Sets the clock on by `ms` at each read of a code. */
function slowChecks(h: H, ms: number) {
  const read = h.fields.getMockImplementation()!;
  const real = Date.now.bind(Date);
  let late = 0;
  vi.spyOn(Date, "now").mockImplementation(() => real() + late);
  h.fields.mockImplementation(async (request, scope) => {
    const value = await read(request, scope);
    if (request.code) late += ms;
    return value;
  });
}
const codeReads = (h: H) => h.fields.mock.calls.filter(([read]) => read.code).length;
/** The person's **Fill** in the popup, on the page the tab shows. */
let presses = 0;
function fill(h: H, documentId: string) {
  // The page announces itself again when asked, as its content script does.
  fake.state.onReconnect = () => announce(h, { documentId });
  return fillPress(h, itemId, 0, `synthetic-press-${++presses}`);
}

describe("an authenticator app's code and the page it is for", () => {
  it("goes into a page of an unclear recipe too", async () => {
    const { h } = await signedIn();
    show(h, { ...codeOnly(), pageKind: "unclear" });
    await load(h);
    await vi.waitFor(() => expect(typed()).toEqual([["totp 100001"]]));
  });

  it("is given up when the checks after its second read took as long as well", async () => {
    const { h } = await signedIn();
    show(h, codeOnly());
    slowChecks(h, LOGIN_OPERATION_MS);
    await load(h);
    await vi.waitFor(async () => expect(await ended(h)).toBe("confirm-fill-stopped"));
    expect(codeReads(h)).toBe(2);
    expect(typed()).toEqual([]);
    // It did not go in, so the page may have one when it loads again.
    await vi.waitFor(() => expect(kept()).toEqual([]));
  });

  it("is not read again when the checks took less", async () => {
    const { h } = await signedIn();
    show(h, codeOnly());
    // The test's own steps take some of the time.
    slowChecks(h, LOGIN_OPERATION_MS / 2);
    await load(h);
    await vi.waitFor(() => expect(typed()).toEqual([["totp 100001"]]));
    expect(codeReads(h)).toBe(1);
  });

  it.each(may)("reads nothing for %s where a card's security code goes", async (_, made) => {
    const holdsCode = vi.fn(async () => true);
    const { h } = await signedIn({ cardPage: { ready: () => undefined, holdsCode } });
    show(h, made());
    const documentId = await load(h);
    await vi.waitFor(() => expect(holdsCode).toHaveBeenCalled());
    await vi.waitFor(async () => expect(await ended(h)).toBe("confirm-fill-stopped"));
    expect(h.fields).not.toHaveBeenCalled();
    expect(typed()).toEqual([]);
    // The person's own press puts none there either.
    holdsCode.mockClear();
    expect(await fill(h, documentId)).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(holdsCode).toHaveBeenCalled());
    await settled(h);
    expect(h.fields.mock.calls.map(([read]) => read.fieldId)).toEqual([]);
    expect(typed()).toEqual([]);
  });

  it.each(may)("reads nothing for %s where such pages are not filled", async (_, made) => {
    const { h } = await signedIn();
    h.settings.settings.pagePermissionDefaults = {
      "sign-in": "auto",
      confirm: "off",
      "personal-details": "fill",
    };
    show(h, made());
    await load(h);
    await quiet();
    // The username alone is read, to compare it with the page's.
    expect(h.fields.mock.calls.filter(([read]) => read.fieldId !== "login.username")).toEqual([]);
    expect(typed()).toEqual([]);
  });

  it("leaves a sign-in page that is only filled as it was", async () => {
    const h = harness(
      {
        pagePermissionDefaults: { "sign-in": "fill", confirm: "fill", "personal-details": "fill" },
      },
      { uris },
    );
    const [first] = recipe.steps;
    h.recipes.recipe.mockResolvedValue({
      ...recipe,
      steps: [{ ...first!, effect: "submit", event: "input" }],
    } as typeof recipe);
    await h.hello();
    await quiet();
    expect(h.fields).not.toHaveBeenCalled();
    expect(executes()).toEqual([]);
  });
});

describe("what lets a page have such a value once more", () => {
  it.each(may)("the person's Fill, each time, for %s", async (_, made) => {
    const { h } = await signedIn();
    show(h, made());
    await load(h);
    await vi.waitFor(() => expect(typed()).toHaveLength(1));
    const documentId = await load(h);
    expect(typed()).toHaveLength(1);
    for (const count of [2, 3]) {
      // eslint-disable-next-line no-await-in-loop
      expect(await fill(h, documentId)).toMatchObject({ ok: true });
      // eslint-disable-next-line no-await-in-loop
      await vi.waitFor(() => expect(typed()).toHaveLength(count));
      // eslint-disable-next-line no-await-in-loop
      await settled(h);
    }
    expect(confirmations().at(-1)!.operation.attemptId).toMatch(/^confirm:pick:/u);
    fake.state.onReconnect = undefined;
    // It is no leave to type it by itself again.
    await load(h);
    expect(typed()).toHaveLength(3);
  });

  it("the person's Fill, also by the page's own keys, which no other fill presses again", async () => {
    const { h } = await signedIn();
    show(h, cached());
    const answers: unknown[] = [];
    fake.state.onExecute = async (message) => {
      const { attemptId, operationId, document } = message["operation"] as LoginOperation;
      const token = "synthetic-token";
      const key = { version: 1, type: "login.keypad.press", token, attemptId, operationId };
      const { documentId } = document;
      const from = sender({ url: fake.state.pageUrl, documentId });
      answers.push(await h.login.handle(key, from));
    };
    await load(h);
    const documentId = await load(h);
    await vi.waitFor(() => expect(answers).toEqual([true, false]));
    expect(await fill(h, documentId)).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(answers).toEqual([true, false, true]));
    await settled(h);
    fake.state.onReconnect = undefined;
    await load(h);
    await vi.waitFor(() => expect(answers).toEqual([true, false, true, false]));
  });

  it("each press on another page, for a code", async () => {
    const { h } = await signedIn();
    show(h, codeOnly());
    await load(h);
    for (const count of [2, 3]) {
      // eslint-disable-next-line no-await-in-loop
      await press(h, await load(h, "/menu"), "/menu");
      // eslint-disable-next-line no-await-in-loop
      await load(h);
      // eslint-disable-next-line no-await-in-loop
      await vi.waitFor(() => expect(typed()).toHaveLength(count));
      // eslint-disable-next-line no-await-in-loop
      await load(h);
      expect(typed()).toHaveLength(count);
    }
  });

  it("no page that was only shown in between", async () => {
    const { h } = await signedIn();
    show(h, codeOnly());
    await load(h);
    await load(h, "/menu");
    await load(h);
    expect(typed()).toHaveLength(1);
  });

  it("a press that comes after the worker restarted or Chrome replaced the tab", async () => {
    const { h } = await signedIn();
    show(h, codeOnly());
    await load(h);
    await vi.waitFor(() => expect(kept()).toHaveLength(1));
    fake.state.openTabs = [1];
    const next = vault(harness({}, { username: true, uris, ...app.moneyPages() }));
    show(next, codeOnly());
    await press(next, await load(next, "/menu"), "/menu");
    await vi.waitFor(() => expect(kept()).toEqual([]));
    await load(next);
    await vi.waitFor(() => expect(typed()).toHaveLength(2));
    for (const listener of fake.state.replaced) listener(2, 1);
    await vi.waitFor(() => expect(kept()).toEqual([expect.objectContaining({ tabId: 2 })]));
    const menu = await load(next, "/menu", 2);
    await press(next, menu, "/menu", 2);
    await load(next, "/confirm", 2);
    await vi.waitFor(() => expect(typed()).toHaveLength(3));
  });

  it("no press in another tab", async () => {
    const { h } = await signedIn();
    show(h, codeOnly());
    await load(h);
    await vi.waitFor(() => expect(kept()).toHaveLength(1));
    await press(h, await load(h, "/menu", 2), "/menu", 2);
    await load(h);
    expect(typed()).toHaveLength(1);
  });

  it.each(may)("the next login of the site in the tab, for %s", async (_, made) => {
    const { h } = await signedIn();
    show(h, made());
    await load(h);
    await vi.waitFor(() => expect(typed()).toHaveLength(1));
    const [before] = stored();
    // The site asks to log in again in the tab, and the person has Pateat do it.
    configureSignIn(h);
    await loginByPress(h);
    await vi.waitFor(() =>
      expect(stored().find(({ id }) => id !== before!.id)).toMatchObject({
        state: "authenticated",
      }),
    );
    await settled(h);
    await vi.waitFor(() => expect(kept()).toEqual([]));
    fake.state.onExecute = undefined;
    show(h, made());
    await load(h);
    await vi.waitFor(() => expect(typed()).toHaveLength(2));
  });
});

/** The tab shows the sign-in page again, which logs in once pressed. */
function configureSignIn(h: H) {
  h.recipes.routes.mockResolvedValue([recipe]);
  h.recipes.recipe.mockResolvedValue(recipe);
  fake.state.pageUrl = `${origin}/signin`;
  fake.state.tabUrls[1] = fake.state.pageUrl;
  fake.state.observedPath = "/signin";
  fake.state.present = new Set(["password", "login"]);
  fake.state.onExecute = async (message) => {
    if ((message["operation"] as LoginOperation).step.kind === "click")
      fake.state.present = new Set(["authenticated"]);
  };
}
/** The person's **Log in now** in the popup. */
async function loginByPress(h: H) {
  await h.hello({ documentId: "sign-in-again" }, false);
  const offered = (await h.login.handle(
    { version: 1, type: "login.manual.get", tabId: 1 },
    base.popup,
  )) as { targets: { document: unknown; scope: string }[] };
  const [offer] = offered.targets;
  fake.state.onReconnect = () => h.hello({ documentId: "sign-in-again" });
  expect(
    await h.login.handle(
      {
        version: 1,
        type: "login.manual.start",
        requestId: "synthetic-login",
        document: offer!.document,
        scope: offer!.scope,
        connectionId: base.connectionId,
        itemId,
      },
      base.popup,
    ),
  ).toMatchObject({ ok: true });
}

describe("a tab in which Pateat did not log in", () => {
  /** The page's only account fills. */
  function open() {
    const h = vault(harness({}, { username: true, uris, ...app.moneyPages() }));
    fake.state.signs = {
      password: true,
      code: true,
      captcha: false,
      invalid: false,
      alert: false,
      username: false,
    };
    show(h, codeOnly());
    h.recipes.recipe.mockResolvedValue(undefined);
    // The page shows the site's signed-in marker.
    fake.state.present!.add("authenticated");
    return h;
  }

  it("gets the code of its only account once, and then only by Fill", async () => {
    const h = open();
    const shown = async () => {
      const documentId = await load(h);
      await shownHello(h, { documentId });
      await settled(h);
      return documentId;
    };
    await shown();
    await vi.waitFor(() => expect(typed()).toEqual([["totp 100001"]]));
    const documentId = await shown();
    await vi.waitFor(async () => expect(await ended(h)).toBe("confirm-fill-stopped"));
    expect(typed()).toHaveLength(1);
    expect(await fill(h, documentId)).toMatchObject({ ok: true });
    await vi.waitFor(() => expect(typed()).toEqual([["totp 100001"], ["totp 100002"]]));
  });
});

describe("a code sent to the person and an authenticator app's", () => {
  it("fill a page that tells they are sent with the sent one alone", async () => {
    const { waits, come } = service();
    const { h, reports } = await signedIn({ codeWaits: waits });
    show(h, codeOnly());
    const verify = page(h, "sent-document", "/confirm");
    fake.state.present = new Set(["code", "login"]);
    // The page says of its field that the code was sent.
    fake.state.executeReply = {
      ok: false,
      mutation: "none",
      reason: "value-mismatch",
      detail: "code-sent",
    };
    await verify.announce();
    await vi.waitFor(() => expect(typed()).toHaveLength(1));
    await settled(h);
    fake.state.executeReply = undefined;
    await verify.field({ sent: true });
    await come();
    await vi.waitFor(() => expect(typed().at(-1)).toEqual([`sent-code ${code}`]));
    expect(typed()).toHaveLength(2);
    // That the app's code stayed out is no failure of the page.
    expect(reports.filter(({ type }) => type === "refused")).toEqual([]);
    expect(await ended(h)).not.toBe("confirm-fill-stopped");
  });

  it("are told apart by the page once it showed the field of a sent one", async () => {
    const { waits } = service();
    const { h } = await signedIn({ codeWaits: waits });
    show(h, codeOnly());
    // The recipe's field shows only after the page told of the code's.
    const ready = Promise.withResolvers<void>();
    fake.state.awaitReply = async () => {
      await ready.promise;
      return { ok: true };
    };
    const verify = page(h, "sent-document", "/confirm");
    fake.state.present = new Set(["code", "login"]);
    await verify.announce();
    await verify.field({ sent: true });
    await vi.waitFor(async () => expect((await base.status(h)).codeWait).toBeDefined());
    ready.resolve();
    await vi.waitFor(() => expect(typed()).toHaveLength(1));
    fake.state.awaitReply = undefined;
    expect(confirmations()[0]).toHaveProperty("appCode", { awaited: true });
  });
});

describe("where a value typed after the login is kept", () => {
  it.each(may)("nowhere, for %s, though that it goes in is written before", async (_, made) => {
    const { h, reports } = await signedIn();
    show(h, made());
    fake.state.messages = [];
    let before: unknown[] = [];
    fake.state.onExecute = async (message) => {
      before = structuredClone(kept());
      const operation = message["operation"] as LoginOperation;
      expect(await authorize(h, operation, operation.document.documentId)).toBe(true);
    };
    await load(h);
    await vi.waitFor(() => expect(typed()).toHaveLength(1));
    await load(h);
    expect(before).toHaveLength(1);
    const elsewhere = JSON.stringify([
      fake.state.session,
      fake.state.storage,
      fake.state.badges,
      reports,
      fake.state.messages.filter(({ type }) => type !== "login.execute"),
    ]);
    for (const value of ["100001", "synthetic-secret", "holder@mail.example"])
      expect(elsewhere).not.toContain(value);
  });
});

describe("a mailed or texted code on a page that may move money", () => {
  const money = { sent: true, other: true };
  async function transfer(live: Parameters<typeof base.signedIn>[0] = {}) {
    const setup = await base.signedIn(live);
    const pay = page(setup.h, "transfer", "/transfer");
    await pay.announce();
    await pay.field(money);
    await vi.waitFor(async () => expect((await base.status(setup.h)).codeWait).toBeDefined());
    return { ...setup, pay };
  }
  const stays = { kind: "fill", path: "/transfer", values: [`sent-code ${code}`] };

  it("is typed without a press when it came by SMS", async () => {
    const { h, come, reports } = await transfer();
    await come(codeSentTo("+819000000000", "sms"));
    await vi.waitFor(() => expect(base.typed()).toEqual([stays]));
    await vi.waitFor(() => expect(base.waitReports(reports).at(-1)).toBe("ended filled"));
    expect((await base.status(h)).codeNotice).toBeUndefined();
  });

  it("stays out when it was sent to another address", async () => {
    const { h, come, reports } = await transfer();
    await come(codeSentTo("other@mail.example"));
    await vi.waitFor(() =>
      expect(base.waitReports(reports).at(-1)).toBe("ended recipient-differs"),
    );
    expect(base.typed()).toEqual([]);
    expect(await base.status(h)).toMatchObject({ codeNotice: { reason: "recipient-differs" } });
  });

  it("stays out once its account is not to be used there", async () => {
    const { h, come } = await transfer();
    h.settings.settings.excludedSites = [{ hostname: "login.example", includeSubdomains: false }];
    h.settings.revision += 1;
    await come();
    await quiet();
    expect(base.typed()).toEqual([]);
  });

  it("stays out once the person typed", async () => {
    const { pay, come, reports } = await transfer();
    await pay.typed();
    await vi.waitFor(() => expect(base.waitReports(reports).at(-1)).toBe("ended typed"));
    await come();
    await quiet();
    expect(base.typed()).toEqual([]);
  });

  it("asks the person nothing, also while it waits for its field, and hears no such press", async () => {
    const { h, pay, come } = await transfer();
    const asks = async () => {
      const { codeWait } = await base.status(h);
      expect(Object.keys(codeWait!).toSorted()).toEqual(["channel", "expires"]);
      expect(fake.state.badges[1]).toMatchObject({ text: "✉" });
      expect(fake.state.badges[1]!.title).not.toMatch(/money|fill/iu);
    };
    await vi.waitFor(asks);
    const id = "0197f0c4-5c1e-7a52-9d3b-000000000001";
    await h.login
      .handle({ version: 1, type: "login.code-wait.fill", tabId: 1, id }, base.popup)
      .then(
        (answer) => expect(answer).not.toMatchObject({ ok: true }),
        () => undefined,
      );
    await vi.waitFor(asks);
    await pay.gone();
    await come();
    await quiet();
    expect(base.typed()).toEqual([]);
    expect(JSON.stringify(fake.state.badges)).not.toContain("✉?");
    // Its field shows again.
    await pay.field(money);
    await vi.waitFor(() => expect(base.typed()).toEqual([stays]));
  });

  it("is typed beside the app's code and password of another page's recipe, none pressed", async () => {
    const { waits, come } = service();
    const { h } = await signedIn({ codeWaits: waits });
    show(h, both());
    const first = await load(h);
    await vi.waitFor(() => expect(typed()).toHaveLength(2));
    expect(first).toBeDefined();
    const pay = page(h, "transfer", "/transfer");
    await pay.announce();
    await pay.field(money);
    await come();
    await vi.waitFor(() => expect(typed().at(-1)).toEqual([`sent-code ${code}`]));
    expect(confirmations().every(({ operation }) => operation.step.kind === "fill")).toBe(true);
  });
});
