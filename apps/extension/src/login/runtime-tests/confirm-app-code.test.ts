// What a verification page after the login gets beside its ordinary fields (ADR 0035 amendment
// of 2026-12-31): the code of an authenticator app, and a field whose typing may send the page.
import { describe, expect, it, vi } from "vitest";
import { LOGIN_OPERATION_MS, parseLoginRecipe, type LoginOperation } from "@pateat/contracts";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { confirmCodeFixture } = await import("./confirm-code-fixture");
const { appCodeFixture } = await import("./confirm-app-code-fixture");
const base = confirmCodeFixture(fake);
const { confirmations, announce, settled, harness, uris, service, page } = base;
const {
  step,
  recipeOf,
  codeOnly,
  both,
  typed,
  vault,
  signedIn,
  show,
  ended,
  authorize,
  sending,
  load,
  press,
  kept,
} = appCodeFixture(fake, base);

describe("an authenticator app's code on a page after the login", () => {
  it("is made last, typed once in the document and followed by no press", async () => {
    const { h } = await signedIn();
    show(h, codeOnly());
    await announce(h);
    await vi.waitFor(() => expect(typed()).toEqual([["totp 100001"]]));
    await settled(h);
    expect(confirmations()[0]).toMatchObject({
      operation: { signInFill: true, step: { kind: "fill", effect: "prepare" } },
      values: [{ secret: "otp" }],
      appCode: {},
      goesOn: true,
      account: { username: "holder@mail.example" },
    });
    expect(h.fields.mock.calls.map(([{ fieldId, code }]) => [fieldId, code])).toEqual([
      ["login.username", undefined],
      ["login.totp-code", true],
    ]);
    // The code of a page that did not go on is not made again unasked.
    await announce(h);
    await settled(h);
    expect(typed()).toHaveLength(1);
  });

  it("goes in after the password beside it, each by itself", async () => {
    const { h } = await signedIn();
    show(h, both());
    await announce(h);
    await vi.waitFor(() =>
      expect(typed()).toEqual([["password synthetic-secret"], ["totp 100001"]]),
    );
  });

  it("does not keep the password back where the item makes none", async () => {
    const { h } = await signedIn({ totp: false });
    show(h, both());
    await announce(h);
    await vi.waitFor(() => expect(typed()).toHaveLength(1));
    await settled(h);
    expect(typed()).toEqual([["password synthetic-secret"]]);
    expect(await ended(h)).toBe("confirm-filled");
  });

  it("is made anew when the checks took as long as it may be held", async () => {
    const { h } = await signedIn();
    show(h, codeOnly());
    const now = vi.spyOn(Date, "now");
    const read = h.fields.getMockImplementation()!;
    let slow = true;
    h.fields.mockImplementation(async (request, scope) => {
      const value = await read(request, scope);
      if (request.code && slow) {
        slow = false;
        const real = Date.now();
        now.mockImplementation(() => real + LOGIN_OPERATION_MS);
      }
      return value;
    });
    await announce(h);
    await vi.waitFor(() => expect(typed()).toEqual([["totp 100002"]]));
  });

  it("counts as filled where the page leaves with it", async () => {
    const { h } = await signedIn();
    show(h, codeOnly());
    fake.state.onExecute = async (message) => {
      const operation = message["operation"] as LoginOperation;
      expect(await authorize(h, operation, "confirmation-document")).toBe(true);
      throw new Error("The document is gone");
    };
    await announce(h);
    await settled(h);
    await vi.waitFor(async () => expect(await ended(h)).toBe("confirm-filled"));
  });

  it.each([
    ["the person's press that may have sent one", true],
    ["no such press", false],
  ])("is checked against a code sent to the person after %s", async (_, sent) => {
    const { h } = await signedIn({ codeWaits: service().waits });
    show(h, both());
    await announce(h);
    await vi.waitFor(() => expect(typed()).toHaveLength(2));
    await settled(h);
    const verification = page(h, "confirmation-document", "/confirm");
    if (sent) await verification.press(true);
    // No field was told of yet.
    show(h, codeOnly("/code"));
    const next = page(h, "code-document", "/code");
    fake.state.present = new Set(["code", "login"]);
    await next.announce();
    await vi.waitFor(() => expect(typed()).toHaveLength(3));
    expect(confirmations()[2]).toHaveProperty("appCode", sent ? { awaited: true } : {});
  });
});

describe("a page that sends itself with what was typed", () => {
  it.each([
    ["a code", "totp", codeOnly],
    ["a field that may send it", "password", sending],
  ])("gets %s once, however often it loads again", async (_, slot, recipe) => {
    const { h } = await signedIn();
    show(h, recipe());
    await load(h);
    await vi.waitFor(() => expect(typed()).toHaveLength(1));
    const reads = h.fields.mock.calls.length;
    for (let time = 0; time < 4; time++)
      // eslint-disable-next-line no-await-in-loop
      await load(h);
    expect(typed()).toEqual([[expect.stringContaining(slot)]]);
    // Nothing is read from the vault for it either.
    expect(h.fields).toHaveBeenCalledTimes(reads);
    expect(await ended(h)).toBe("confirm-fill-stopped");
  });

  it("gets the ordinary field beside the code again, not the code", async () => {
    const { h } = await signedIn();
    show(h, both());
    await load(h);
    await vi.waitFor(() => expect(typed()).toHaveLength(2));
    await load(h);
    await vi.waitFor(() => expect(typed()).toHaveLength(3));
    expect(typed()[2]).toEqual(["password synthetic-secret"]);
  });

  it("gets nothing more where two such pages lead to each other", async () => {
    const { h } = await signedIn();
    const other = parseLoginRecipe({ ...codeOnly("/other"), id: "synthetic-other" });
    show(h, codeOnly(), other);
    for (let time = 0; time < 3; time++) {
      // eslint-disable-next-line no-await-in-loop
      await load(h);
      // eslint-disable-next-line no-await-in-loop
      await load(h, "/other");
    }
    expect(typed()).toEqual([["totp 100001"], ["totp 100002"]]);
  });

  it.each([
    ["a code", "/menu", 2, codeOnly],
    ["a code", "/confirm", 1, codeOnly],
    ["a field that may send it", "/menu", 1, sending],
  ])("gets %s after a press on %s, in all %i times", async (_, path, times, recipe) => {
    const { h } = await signedIn();
    show(h, recipe());
    const first = await load(h);
    await vi.waitFor(() => expect(typed()).toHaveLength(1));
    const at = path === "/confirm" ? first : await load(h, path);
    await press(h, at, path);
    await load(h);
    await load(h);
    expect(typed()).toHaveLength(times);
  });

  it("gets no more once the worker restarted or Chrome replaced the tab", async () => {
    const { h } = await signedIn();
    show(h, codeOnly());
    await load(h);
    await vi.waitFor(() => expect(typed()).toHaveLength(1));
    // The tab stays open, so the login in it is known to the new worker.
    fake.state.openTabs = [1];
    const next = vault(harness({}, { username: true, uris }));
    show(next, codeOnly());
    await load(next);
    expect(await ended(next)).toBe("confirm-fill-stopped");
    for (const listener of fake.state.replaced) listener(2, 1);
    await vi.waitFor(() => expect(kept()).toEqual([expect.objectContaining({ tabId: 2 })]));
    await load(next, "/confirm", 2);
    expect(typed()).toHaveLength(1);
    for (const listener of fake.state.removed) listener(2);
    await vi.waitFor(() => expect(kept()).toEqual([]));
  });

  it.each([
    ["was sent to the person", "code-sent"],
    ["is there already", undefined],
  ])("gets it later where a code %s at first", async (_, detail) => {
    const { h } = await signedIn();
    show(h, codeOnly());
    fake.state.executeReply = {
      ok: detail === undefined,
      mutation: "none",
      ...(detail ? { reason: "value-mismatch", detail } : {}),
    };
    await load(h);
    await vi.waitFor(() => expect(typed()).toHaveLength(1));
    await vi.waitFor(() => expect(kept()).toEqual([]));
    fake.state.executeReply = undefined;
    await load(h);
    await vi.waitFor(() => expect(typed()).toHaveLength(2));
  });
});

describe("a field whose typing may send a page after the login", () => {
  it("is typed as any other, without the recipe's own event", async () => {
    const { h } = await signedIn();
    show(h, recipeOf(["password"], [step("password", { effect: "submit", event: "input" })]));
    await announce(h);
    await vi.waitFor(() => expect(typed()).toEqual([["password synthetic-secret"]]));
    const [sent] = confirmations();
    expect(sent).toMatchObject({ goesOn: true, operation: { step: { effect: "prepare" } } });
    expect(sent!.operation.step).not.toHaveProperty("event");
  });

  it("is typed after the fill before it on the page", async () => {
    const { h } = await signedIn();
    const recipe = recipeOf(
      ["username", "password"],
      [step("username"), step("password", { effect: "advance", event: "change" })],
    );
    show(h, recipe);
    fake.state.present = new Set(["username", "password", "login"]);
    await announce(h);
    await vi.waitFor(() =>
      expect(typed()).toEqual([["username holder@mail.example"], ["password synthetic-secret"]]),
    );
  });
});
