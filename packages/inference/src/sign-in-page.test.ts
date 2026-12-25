import {
  builtInLoginSlots,
  type LoginObservation,
  type ObservedCandidate,
  type SemanticSlot,
} from "@pateat/contracts";
import { toJsonSchema } from "@valibot/to-json-schema";
import { describe, expect, it } from "vitest";
import { buildFieldQuestions, createFieldMappingDecider } from "./decision";
import {
  asksSignInPage,
  createRecipeGenerator,
  generatedPlanSchema,
  generationInstructions,
  generationPromptVersion,
  signInPageGenerationInstructions,
  signInPageGenerationPromptVersion,
} from "./generation";
import { promptVersion } from "./outcome";
import { validateGeneratedPage, validatePagePlan } from "./plan";
import {
  decisionModel,
  decisionState,
  distribution,
  generationRequest,
  textModel,
  textResult,
} from "./testing/fake-models";

// The page after the account's username whose only field is marked `new-password`, as Lenovo
// ID's (#2334, ADR 0018 amendment of 2026-12-25). Synthetic pages only.

const element = (
  id: string,
  role: ObservedCandidate["role"],
  extra: Partial<ObservedCandidate> = {},
): ObservedCandidate => ({ id, role, target: { by: "id", value: id }, ...extra });
/** What the extension read on the page, by which the steps are known again. */
const words = {
  title: "ログイン | Example Japan",
  heading: "パスワードを入力",
  field: "パスワード",
  button: "ログイン",
};
const field = (extra: Partial<ObservedCandidate> = {}) =>
  element("c2", "password", {
    label: "パスワード",
    autocomplete: "new-password",
    signInPage: words,
    ...extra,
  });
const submit = (label: string, extra: Partial<ObservedCandidate> = {}) =>
  element("c6", "button", { label, ...extra });
const page = (
  candidates: ObservedCandidate[],
  extra: Partial<LoginObservation> = {},
): LoginObservation => ({
  version: 1,
  origin: "https://shop.example.test",
  path: "/jp/ja/account/login",
  language: "ja",
  title: "ログイン | Example Japan",
  complete: true,
  candidates,
  ...extra,
});
/** The description the extension makes of such a page, its header and footer included. */
const lenovo = page(
  [
    element("c1", "button", { label: "新規登録" }),
    field(),
    element("c3", "button", { label: "パスワードを表示" }),
    element("c4", "checkbox", { label: "ログイン状態を保持する" }),
    element("c5", "checkbox"),
    submit("ログイン"),
    element("c7", "button", { label: "登録" }),
  ],
  { headings: ["会員登録", "メールマガジンに登録"] },
);
/**
 * The description of the real page (2026-12-25), whose site search, newsletter field and
 * country picker are text fields of its header and footer.
 */
const real = page(
  [
    element("c1", "text", {
      target: { by: "id", value: "commonHeaderSearch" },
      label: "すべて",
      placeholder: "キーワード検索",
      autocomplete: "off",
      group: "f1",
    }),
    field(),
    submit("ログイン"),
    element("c7", "button", { label: "認証コードでログインする" }),
    element("c8", "text", {
      target: { by: "id", value: "common-footer-email" },
      label: "メール",
      autocomplete: "email",
      group: "f2",
    }),
    element("c9", "text", {
      target: { by: "label", value: "国・地域を選択" },
      label: "国・地域を選択",
      placeholder: "国・地域を選択してください",
    }),
  ],
  { headings: ["ログイン", "国・地域を選択", "ショッピング"] },
);
const english = (button: string, extra: Partial<LoginObservation> = {}) =>
  page([field({ label: "Password", group: "f1" }), submit(button, { group: "f1" })], {
    language: "en",
    title: "Example",
    ...extra,
  });
const slots: SemanticSlot[] = [builtInLoginSlots.username, builtInLoginSlots.password];
const draft = {
  fields: [{ slot: "password", candidate: "c2" }],
  action: { candidate: "c6", purpose: "submit" as const },
};
const marked = [
  { kind: "fill", signInPage: words, fields: [{ slot: "password" }] },
  { kind: "click", signInPage: words, purpose: "submit" },
];
const check = (observation: LoginObservation, afterUsername = true, plan = draft) =>
  validateGeneratedPage(observation, slots, plan, false, undefined, false, afterUsername);

describe("the page rule after the account's username", () => {
  it("plans the password alone with both steps marked, whatever the site's header offers", () => {
    for (const observation of [lenovo, real, english("Log in"), english("Sign in")])
      expect(check(observation)).toMatchObject({ ok: true, plan: { steps: marked } });
  });

  it("refuses the same page that no page with the username came before", () => {
    // There the site's other fields may stand for an identifier, which the plan then lacks.
    expect(check(real, false)).toEqual({ ok: false, reason: "lone-new-password" });
    for (const observation of [lenovo, english("Log in")]) {
      expect(check(observation, false)).toEqual({ ok: false, reason: "incompatible-role" });
      expect(validatePagePlan(observation, slots, draft)).toEqual({
        ok: false,
        reason: "incompatible-role",
      });
    }
  });

  it("leaves the steps of an ordinary password page as they were", () => {
    const plain = page([
      field({ autocomplete: "current-password", signInPage: undefined }),
      submit("ログイン"),
    ]);
    const result = check(plain);
    expect(result).toMatchObject({ ok: true });
    expect(JSON.stringify(result)).not.toContain("signInPage");
    expect(result).toEqual(check(plain, false));
  });

  it.each<[string, LoginObservation]>([
    ["a button that creates an account", english("Create account")],
    ["one that sets the password", english("Save")],
    ["one that only goes on", english("Continue")],
    ["one that goes on in Japanese", english("次へ")],
    ["one that registers and signs in", english("登録してログイン")],
    ["one that does so in English", english("Sign up and log in")],
    ["one in another language", english("Se connecter")],
    ["a title that creates an account", english("Log in", { title: "Create account" })],
    [
      "a field that sets a password",
      page([field({ label: "Choose a password" }), submit("Log in")], { title: "Example" }),
    ],
    [
      "a field whose description does",
      page([field({ description: "At least 8 characters" }), submit("Log in")]),
    ],
    [
      "a form that also registers",
      page([
        field({ group: "f1" }),
        submit("Log in", { group: "f1" }),
        element("c7", "button", { label: "Sign up", group: "f1" }),
      ]),
    ],
    [
      "a heading over the field that creates an account",
      page([field({ signInPage: { ...words, heading: "会員登録" } }), submit("ログイン")]),
    ],
    [
      "a page the extension did not read as a sign-in page",
      page([field({ signInPage: undefined }), submit("ログイン")]),
    ],
    [
      "a button of another form",
      page([field({ group: "f1" }), submit("ログイン", { group: "f2" })]),
    ],
  ])("refuses %s", (_name, observation) => {
    expect(check(observation)).toMatchObject({ ok: false });
  });

  it.each<[string, ObservedCandidate]>([
    ["a confirmation field", element("c8", "password", { autocomplete: "new-password" })],
    [
      "a current password",
      element("c8", "password", { autocomplete: "current-password", signInPage: undefined }),
    ],
    ["a code field", element("c8", "text", { autocomplete: "one-time-code" })],
    ["a short numeric field", element("c8", "tel", { maxLength: 6 })],
  ])("refuses a page that also shows %s", (_name, other) => {
    const observation = { ...lenovo, candidates: [...lenovo.candidates, other] };
    expect(check(observation).ok).toBe(false);
    expect(asksSignInPage(observation, true)).toBe(false);
  });

  it.each<[string, ObservedCandidate]>([
    ["a name", element("c8", "text", { autocomplete: "name" })],
    ["a telephone number", element("c8", "tel", { autocomplete: "tel" })],
    ["an email address", element("c8", "email")],
    ["a choice", element("c8", "select")],
  ])("leaves %s to the extension's reading, but in the password's own form", (_name, other) => {
    const inForm = (group: string): LoginObservation =>
      page([field({ group: "f1" }), submit("ログイン", { group: "f1" }), { ...other, group }]);
    expect(check(inForm("f2"))).toMatchObject({ ok: true, plan: { steps: marked } });
    expect(check(inForm("f1")).ok).toBe(false);
    // Without the extension's mark no field takes the password.
    const { candidates } = inForm("f2");
    expect(
      check(page(candidates.map(({ signInPage: _words, ...candidate }) => candidate))).ok,
    ).toBe(false);
  });
});

const limits = { timeoutMs: 1_000, maxInputBytes: 16_384 };
const answer = (pageKind: string) =>
  JSON.stringify({
    result: { decision: "plan", pageKind, irreversible: "no", ...draft },
  });
function generator(text: string) {
  const model = textModel(async () => textResult(text));
  return { model, generate: createRecipeGenerator({ model, limits, maxOutputTokens: 512 }) };
}
const systemOf = (model: ReturnType<typeof textModel>) =>
  model.doGenerateCalls[0]!.prompt.flatMap((part) =>
    part.role === "system" ? [part.content] : [],
  );
const request = { observation: lenovo, slots, startPage: false, passwordFilled: false };

describe("asking a model about such a page", () => {
  it.each([
    ["alone", lenovo],
    ["among the site's own fields", real],
  ])("tells it which page came before, and takes its answer: %s", async (_name, observation) => {
    expect(asksSignInPage(observation, true)).toBe(true);
    const { model, generate } = generator(answer("sign-in"));
    expect(await generate({ ...request, observation, afterUsername: true })).toMatchObject({
      status: "ok",
      value: { pageKind: "sign-in", steps: marked },
    });
    expect(systemOf(model)).toEqual([signInPageGenerationInstructions]);
    expect(generationRequest(model.doGenerateCalls[0]!)).toMatchObject({ afterUsername: true });
    expect(JSON.stringify(generationRequest(model.doGenerateCalls[0]!))).not.toContain(
      "signInPage",
    );
  });

  it.each(["confirm", "unclear"])("refuses the plan of a page it calls %s", async (pageKind) => {
    const { generate } = generator(answer(pageKind));
    expect(await generate({ ...request, afterUsername: true })).toMatchObject({
      status: "failed",
      error: "invalid-output",
    });
  });

  it("sends every other page as before", async () => {
    const plain = page([
      field({ autocomplete: "current-password", signInPage: undefined }),
      submit("ログイン"),
    ]);
    for (const [observation, afterUsername] of [
      [lenovo, false],
      [plain, true],
    ] as const) {
      const { model, generate } = generator(answer("sign-in"));
      // oxlint-disable-next-line no-await-in-loop -- Each page is asked about on its own.
      await generate({ ...request, observation, afterUsername });
      expect(systemOf(model)).toEqual([generationInstructions]);
      expect(generationRequest(model.doGenerateCalls[0]!)).not.toHaveProperty("afterUsername");
    }
  });

  it("has a prompt version of its own and no language's words", async () => {
    expect(await signInPageGenerationPromptVersion()).toBe(
      await promptVersion(
        signInPageGenerationInstructions,
        JSON.stringify(toJsonSchema(generatedPlanSchema)),
      ),
    );
    expect(await signInPageGenerationPromptVersion()).not.toBe(await generationPromptVersion());
    expect(signInPageGenerationInstructions).not.toMatch(/\P{ASCII}/u);
  });

  const choices: Record<string, string> = {
    "el:c2": "s:password",
    "slot:password": "c:c2",
    action: "c:c6",
  };
  const decider = (signin: number) => {
    const model = decisionModel(async ({ questions }) => ({
      answers: Object.fromEntries(
        Object.entries(questions).map(([id, question]) => {
          if (question.type !== "choice")
            return [id, { type: "boolean" as const, probability: id === "signin" ? signin : 0.05 }];
          const choice = choices[id] ?? "none";
          return [
            id,
            {
              type: "choice" as const,
              choice,
              probabilities: distribution(Object.keys(question.criteria), choice),
            },
          ];
        }),
      ),
      usage: { inputTokens: 200 },
      warnings: [],
    }));
    return { model, decide: createFieldMappingDecider({ model, limits, minProbability: 0.7 }) };
  };

  it("asks the finite choice too, and lets it answer only a page it says signs in", async () => {
    const sure = decider(0.95);
    expect(await sure.decide({ ...request, afterUsername: true })).toMatchObject({
      status: "ok",
      value: { pageKind: "sign-in", steps: marked },
    });
    expect(decisionState(sure.model.calls[0]!).page).toHaveProperty("follows");
    expect(await decider(0.3).decide({ ...request, afterUsername: true })).toMatchObject({
      status: "abstained",
      reason: "no-login-form",
    });
    // Without the page before it, nothing on the page takes the password.
    const other = decider(0.95);
    expect(await other.decide(request)).toMatchObject({ status: "abstained" });
    expect(other.model.calls).toEqual([]);
    expect(buildFieldQuestions(lenovo, slots)).toBeUndefined();
  });
});
