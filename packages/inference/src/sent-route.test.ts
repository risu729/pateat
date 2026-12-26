import {
  builtInLoginSlots,
  recipeHasRoute,
  sentButtonLeadsOn,
  type LoginObservation,
} from "@pateat/contracts";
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

describe("an identifier-first Continue named as the send button (ADR 0092, delivery 8)", () => {
  const passwordPage = (path: string) => ({
    pageKind: "sign-in" as const,
    id: "synthetic-sent",
    origin: emailOnly.origin,
    steps: [
      {
        kind: "fill" as const,
        path,
        fields: [{ slot: "password", target: { by: "id" as const, value: "password" } }],
        effect: "prepare" as const,
      },
      {
        kind: "click" as const,
        path,
        target: { by: "id" as const, value: "login" },
        purpose: "submit" as const,
      },
    ],
  });

  it("drops the sent route and its link pages once Continue leads to a password page", () => {
    const { recipe } = recipeOf("continue");
    const linked = addHandler(recipe, page("/check-email", []), { kind: "link" });
    if (!linked.ok) throw new Error(linked.reason);
    for (const base of [recipe, linked.recipe]) {
      const continued = appendPageSteps(base, passwordPage("/password"));
      if (!continued.ok) throw new Error(continued.reason);
      expect(continued.recipe.sent).toBeUndefined();
      expect(continued.recipe.handlers).toBeUndefined();
      expect(recipeHasRoute(continued.recipe, "sent")).toBe(false);
      expect(recipeHasRoute(continued.recipe, "password")).toBe(true);
    }
  });

  it("never offers it on a recipe whose Continue is followed by another step", () => {
    const { recipe } = recipeOf("continue");
    const continued = { ...recipe, steps: [...recipe.steps, ...passwordPage("/signin").steps] };
    expect(recipe.sent).toBeDefined();
    expect(recipeHasRoute(continued, "sent")).toBe(false);
    expect(sentButtonLeadsOn(continued)).toBe(true);
    // The email-only page, whose Continue ends the route, still offers it.
    expect(sentButtonLeadsOn(recipe)).toBe(false);
    expect(recipeHasRoute(recipe, "sent")).toBe(true);
  });

  it("keeps a separate send button beside an identifier-first Continue", () => {
    const form = page("/signin", [
      element("email", "email", "Email"),
      element("continue", "button", "Continue"),
      element("magic", "button", "Email me a sign-in link"),
    ]);
    const { recipe } = recipeOf("magic", username, form);
    const continued = appendPageSteps(recipe, passwordPage("/password"));
    if (!continued.ok) throw new Error(continued.reason);
    expect(continued.recipe.sent).toEqual({
      path: "/signin",
      target: { by: "id", value: "magic" },
    });
    expect(recipeHasRoute(continued.recipe, "sent")).toBe(true);
  });
});

describe("a link page learned after the sent route's press (ADR 0092, delivery 8)", () => {
  const sentPage = page("/check-email", [element("resend", "button", "Resend")]);

  it("adds a link handler with no element, only to a recipe with a button that sends one", () => {
    const { recipe } = recipeOf("continue");
    const added = addHandler(recipe, sentPage, { kind: "link" });
    expect(added).toMatchObject({ ok: true });
    if (!added.ok) throw new Error(added.reason);
    expect(added.recipe.handlers).toEqual([{ kind: "link", path: "/check-email" }]);
    // A button that signs in is not known to send a link.
    const { recipe: other } = recipeOf();
    const [fill, click] = other.steps;
    const signsIn = { ...other, steps: [fill!, { ...click!, purpose: "submit" }] } as typeof other;
    expect(addHandler(signsIn, sentPage, { kind: "link" })).toEqual({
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

  // platform.claude.com (#2049): seconds after "To continue, click the link sent to …" the
  // page also shows an input for a code the opened link may show instead of signing in.
  describe("beside a code input (amendment of 2026-12-24)", () => {
    const code = element("code", "text", "Verification code", { group: "form-1" });
    const verify = element("verify", "button", "Verify email address", { group: "form-1" });
    const words = [
      "If the link shows a verification code instead of signing you in, enter it here.",
    ];
    const openLink = {
      ...page("/login", [code, verify]),
      headings: ["To continue, click the link sent to your email"],
    };
    // A plain text input is no code field by its marks, so its words come near the button.
    const answer = (
      candidates: Candidate[],
      result: Record<string, unknown>,
      near: "nearButtons" | "nearCode" = "nearButtons",
    ) =>
      judge({ decision: "challenge", link: true, ...result })({
        observation: { ...openLink, candidates, [near]: words },
        loginPaths: ["/login"],
      });
    const opened = { field: "code", submit: "verify", source: "opened-link" };

    it("keeps link, and never the code, when the opened link shows it", async () => {
      expect(await answer([code, verify], { code: opened })).toEqual(
        expect.objectContaining({
          status: "ok",
          value: { decision: "challenge", totpDropped: "source-opened-link", link: true },
        }),
      );
    });

    // The judge's answer for claude.ai (#2486): link alone, on a page with a code input.
    it("keeps link when the answer leaves the page's only code input out", async () => {
      const marked = element("code", "text", "Enter verification code", {
        autocomplete: "one-time-code",
        inputMode: "numeric",
        group: "form-1",
      });
      const said = async (nearCode: string[], candidates = [marked, verify]) =>
        judge({ decision: "challenge", link: true })({
          observation: { ...openLink, candidates, nearCode },
          loginPaths: ["/login"],
        });
      expect(await said(["To continue, click the link sent to", ...words])).toEqual(
        expect.objectContaining({ status: "ok", value: { decision: "challenge", link: true } }),
      );
      // Its label alone names the code's input too, and a second input drops the link.
      const labelled = element("code", "text", "Verification code", {
        maxLength: 6,
        inputMode: "numeric",
        group: "form-1",
      });
      expect(await said(words, [labelled, verify])).toMatchObject({ value: { link: true } });
      expect(await said(words, [marked, element("email", "email", "Email"), verify])).toMatchObject(
        { value: { linkDropped: "input" } },
      );
      for (const sent of [
        "We sent a verification code to your email.",
        "Enter the code we emailed you, or open the link.",
        "リンクを開くか、送信した確認コードを入力してください。確認コードを送信しました",
        // No text speaks of the link's code, so the code may be a mailed one.
        "Enter the 6-digit code from your email",
        "Verification code sent",
        "To continue, click the link sent to",
      ])
        // oxlint-disable-next-line no-await-in-loop -- Each answer is judged on its own.
        expect(await said([sent])).toMatchObject({
          status: "ok",
          value: { decision: "challenge", linkDropped: "input" },
        });
    });

    it("keeps link beside such a code split into one input per digit, whichever is named", async () => {
      const boxes = [1, 2, 3, 4, 5, 6].map((digit) =>
        element(`box-${digit}`, "text", `Digit ${digit}`, {
          maxLength: 1,
          inputMode: "numeric",
          group: "form-1",
        }),
      );
      for (const field of ["box-1", "box-4"])
        expect(
          // oxlint-disable-next-line no-await-in-loop -- Each answer is judged on its own.
          await answer([...boxes, verify], { code: { ...opened, field } }, "nearCode"),
        ).toMatchObject({ status: "ok", value: { link: true } });
    });

    it.each(["email", "sms"])(
      "keeps a code the page says was sent by %s, beside a link, and drops link",
      async (source) => {
        expect(await answer([code, verify], { code: { ...opened, source } })).toEqual(
          expect.objectContaining({
            status: "ok",
            value: {
              decision: "challenge",
              sentCode: {
                field: { by: "id", value: "code" },
                target: { by: "id", value: "verify" },
                channel: source,
              },
              linkDropped: "code",
            },
          }),
        );
      },
    );

    it.each(["unknown", "authenticator-app", "other"])(
      "drops link beside a code whose source is %s",
      async (source) => {
        const outcome = await answer([code, verify], { code: { ...opened, source } });
        expect(outcome).toMatchObject({ status: "ok", value: { linkDropped: "code" } });
        expect(outcome.status === "ok" && "link" in outcome.value).toBe(false);
      },
    );

    it.each<[string, Candidate[], Record<string, unknown>]>([
      [
        "the page's plain input is not named",
        [element("code", "text", "Code", { group: "form-1" }), verify],
        {},
      ],
      [
        "the named input takes no code",
        [element("email", "email", "Email"), verify],
        { code: { ...opened, field: "email" } },
      ],
      [
        "the named element is not on the page",
        [code, verify],
        { code: { ...opened, field: "missing" } },
      ],
      [
        "another input shows beside the code's",
        [element("email", "email", "Email"), code, verify],
        { code: opened },
      ],
    ])("drops link when %s", async (_, candidates, result) => {
      const outcome = await answer(candidates, result);
      expect(outcome).toMatchObject({ status: "ok", value: { linkDropped: "input" } });
      expect(outcome.status === "ok" && "link" in outcome.value).toBe(false);
    });
  });
});

describe("a page after a Continue known only to go on (ADR 0092, 2026-12-25)", () => {
  it("shows that the Continue sends the link once it says that one was sent", () => {
    const { recipe } = recipeOf();
    expect(recipe.sent).toBeUndefined();
    const linked = addHandler(recipe, page("/check-email", []), { kind: "link" });
    if (!linked.ok) throw new Error(linked.reason);
    expect(linked.recipe).toMatchObject({
      sent: { path: "/signin", target: { by: "id", value: "continue" } },
      handlers: [{ kind: "link", path: "/check-email" }],
    });
  });
});
