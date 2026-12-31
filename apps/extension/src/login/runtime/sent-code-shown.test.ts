import { afterEach, describe, expect, it, vi } from "vitest";
import { CODE_WAIT_CLOCK_SLACK_MS } from "../../service/code-waits";
import type { SentCodeWait } from "./sent-code";
import { givenNotice, sentCodeShown, unusedNotice } from "./sent-code-shown";
import type { Runtime } from "./state";

// What the popup is told of a login's wait for a code sent to the person (ADR 0092,
// delivery 7). Synthetic waits only.

const expires = Date.UTC(2026, 11, 11, 10, 0);

function runtime(wait: Partial<SentCodeWait> = {}) {
  const shown: SentCodeWait = {
    handle: { id: "synthetic-wait", expires, site: "login.example", channel: "sms", kind: "code" },
    channel: "sms",
    kind: "code",
    tabId: 1,
    controller: new AbortController(),
    registeredAt: expires - 10 * 60_000,
    ...wait,
  };
  return {
    attempts: new Map([[1, { metadata: { id: "attempt" } }]]),
    sentCodes: new Map([["attempt", shown]]),
    choiceCodes: new Map(),
  } as unknown as Runtime;
}

describe("sentCodeShown", () => {
  afterEach(() => vi.useRealTimers());

  it("shows the wait until the held request would end, a clock slack after its expiry", () => {
    vi.useFakeTimers({ now: expires - 60_000 });
    const rt = runtime();
    expect(sentCodeShown(rt, 1)).toEqual({ channel: "sms", expires });
    vi.setSystemTime(expires + CODE_WAIT_CLOCK_SLACK_MS);
    expect(sentCodeShown(rt, 1)).toEqual({ channel: "sms", expires });
    vi.setSystemTime(expires + CODE_WAIT_CLOCK_SLACK_MS + 1);
    expect(sentCodeShown(rt, 1)).toBeUndefined();
    expect(sentCodeShown(rt, 2)).toBeUndefined();
  });

  it.each([{ arrived: true }, { stopped: true }, { typed: true }, { ended: true }] as const)(
    "shows no wait that no longer waits: %o",
    (state) => {
      vi.useFakeTimers({ now: expires - 60_000 });
      expect(sentCodeShown(runtime(state), 1)).toBeUndefined();
    },
  );
});

describe("givenNotice", () => {
  it("says why a code the service gave the wait was not typed, by the wait's channel", () => {
    expect(givenNotice({ channel: "any", stopped: true })).toEqual({
      channel: "any",
      reason: "stopped",
    });
    expect(givenNotice({ channel: "email", typed: true })).toEqual({
      channel: "email",
      reason: "typed",
    });
    expect(givenNotice({ channel: "sms" })).toEqual({ channel: "sms", reason: "ended" });
    // Only a closed tab says it was closed (ADR 0092 amendment of 2026-12-18).
    expect(givenNotice({ channel: "sms", closed: true })).toEqual({
      channel: "sms",
      reason: "closed",
    });
  });
});

describe("unusedNotice (ADR 0092, delivery 8)", () => {
  const source = { recipient: null, sender: null, via: "site" } as const;
  const any = (value: string | null, url: string | null, channel: "email" | "sms" = "email") =>
    ({ kind: "any", value, url, channel, ...source }) as const;

  it("words an any wait's notice by what arrived, and by its own channel", () => {
    const wait = { channel: "any", kind: "any" } as const;
    // A code alone by SMS, a link alone by email, before the next page was known.
    expect(unusedNotice(wait, any("123456", null, "sms"))).toEqual({
      channel: "sms",
      reason: "ended",
    });
    expect(unusedNotice(wait, any(null, "https://login.example/l"))).toEqual({
      channel: "email",
      kind: "link",
      reason: "ended",
    });
    // Both: the code on a code page, the link on a link page.
    expect(unusedNotice(wait, any("123456", "https://login.example/l"))).toEqual({
      channel: "email",
      reason: "ended",
    });
    expect(
      unusedNotice({ ...wait, link: true }, any("123456", "https://login.example/l"), "unwatched"),
    ).toEqual({ channel: "email", kind: "link", reason: "unwatched" });
    // A code that came for a wait already on the link page is still a code.
    expect(unusedNotice({ ...wait, link: true }, any("123456", null))).toEqual({
      channel: "email",
      reason: "ended",
    });
  });

  it("words a notice without a value by what the wait awaited", () => {
    expect(unusedNotice({ channel: "email", kind: "link" }, { status: "spoiled" })).toEqual({
      channel: "email",
      kind: "link",
      reason: "spoiled",
    });
    expect(unusedNotice({ channel: "any", kind: "any" }, { status: "ambiguous" })).toEqual({
      channel: "any",
      reason: "ambiguous",
    });
    expect(givenNotice({ channel: "email", kind: "link" })).toEqual({
      channel: "email",
      kind: "link",
      reason: "ended",
    });
  });
});
