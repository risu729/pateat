import { afterEach, describe, expect, it, vi } from "vitest";
import { CODE_WAIT_CLOCK_SLACK_MS } from "../../service/code-waits";
import type { SentCodeWait } from "./sent-code";
import { givenNotice, sentCodeShown } from "./sent-code-shown";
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
  });
});
