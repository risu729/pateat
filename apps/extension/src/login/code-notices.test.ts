import { describe, expect, it, vi } from "vitest";
import { CODE_NOTICE_MS, createCodeNotices } from "./code-notices";

// The notices of codes that came for a wait and were not typed (ADR 0092, delivery 7).
function harness() {
  let value: unknown;
  const storage = {
    getValue: vi.fn(async () => value),
    setValue: vi.fn(async (next: unknown) => {
      value = next;
    }),
  };
  let clock = Date.parse("2026-12-11T06:00:00Z");
  const notices = createCodeNotices(storage, () => clock);
  return {
    notices,
    storage,
    stored: () => value,
    advance: (ms: number) => {
      clock += ms;
    },
  };
}

describe("code notices", () => {
  it("gives a site's notice to one read only", async () => {
    const h = harness();
    await h.notices.add("login.example", { channel: "email", reason: "recipient-differs" });
    expect(await h.notices.take("other.example")).toBeUndefined();
    expect(await h.notices.take("login.example")).toEqual({
      channel: "email",
      reason: "recipient-differs",
    });
    expect(await h.notices.take("login.example")).toBeUndefined();
    expect(h.stored()).toEqual([]);
  });

  it("keeps the site's latest notice", async () => {
    const h = harness();
    await h.notices.add("login.example", { channel: "email", reason: "spoiled" });
    await h.notices.add("login.example", { channel: "sms", reason: "typed" });
    expect(await h.notices.take("login.example")).toEqual({ channel: "sms", reason: "typed" });
  });

  it("drops a notice no popup showed within 10 minutes", async () => {
    const h = harness();
    await h.notices.add("login.example", { channel: "email", reason: "ended" });
    h.advance(CODE_NOTICE_MS);
    expect(await h.notices.take("login.example")).toBeUndefined();
  });

  it("holds only the site, channel, reason and time, never a code", async () => {
    const h = harness();
    await h.notices.add("login.example", {
      channel: "email",
      reason: "ended",
      // A caller that passed more would not have it kept.
      ...({ value: "482913", recipient: "person@example.com" } as object),
    } as Parameters<typeof h.notices.add>[1]);
    expect(h.stored()).toEqual([
      { site: "login.example", channel: "email", reason: "ended", at: expect.any(Number) },
    ]);
    expect(JSON.stringify(h.stored())).not.toContain("482913");
  });

  it("writes only when the list changes, as the popup asks each second", async () => {
    const h = harness();
    await h.notices.take("login.example");
    await h.notices.take("login.example");
    expect(h.storage.setValue).not.toHaveBeenCalled();
    // A stored list that is not a notice list is read as none.
    await h.storage.setValue([{ site: "login.example", value: "482913" }]);
    expect(await h.notices.take("login.example")).toBeUndefined();
    expect(h.stored()).toEqual([]);
  });
});
