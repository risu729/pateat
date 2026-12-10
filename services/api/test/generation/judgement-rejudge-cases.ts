import { completionPromptVersion } from "@pateat/inference";
import { expect, it } from "vitest";
import { judgedInputs } from "@pateat/generation";
import type { PageJudgementContext, Device } from "./context";

// ANA (#1674, ADR 0029 amendment of 2026-12-10): the confirmation of the sign-in is judged
// `challenge`; once the person pressed its button, the signed-in page on the same path keeps
// the same inputs (its flight search form), so its kept answer would be `judged-challenge`
// on every watched re-read. A watched login's page read after the person acted on such a
// challenge says so (`rejudge`), and a kept `challenge` does not answer it.
export function registerJudgementRejudgeCases({
  homePage,
  owner,
  post,
  complete,
  rows,
  twoPageRecipe,
  judgeReply,
  dayStart,
  seed,
  state,
}: Pick<
  PageJudgementContext,
  | "homePage"
  | "owner"
  | "post"
  | "complete"
  | "rows"
  | "twoPageRecipe"
  | "judgeReply"
  | "dayStart"
  | "seed"
  | "state"
>) {
  /** The judge request of `complete`, with `rejudge`. */
  const rejudged = async (device: Device, recipeId: string, revision = 2) => {
    const response = await post(device, `/v1/recipes/${recipeId}/completion`, {
      version: 1,
      slots: [],
      revision,
      route: "password",
      observation: homePage,
      rejudge: true,
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  const verdicts = (device: Device) =>
    rows(
      "SELECT verdict, inputs FROM page_judgements WHERE owner_id = ? AND path = '/home'",
      device.ownerId,
    );

  it("judges a page kept `challenge` again with `rejudge`, and keeps its new verdict", async () => {
    const device = await owner();
    const change = await twoPageRecipe(device);
    state.replies.push(judgeReply({ decision: "challenge" }));
    expect((await complete(device, change.recipeId, 2)).body).toEqual({
      version: 1,
      status: "challenge",
    });
    // Without the flag the same inputs keep the kept answer, with no model call.
    const calls = state.sent.length;
    expect((await complete(device, change.recipeId, 2)).body).toEqual({
      version: 1,
      status: "unavailable",
      reason: "judged-challenge",
    });
    expect(state.sent).toHaveLength(calls);
    // With it, the page is judged again and its verdict replaces the row's.
    state.replies.push(judgeReply({ decision: "signed-in", marker: "logout" }));
    const answer = await rejudged(device, change.recipeId);
    expect(answer).toMatchObject({ status: 200, body: { version: 1, status: "signed-in" } });
    expect(state.sent).toHaveLength(calls + 1);
    expect(await verdicts(device)).toEqual([
      { verdict: "signed-in", inputs: await judgedInputs(homePage) },
    ]);
  });

  it("keeps `challenge` when the model cannot decide a page judged again so", async () => {
    const device = await owner();
    const change = await twoPageRecipe(device);
    await seed(device, change.recipeId, 2, "/home", dayStart(), {
      promptVersion: await completionPromptVersion(),
      verdict: "challenge",
      inputs: await judgedInputs(homePage),
    });
    const calls = state.sent.length;
    state.replies.push(judgeReply({ decision: "unclear" }));
    expect((await rejudged(device, change.recipeId)).body).toEqual({
      version: 1,
      status: "challenge",
    });
    expect(state.sent).toHaveLength(calls + 1);
    expect(await verdicts(device)).toEqual([
      { verdict: "challenge", inputs: await judgedInputs(homePage) },
    ]);
  });

  it("answers any other kept verdict as before", async () => {
    const device = await owner();
    const change = await twoPageRecipe(device);
    await seed(device, change.recipeId, 2, "/home", dayStart(), {
      promptVersion: await completionPromptVersion(),
      verdict: "rejected",
      inputs: await judgedInputs(homePage),
    });
    const calls = state.sent.length;
    expect((await rejudged(device, change.recipeId)).body).toEqual({
      version: 1,
      status: "unavailable",
      reason: "judged-rejected",
    });
    expect(state.sent).toHaveLength(calls);
  });

  it("keeps the kept answer once the recipe's judgements of the day are spent", async () => {
    const device = await owner();
    const change = await twoPageRecipe(device);
    await seed(device, change.recipeId, 2, "/home", dayStart(), {
      promptVersion: await completionPromptVersion(),
      verdict: "challenge",
      inputs: await judgedInputs(homePage),
    });
    for (let index = 0; index < 19; index++)
      // oxlint-disable-next-line no-await-in-loop -- Synthetic rows, inserted in order.
      await seed(device, change.recipeId, 2, `/p${index}`, dayStart() + index);
    const calls = state.sent.length;
    expect((await rejudged(device, change.recipeId)).body).toEqual({
      version: 1,
      status: "unavailable",
      reason: "judged-challenge",
    });
    expect(state.sent).toHaveLength(calls);
    expect(await verdicts(device)).toEqual([
      { verdict: "challenge", inputs: await judgedInputs(homePage) },
    ]);
  });
}
