import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

// Synthetic rows only. Each test file starts with an empty MIGRATION_DB, and
// `migrations.test.ts` applies every migration to its own, so 0043 is tested here.
const { MIGRATION_DB: db, TEST_MIGRATIONS: migrations } = env as unknown as {
  MIGRATION_DB: D1Database;
  TEST_MIGRATIONS: D1Migration[];
};

const owner = "00000000-0000-4000-8000-0000000000c1";
const row = (id: string, role: string) =>
  db
    .prepare(
      "INSERT INTO inference_log (id, owner_id, role, origin, path, request, outcome, recipe_id, cost_micro_usd, created_at) VALUES (?, ?, ?, 'https://shop.example.test', '/checkout', '{}', 'ok', ?, 0, 1)",
    )
    .bind(id, owner, role, role === "card-form" ? null : "recipe");

it("keeps the request log through 0043 and lets it hold a card judgement's rows and counts", async () => {
  const cardForm = migrations.findIndex((migration) =>
    migration.name.startsWith("0043_inference_log_card_form"),
  );
  expect(cardForm).toBeGreaterThan(0);
  await applyD1Migrations(db, migrations.slice(0, cardForm));
  await db.prepare("INSERT INTO owners (id, created_at) VALUES (?, 1)").bind(owner).run();
  await db.batch([row("before-generate", "generate"), row("before-judge", "judge")]);
  await expect(row("before-card", "card-form").run()).rejects.toThrow(/CHECK/u);
  await applyD1Migrations(db, migrations.slice(cardForm));
  await row("after-card", "card-form").run();
  await expect(row("after-other", "other").run()).rejects.toThrow(/CHECK/u);
  expect(
    (await db.prepare("SELECT id, role, recipe_id FROM inference_log ORDER BY id").all()).results,
  ).toEqual([
    { id: "after-card", role: "card-form", recipe_id: null },
    { id: "before-generate", role: "generate", recipe_id: "recipe" },
    { id: "before-judge", role: "judge", recipe_id: "recipe" },
  ]);
  // The day's card judgement requests, one row each, counted by owner and time.
  await db
    .prepare("INSERT INTO card_form_judgements (id, owner_id, judged_at) VALUES ('card', ?, 2)")
    .bind(owner)
    .run();
  expect(
    (await db.prepare("PRAGMA index_list(card_form_judgements)").all()).results.map(
      (index) => (index as { name: string }).name,
    ),
  ).toContain("card_form_judgements_owner_judged");
  expect((await db.prepare("PRAGMA foreign_key_check").all()).results).toEqual([]);
  expect(
    (await db.prepare("PRAGMA index_list(inference_log)").all()).results.map(
      (index) => (index as { name: string }).name,
    ),
  ).toEqual(
    expect.arrayContaining([
      "inference_log_created",
      "inference_log_owner_created",
      "inference_log_owner_recipe",
    ]),
  );
});
