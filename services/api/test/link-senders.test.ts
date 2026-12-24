import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { enrollOwner, api, put, settings } from "./sync/harness";

// Synthetic sites and senders only.

const sender = (site: string, domain: string) => ({
  site,
  domain,
  addedAt: "2026-12-24T06:00:00.000Z",
});

describe("senders whose links are always opened (ADR 0092 amendment of 2026-12-24)", () => {
  it("stores them with the owner's shared parts, and leaving them out removes them", async () => {
    const laptop = await enrollOwner();
    const linkSenders = [sender("site.example", "mail.sender.example")];
    const created = await put(laptop, "/v1/settings", {
      version: 1,
      expectedRevision: 0,
      settings: { ...settings(), linkSenders },
    });
    expect(created.status).toBe(200);
    const shared = await env.DB.prepare("SELECT document FROM settings WHERE owner_id = ?")
      .bind(laptop.ownerId)
      .first<{ document: string }>();
    expect(JSON.parse(shared!.document)).toMatchObject({ linkSenders });
    const profile = await env.DB.prepare("SELECT document FROM profiles WHERE owner_id = ?")
      .bind(laptop.ownerId)
      .first<{ document: string }>();
    expect(JSON.parse(profile!.document)).not.toHaveProperty("linkSenders");
    expect(await (await api(laptop, "/v1/settings")).json()).toMatchObject({
      settings: { linkSenders },
    });
    const removed = await put(laptop, "/v1/settings", {
      version: 1,
      expectedRevision: 1,
      settings: settings(),
    });
    expect(removed.status).toBe(200);
    const read = await (await api(laptop, "/v1/settings")).json<{ settings: object }>();
    expect(read.settings).not.toHaveProperty("linkSenders");
  });

  it("refuses a duplicate, a host that is no site, or a sender that is no plain domain", async () => {
    const laptop = await enrollOwner();
    const good = sender("site.example", "mail.sender.example");
    for (const linkSenders of [
      [good, good],
      [sender("app.site.example", "mail.sender.example")],
      [sender("site.example", "Mail.sender.example")],
      [sender("site.example", "192.0.2.1")],
      [{ ...good, url: "https://site.example/magic" }],
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- each write is checked on its own
      const response = await put(laptop, "/v1/settings", {
        version: 1,
        expectedRevision: 0,
        settings: { ...settings(), linkSenders },
      });
      expect(response.status).toBe(400);
    }
  });
});
