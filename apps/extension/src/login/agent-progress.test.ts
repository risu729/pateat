import { describe, expect, it } from "vitest";
import { signInDetailSchema } from "@pateat/contracts";
import { nextProgress, pageProgress, waitsForDetail, type TabProgress } from "./agent-progress";
import type { LoginReport } from "./runtime/report";

const page = { tabId: 1, origin: "https://login.example" };
const recipe = { recipeId: "synthetic", recipeRevision: 1, route: "password" as const };
const attempt = (changes: Partial<Extract<LoginReport, { type: "attempt" }>>): LoginReport => ({
  type: "attempt",
  ...page,
  ...recipe,
  state: "executing",
  stepIndex: 0,
  stepCount: 2,
  ...changes,
});
const refused = (reason: string, detail?: string, more: object = {}): LoginReport => ({
  type: "refused",
  ...page,
  reason,
  ...(detail ? { detail } : {}),
  ...more,
});
const generation = (
  outcome: Extract<LoginReport, { type: "generation" }>["outcome"],
  reason?: string,
  more: object = {},
): LoginReport => ({
  type: "generation",
  ...page,
  outcome,
  ...(reason ? { reason } : {}),
  ...more,
});
const handler = (changes: Partial<Extract<LoginReport, { type: "handler" }>>): LoginReport => ({
  type: "handler",
  ...page,
  recipeId: recipe.recipeId,
  recipeRevision: recipe.recipeRevision,
  handler: 0,
  kind: "detail",
  outcome: "detail-unlinked",
  steps: 2,
  ...changes,
});
const start: LoginReport = { type: "start", ...page, ...recipe };
const running: TabProgress = { state: "running" };
const asking: TabProgress = { state: "running", asking: true };
const failed = (reason: string): TabProgress => ({ state: "failed", reason });
const notStarted = (reason: string): TabProgress => ({ state: "not_started", reason });

describe("what the agent is told of a login", () => {
  it.each<[string, LoginReport, TabProgress | null | undefined]>([
    ["a start", start, running],
    ["a start that only fills", { ...start, fillMode: "sign-in-fill" }, null],
    ["a step", attempt({}), running],
    ["a step that is tried again", attempt({ state: "retryable", outcome: "timeout" }), running],
    ["a sign-in", attempt({ state: "authenticated" }), null],
    ["one that nothing proves", attempt({ state: "authenticated", unconfirmed: true }), null],
    [
      "an unsolved CAPTCHA",
      attempt({ state: "awaiting-result", cause: "captcha-shown" }),
      { state: "running", reason: "captcha-shown" },
    ],
    [
      "a second factor",
      attempt({ state: "watching", outcome: "challenge" }),
      { state: "running", reason: "challenge" },
    ],
    [
      "an end",
      attempt({ state: "blocked", outcome: "retry-limit", cause: "elements-timeout" }),
      failed("retry-limit:elements-timeout"),
    ],
    [
      "an end without a cause",
      attempt({ state: "blocked", outcome: "interrupted" }),
      failed("interrupted"),
    ],
    [
      "an end with a reason",
      attempt({ state: "blocked", outcome: "interrupted", reason: "password-empty" }),
      failed("interrupted:password-empty"),
    ],
    [
      "a failure that the page shows",
      attempt({ state: "awaiting-result", outcome: "unknown-submit", cause: "failure-shown" }),
      failed("failure-shown"),
    ],
    [
      "a result nobody knows",
      attempt({ state: "awaiting-result", outcome: "unknown-submit", settled: true }),
      null,
    ],
    ["a page of another origin", attempt({ state: "blocked", outcome: "left-origin" }), null],
    ["a switch of the account", attempt({ state: "blocked", outcome: "account-switched" }), null],
    ["an old end", attempt({ state: "blocked", outcome: "retry-limit", repeat: true }), undefined],
    [
      "the end of an identity provider's login",
      attempt({ ssoChild: true, state: "blocked", outcome: "timeout" }),
      undefined,
    ],
    [
      "an identity provider's CAPTCHA",
      attempt({ ssoChild: true, state: "awaiting-result", cause: "captcha-shown" }),
      { state: "running", reason: "captcha-shown" },
    ],
    [
      "an identity provider's sign-in",
      attempt({ ssoChild: true, state: "authenticated" }),
      running,
    ],
    [
      "an identity provider's sign-in whose tab closed",
      attempt({ state: "blocked", outcome: "cancelled", reason: "sso-tab-closed" }),
      undefined,
    ],
    ["a refused frame beside it", refused("no-route"), undefined],
    ["a page asked about beside it", generation("sent"), undefined],
  ])("reads %s", (_name, report, next) => {
    expect(nextProgress(running, report)).toEqual(next);
  });

  it("hears nothing of an identity provider's login that outlives the sign-in", () => {
    expect(nextProgress(undefined, attempt({ ssoChild: true }))).toBeUndefined();
    expect(nextProgress(failed("cancelled"), attempt({ ssoChild: true }))).toBeUndefined();
  });

  it("keeps a failure when the login's watch ends without a result", () => {
    const over = attempt({ state: "blocked", outcome: "unknown-submit" });
    expect(nextProgress(failed("failure-shown"), over)).toBeUndefined();
    expect(nextProgress(failed("failure-shown"), refused("origin-busy"))).toBeUndefined();
    expect(nextProgress(failed("failure-shown"), start)).toEqual(running);
  });

  it("reads the page that a login's result settled on", () => {
    const form = { formShown: true, errorPage: undefined };
    const other = { formShown: false, errorPage: undefined };
    expect(pageProgress(undefined, form)).toEqual(failed("sign-in-shown"));
    expect(pageProgress(undefined, { ...form, errorPage: 503 })).toEqual(failed("error-page:503"));
    expect(pageProgress(failed("sign-in-shown"), other)).toBeNull();
    expect(pageProgress(undefined, other)).toBeUndefined();
    expect(pageProgress(failed("failure-shown"), form)).toBeUndefined();
  });
});

describe("a detail that Pateat cannot fill from the vault", () => {
  const needs = (...details: string[]): TabProgress => ({
    state: "running",
    reason: ["detail-unlinked", details.join(".")].filter(Boolean).join(":"),
  });
  const phone = needs("phone-last-4");
  const challenge = attempt({ state: "watching", outcome: "challenge" });

  it("is named at once, whatever the login waited for before", () => {
    const report = handler({ details: ["phone-last-4"] });
    expect(nextProgress(running, report)).toEqual({
      state: "running",
      reason: "detail-unlinked:phone-last-4",
    });
    expect(nextProgress({ state: "running", reason: "challenge" }, report)).toEqual(phone);
    expect(waitsForDetail(phone)).toBe(true);
    expect(waitsForDetail({ state: "running", reason: "challenge" })).toBe(false);
  });

  it("names each detail of a page that takes one of several, once", () => {
    const details = ["birth-date", "phone-last-4", "birth-date"] as const;
    expect(nextProgress(running, handler({ details: [...details] }))).toEqual(
      needs("birth-date", "phone-last-4"),
    );
    expect(nextProgress(running, handler({}))).toEqual(needs());
  });

  it.each(["shown-again", "detail-unfit"] as const)(
    "is named again once its value was sent in vain (%s)",
    (outcome) => {
      const report = handler({ outcome, details: ["phone-number"] });
      expect(nextProgress(running, report)).toEqual(needs("phone-number"));
      // Another handler's page shown again names no detail.
      expect(nextProgress(running, handler({ outcome }))).toBeUndefined();
    },
  );

  it("fits the host's code for any three details", () => {
    const longest = signInDetailSchema.options
      .toSorted((left, right) => right.length - left.length)
      .slice(0, 3);
    expect(nextProgress(running, handler({ details: longest }))).toEqual(needs(...longest));
    for (const detail of signInDetailSchema.options)
      expect(nextProgress(running, handler({ details: [detail] }))).toEqual(needs(detail));
  });

  it("is kept over the challenge that the same page ends the login with", () => {
    expect(nextProgress(phone, challenge)).toBeUndefined();
    expect(
      nextProgress(phone, attempt({ ssoChild: true, state: "watching", outcome: "challenge" })),
    ).toBeUndefined();
  });

  it.each<[string, LoginReport, TabProgress | null]>([
    ["goes on", attempt({}), running],
    ["starts again", start, running],
    ["signed in", attempt({ state: "authenticated" }), null],
    [
      "waits at a CAPTCHA",
      attempt({ state: "awaiting-result", cause: "captcha-shown" }),
      { state: "running", reason: "captcha-shown" },
    ],
    [
      "shows a failure",
      attempt({ state: "awaiting-result", outcome: "unknown-submit", cause: "failure-shown" }),
      failed("failure-shown"),
    ],
    [
      "ended",
      attempt({ state: "blocked", outcome: "watch-abandoned" as never }),
      failed("watch-abandoned"),
    ],
  ])("is forgotten once the login %s", (_label, report, next) => {
    expect(nextProgress(phone, report)).toEqual(next);
  });

  it.each<[string, TabProgress | undefined, LoginReport]>([
    ["where no login runs for the agent", undefined, handler({ details: ["pin"] })],
    ["while only the model is asked", asking, handler({ details: ["pin"] })],
    ["after a failure", failed("failure-shown"), handler({ details: ["pin"] })],
    ["for a handler that was entered", running, handler({ outcome: "entered" })],
    ["for a detail shown again", running, handler({ outcome: "shown-again" })],
  ])("is not named %s", (_label, before, report) => {
    expect(nextProgress(before, report)).toBeUndefined();
  });
});

describe("a page after the login that asks only for the birth date", () => {
  const unlinked = notStarted("detail-unlinked:birth-date");
  const birthDate = (outcome: Extract<LoginReport, { type: "birth-date" }>["outcome"]) =>
    ({ type: "birth-date", ...page, outcome }) as const;

  it.each<[string, TabProgress | undefined, LoginReport, TabProgress | undefined]>([
    ["names the detail that no field gives", undefined, birthDate("unlinked"), unlinked],
    ["names it for a date that the site refused", undefined, birthDate("shown-again"), unlinked],
    ["says nothing of one that was submitted", undefined, birthDate("submitted"), undefined],
    ["says nothing of one that stopped", undefined, birthDate("stopped"), undefined],
    ["says nothing beside a login that runs", running, birthDate("unlinked"), undefined],
    [
      "keeps the detail when the page also has no recipe",
      unlinked,
      refused("not-started", "no-recipe-on-path"),
      undefined,
    ],
  ])("%s", (_label, before, report, next) => {
    expect(nextProgress(before, report)).toEqual(next);
  });
});

describe("what the agent is told of a page where no login runs", () => {
  it.each<[string, LoginReport, TabProgress | null | undefined]>([
    [
      "no item",
      refused("default-not-set", "no-uri-match"),
      notStarted("default-not-set:no-uri-match"),
    ],
    [
      "the same again",
      refused("item-missing", undefined, { repeat: true }),
      notStarted("item-missing"),
    ],
    [
      "a form that did not start",
      refused("not-started", "first-step-missing"),
      notStarted("first-step-missing"),
    ],
    ["a detail that is no code", refused("no-route", "Text of a page"), notStarted("no-route")],
    ["a reason that is no code", refused("Text of a page"), notStarted("unknown")],
    ["ordinary browsing", refused("recipe-not-found", undefined, { unrelated: true }), undefined],
    ["a page without the form", refused("form-not-ready"), undefined],
    ["a signed-in page", refused("not-started", "logged-in"), undefined],
    ["a page a passkey signs in", refused("passkey-signed-in"), undefined],
    [
      "an answer about a page left since",
      generation("abstained", "insufficient-evidence"),
      undefined,
    ],
    ["a page Pateat fills", refused("not-started", "confirm-filled"), undefined],
    ["a page the model is asked about", generation("sent"), asking],
    [
      "a page not sent for want of an item",
      generation("skipped", "no-vault-match", { detail: "no-item" }),
      notStarted("no-vault-match:no-item"),
    ],
    [
      "a page with only a passkey button that no item answers",
      generation("skipped", "no-vault-match", { detail: "no-passkey" }),
      undefined,
    ],
    [
      "a page whose recipe is not repaired, as the saved username is too long for its field",
      generation("skipped", "username-too-long", { page: "repair" }),
      notStarted("username-too-long"),
    ],
    ["a page not sent for another reason", generation("skipped", "after-sign-in"), undefined],
    [
      "a tab that closed",
      {
        type: "attempt-closed",
        ...page,
        ...recipe,
        state: "ready",
        stepIndex: 0,
        stepCount: 1,
        cause: "tab-closed",
      },
      null,
    ],
  ])("reads %s", (_name, report, next) => {
    expect(nextProgress(undefined, report)).toEqual(next);
  });

  it.each<[string, LoginReport, TabProgress | null | undefined]>([
    ["a recipe", generation("recipe"), null],
    ["no sign-in form", generation("abstained", "no-login-form"), null],
    [
      "a refused recipe of a registration page",
      generation("failed", "invalid-output", { registrationPage: true }),
      notStarted("registration-page"),
    ],
    [
      "no sign-in form on a registration page",
      generation("abstained", "no-login-form", { registrationPage: true }),
      notStarted("registration-page"),
    ],
    [
      "too little to go by",
      generation("abstained", "insufficient-evidence"),
      notStarted("generation-abstained:insufficient-evidence"),
    ],
    ["no answer", generation("failed", "timeout"), notStarted("generation-failed:timeout")],
    ["no link to a sign-in", generation("abstained", "ambiguous", { page: "entry" }), null],
    ["a refusal meanwhile", refused("origin-busy"), notStarted("origin-busy")],
    ["the path without a recipe", refused("not-started", "no-recipe-on-path"), undefined],
    [
      "the stale recipe it is asked to repair",
      refused("not-started", "first-step-missing"),
      undefined,
    ],
  ])("hears %s from the model", (_name, report, next) => {
    expect(nextProgress(asking, report)).toEqual(next);
  });

  it("hears how a registration page's fill ended, and keeps it", () => {
    for (const detail of ["registration-filled", "registration-fill-stopped"]) {
      const told = notStarted(detail);
      expect(nextProgress(undefined, refused("not-started", detail))).toEqual(told);
      expect(nextProgress(notStarted("registration-page"), refused("not-started", detail))).toEqual(
        told,
      );
      expect(nextProgress(told, refused("not-started", "no-recipe-on-path"))).toBeUndefined();
    }
  });

  it("hears why no code went into a page that resets a password, after a failed login too", () => {
    const stopped = refused("not-started", "confirm-fill-stopped", {
      accountSource: "reset",
      stoppedAt: "no-code",
    });
    const filled = refused("not-started", "confirm-filled", { accountSource: "reset" });
    for (const before of [undefined, failed("unknown-submit"), notStarted("no-recipe-on-path")]) {
      expect(nextProgress(before, stopped)).toEqual(notStarted("reset-code-stopped:no-code"));
      expect(nextProgress(before, filled)).toBeNull();
    }
  });

  it("keeps that the saved username is too long over the recipe not starting", () => {
    const report = refused("not-started", "first-step-missing");
    expect(nextProgress(notStarted("username-too-long"), report)).toBeUndefined();
    expect(
      nextProgress(
        notStarted("first-step-missing"),
        generation("skipped", "username-too-long", { page: "repair" }),
      ),
    ).toEqual(notStarted("username-too-long"));
  });

  it("says why a page without a recipe on its path was not sent, in the words of the log", () => {
    const report = {
      ...refused("not-started", "no-recipe-on-path"),
      unsent: "no-vault-match:no-item",
    } as LoginReport;
    expect(nextProgress(notStarted("no-vault-match:no-item"), report)).toEqual(
      notStarted("no-recipe-on-path:no-vault-match:no-item"),
    );
  });

  it("keeps why the model gave no recipe over the path having none", () => {
    const report = refused("not-started", "no-recipe-on-path");
    expect(nextProgress(notStarted("generation-sent"), report)).toBeUndefined();
    expect(nextProgress(notStarted("registration-page"), report)).toBeUndefined();
    expect(nextProgress(notStarted("vault-unavailable"), report)).toEqual(
      notStarted("no-recipe-on-path"),
    );
  });
});
