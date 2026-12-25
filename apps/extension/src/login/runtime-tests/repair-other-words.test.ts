import { describe, expect, it, vi } from "vitest";
import type { LoginRecipe, LoginStep } from "@pateat/contracts";
import type { LoginGeneration } from "../runtime/deps";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { missingStepFixture } = await import("./repair-missing-step-fixture");
const { target, layoutOf, page, id, idSteps, status, executed, start, repairs } =
  missingStepFixture(fake);

// A sign-in page whose only field is marked `new-password` is stored with the words it was
// learned with, and later logins need the same ones (ADR 0018 amendment of 2026-12-25).

/** The path of the page that took the username, on which the password page may show in place. */
const samePath = "/signin/id";
const learned = { title: "Sign in", heading: "Password", field: "Password", button: "Log in" };
const changed = { ...learned, heading: "Enter your password" };
const passwordSteps = (words: typeof learned, path: string): LoginStep[] => [
  {
    kind: "fill",
    path,
    fields: [{ slot: "password", target: target("password") }],
    effect: "prepare",
    signInPage: words,
  },
  { kind: "click", path, target: target("login"), purpose: "submit", signInPage: words },
];
const layout = (key: string, revision: number, words: typeof learned, path = samePath) =>
  layoutOf(key, revision, [...idSteps("Continue"), ...passwordSteps(words, path)]);
const passwordPage = (words: typeof learned, path = samePath) =>
  page(path, [
    {
      id: "c1",
      role: "password",
      target: target("password"),
      label: "Password",
      autocomplete: "new-password",
      signInPage: words,
    },
    { id: "c2", role: "button", target: target("login"), label: "Log in" },
  ]);
const stepOf = (message: Record<string, unknown>) =>
  (message["operation"] as { step: LoginStep }).step;
const wordsOf = (step: LoginStep) => ("signInPage" in step ? step.signInPage : undefined);

/** The site: "Continue" shows the password page, in place or at `path`, whose button signs in. */
function site(shown: typeof learned, path = samePath) {
  fake.state.onExecute = async (message) => {
    const step = stepOf(message);
    if (step.kind !== "click") return;
    const next = step.purpose === "advance";
    fake.state.observedPath = next ? path : "/home";
    fake.state.pageUrl = `https://login.example${fake.state.observedPath}`;
    fake.state.present = new Set(next ? ["password", "login"] : ["authenticated"]);
    fake.state.signIn = next ? { newPassword: true } : false;
    fake.state.extracted = next ? passwordPage(shown, path) : {};
  };
}
/** The document's wait for a marked step ends with `miss` unless the page says its words. */
function reads(shown: typeof learned | undefined, miss = "other-words") {
  const reply = fake.state.awaitReply!;
  fake.state.awaitReply = (readiness) => {
    const { signInPage } = readiness as { signInPage?: unknown };
    return signInPage !== undefined && JSON.stringify(signInPage) !== JSON.stringify(shown)
      ? { ok: false, reason: "timeout", miss }
      : reply(readiness);
  };
}
const answering =
  (layouts: LoginRecipe[], words: typeof learned, path = samePath): LoginGeneration["generate"] =>
  async () => {
    const next = layout("2000", 4, words, path);
    layouts.splice(0, layouts.length, { ...layouts[0]!, revision: 4 }, next);
    return { outcome: "recipe", recipe: next };
  };
const settled = () =>
  vi.waitFor(() => expect(status()).toMatchObject([{ state: "blocked" }]), { timeout: 10_000 });

describe("a sign-in page that says other words than it was learned with (#2334)", () => {
  it.each([
    ["in place on the username's own path", samePath],
    ["on a path of its own", "/signin/pwd"],
  ])(
    "is learned again before the password is typed, and the login goes on: %s",
    async (_, path) => {
      site(changed, path);
      const layouts = [layout("1000", 3, learned, path)];
      const { h, reports, generation } = start(layouts, answering(layouts, changed, path));
      reads(changed);
      if (path !== samePath) {
        // Its page is a document of its own there.
        const act = fake.state.onExecute!;
        fake.state.onExecute = async (message, tabId) => {
          await act(message, tabId);
          if (fake.state.observedPath !== path || stepOf(message).kind !== "click") return;
          fake.state.gone.add("synthetic-document");
          setTimeout(() => void h.hello({ documentId: "password-page" }, false), 0);
        };
      }
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
        timeout: 10_000,
      });
      expect(executed()).toEqual(["fill:email", "click:Continue", "fill:password", "click:login"]);
      expect(generation.generate).toHaveBeenCalledOnce();
      expect(generation.generate.mock.calls[0]![0]).toMatchObject({
        observation: passwordPage(changed, path).login.observation,
        repair: { recipeId: id, revision: 3, layout: "1000", step: 2 },
      });
      expect(repairs(reports)).toEqual(["due:"]);
      // Only the steps with the page's present words ran.
      const marks = fake.state.messages
        .filter((entry) => entry.type === "login.execute")
        .map((entry) => wordsOf(stepOf(entry as never)))
        .filter((words) => words !== undefined);
      expect(marks).toEqual([changed, changed]);
    },
    20_000,
  );

  it("takes no password when the model refuses the page", async () => {
    site(changed);
    const { h, reports, generation } = start([layout("1000", 3, learned)]);
    reads(changed);
    expect(await h.hello()).toEqual({ ok: true });
    await settled();
    expect(executed()).toEqual(["fill:email", "click:Continue"]);
    expect(generation.generate).toHaveBeenCalledOnce();
    expect(reports).toContainEqual(
      expect.objectContaining({ type: "attempt", reason: "other-words" }),
    );
  }, 20_000);

  it("takes no password when the answer's words are not the page's either", async () => {
    site(changed);
    const layouts = [layout("1000", 3, learned)];
    const { h } = start(layouts, answering(layouts, { ...learned, title: "Example" }));
    reads(changed);
    expect(await h.hello()).toEqual({ ok: true });
    await settled();
    expect(executed()).toEqual(["fill:email", "click:Continue"]);
  }, 20_000);

  it("sends nothing for a page that no longer reads as a sign-in page", async () => {
    site(changed);
    const { h, reports, generation } = start([layout("1000", 3, learned)]);
    reads(undefined, "not-sign-in");
    expect(await h.hello()).toEqual({ ok: true });
    await settled();
    expect(executed()).toEqual(["fill:email", "click:Continue"]);
    expect(generation.generate).not.toHaveBeenCalled();
    expect(repairs(reports)).toEqual([]);
  }, 20_000);

  it("sends nothing once the password was typed", async () => {
    site(learned);
    const { h, reports, generation } = start([layout("1000", 3, learned)]);
    const act = fake.state.onExecute!;
    fake.state.onExecute = async (message, tabId) => {
      await act(message, tabId);
      if (stepOf(message).kind === "fill" && wordsOf(stepOf(message))) reads(changed);
    };
    expect(await h.hello()).toEqual({ ok: true });
    await settled();
    expect(executed()).toEqual(["fill:email", "click:Continue", "fill:password"]);
    expect(generation.generate).not.toHaveBeenCalled();
    expect(repairs(reports)).toEqual([]);
  }, 20_000);
});
