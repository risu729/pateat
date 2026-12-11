import { builtInLoginSlots, recipeHasRoute, type LoginObservation } from "@pateat/contracts";
import { describe, expect, it } from "vitest";
import { addHandler, appendPageSteps } from "./assemble";
import { createCompletionJudge } from "./completion";
import { validateGeneratedPage } from "./plan";
import { textModel, textResult } from "./testing/fake-models";

// The `sent` route's first step and the judge's `link` page (ADR 0092, delivery 8).
// Synthetic pages only.

type Candidate = LoginObservation["candidates"][number];
const element = (id: string, role: Candidate["role"], label: string, extra = {}): Candidate => ({
  id,
  role,
  target: { by: "id", value: id },
  label,
  ...extra,
});
const page = (path: string, candidates: Candidate[]): LoginObservation => ({
  version: 1,
  origin: "https://login.example",
  path,
  language: "en",
  complete: true,
  candidates,
});
const emailOnly = page("/signin", [
  element("email", "email", "Email"),
  element("continue", "button", "Continue with email"),
  element("google", "button", "Continue with Google"),
  element("passkey", "button", "Sign in with a passkey"),
]);
const slots = [builtInLoginSlots.username, builtInLoginSlots.password];
const username = [{ slot: "username", candidate: "email" }];
const action = { candidate: "continue", purpose: "advance" } as const;

function recipeOf(sendButton?: string, fields = username, observation = emailOnly) {
  const validated = validateGeneratedPage(observation, slots, {
    fields,
    action,
    ...(sendButton ? { sendButton } : {}),
  });
  if (!validated.ok) throw new Error(validated.reason);
  const assembled = appendPageSteps(undefined, {
    pageKind: "sign-in",
    id: "synthetic-sent",
    origin: observation.origin,
    steps: validated.plan.steps,
    ...(validated.plan.sendTarget ? { sent: validated.plan.sendTarget } : {}),
  });
  if (!assembled.ok) throw new Error(assembled.reason);
  return { plan: validated.plan, recipe: assembled.recipe };
}

describe("generation of the sent route's first step (ADR 0092, delivery 8)", () => {
  it("keeps the button that sends the mail, the email-only page's own action", () => {
    const { plan, recipe } = recipeOf("continue");
    expect(plan.sendTarget).toEqual({ by: "id", value: "continue" });
    expect(recipe.sent).toEqual({ path: "/signin", target: { by: "id", value: "continue" } });
    expect(recipeHasRoute(recipe, "sent")).toBe(true);
    expect(recipeHasRoute(recipe, "password")).toBe(true);
  });

  it.each([
    ["the username field", "email"],
    ["a passkey button", "passkey"],
    ["an unknown element", "missing"],
  ])("drops %s named as the send button", (_, sendButton) => {
    const { plan, recipe } = recipeOf(sendButton);
    expect(plan.sendTarget).toBeUndefined();
    expect(recipe.sent).toBeUndefined();
  });

  it("drops it on a page whose set types no username, or the password beside its action", () => {
    const account = page("/signin", [
      element("member", "text", "Member number"),
      element("password", "password", "Password"),
      element("continue", "button", "Continue"),
    ]);
    const both = [
      { slot: "username", candidate: "member" },
      { slot: "password", candidate: "password" },
    ];
    expect(recipeOf("continue", both, account).recipe.sent).toBeUndefined();
    const noUsername = [{ slot: "password", candidate: "password" }];
    expect(recipeOf("continue", noUsername, account).recipe.sent).toBeUndefined();
  });

  it("keeps another button beside a password form, as Email me a sign-in link", () => {
    const form = page("/signin", [
      element("email", "email", "Email"),
      element("password", "password", "Password"),
      element("login", "button", "Sign in"),
      element("magic", "button", "Email me a sign-in link"),
    ]);
    const validated = validateGeneratedPage(form, slots, {
      fields: [
        { slot: "username", candidate: "email" },
        { slot: "password", candidate: "password" },
      ],
      action: { candidate: "login", purpose: "submit" },
      sendButton: "magic",
    });
    expect(validated.ok && validated.plan.sendTarget).toEqual({ by: "id", value: "magic" });
  });
});

describe("a link page learned after the sent route's press (ADR 0092, delivery 8)", () => {
  const sentPage = page("/check-email", [element("resend", "button", "Resend")]);

  it("adds a link handler with no element, only to a recipe with the sent route", () => {
    const { recipe } = recipeOf("continue");
    const added = addHandler(recipe, sentPage, { kind: "link" });
    expect(added).toMatchObject({ ok: true });
    if (!added.ok) throw new Error(added.reason);
    expect(added.recipe.handlers).toEqual([{ kind: "link", path: "/check-email" }]);
    expect(addHandler(recipeOf().recipe, sentPage, { kind: "link" })).toEqual({
      ok: false,
      reason: "no-sent-route",
    });
  });
});

describe("the judge's link answer (ADR 0092, delivery 8)", () => {
  const judge = (result: unknown) =>
    createCompletionJudge({
      model: textModel(async () => textResult(JSON.stringify({ result }))),
      limits: { timeoutMs: 1_000, maxInputBytes: 16_384 },
      maxOutputTokens: 512,
    });
  const checkEmail = {
    ...page("/check-email", [element("resend", "button", "Resend")]),
    headings: ["Check your email"],
  };

  it("keeps link on a page that asks for nothing", async () => {
    expect(
      await judge({ decision: "challenge", link: true })({
        observation: checkEmail,
        loginPaths: ["/signin"],
      }),
    ).toMatchObject({ status: "ok", value: { decision: "challenge", link: true } });
  });

  it("drops link on a page with an input, and says why", async () => {
    const outcome = await judge({ decision: "challenge", link: true })({
      observation: {
        ...checkEmail,
        candidates: [...checkEmail.candidates, element("code", "text", "Code")],
      },
      loginPaths: ["/signin"],
    });
    expect(outcome).toMatchObject({
      status: "ok",
      value: { decision: "challenge", linkDropped: "input" },
    });
    expect(outcome.status === "ok" && "link" in outcome.value).toBe(false);
  });
});
