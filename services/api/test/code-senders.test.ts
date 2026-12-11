import { env } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { addDevice, api, enrollOwner, put, settings } from "./sync/harness";

// Synthetic sites and senders only.

const sender = (site: string, channel: "email" | "sms", value: string) => ({
  site,
  channel,
  sender: value,
  learnedAt: "2026-12-11T06:00:00.000Z",
});

describe("learned code senders (ADR 0092)", () => {
  it("stores them with the owner's shared parts, for every profile", async () => {
    const laptop = await enrollOwner();
    const profileId = crypto.randomUUID();
    await env.DB.prepare("INSERT INTO profiles (owner_id, id, name) VALUES (?, ?, 'Agent')")
      .bind(laptop.ownerId, profileId)
      .run();
    const agent = await addDevice(laptop.ownerId);
    await env.DB.prepare("UPDATE devices SET profile_id = ? WHERE id = ?")
      .bind(profileId, agent.deviceId)
      .run();
    const codeSenders = [
      sender("claude.ai", "email", "anthropic.com"),
      sender("bank.example", "sms", "BANK"),
    ];
    const created = await put(laptop, "/v1/settings", {
      version: 1,
      expectedRevision: 0,
      settings: { ...settings(), codeSenders },
    });
    expect(created.status).toBe(200);

    const shared = await env.DB.prepare("SELECT document FROM settings WHERE owner_id = ?")
      .bind(laptop.ownerId)
      .first<{ document: string }>();
    expect(JSON.parse(shared!.document)).toMatchObject({ codeSenders });
    const profile = await env.DB.prepare(
      "SELECT document FROM profiles WHERE owner_id = ? AND id = ?",
    )
      .bind(laptop.ownerId, laptop.ownerId)
      .first<{ document: string }>();
    expect(JSON.parse(profile!.document)).not.toHaveProperty("codeSenders");
    expect(await (await api(agent, "/v1/settings")).json()).toMatchObject({
      revision: 1,
      settings: { codeSenders },
    });

    // Leaving them out from another profile removes them for every profile.
    const removed = await put(agent, "/v1/settings", {
      version: 1,
      expectedRevision: 1,
      settings: settings("agent.example"),
    });
    expect(removed.status).toBe(200);
    const read = await (await api(laptop, "/v1/settings")).json<{ settings: object }>();
    expect(read.settings).not.toHaveProperty("codeSenders");
  });

  it("refuses a duplicate sender, a bad site or sender, or another field", async () => {
    const laptop = await enrollOwner();
    for (const codeSenders of [
      [
        sender("claude.ai", "email", "anthropic.com"),
        sender("claude.ai", "email", "anthropic.com"),
      ],
      [sender("bank.example", "sms", "BANK"), sender("bank.example", "sms", "bank")],
      [sender("www.claude.ai", "email", "anthropic.com")],
      [sender("claude.ai", "email", "Anthropic.com")],
      [sender("claude.ai", "email", "192.0.2.1")],
      [sender("bank.example", "sms", " BANK")],
      [{ ...sender("claude.ai", "email", "anthropic.com"), learnedAt: "yesterday" }],
      [{ ...sender("claude.ai", "email", "anthropic.com"), text: "Your code is 123456" }],
    ]) {
      // oxlint-disable-next-line no-await-in-loop -- each write is checked on its own
      const response = await put(laptop, "/v1/settings", {
        version: 1,
        expectedRevision: 0,
        settings: { ...settings(), codeSenders },
      });
      expect(response.status).toBe(400);
    }
  });
});
