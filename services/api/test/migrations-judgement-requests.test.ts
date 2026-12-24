import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

// Synthetic rows only. Each test file starts with an empty MIGRATION_DB, and
// `migrations.test.ts` applies every migration to its own, so 0044 is tested here.
const { MIGRATION_DB: db, TEST_MIGRATIONS: migrations } = env as unknown as {
  MIGRATION_DB: D1Database;
  TEST_MIGRATIONS: D1Migration[];
};

const owner = "00000000-0000-4000-8000-0000000000d1";
const indexes = async (table: string) =>
  (await db.prepare(`PRAGMA index_list(${table})`).all<{ name: string }>()).results.map(
    ({ name }) => name,
  );

it("adds the judge requests' table in 0044, keeps the judged pages and drops their day index", async () => {
  const requests = migrations.findIndex((migration) =>
    migration.name.startsWith("0044_judgement_requests"),
  );
  expect(requests).toBeGreaterThan(0);
  await applyD1Migrations(db, migrations.slice(0, requests));
  await db.batch([
    db.prepare("INSERT INTO owners (id, created_at) VALUES (?, 1)").bind(owner),
    db
      .prepare(
        "INSERT INTO page_judgements (owner_id, recipe_id, branch, revision, origin, path, prompt_version, judged_at, verdict, inputs) VALUES (?, 'recipe', '', 2, 'https://example.com', '/home', 'v1', 9, 'optional', 'digest')",
      )
      .bind(owner),
  ]);
  expect(await indexes("page_judgements")).toContain("page_judgements_day");
  await applyD1Migrations(db, migrations.slice(requests));
  expect(await indexes("page_judgements")).not.toContain("page_judgements_day");
  expect(
    (
      await db
        .prepare(
          "SELECT recipe_id, revision, path, judged_at, verdict, inputs FROM page_judgements",
        )
        .all()
    ).results,
  ).toEqual([
    {
      recipe_id: "recipe",
      revision: 2,
      path: "/home",
      judged_at: 9,
      verdict: "optional",
      inputs: "digest",
    },
  ]);
  // One row per request, so a recipe holds several of one time, each of a known owner.
  const insert = (id: string, ownerId: string) =>
    db
      .prepare(
        "INSERT INTO judgement_requests (id, owner_id, recipe_id, judged_at) VALUES (?, ?, 'recipe', 9)",
      )
      .bind(id, ownerId);
  await db.batch([insert("first", owner), insert("second", owner)]);
  await expect(insert("first", owner).run()).rejects.toThrow(/UNIQUE/u);
  await expect(insert("third", "missing").run()).rejects.toThrow(/FOREIGN KEY/u);
  expect(await indexes("judgement_requests")).toContain("judgement_requests_owner_recipe");
  expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
});
