import { completionPromptVersion } from "@pateat/inference";
import { env } from "cloudflare:workers";
import { afterEach, beforeEach, describe, expect, it, type MockInstance, vi } from "vitest";
import {
  judgedInputs,
  JUDGEMENTS_PER_RECIPE_DAY,
  type GenerationBackend,
} from "@pateat/generation";
import { d1Backend } from "../../src/recipes/backend";
import { countedJudgements, spendJudgements } from "../judgement-count";
import type { PageJudgementContext, Device } from "./context";

// The recipe's judge requests of a UTC day (ADR 0027 amendment of 2026-12-24, #1460):
// each request sent to the model counts once, whatever row its verdict overwrites.
export function registerJudgementLimitCases({
  DAY_MS,
  element,
  observation,
  homePage,
  bigPage,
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
  | "DAY_MS"
  | "element"
  | "observation"
  | "homePage"
  | "bigPage"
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
  const LIMIT = JUDGEMENTS_PER_RECIPE_DAY;
  const unavailable = (reason: string) => ({ version: 1, status: "unavailable", reason });
  const checkupPage = observation("/checkup", [element("later", "button", "Remind me later")]);
  const rejudged = async (device: Device, recipeId: string, page = homePage) => {
    const response = await post(device, `/v1/recipes/${recipeId}/completion`, {
      version: 1,
      slots: [],
      revision: 2,
      route: "password",
      observation: page,
      rejudge: true,
    });
    return (await response.json()) as unknown;
  };
  const backendOf = (device: Device) =>
    d1Backend(env, { ...device, profileId: device.ownerId }, { startedAt: Date.now() });
  const dayOf = (now: number): Parameters<GenerationBackend["reserveJudgement"]>[2] => ({
    since: now - (now % DAY_MS),
    limit: LIMIT,
  });

  describe("the recipe's judge requests of a UTC day", () => {
    // Noon of today, so no case runs over a midnight.
    let clock: MockInstance<typeof Date.now>;
    beforeEach(() => {
      const noon = dayStart() + DAY_MS / 2;
      clock = vi.spyOn(Date, "now").mockReturnValue(noon);
    });
    afterEach(() => {
      clock.mockRestore();
    });

    it.each([
      {
        label: "judged `optional` each time",
        decision: "optional",
        ask: async (device: Device, recipeId: string) =>
          (await complete(device, recipeId, 2, checkupPage)).body,
        spent: "judgement-limit",
      },
      {
        label: "judged `challenge` with other inputs each time",
        decision: "challenge",
        ask: async (device: Device, recipeId: string, index: number) =>
          (
            await complete(
              device,
              recipeId,
              2,
              observation("/step", [element(`answer-${index}`, "text", "Answer")]),
            )
          ).body,
        spent: "judgement-limit",
      },
      {
        label: "judged afresh with no kept row",
        decision: "unclear",
        ask: (device: Device, recipeId: string) => rejudged(device, recipeId),
        spent: "judgement-limit",
      },
      {
        label: "judged afresh beside a kept `challenge`",
        decision: "unclear",
        kept: true,
        ask: (device: Device, recipeId: string) => rejudged(device, recipeId),
        spent: "judged-challenge",
      },
    ])(
      "sends a page $label up to the day's limit, then no more",
      async ({ decision, kept, ask, spent }) => {
        const device = await owner();
        const { recipeId } = await twoPageRecipe(device);
        if (kept)
          await seed(device, recipeId, 2, "/home", dayStart(), {
            promptVersion: await completionPromptVersion(),
            verdict: "challenge",
            inputs: await judgedInputs(homePage),
          });
        // The day's first requests, so that only its last ones go through the model.
        const left = 4;
        await spendJudgements(device.ownerId, recipeId, LIMIT - left);
        const calls = state.sent.length;
        const answers: unknown[] = [];
        for (let index = 0; index <= left; index++) {
          state.replies.push(judgeReply({ decision }));
          // oxlint-disable-next-line no-await-in-loop -- One request after another.
          answers.push(await ask(device, recipeId, index));
        }
        expect(answers).toEqual([
          ...Array.from({ length: left }, () => ({ version: 1, status: decision })),
          unavailable(spent),
        ]);
        expect(state.sent).toHaveLength(calls + left);
        expect(await countedJudgements(device.ownerId, recipeId)).toBe(LIMIT);
        // The next UTC day judges the page again, and forgets the counts of the last one.
        clock.mockReturnValue(dayStart() + DAY_MS);
        expect(await ask(device, recipeId, LIMIT)).toEqual({ version: 1, status: decision });
        expect(await countedJudgements(device.ownerId, recipeId)).toBe(1);
      },
    );

    it("lets one of the requests past the gate together take the day's last judgement", async () => {
      const device = await owner();
      const { recipeId } = await twoPageRecipe(device);
      await spendJudgements(device.ownerId, recipeId, LIMIT - 1);
      const calls = state.sent.length;
      // Every request waits at the token exchange, after its gate, until all are there.
      const requests = 4;
      let arrived = 0;
      let allGated!: () => void;
      const gated = new Promise<void>((resolve) => {
        allGated = resolve;
      });
      state.tokenHook = async () => {
        arrived += 1;
        if (arrived === requests) allGated();
        await gated;
      };
      state.replies.push(judgeReply({ decision: "rejected" }));
      const answers = await Promise.all(
        Array.from({ length: requests }, async (_, index) => {
          const page = { ...homePage, path: `/p${index}` };
          return (await complete(device, recipeId, 2, page)).body;
        }),
      );
      expect(arrived).toBe(requests);
      expect(
        answers.toSorted((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b))),
      ).toEqual([
        { version: 1, status: "rejected" },
        ...Array.from({ length: requests - 1 }, () => unavailable("judgement-limit")),
      ]);
      expect(state.sent).toHaveLength(calls + 1);
      expect(await countedJudgements(device.ownerId, recipeId)).toBe(LIMIT);
      // A request refused at its count takes no page's row.
      expect(
        await rows("SELECT verdict FROM page_judgements WHERE owner_id = ?", device.ownerId),
      ).toEqual([{ verdict: "rejected" }]);
    });

    it("counts concurrent reservations exactly up to the limit", async () => {
      const device = await owner();
      const now = Date.now();
      await spendJudgements(device.ownerId, "gen-synthetic", LIMIT - 5);
      const reserved = await Promise.all(
        Array.from({ length: 12 }, () =>
          backendOf(device).reserveJudgement("gen-synthetic", now, dayOf(now)),
        ),
      );
      expect(reserved.filter(Boolean)).toHaveLength(5);
      expect(await countedJudgements(device.ownerId, "gen-synthetic")).toBe(LIMIT);
    });

    it("counts from the UTC midnight, for each owner and recipe apart", async () => {
      const [device, other] = [await owner(), await owner()];
      const midnight = dayStart();
      const reserve = (by: Device, recipeId: string, at: number) =>
        backendOf(by).reserveJudgement(recipeId, at, dayOf(at));
      await spendJudgements(device.ownerId, "gen-synthetic", LIMIT, midnight - 1);
      expect(await reserve(device, "gen-synthetic", midnight - 1)).toBe(false);
      await spendJudgements(other.ownerId, "gen-synthetic", 3, midnight - 1);
      expect(await reserve(device, "gen-other", midnight - 1)).toBe(true);
      expect(await reserve(other, "gen-synthetic", midnight - 1)).toBe(true);
      // A new day: every recipe's counts of the owner's last one go, no other owner's.
      expect(await reserve(device, "gen-synthetic", midnight)).toBe(true);
      const since = (by: Device, recipeId: string) =>
        backendOf(by).judgementsSince(recipeId, midnight - DAY_MS);
      expect(await since(device, "gen-synthetic")).toBe(1);
      expect(await since(device, "gen-other")).toBe(0);
      expect(await since(other, "gen-synthetic")).toBe(4);
      expect(await backendOf(device).judgementsSince("gen-synthetic", midnight)).toBe(1);
      expect(await backendOf(device).judgementsSince("gen-synthetic", midnight + 1)).toBe(0);
      // The day's first instant counts toward its limit.
      expect(
        await backendOf(device).reserveJudgement("gen-synthetic", midnight, {
          since: midnight,
          limit: 1,
        }),
      ).toBe(false);
    });

    it("keeps the day's count when a judgement writes a new revision", async () => {
      const device = await owner();
      const { recipeId } = await twoPageRecipe(device);
      await spendJudgements(device.ownerId, recipeId, LIMIT - 1);
      state.replies.push(judgeReply({ decision: "signed-in", marker: "logout" }));
      expect((await complete(device, recipeId, 2)).body).toMatchObject({
        status: "signed-in",
        change: { revision: 3 },
      });
      expect(await head(device, recipeId)).toBe(3);
      const calls = state.sent.length;
      expect((await complete(device, recipeId, 3, checkupPage)).body).toEqual(
        unavailable("judgement-limit"),
      );
      expect(state.sent).toHaveLength(calls);
    });

    it.each([
      ["signed-in", "judged-signed-in"],
      ["rejected", "judged-rejected"],
      ["challenge", "judged-challenge"],
      ["unclear", "already-judged"],
    ])(
      "answers a page kept `%s` without counting it, the day full or not",
      async (verdict, reason) => {
        const device = await owner();
        const { recipeId } = await twoPageRecipe(device);
        await seed(device, recipeId, 2, "/home", dayStart(), {
          promptVersion: await completionPromptVersion(),
          verdict,
          inputs: await judgedInputs(homePage),
        });
        const calls = state.sent.length;
        expect((await complete(device, recipeId, 2)).body).toEqual(unavailable(reason));
        expect(await countedJudgements(device.ownerId, recipeId)).toBe(0);
        await spendJudgements(device.ownerId, recipeId, LIMIT);
        expect((await complete(device, recipeId, 2)).body).toEqual(unavailable(reason));
        expect(await countedJudgements(device.ownerId, recipeId)).toBe(LIMIT);
        expect(state.sent).toHaveLength(calls);
      },
    );

    it.each([
      [
        "whose first model refused",
        [{ refusal: "cyber" }, judgeReply({ decision: "rejected" })],
        "rejected",
      ],
      ["whose model call failed", [500], "failed"],
    ])("counts a request %s once", async (_label, replies, status) => {
      const device = await owner();
      const { recipeId } = await twoPageRecipe(device);
      const calls = state.sent.length;
      state.replies.push(...replies);
      expect((await complete(device, recipeId, 2)).body).toMatchObject({ status });
      expect(state.sent).toHaveLength(calls + replies.length);
      expect(await countedJudgements(device.ownerId, recipeId)).toBe(1);
    });

    it("counts no page to judge afresh that is too large to send", async () => {
      const device = await owner();
      const { recipeId } = await twoPageRecipe(device);
      const calls = state.sent.length;
      expect(await rejudged(device, recipeId, bigPage())).toEqual({
        version: 1,
        status: "failed",
        error: "input-too-large",
      });
      expect(state.sent).toHaveLength(calls);
      expect(await countedJudgements(device.ownerId, recipeId)).toBe(0);
    });
  });
}
