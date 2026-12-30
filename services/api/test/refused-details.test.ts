import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { enrollOwner, api, put, settings } from "./sync/harness";

// Synthetic IDs only.

const refused = {
  origin: "https://login.example",
  provider: "bitwarden",
  server: "cloud-us",
  userId: "70000000-0000-4000-8000-000000000001",
  itemId: "80000000-0000-4000-8000-000000000001",
  detail: "phone-number",
  source: {
    itemId: "80000000-0000-4000-8000-000000000002",
    field: "identity.phone",
    revisionDate: "2026-12-01T00:00:00.000Z",
  },
  refusedAt: "2026-12-30T06:04:00.000Z",
};
const write = (owner: Awaited<ReturnType<typeof enrollOwner>>, refusedDetailValues: unknown[]) =>
  put(owner, "/v1/settings", {
    version: 1,
    expectedRevision: 0,
    settings: { ...settings(), refusedDetailValues },
  });

describe("refused values that a login sends once (ADR 0061 amendment of 2026-12-30)", () => {
  it("stores them with the owner's shared parts, so another profile reads them too", async () => {
    const laptop = await enrollOwner();
    expect((await write(laptop, [refused])).status).toBe(200);
    const shared = await env.DB.prepare("SELECT document FROM settings WHERE owner_id = ?")
      .bind(laptop.ownerId)
      .first<{ document: string }>();
    expect(JSON.parse(shared!.document)).toMatchObject({ refusedDetailValues: [refused] });
    const profile = await env.DB.prepare("SELECT document FROM profiles WHERE owner_id = ?")
      .bind(laptop.ownerId)
      .first<{ document: string }>();
    expect(JSON.parse(profile!.document)).not.toHaveProperty("refusedDetailValues");
    expect(await (await api(laptop, "/v1/settings")).json()).toMatchObject({
      settings: { refusedDetailValues: [refused] },
    });
  });

  it("refuses an entry that holds the value or the question", async () => {
    const laptop = await enrollOwner();
    for (const entry of [
      { ...refused, value: "synthetic" },
      { ...refused, question: "synthetic" },
      { ...refused, source: { ...refused.source, field: { custom: "synthetic" } } },
    ])
      // oxlint-disable-next-line no-await-in-loop -- each write is checked on its own
      expect((await write(laptop, [entry])).status).toBe(400);
  });
});
