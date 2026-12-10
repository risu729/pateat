import { completionPromptVersion } from "@pateat/inference";
import { expect, it } from "vitest";
import { judgedInputs } from "@pateat/generation";
import type { PageJudgementContext, Device } from "./context";

// ANA (#1674, ADR 0029 amendment of 2026-12-10): the confirmation of the sign-in is judged
// `challenge`; once the person pressed its button, the signed-in page on the same path keeps
// the same inputs (its flight search form), so its kept answer would be `judged-challenge`
// on every watched re-read. A watched login's page that a kept judgement or a marker would
// answer wrongly says so (`rejudge`): it is judged afresh for that login only, and nothing
// of it is kept, as the path shows both states.
export function registerJudgementRejudgeCases({
  homePage,
  webauthnPage,
  owner,
  post,
  complete,
  rows,
  twoPageRecipe,
  judgeReply,
  dayStart,
  seed,
  head,
  state,
}: Pick<
  PageJudgementContext,
  | "homePage"
  | "webauthnPage"
  | "owner"
  | "post"
  | "complete"
  | "rows"
  | "twoPageRecipe"
  | "judgeReply"
  | "dayStart"
  | "seed"
  | "head"
  | "state"
>) {
  /** The judge request of `complete`, with `rejudge`. */
  const rejudged = async (device: Device, recipeId: string, revision = 2, page = homePage) => {
    const response = await post(device, `/v1/recipes/${recipeId}/completion`, {
      version: 1,
      slots: [],
      revision,
      route: "password",
      observation: page,
      rejudge: true,
    });
    return { status: response.status, body: (await response.json()) as Record<string, unknown> };
  };
  const kept = (device: Device) =>
    rows(
      "SELECT path, verdict, inputs, judged_at FROM page_judgements WHERE owner_id = ? ORDER BY path",
      device.ownerId,
    );
  const keptChallenge = async (device: Device, recipeId: string, verdict = "challenge") =>
    seed(device, recipeId, 2, "/home", dayStart(), {
      promptVersion: await completionPromptVersion(),
      verdict,
      inputs: await judgedInputs(homePage),
    });

  it("judges a page kept `challenge` afresh, keeps nothing, and the next login's page still answers from the row", async () => {
    const device = await owner();
    const change = await twoPageRecipe(device);
    state.replies.push(judgeReply({ decision: "challenge" }));
    expect((await complete(device, change.recipeId, 2)).body).toEqual({
      version: 1,
      status: "challenge",
    });
    const before = await kept(device);
    const calls = state.sent.length;
    // The page the person acted on: judged again, signed in, with no row and no marker kept.
    state.replies.push(judgeReply({ decision: "signed-in", marker: "logout" }));
    expect(await rejudged(device, change.recipeId)).toEqual({
      status: 200,
      body: { version: 1, status: "signed-in" },
    });
    expect(state.sent).toHaveLength(calls + 1);
    expect(await kept(device)).toEqual(before);
    expect(await head(device, change.recipeId)).toBe(2);
    // The request log keeps the call with its flag, which the day's count reads.
    expect(
      await rows(
        "SELECT outcome FROM inference_log WHERE owner_id = ? AND role = 'judge' AND json_extract(request, '$.rejudge') = 1",
        device.ownerId,
      ),
    ).toEqual([{ outcome: "ok" }]);
    // The next login's confirmation on the path is still answered from the kept row.
    expect((await complete(device, change.recipeId, 2)).body).toEqual({
      version: 1,
      status: "unavailable",
      reason: "judged-challenge",
    });
    expect(state.sent).toHaveLength(calls + 1);
  });

  it.each(["signed-in", "rejected", "unclear", "challenge"])(
    "answers from no row kept `%s`",
    async (verdict) => {
      const device = await owner();
      const change = await twoPageRecipe(device);
      await keptChallenge(device, change.recipeId, verdict);
      const before = await kept(device);
      const calls = state.sent.length;
      state.replies.push(judgeReply({ decision: "unclear" }));
      expect((await rejudged(device, change.recipeId)).body).toEqual({
        version: 1,
        status: "unclear",
      });
      expect(state.sent).toHaveLength(calls + 1);
      expect(await kept(device)).toEqual(before);
    },
  );

  it("learns no handler from a challenge judged afresh", async () => {
    const device = await owner();
    const change = await twoPageRecipe(device);
    const calls = state.sent.length;
    state.replies.push(judgeReply({ decision: "challenge", passkeyButton: "key" }));
    expect((await rejudged(device, change.recipeId, 2, webauthnPage)).body).toEqual({
      version: 1,
      status: "challenge",
    });
    expect(state.sent).toHaveLength(calls + 1);
    expect(await head(device, change.recipeId)).toBe(2);
    expect(await kept(device)).toEqual([]);
  });

  it("judges a page whose marker shows, which without the flag is not judgeable", async () => {
    const device = await owner();
    const change = await twoPageRecipe(device);
    state.replies.push(judgeReply({ decision: "signed-in", marker: "logout" }));
    expect((await complete(device, change.recipeId, 2)).body).toMatchObject({
      status: "signed-in",
      change: { revision: 3 },
    });
    const before = await kept(device);
    const calls = state.sent.length;
    expect((await complete(device, change.recipeId, 3)).body).toEqual({
      version: 1,
      status: "unavailable",
      reason: "not-judgeable",
    });
    // The marker already learned is named again: signed in, with no revision.
    state.replies.push(judgeReply({ decision: "signed-in", marker: "logout" }));
    expect((await rejudged(device, change.recipeId, 3)).body).toEqual({
      version: 1,
      status: "signed-in",
    });
    expect(state.sent).toHaveLength(calls + 1);
    expect(await head(device, change.recipeId)).toBe(3);
    expect(await kept(device)).toEqual(before);
  });

  it("counts toward the recipe's judgements of the day, and once they are spent answers as without the flag", async () => {
    const device = await owner();
    const change = await twoPageRecipe(device);
    await keptChallenge(device, change.recipeId);
    for (let index = 0; index < 18; index++)
      // oxlint-disable-next-line no-await-in-loop -- Synthetic rows, inserted in order.
      await seed(device, change.recipeId, 2, `/p${index}`, dayStart() + index);
    const calls = state.sent.length;
    // 19 kept: the page is judged again, and that judgement is the day's 20th.
    state.replies.push(judgeReply({ decision: "unclear" }));
    expect((await rejudged(device, change.recipeId)).body).toEqual({
      version: 1,
      status: "unclear",
    });
    expect(state.sent).toHaveLength(calls + 1);
    // Spent: the kept row answers, and a page with no row gets the limit.
    expect((await rejudged(device, change.recipeId)).body).toEqual({
      version: 1,
      status: "unavailable",
      reason: "judged-challenge",
    });
    expect((await complete(device, change.recipeId, 2, webauthnPage)).body).toEqual({
      version: 1,
      status: "unavailable",
      reason: "judgement-limit",
    });
    expect(state.sent).toHaveLength(calls + 1);
  });
}
