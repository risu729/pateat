import { env } from "cloudflare:workers";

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
