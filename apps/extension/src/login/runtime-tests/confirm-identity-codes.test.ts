// A page after the login that only confirms the person is pressed once, and codes and fields that
// may send the page are typed without a press (both ADR 0035 amendments of 2026-12-31): what holds
// where the two meet. Synthetic values only.
import { beforeEach, describe, expect, it, vi } from "vitest";
import { LOGIN_OPERATION_MS, type LoginOperation } from "@pateat/contracts";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { confirmationFixture } = await import("./confirmation-fixture");
const { appCodeFixture } = await import("./confirm-app-code-fixture");
const { sessionValue } = await import("../../storage");
const { createPageReach, PAGE_REACH_KEY } = await import("../page-reach");
const base = confirmationFixture(fake);
const { harness, uris, origin, sender, sessionKey, announce, settled } = base;
const { signedIn, vault, show, typed, codeOnly, both, sending, recipeOf, step } = appCodeFixture(
  fake,
  base,
);

type H = ReturnType<typeof harness>;
type Press = { state: string; itself?: boolean; login: string };
const live = () => ({ pageReach: createPageReach(sessionValue(PAGE_REACH_KEY)) });
const kept = () => fake.state.session[sessionKey] as { typed: unknown[]; presses?: Press[] };
const states = () => kept().presses?.map(({ state }) => state) ?? [];
const rows = (reports: LoginReport[]) =>
  reports.flatMap((entry) =>
    entry.type === "identity-page" ? [[entry.outcome, entry.reason].filter(Boolean).join(" ")] : [],
  );
const passwordOnly = () => recipeOf(["password"], [step("password")]);

/** What the documents were asked and told, in order. */
let asked: string[];
/** Each page that is asked fits, was reached by a link, and asks the worker before it presses. */
function pagesFit(h: H) {
  fake.state.onIdentity = async (message) => {
    const { type, token, pressId } = message;
    asked.push((type as string).replace("login.identity.", ""));
    const from = sender({ url: fake.state.pageUrl, documentId: shown });
    if (type === "login.identity.look") {
      const reach = { version: 1, type: "login.document.page-reach", path: "/confirm" };
      await h.login.handle({ ...reach, shown: "navigate" }, from);
      return { ok: true };
    }
    const authorize = { version: 1, type: "login.identity.authorize", token, pressId };
    const allowed = await h.login.handle({ ...authorize, destinations: [] }, from);
    return allowed === true ? { ok: true } : { ok: false, reason: "not-allowed" };
  };
}
/** The document the tab shows. */
let shown: string;
/** The tab shows the page in the new document `documentId`, and its fill ends. */
async function load(h: H, documentId: string) {
  shown = documentId;
  await announce(h, { documentId });
  await settled(h);
}
/** A login whose page a link leads on from. */
async function start() {
  const { h, reports } = await signedIn(live());
  const reach = { version: 1, type: "login.document.page-reach", path: "/signin" };
  await h.login.handle({ ...reach, shown: "navigate" }, sender());
  await h.login.handle({ ...reach, press: "link" }, sender());
  pagesFit(h);
  return { h, reports };
}
/** The worker starts anew over the same browser session. */
function restarted() {
  fake.state.openTabs = [1];
  const reports: LoginReport[] = [];
  const h = vault(harness({}, { uris, ...live(), report: (entry) => reports.push(entry) }));
  pagesFit(h);
  return { h, reports };
}
beforeEach(() => {
  asked = [];
  fake.state.onIdentity = undefined;
  fake.state.executeReply = undefined;
  fake.state.awaited = { ok: true };
});

describe("a page that asks for a code", () => {
  it("is never asked for a press, also where the code is made twice", async () => {
    const { h, reports } = await start();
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
    await load(h, "code-document");
    expect(typed()).toEqual([["totp 100002"]]);
    expect(asked).toEqual([]);
    expect(rows(reports)).toEqual([]);
    expect(states()).toEqual([]);
  });

  it("is not pressed for the password beside it", async () => {
    const { h, reports } = await start();
    show(h, both());
    await load(h, "both-document");
    expect(typed()).toEqual([["password synthetic-secret"], ["totp 100001"]]);
    expect(asked).toEqual([]);
    expect(rows(reports)).toEqual(["fill-only fields"]);
    expect(states()).toEqual([]);
  });
});

describe("a page that only confirms the person and sends itself with the value", () => {
  it("gets the value once and no press, and counts as sent", async () => {
    const { h, reports } = await start();
    show(h, sending());
    await load(h, "first-document");
    expect(typed()).toEqual([["password synthetic-secret"]]);
    expect(asked).toEqual(["look"]);
    expect(rows(reports)).toEqual(["submitted by-itself"]);
    expect(kept().presses).toEqual([expect.objectContaining({ state: "sent", itself: true })]);
    expect(kept().typed).toHaveLength(1);
  });

  it("counts as sent too where the page is gone before it answers", async () => {
    const { h, reports } = await start();
    show(h, sending());
    fake.state.onExecute = async (message) => {
      const { attemptId, operationId } = message["operation"] as LoginOperation;
      const request = { version: 1, type: "login.operation.authorize", token: message["token"] };
      const from = sender({ url: fake.state.pageUrl, documentId: shown });
      expect(await h.login.handle({ ...request, attemptId, operationId }, from)).toBe(true);
      throw new Error("The document is gone");
    };
    await load(h, "first-document");
    expect(asked).toEqual(["look"]);
    expect(rows(reports)).toEqual(["submitted by-itself"]);
    expect(states()).toEqual(["sent"]);
    expect(kept().typed).toHaveLength(1);
  });

  it("holds the value back as refused when it shows again, in later logins as well", async () => {
    const { h, reports } = await start();
    show(h, sending());
    await load(h, "first-document");
    await load(h, "second-document");
    await load(h, "third-document");
    expect(typed()).toHaveLength(1);
    expect(rows(reports)).toEqual(["submitted by-itself", "shown-again"]);
    expect(states()).toEqual(["refused"]);
    // The tab's next login forgets what was typed, not what the site refused.
    const session = kept();
    session.typed = [];
    for (const press of session.presses!) press.login = "synthetic-earlier-login";
    const later = restarted();
    show(later.h, sending());
    await load(later.h, "later-document");
    expect(typed()).toHaveLength(1);
    expect(rows(later.reports)).toEqual(["fill-only refused-before"]);
    // Nothing was typed after that login, so nothing is noted of it.
    expect(kept().typed).toEqual([]);
  });

  it("does not count as refused where the site shows what comes next at the same address", async () => {
    const { h, reports } = await start();
    show(h, sending());
    await load(h, "first-document");
    fake.state.awaited = { ok: false, reason: "timeout" };
    await load(h, "result-document");
    expect(typed()).toHaveLength(1);
    expect(rows(reports)).toEqual(["submitted by-itself"]);
    expect(states()).toEqual(["sent"]);
    // The field shows after all: the site asks again.
    fake.state.awaited = { ok: true };
    await load(h, "second-document");
    expect(typed()).toHaveLength(1);
    expect(states()).toEqual(["refused"]);
  });

  it.each([
    ["is gone before it was let type", undefined, "fill-only page-left"],
    [
      "took only a part of the value",
      { ok: false, mutation: "possible" as const, reason: "structural-mismatch" },
      "fill-only not-filled",
    ],
  ])("does not count as sent where it %s", async (_, reply, row) => {
    const { h, reports } = await start();
    show(h, sending());
    if (reply) fake.state.executeReply = reply;
    else
      fake.state.onExecute = async () => {
        throw new Error("The document is gone");
      };
    await load(h, "first-document");
    expect(asked).toEqual(["look"]);
    expect(rows(reports)).toEqual([row]);
    expect(kept().presses).toEqual([expect.objectContaining({ state: "unsent" })]);
    expect(kept().presses![0]).not.toHaveProperty("itself");
    // What may be in the page in part is not typed anew by itself.
    expect(kept().typed).toHaveLength(reply ? 1 : 0);
  });

  it.each([
    ["the same path", "/confirm", "shown-again"],
    ["another path", "/confirm/check", "shown-again other-path"],
  ])("gets no value that was pressed and refused before, on %s", async (_, path, row) => {
    const { h, reports } = await start();
    show(h, passwordOnly());
    await load(h, "first-document");
    expect(rows(reports)).toEqual(["submitted"]);
    const again = sending();
    show(h, { ...again, steps: again.steps.map((entry) => ({ ...entry, path })) });
    fake.state.pageUrl = `${origin}${path}`;
    fake.state.observedPath = path;
    await load(h, "second-document");
    expect(typed()).toHaveLength(1);
    expect(rows(reports)).toEqual(["submitted", row]);
    expect(new Set(states())).toEqual(new Set(["refused"]));
    expect(kept().typed).toEqual([]);
  });

  it("holds the value back also where a code is now asked for beside it", async () => {
    const { h, reports } = await start();
    show(h, sending());
    await load(h, "first-document");
    await load(h, "second-document");
    show(h, both());
    await load(h, "third-document");
    expect(typed().filter(([value]) => value?.startsWith("password"))).toHaveLength(1);
    expect(rows(reports).at(-1)).toBe("fill-only refused-before");
    expect(asked).toEqual(["look"]);
  });

  it("gets nothing more from a restarted worker, which knows both records", async () => {
    const { h } = await start();
    show(h, sending());
    await load(h, "first-document");
    const before = structuredClone(kept());
    const again = restarted();
    show(again.h, sending());
    await load(again.h, "second-document");
    expect(typed()).toHaveLength(1);
    expect(rows(again.reports)).toEqual(["shown-again"]);
    expect(kept().typed).toEqual(before.typed);
    expect(kept().presses).toMatchObject([
      { ...before.presses![0], at: expect.any(Number), state: "refused" },
    ]);
  });
});

it("presses a page whose field the recipe does not mark as sending it", async () => {
  const { h, reports } = await start();
  show(h, passwordOnly());
  await load(h, "first-document");
  expect(asked).toEqual(["look", "press"]);
  expect(rows(reports)).toEqual(["submitted"]);
  // Such a value is the press's to count, not the page's.
  expect(kept().typed).toEqual([]);
});
