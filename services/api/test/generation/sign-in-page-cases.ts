import {
  builtInLoginSlots,
  isLoginRecipeDocument,
  type RecipeGenerationResult,
  type SemanticSlot,
} from "@pateat/contracts";
import {
  generationInstructions,
  signInPageGenerationInstructions,
  signInPageGenerationPromptVersion,
} from "@pateat/inference";
import { expect, it } from "vitest";
import type { Device, GenerationContext } from "./context";

export function registerSignInPageCases({
  element,
  observation,
  owner,
  plan,
  post,
  projected,
  rows,
  state,
  storedHead,
}: Pick<
  GenerationContext,
  | "element"
  | "observation"
  | "owner"
  | "plan"
  | "post"
  | "projected"
  | "rows"
  | "state"
  | "storedHead"
>) {
  const slots: SemanticSlot[] = [builtInLoginSlots.username, builtInLoginSlots.password];
  const first = observation("/account/login", [
    element("user", "email", "Email address"),
    element("next", "button", "Next"),
  ]);
  /** The page then changes in place: its only field is marked for a new password. */
  const words = { title: "Sign in", heading: "Password", field: "Password", button: "Log in" };
  const passwordPage = (button = "Log in", said = words) =>
    observation("/account/login", [
      { ...element("site-search", "text", "Search"), group: "f1" },
      {
        ...element("secret", "password", "Password"),
        autocomplete: "new-password",
        signInPage: said,
      },
      element("go", "button", button),
      // The newsletter's field in the site's footer.
      { ...element("news", "text", "Email"), autocomplete: "email", group: "f2" },
    ]);
  const ask = async (device: Device, page: typeof first, base?: object, asked = slots) => {
    const response = await post(device, "/v1/recipes/generate", {
      version: 1,
      observation: page,
      slots: asked,
      ...(base ? { base } : { signedIn: false }),
    });
    expect(response.status).toBe(200);
    return projected((await response.json()) as RecipeGenerationResult);
  };
  const systemOf = (index: number) =>
    (state.sent[index]!.body as { system: { text: string }[] }).system.map((part) => part.text);
  const passwordPlan = { text: plan([["password", "secret"]], "go", "submit") };

  /** The first page's recipe, whose `advance` follows the account's username. */
  async function afterUsername(device: Device) {
    state.replies.push({ text: plan([["username", "user"]], "next", "advance") });
    const answer = await ask(device, first);
    if (answer.status !== "recipe") throw new Error(answer.status);
    return { recipeId: answer.change.recipeId, revision: answer.change.revision };
  }

  it("stores the page after the username with both steps marked", async () => {
    const device = await owner();
    const base = await afterUsername(device);
    state.replies.push(passwordPlan);
    const answer = await ask(device, passwordPage(), base);
    expect(answer).toMatchObject({
      status: "recipe",
      change: {
        recipe: {
          steps: [
            { kind: "fill" },
            { kind: "click", purpose: "advance" },
            { kind: "fill", signInPage: words, fields: [{ slot: "password" }] },
            { kind: "click", signInPage: words, purpose: "submit" },
          ],
        },
      },
    });
    expect(JSON.stringify(await storedHead(device.ownerId, base.recipeId))).toContain(
      '"signInPage":{"title":"Sign in"',
    );
    // The model is told which page came before, under a prompt version of its own.
    expect(systemOf(0)).toEqual([generationInstructions]);
    expect(systemOf(1)).toEqual([signInPageGenerationInstructions]);
    const logged = await rows(
      "SELECT prompt_version, request FROM inference_log WHERE owner_id = ? AND base_revision = 1",
      device.ownerId,
    );
    expect(logged).toHaveLength(1);
    expect(logged[0]!["prompt_version"]).toBe(await signInPageGenerationPromptVersion());
    expect(JSON.parse(String(logged[0]!["request"]))).toMatchObject({
      instructions: signInPageGenerationInstructions,
    });
  });

  /** Learns the page and asks to repair it from its own first step, with what it says now. */
  async function repaired(said: typeof words) {
    const device = await owner();
    const base = await afterUsername(device);
    const send = async (page: typeof first, change: object) => {
      state.replies.push(passwordPlan);
      const response = await post(device, "/v1/recipes/generate", {
        version: 1,
        observation: page,
        slots,
        ...change,
      });
      expect(response.status).toBe(200);
      return (await response.json()) as RecipeGenerationResult;
    };
    const learned = await send(passwordPage(), { base });
    const { layouts, change } = layoutsOf(learned);
    return send(passwordPage("Log in", said), {
      repair: {
        recipeId: change.recipeId,
        revision: change.revision,
        layout: layouts[0]!.key,
        step: 2,
      },
    });
  }
  function layoutsOf(answer: RecipeGenerationResult) {
    if (answer.status !== "recipe" || !isLoginRecipeDocument(answer.change.recipe))
      throw new Error(answer.status);
    return { change: answer.change, layouts: answer.change.recipe.layouts };
  }

  it("learns the page again beside the old words when it says others", async () => {
    const changed = { ...words, heading: "Enter your password" };
    const { layouts } = layoutsOf(await repaired(changed));
    expect(
      layouts.map(({ steps }) =>
        steps.map((step) => ("signInPage" in step ? step.signInPage : undefined)),
      ),
    ).toEqual([
      [undefined, undefined, words, words],
      [undefined, undefined, changed, changed],
    ]);
    // The model is asked as for the page's first learning, without its words.
    expect(systemOf(2)).toEqual([signInPageGenerationInstructions]);
    expect(JSON.stringify(state.sent[2]!.body)).not.toContain("Enter your password");
  });

  it("refuses to learn it again once it creates an account", async () => {
    expect(await repaired({ ...words, heading: "Create your account" })).toMatchObject({
      status: "failed",
      error: "invalid-output",
    });
  });

  it.each(["Create account", "Continue", "登録してログイン", "Se connecter"])(
    "refuses the plan of a page whose button says %s",
    async (button) => {
      const device = await owner();
      const base = await afterUsername(device);
      state.replies.push(passwordPlan);
      expect(await ask(device, passwordPage(button), base)).toEqual({
        version: 1,
        status: "failed",
        error: "invalid-output",
        rejection: { check: "plan", reason: "lone-new-password" },
      });
      expect(JSON.stringify(await storedHead(device.ownerId, base.recipeId))).not.toContain(
        "secret",
      );
    },
  );

  it("refuses the same page as a first page, or after one that took no username", async () => {
    const device = await owner();
    state.replies.push(passwordPlan);
    const refused = {
      version: 1,
      status: "failed",
      error: "invalid-output",
      rejection: { check: "plan", reason: "incompatible-role" },
    };
    expect(await ask(device, passwordPage())).toEqual(refused);
    expect(systemOf(0)).toEqual([generationInstructions]);
    const other = await owner();
    const member = { ...builtInLoginSlots.username, id: "custom-1", fieldName: "Member number" };
    state.replies.push({ text: plan([["custom-1", "user"]], "next", "advance") });
    const answer = await ask(other, first, undefined, [member, builtInLoginSlots.password]);
    if (answer.status !== "recipe") throw new Error(answer.status);
    state.replies.push(passwordPlan);
    expect(
      await ask(other, passwordPage(), {
        recipeId: answer.change.recipeId,
        revision: answer.change.revision,
      }),
    ).toEqual(refused);
    expect(systemOf(2)).toEqual([generationInstructions]);
  });
}
