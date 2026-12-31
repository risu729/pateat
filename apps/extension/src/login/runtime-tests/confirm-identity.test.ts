import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LoginOperation } from "@pateat/contracts";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { confirmationFixture } = await import("./confirmation-fixture");
const { sessionValue } = await import("../../storage");
const { createPageReach, PAGE_REACH_KEY } = await import("../page-reach");
const {
  harness,
  sender,
  sessionKey,
  uris,
  confirmations,
  authenticated,
  configure,
  announce,
  settled,
  recipe,
  origin,
} = confirmationFixture(fake);

// The press after the fill of a page that only confirms who the person is (ADR 0035 amendment of
// 2026-12-31). Synthetic values only.
type H = ReturnType<typeof harness>;
const live = () => ({ pageReach: createPageReach(sessionValue(PAGE_REACH_KEY)) });
const confirming = { documentId: "confirmation-document" };
const told = (h: H, message: Record<string, unknown>, from: Record<string, unknown> = {}) =>
  h.login.handle({ version: 1, ...message }, sender(from));
const reach = (h: H, path: string, what: Record<string, unknown>, from = {}) =>
  told(h, { type: "login.document.page-reach", path, ...what }, from);
/** What the document was asked and told, in order. */
let asked: string[];
/** The document of a page that fits: it asks the worker right before it presses. */
function pageOf(
  h: H,
  {
    looks = { ok: true } as object,
    pressed = { ok: true } as object,
    during = async () => {},
  } = {},
) {
  fake.state.onIdentity = async (message) => {
    asked.push((message["type"] as string).replace("login.identity.", ""));
    const { token, pressId } = message;
    if (message["type"] === "login.identity.look") {
      await reach(h, "/confirm", { shown: "navigate" }, confirming);
      return looks;
    }
    await during();
    const authorize = { type: "login.identity.authorize", token, pressId, destinations: [] };
    const allowed = await told(h, authorize, confirming);
    asked.push(allowed === true ? "allowed" : "refused");
    // Once only.
    expect(await told(h, authorize, confirming)).toBe(false);
    return allowed === true ? pressed : { ok: false, reason: "not-allowed" };
  };
}
/** A login whose page says what is pressed on it, before the page that confirms is shown. */
async function start(press = "link") {
  const { h, reports } = await authenticated(live());
  await reach(h, "/signin", { shown: "navigate" });
  await reach(h, "/signin", { press });
  configure(h);
  return { h, reports };
}
const rows = (reports: LoginReport[]) =>
  reports.flatMap((entry) =>
    entry.type === "identity-page" ? [[entry.outcome, entry.reason].filter(Boolean).join(" ")] : [],
  );
const states = () =>
  (fake.state.session[sessionKey] as { presses?: { state: string }[] }).presses?.map(
    ({ state }) => state,
  ) ?? [];
beforeEach(() => {
  asked = [];
  fake.state.onIdentity = undefined;
});

describe("a page that only confirms who the person is", () => {
  it("is filled and pressed once, with its claim kept before the value is typed", async () => {
    const { h, reports } = await start();
    pageOf(h);
    let before: string[] | undefined;
    fake.state.onExecute = async () => {
      before = states();
    };
    await announce(h);
    await vi.waitFor(() => expect(rows(reports)).toEqual(["submitted"]));
    await settled(h);
    expect(before).toEqual(["sent"]);
    expect(asked).toEqual(["look", "press", "allowed"]);
    expect(confirmations()).toHaveLength(1);
    expect(JSON.stringify(fake.state.session)).not.toContain("synthetic-secret");
    // The value went through: the tab shows another page.
    fake.state.pageUrl = fake.state.pageUrl.replace("/confirm", "/details");
    fake.state.observedPath = "/details";
    await h.hello({ documentId: "details-document" }, false);
    await vi.waitFor(() => expect(states()).toEqual(["passed"]));
  });

  it("counts the value as refused when the same page is the next one", async () => {
    const { h, reports } = await start();
    pageOf(h);
    await announce(h);
    await vi.waitFor(() => expect(rows(reports)).toEqual(["submitted"]));
    await settled(h);
    await announce(h, { documentId: "confirmation-again" });
    await vi.waitFor(() => expect(rows(reports)).toEqual(["submitted", "shown-again"]));
    await settled(h);
    expect(states()).toEqual(["refused"]);
    expect(asked.filter((entry) => entry === "press")).toHaveLength(1);
    // A restarted worker does not send it either, though it fills the page.
    fake.state.openTabs = [1];
    const later: LoginReport[] = [];
    const again = harness({}, { uris, ...live(), report: (entry) => later.push(entry) });
    configure(again);
    await announce(again, { documentId: "confirmation-third" });
    await vi.waitFor(() => expect(rows(later)).toEqual(["fill-only refused-before"]));
    await settled(again);
    expect(confirmations()).toHaveLength(3);
    expect(asked.filter((entry) => entry === "press")).toHaveLength(1);
  });

  it("counts the value as refused when the next page asks for it under another path", async () => {
    const { h, reports } = await start();
    pageOf(h);
    await announce(h);
    await vi.waitFor(() => expect(rows(reports)).toEqual(["submitted"]));
    await settled(h);
    const check = parseLoginRecipe({
      ...recipe,
      id: "synthetic-check",
      pageKind: "confirm",
      steps: recipe.steps.map((step) => ({ ...step, path: "/confirm/check" })),
    });
    configure(h, check);
    fake.state.pageUrl = `${origin}/confirm/check`;
    fake.state.observedPath = "/confirm/check";
    await announce(h, { documentId: "check-document" });
    await vi.waitFor(() => expect(rows(reports)).toEqual(["submitted", "shown-again other-path"]));
    await settled(h);
    // Filled for the person there, and barred from both paths for later logins too.
    expect(confirmations()).toHaveLength(2);
    expect(states()).toEqual(["refused", "refused"]);
    const kept = fake.state.session[sessionKey] as { presses: { login: string }[] };
    for (const press of kept.presses) press.login = "synthetic-earlier-login";
    fake.state.openTabs = [1];
    const later: LoginReport[] = [];
    const again = harness({}, { uris, ...live(), report: (entry) => later.push(entry) });
    configure(again);
    await announce(again, { documentId: "confirmation-later" });
    await vi.waitFor(() => expect(rows(later)).toEqual(["fill-only refused-before"]));
    await settled(again);
    expect(asked.filter((entry) => entry === "press")).toHaveLength(1);
  });

  it("counts the value as refused when a page without the question leads back to it", async () => {
    const { h, reports } = await start();
    pageOf(h);
    await announce(h);
    await vi.waitFor(() => expect(rows(reports)).toEqual(["submitted"]));
    await settled(h);
    fake.state.pageUrl = `${origin}/confirm/error`;
    fake.state.observedPath = "/confirm/error";
    fake.state.present = new Set();
    await h.hello({ documentId: "error-document" }, false);
    await vi.waitFor(() => expect(states()).toEqual(["passed"]));
    configure(h);
    await announce(h, { documentId: "confirmation-again" });
    await vi.waitFor(() => expect(rows(reports)).toEqual(["submitted", "fill-only sent-before"]));
    await settled(h);
    expect(states()).toEqual(["refused"]);
  });

  it("presses once after a value typed by the page's own keys, which may have sent it", async () => {
    const { h, reports } = await start();
    pageOf(h);
    fake.state.onExecute = async (message) => {
      const { attemptId, operationId } = message["operation"] as LoginOperation;
      const { token } = message;
      const key = { type: "login.keypad.press", token, attemptId, operationId };
      expect(await told(h, key, confirming)).toBe(true);
    };
    await announce(h);
    await vi.waitFor(() => expect(rows(reports)).toEqual(["submitted"]));
    await settled(h);
    expect(asked).toEqual(["look", "press", "allowed"]);
  });

  it("does not press a page that sent the value at its last key", async () => {
    const { h, reports } = await start();
    pageOf(h);
    fake.state.executeReply = { ok: false, mutation: "possible", reason: "submitted" };
    await announce(h);
    await vi.waitFor(() => expect(rows(reports)).toEqual(["submitted by-itself"]));
    await settled(h);
    expect(asked).toEqual(["look"]);
    expect(states()).toEqual(["sent"]);
  });

  it.each([
    ["button", "reached-acted"],
    ["form", "reached-acted"],
    ["ending", "reached-ending"],
    ["other", "reached-unknown"],
  ])("is only filled after %s was pressed", async (press, reason) => {
    const { h, reports } = await start(press);
    pageOf(h);
    await announce(h);
    await vi.waitFor(() => expect(rows(reports)).toEqual([`fill-only ${reason}`]));
    await settled(h);
    expect(confirmations()).toHaveLength(1);
    expect(asked).toEqual(["look"]);
    expect(states()).toEqual([]);
  });

  it("is only filled when the page is another kind, and says why", async () => {
    const { h, reports } = await start();
    pageOf(h, { looks: { ok: false, reason: "other-purpose" } });
    await announce(h);
    await vi.waitFor(() => expect(rows(reports)).toEqual(["fill-only other-purpose"]));
    await settled(h);
    expect(confirmations()).toHaveLength(1);
  });

  it("is not pressed once something else was pressed on it meanwhile", async () => {
    const { h, reports } = await start();
    pageOf(h, {
      during: () => reach(h, "/confirm", { press: "button" }, confirming) as Promise<void>,
    });
    await announce(h);
    await vi.waitFor(() => expect(rows(reports)).toEqual(["fill-only not-allowed"]));
    await settled(h);
    expect(asked).toEqual(["look", "press", "refused"]);
    expect(states()).toEqual(["unsent"]);
  });

  it("is not typed into again when it sent the refused value by itself", async () => {
    const { h, reports } = await start();
    pageOf(h, { pressed: { ok: true, itself: true } });
    await announce(h);
    await vi.waitFor(() => expect(rows(reports)).toEqual(["submitted by-itself"]));
    await settled(h);
    await announce(h, { documentId: "confirmation-again" });
    await vi.waitFor(() => expect(rows(reports)).toHaveLength(2));
    await settled(h);
    expect(confirmations()).toHaveLength(1);
  });

  it("is not pressed for a fill the person asked for in a tab without a login", async () => {
    const h = harness({}, { uris, ...live() });
    configure(h);
    pageOf(h);
    await announce(h);
    await settled(h);
    expect(asked).toEqual([]);
  });
});
