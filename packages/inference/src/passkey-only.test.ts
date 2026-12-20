import {
  loginRecipeSchema,
  passwordVariants,
  recipeGenerationRequestSchema,
  type LoginObservation,
} from "@pateat/contracts";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { appendPageSteps } from "./assemble";
import {
  createRecipeGenerator,
  generationInstructions,
  generationPromptVersion,
  passkeyOnlyGenerationInstructions,
  passkeyOnlyGenerationPromptVersion,
} from "./generation";
import { validateGeneratedPage } from "./plan";
import { textModel, textResult } from "./testing/fake-models";

const target = { by: "id", value: "passkey-login" } as const;
const button = { id: "passkey", role: "button", label: "Sign in with a passkey", target } as const;
const observation: LoginObservation = {
  version: 1,
  origin: "https://bank.example",
  path: "/login",
  language: "en",
  complete: true,
  candidates: [button],
};
const draft = {
  fields: [],
  action: { candidate: "passkey", purpose: "submit" as const },
  passkeyButton: "passkey",
};
const request = { version: 1, observation, slots: [], passkeyOnly: true, signedIn: false };

describe("passkey-only generation boundaries", () => {
  it("requires an explicit request marker and forbids base recipes, branches and fill slots", () => {
    expect(v.is(recipeGenerationRequestSchema, request)).toBe(true);
    for (const invalid of [
      { ...request, passkeyOnly: undefined },
      { ...request, base: { recipeId: "existing", revision: 1 } },
      { ...request, branch: "account" },
      { ...request, slots: [{ id: "password", kind: "password", description: "Password" }] },
    ])
      expect(v.is(recipeGenerationRequestSchema, invalid), JSON.stringify(invalid)).toBe(false);
  });

  it("validates the named button and assembles a recipe with no password fallback", () => {
    const validated = validateGeneratedPage(observation, [], draft);
    expect(validated.ok).toBe(true);
    if (!validated.ok) throw new Error(validated.reason);
    expect(validated.plan).toMatchObject({
      passkeyOnly: true,
      steps: [{ kind: "click", path: "/login", target, purpose: "submit" }],
    });
    const assembled = appendPageSteps(undefined, {
      pageKind: "sign-in",
      id: "synthetic-passkey",
      origin: observation.origin,
      steps: validated.plan.steps,
      passkey: validated.plan.passkeyTarget!,
      passkeyOnly: true,
    });
    expect(assembled, JSON.stringify(assembled)).toMatchObject({ ok: true });
    if (!assembled.ok) throw new Error(assembled.reason);
    expect(assembled.recipe).toMatchObject({
      passkeyOnly: true,
      slots: [],
      passkey: { path: "/login", target },
    });
    expect(passwordVariants(assembled.recipe)).toEqual([]);
    expect(v.is(loginRecipeSchema, { ...assembled.recipe, passkey: undefined })).toBe(false);
  });

  it.each([
    "Create a passkey",
    "Register security key",
    "Add a passkey",
    "Set up passkey",
    "パスキーを忘れた場合",
    "Forgot your passkey?",
  ])("rejects registration or recovery control %s", (text) => {
    expect(
      validateGeneratedPage({ ...observation, candidates: [{ ...button, label: text }] }, [], draft)
        .ok,
    ).toBe(false);
  });

  it("rejects links, unlabeled controls, fill forms and mismatched model button choices", () => {
    for (const changed of [
      { ...observation, candidates: [{ ...button, role: "link" as const }] },
      {
        ...observation,
        candidates: [
          { ...button, label: "Continue", target: { by: "id" as const, value: "continue" } },
        ],
      },
      {
        ...observation,
        candidates: [
          button,
          { id: "email", role: "email" as const, target: { by: "id" as const, value: "email" } },
        ],
      },
    ])
      expect(validateGeneratedPage(changed, [], draft).ok, JSON.stringify(changed)).toBe(false);
    expect(validateGeneratedPage(observation, [], { ...draft, passkeyButton: "other" }).ok).toBe(
      false,
    );
    expect(
      validateGeneratedPage(observation, [], {
        ...draft,
        action: { candidate: "passkey", purpose: "advance" },
      }).ok,
    ).toBe(false);
  });

  it("accepts a step button under a heading that names a passkey (ADR 0049 amendment of 2026-12-20)", () => {
    // Rakuten's /session/upgrade, 2026-12-20: the heading names the passkey, its button not.
    const rakuten: LoginObservation = {
      ...observation,
      path: "/session/upgrade",
      headings: ['Continue with "Passkey"'],
      candidates: [
        { id: "c1", role: "button", label: "Continue", target: { by: "text", value: "Continue" } },
        {
          id: "c2",
          role: "button",
          label: "Sign in with a different account",
          target: { by: "text", value: "Sign in with a different account" },
        },
        { id: "c3", role: "button", label: "Language", target: { by: "text", value: "Language" } },
      ],
    };
    const answer = (id: string) => ({
      fields: [],
      action: { candidate: id, purpose: "submit" as const },
      passkeyButton: id,
    });
    expect(validateGeneratedPage(rakuten, [], answer("c1"))).toMatchObject({
      ok: true,
      plan: {
        passkeyOnly: true,
        passkeyTarget: { by: "text", value: "Continue" },
        steps: [{ kind: "click", path: "/session/upgrade", purpose: "submit" }],
      },
    });
    expect(validateGeneratedPage(rakuten, [], answer("c2")).ok).toBe(false);
    expect(validateGeneratedPage(rakuten, [], answer("c3")).ok).toBe(false);
    // Without the heading, or under one that offers a passkey, Continue is no passkey button.
    for (const headings of [undefined, ["Sign in faster with a passkey"]])
      expect(validateGeneratedPage({ ...rakuten, headings }, [], answer("c1")).ok).toBe(false);
  });

  it("accepts a synthetic model plan only in the explicit passkey-only generation path", async () => {
    const model = textModel(async () =>
      textResult(
        JSON.stringify({
          result: { decision: "plan", pageKind: "sign-in", irreversible: "no", ...draft },
        }),
      ),
    );
    const generate = createRecipeGenerator({
      model,
      limits: { timeoutMs: 1000, maxInputBytes: 16384 },
      maxOutputTokens: 512,
    });
    expect(await generate({ observation, slots: [], passkeyOnly: true })).toMatchObject({
      status: "ok",
      value: { passkeyOnly: true },
    });
    expect(await generate({ observation, slots: [] })).toMatchObject({ status: "failed" });
  });

  it("sends its own instructions and leaves the generation role's unchanged", async () => {
    const model = textModel(async () =>
      textResult(
        JSON.stringify({
          result: { decision: "plan", pageKind: "sign-in", irreversible: "no", ...draft },
        }),
      ),
    );
    await createRecipeGenerator({
      model,
      limits: { timeoutMs: 1000, maxInputBytes: 16384 },
      maxOutputTokens: 512,
    })({ observation, slots: [], passkeyOnly: true });
    expect(
      model.doGenerateCalls[0]!.prompt.filter((message) => message.role === "system").map(
        (message) => message.content,
      ),
    ).toEqual([passkeyOnlyGenerationInstructions]);
    // Nothing of the passkey-only text reaches a request with slots (owner, 2026-10-19).
    expect(generationInstructions).not.toContain("passkeyOnly");
    expect(generationInstructions).not.toContain("fields: []");
    expect(generationInstructions).toContain(
      "Never name a button that registers, creates, adds or sets up a passkey or security key, or one the plan uses, as passkeyButton.",
    );
    expect(await passkeyOnlyGenerationPromptVersion()).not.toBe(await generationPromptVersion());
  });
});
