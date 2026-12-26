import type { LoginRecipe } from "@pateat/contracts";
import {
  completionDirectInstructions,
  completionDirectPromptVersion,
  completionInstructions,
  completionPromptVersion,
} from "@pateat/inference";
import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { saveModelConfig } from "../../src/claude/models";
import type { Device, PageJudgementContext } from "./context";

// A code page that opened directly, with no step of a sign-in before it (ADR 0049 amendment
// of 2026-12-25): the judge is asked another question, and only its code's handler is kept.
// Synthetic pages only; the Messages API is answered locally.
export function registerJudgementDirectPageCases({
  element,
  observation,
  post,
  complete,
  twoPageRecipe,
  route,
  owner,
  rows,
  judgeReply,
  head,
  state,
}: Pick<
  PageJudgementContext,
  | "element"
  | "observation"
  | "post"
  | "complete"
  | "twoPageRecipe"
  | "route"
  | "owner"
  | "rows"
  | "judgeReply"
  | "head"
  | "state"
>) {
  describe("a code page that opened directly", () => {
    const code = {
      ...element("code", "text", "One-time password"),
      autocomplete: "one-time-code" as const,
      maxLength: 6,
    };
    const codePage = (near: string, origin?: string) => ({
      ...observation("/verify", [code, element("send", "button", "Send")], origin),
      nearCode: [near],
    });
    const mailed = codePage("We sent a one-time password to [email].");
    const app = codePage("Enter the code from your authenticator app.");
    const named = (source: string) => ({
      decision: "challenge",
      code: { field: "code", submit: "send", source },
    });
    type Answer = { status: string; reason?: string; change?: { recipe: LoginRecipe } };
    const direct = async (
      device: Device,
      recipeId: string,
      page: typeof mailed = mailed,
      extra: Record<string, unknown> = {},
    ) => {
      const response = await post(device, `/v1/recipes/${recipeId}/completion`, {
        version: 1,
        revision: 2,
        route: "password",
        observation: page,
        slots: [],
        direct: true,
        ...extra,
      });
      return { status: response.status, body: (await response.json()) as Answer };
    };
    const kept = (device: Device) =>
      rows(
        "SELECT prompt_version, verdict FROM page_judgements WHERE owner_id = ? ORDER BY judged_at",
        device.ownerId,
      );
    const prompts = () =>
      state.sent.map(({ body }) => {
        const sent = JSON.stringify(body);
        return sent.includes(completionDirectInstructions.slice(0, 60))
          ? "direct"
          : sent.includes(completionInstructions.slice(0, 60))
            ? "usual"
            : "other";
      });

    it.each([
      ["sent-code", mailed, "email", { channel: "email" }],
      ["totp", app, "authenticator-app", {}],
    ] as const)("keeps its %s handler, and nothing else", async (kind, page, source, extra) => {
      const device = await owner();
      const change = await twoPageRecipe(device);
      state.replies.push(judgeReply(named(source)));
      const { body } = await direct(device, change.recipeId, page);
      expect(body.status).toBe("challenge");
      const learned = route(body.change!.recipe);
      expect(learned.handlers).toEqual([
        {
          kind,
          path: "/verify",
          field: code.target,
          target: { by: "id", value: "send" },
          ...extra,
        },
      ]);
      expect(learned).not.toHaveProperty("completion");
      expect(await kept(device)).toEqual([
        { prompt_version: await completionDirectPromptVersion(), verdict: "challenge" },
      ]);
      const [logged] = await rows(
        "SELECT request, prompt_version FROM inference_log WHERE owner_id = ? AND role = 'judge'",
        device.ownerId,
      );
      expect(logged!["prompt_version"]).toBe(await completionDirectPromptVersion());
      expect(JSON.parse(String(logged!["request"]))).toMatchObject({
        direct: true,
        instructions: completionDirectInstructions,
      });
    });

    it.each([
      [{ decision: "unclear" }, { status: "unclear" }],
      // The format holds no such answer, so nothing of one is taken.
      [{ decision: "signed-in", marker: "send" }, { status: "failed" }],
      [{ decision: "rejected" }, { status: "failed" }],
      [{ decision: "challenge", passwordButton: "send" }, { status: "failed" }],
    ])("keeps no handler, marker or revision of %j", async (answer, expected) => {
      const device = await owner();
      const change = await twoPageRecipe(device);
      state.replies.push(judgeReply(answer), judgeReply(answer));
      expect((await direct(device, change.recipeId)).body).toMatchObject(expected);
      expect(await head(device, change.recipeId)).toBe(2);
    });

    it("never answers an ordinary judgement of the page, nor is answered by one", async () => {
      const device = await owner();
      const change = await twoPageRecipe(device);
      const calls = state.sent.length;
      state.replies.push(judgeReply({ decision: "unclear" }));
      expect((await direct(device, change.recipeId)).body.status).toBe("unclear");
      state.replies.push(judgeReply({ decision: "unclear" }));
      expect((await complete(device, change.recipeId, 2, mailed)).body).toMatchObject({
        status: "unclear",
      });
      expect(prompts().slice(calls)).toEqual(["direct", "usual"]);
      // Each is answered by its own row from then on.
      for (const again of [
        await direct(device, change.recipeId),
        await complete(device, change.recipeId, 2, mailed),
      ])
        expect(again.body).toMatchObject({ status: "unavailable", reason: "already-judged" });
      expect(state.sent).toHaveLength(calls + 2);
      expect((await kept(device)).map((row) => row["prompt_version"]).sort()).toEqual(
        [await completionDirectPromptVersion(), await completionPromptVersion()].sort(),
      );
    });

    it("asks every model the owner chose for the judge the same question", async () => {
      const device = await owner();
      const change = await twoPageRecipe(device);
      const choice = (model: "claude-opus-5-5" | "claude-sonnet-5-5") =>
        ({ provider: "anthropic", model, effort: "low", speed: "standard" }) as const;
      await saveModelConfig(env.DB, device.ownerId, {
        generate: [choice("claude-opus-5-5")],
        judge: [choice("claude-opus-5-5"), choice("claude-sonnet-5-5")],
      });
      const calls = state.sent.length;
      state.replies.push({ refusal: "cyber" }, judgeReply(named("email")));
      expect((await direct(device, change.recipeId)).body.status).toBe("challenge");
      expect(prompts().slice(calls)).toEqual(["direct", "direct"]);
      expect(
        state.sent.slice(calls).map(({ body }) => (body as unknown as { model: string }).model),
      ).toEqual(["claude-opus-5-5", "claude-sonnet-5-5"]);
    });

    it("is judged only on the recipe's origin, and as no other page of a login", async () => {
      const device = await owner();
      const change = await twoPageRecipe(device);
      const calls = state.sent.length;
      const elsewhere = codePage("We sent a code to [email].", "https://app.example.test");
      expect((await direct(device, change.recipeId, elsewhere)).body).toMatchObject({
        status: "unavailable",
        reason: "not-judgeable",
      });
      expect((await direct(device, change.recipeId, mailed, { stop: true })).status).toBe(400);
      expect(state.sent).toHaveLength(calls);
    });
  });
}
