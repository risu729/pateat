import { describe, expect, it } from "vitest";
import type { LoginAttemptMetadata } from "@pateat/contracts";
import { openStop } from "./attempt-state";
import type { Runtime } from "./state";

const origin = "https://login.example";
const attempt = (given: { stopAt?: number; password?: boolean; ssoHandoff?: true }) =>
  ({
    id: "attempt",
    document: { tabId: 1, origin },
    facts: { password: given.password ?? true, passkey: true },
    ...(given.stopAt === undefined ? {} : { stopAt: given.stopAt }),
    ...(given.ssoHandoff ? { ssoHandoff: true } : {}),
  }) as unknown as LoginAttemptMetadata;
/** The passkey step asked at 10; Pateat answered at `answeredAt`, on `from`. */
const runtime = (answeredAt?: number, from = origin, attemptId = "attempt", opened?: string) =>
  ({
    effects: new Map([[1, { attemptId, requestAt: 10 }]]),
    openedLinks: new Map(opened === undefined ? [] : [[1, opened]]),
    passkeyAnswers: new Map(answeredAt === undefined ? [] : [[`1 ${from}`, { at: answeredAt }]]),
  }) as unknown as Runtime;

describe("the stop of a login that pressed the passkey instead (ADR 0036, 2026-12-25)", () => {
  it("no longer counts once Pateat answered that passkey", () => {
    expect(openStop(runtime(), attempt({ stopAt: 1 }))).toBe(1);
    expect(openStop(runtime(9), attempt({ stopAt: 1 }))).toBe(1);
    expect(openStop(runtime(11), attempt({ stopAt: 1 }))).toBeUndefined();
    expect(openStop(runtime(11), attempt({}))).toBeUndefined();
  });

  it("counts an answer on any of the login's origins, and only this login's", () => {
    const other = "https://id.example";
    expect(openStop(runtime(11, other), attempt({ stopAt: 1 }))).toBe(1);
    expect(openStop(runtime(11, other), attempt({ stopAt: 1 }), [origin, other])).toBeUndefined();
    expect(openStop(runtime(11, origin, "older"), attempt({ stopAt: 1 }))).toBe(1);
  });

  it("no longer counts once this login's mailed link was opened in its tab (ADR 0092)", () => {
    const missing = attempt({ stopAt: 1, password: false });
    expect(openStop(runtime(undefined, origin, "attempt", "attempt"), missing)).toBeUndefined();
    expect(openStop(runtime(undefined, origin, "attempt", "older"), missing)).toBe(1);
  });

  it("always counts before a missing password and for a hand-off", () => {
    expect(openStop(runtime(11), attempt({ stopAt: 1, password: false }))).toBe(1);
    expect(openStop(runtime(11), attempt({ stopAt: 1, ssoHandoff: true }))).toBe(1);
  });
});
