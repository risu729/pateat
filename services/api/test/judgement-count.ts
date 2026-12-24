import { JUDGEMENTS_PER_RECIPE_DAY } from "@pateat/generation";
import { env } from "cloudflare:workers";
import { vi } from "vitest";

// The owner's counted judge requests (ADR 0027 amendment of 2026-12-24), for the tests of
// the recipe's judgements of the UTC day. Synthetic rows only.

/** Counts `count` judge requests for the recipe at `at`, as earlier requests did. */
export const spendJudgements = (
  ownerId: string,
  recipeId: string,
  count: number,
  at = Date.now(),
) =>
  env.DB.batch(
    Array.from({ length: count }, () =>
      env.DB.prepare(
        "INSERT INTO judgement_requests (id, owner_id, recipe_id, judged_at) VALUES (?, ?, ?, ?)",
      ).bind(crypto.randomUUID(), ownerId, recipeId, at),
    ),
  );

/** How many judge requests the table holds for the owner's recipe, whatever their day. */
export const countedJudgements = async (ownerId: string, recipeId: string) =>
  (await env.DB.prepare(
    "SELECT count(*) AS n FROM judgement_requests WHERE owner_id = ? AND recipe_id = ?",
  )
    .bind(ownerId, recipeId)
    .first<{ n: number }>())!.n;

/**
 * Fills the recipe's day right after the request's `checks`th read of its count, so its
 * next check finds the day spent. The caller restores the spy.
 */
export function spendAfterCheck(ownerId: string, recipeId: string, checks: number) {
  const prepare = env.DB.prepare.bind(env.DB);
  let read = 0;
  return vi.spyOn(env.DB, "prepare").mockImplementation((query) => {
    const statement = prepare(query);
    if (!/^select count\(\*\) from "judgement_requests"/iu.test(query)) return statement;
    const bind = statement.bind.bind(statement);
    statement.bind = (...values: unknown[]) => {
      const bound = bind(...values);
      for (const method of ["all", "raw", "first"] as const) {
        const run = (bound[method] as (...args: unknown[]) => Promise<unknown>).bind(bound);
        (bound as unknown as Record<string, unknown>)[method] = async (...args: unknown[]) => {
          const result = await run(...args);
          read += 1;
          if (read === checks)
            await spendJudgements(
              ownerId,
              recipeId,
              JUDGEMENTS_PER_RECIPE_DAY - (await countedJudgements(ownerId, recipeId)),
            );
          return result;
        };
      }
      return bound;
    };
    return statement;
  });
}
