// A Hidden custom field as the answer to a verification page's secret question (ADR 0061,
// amended 2026-12-25). Synthetic page and names.
import { describe, expect, it } from "vitest";
import { evaluationCorpus } from "./corpus/cases";
import { textModel, textResult } from "./testing/fake-models";
import { createRecipeGenerator } from "./generation";

const slots = [
  {
    id: "custom-1",
    kind: "hidden",
    description: "value of the user's vault field named in fieldName",
    fieldName: "はじめて飼ったペットの名前",
  },
];
const answerInput = {
  id: "answer",
  role: "text",
  label: "秘密のこたえ",
  target: { by: "id", value: "codeword" },
};
const button = {
  id: "verify",
  role: "button",
  label: "本人確認",
  target: { by: "id", value: "verify" },
};

/** The generator's answer to a page whose one input the model fills with the hidden slot. */
function generated(
  pageKind: string,
  input: Record<string, unknown> = {},
  request: Record<string, unknown> = {},
) {
  const result = {
    decision: "plan",
    pageKind,
    irreversible: "no",
    fields: [{ slot: "custom-1", candidate: "answer" }],
    action: { candidate: "verify", purpose: "submit" },
  };
  const model = textModel(async () => textResult(JSON.stringify({ result })));
  return createRecipeGenerator({
    model,
    limits: { timeoutMs: 1_000, maxInputBytes: 16_384 },
    maxOutputTokens: 512,
  })({
    observation: {
      ...evaluationCorpus[0]!.observation,
      candidates: [{ ...answerInput, ...input }, button],
    },
    slots,
    ...request,
  });
}
const refused = { status: "failed", detail: "incompatible-role" };

describe("a hidden field that answers a secret question", () => {
  it.each(["confirm", "unclear"])("goes into the answer input of a %s page", async (kind) => {
    expect(await generated(kind)).toMatchObject({
      status: "ok",
      value: {
        pageKind: kind,
        steps: [
          { kind: "fill", fields: [{ target: { by: "id", value: "codeword" } }] },
          { kind: "click" },
        ],
      },
    });
  });

  it("stays refused on a sign-in page", async () => {
    expect(await generated("sign-in")).toMatchObject(refused);
  });

  // A later page joins its recipe, whose ordinary logins never name the question.
  it.each(["confirm", "unclear"])("stays refused on a later page called %s", async (kind) => {
    expect(await generated(kind, {}, { startPage: false })).toMatchObject(refused);
  });

  it.each([
    ["another text input", { label: "ニックネーム", target: { by: "id", value: "nickname" } }],
    ["an input marked for a sign-in", { autocomplete: "username" }],
    ["an email input", { role: "email" }],
  ])("stays refused in %s", async (_name, input) => {
    expect(await generated("confirm", input)).toMatchObject(refused);
  });
});
