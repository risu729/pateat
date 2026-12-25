import { applyD1Migrations, type D1Migration } from "cloudflare:test";
import { env } from "cloudflare:workers";
import { expect, it } from "vitest";

// Synthetic rows only. Each test file starts with an empty MIGRATION_DB, and
// `migrations.test.ts` applies every migration to its own, so 0045 is tested here.
const { MIGRATION_DB: db, TEST_MIGRATIONS: migrations } = env as unknown as {
  MIGRATION_DB: D1Database;
  TEST_MIGRATIONS: D1Migration[];
};

const owner = "00000000-0000-4000-8000-0000000000c2";
const row = (id: string, role: string) =>
  db
    .prepare(
      "INSERT INTO inference_log (id, owner_id, role, origin, path, request, outcome, cost_micro_usd, created_at) VALUES (?, ?, ?, 'https://card.example.test', '/', '{}', 'ok', 0, 1)",
    )
    .bind(id, owner, role);

it("keeps the request log through 0045 and lets it hold a card choice's rows", async () => {
  const cardChoice = migrations.findIndex((migration) =>
    migration.name.startsWith("0045_inference_log_card_choice"),
  );
  expect(cardChoice).toBeGreaterThan(0);
  await applyD1Migrations(db, migrations.slice(0, cardChoice));
  await db.prepare("INSERT INTO owners (id, created_at) VALUES (?, 1)").bind(owner).run();
  await db.batch([row("before-card", "card-form"), row("before-judge", "judge")]);
  await expect(row("before-choice", "card-choice").run()).rejects.toThrow(/CHECK/u);
  await applyD1Migrations(db, migrations.slice(cardChoice));
  await row("after-choice", "card-choice").run();
  await expect(row("after-other", "other").run()).rejects.toThrow(/CHECK/u);
  expect(
    (await db.prepare("SELECT id, role FROM inference_log ORDER BY id").all()).results,
  ).toEqual([
    { id: "after-choice", role: "card-choice" },
    { id: "before-card", role: "card-form" },
    { id: "before-judge", role: "judge" },
  ]);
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
