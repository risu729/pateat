import * as v from "valibot";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  barringClaim,
  claimPress,
  MAX_PRESS_CLAIMS,
  PASSED_BARS_MS,
  pressClaimSchema,
  settlePress,
  type PressClaim,
  type PressKey,
} from "./identity-claims";
import type { Runtime } from "./state";

// Once per login, page path and vault field (ADR 0035 amendment of 2026-12-31, "Once"): each
// state a claim may have against each way another page may ask, and what is kept of it.
const written = vi.hoisted(() => ({ values: [] as unknown[], fails: false }));
vi.mock("wxt/utils/storage", () => ({
  storage: {
    getItem: async () => null,
    setItem: async (_key: string, value: unknown) => {
      if (written.fails) throw new Error("synthetic storage failure");
      written.values.push(structuredClone(value));
    },
  },
}));
const { createConfirmState } = await import("./confirm-state");

const key: PressKey = {
  login: "login-1",
  tabId: 1,
  account: "synthetic-account",
  path: "/confirm",
  fieldId: "login.password",
};
/** A runtime whose logins `live` are the ones still known. */
function runtime(live: readonly string[] = ["login-1"], presses: PressClaim[] = []) {
  const confirmFill = createConfirmState();
  confirmFill.proofs = live.map((id) => ({
    id,
    tabId: 1,
    origin: "https://login.example",
    connectionId: "synthetic-connection",
    itemId: "synthetic-item",
  }));
  confirmFill.presses = presses;
  return { confirmFill } as unknown as Runtime;
}
beforeEach(() => {
  written.values = [];
  written.fails = false;
});

const states = ["sent", "unsent", "passed", "refused"] as const;
describe("a claim bars", () => {
  // Its own login whatever became of it; a later one only where the value was, or may have
  // been, refused.
  const table: Record<(typeof states)[number], { same: boolean; later: boolean }> = {
    sent: { same: true, later: true },
    unsent: { same: true, later: false },
    passed: { same: true, later: false },
    refused: { same: true, later: true },
  };
  for (const state of states) {
    it.each([
      ["the same login", { login: "login-1" }, table[state].same],
      ["a later login", { login: "login-2" }, table[state].later],
      ["a login of another tab", { login: "login-2", tabId: 2 }, table[state].later],
      ["another path", { path: "/other" }, false],
      ["another vault field", { fieldId: "custom.1" }, false],
      ["another account", { account: "synthetic-other" }, false],
    ] as const)(`when ${state}, %s: %#`, async (_name, change, bars) => {
      const claim: PressClaim = { ...key, state };
      const rt = runtime(["login-1", "login-2"], [claim]);
      const asked = { ...key, ...change };
      expect(barringClaim(rt, asked)).toBe(bars ? claim : undefined);
      expect((await claimPress(rt, asked)) === undefined).toBe(bars);
    });
  }
  it("names a refusal before anything else that is kept of the value", () => {
    const refused: PressClaim = { ...key, login: "login-0", state: "refused" };
    const rt = runtime(["login-1"], [{ ...key, state: "passed" }, refused]);
    expect(barringClaim(rt, key)).toBe(refused);
  });
});

describe("without a login, a claim", () => {
  const { login: _login, ...apart } = key;
  const ago = (ms: number) => Date.now() - ms;
  it.each<[string, Partial<PressClaim>, boolean]>([
    ["that was refused, however long ago", { state: "refused", at: ago(1e9) }, true],
    ["that a login had refused", { state: "refused", login: "gone" }, true],
    ["whose outcome is not known, however long ago", { state: "sent", at: ago(1e9) }, true],
    ["of another tab whose outcome is not known", { state: "sent", tabId: 2 }, true],
    ["of a login whose outcome is not known", { state: "sent", login: "gone" }, true],
    ["that went through just now", { state: "passed", at: ago(PASSED_BARS_MS - 5000) }, true],
    ["that a login had go through just now", { state: "passed", at: ago(0), login: "gone" }, true],
    ["that went through as the clock was ahead", { state: "passed", at: ago(-1e9) }, true],
    ["that went through before", { state: "passed", at: ago(PASSED_BARS_MS + 5000) }, false],
    ["of an earlier version that went through", { state: "passed", login: "gone" }, false],
    ["that was not pressed", { state: "unsent", at: ago(0) }, false],
  ])("%s, bars: %#", async (_name, change, bars) => {
    const claim: PressClaim = { ...apart, state: "sent", ...change };
    const rt = runtime([], [claim]);
    expect(barringClaim(rt, apart)).toBe(bars ? claim : undefined);
    expect((await claimPress(rt, apart)) === undefined).toBe(bars);
    // What no longer bars anything is not kept.
    expect(rt.confirmFill.presses).toHaveLength(1);
  });
  it.each([
    ["refused", true],
    ["sent", true],
    ["passed", false],
    ["unsent", false],
  ] as const)("that is %s bars a later login: %s", (state, bars) => {
    const claim: PressClaim = { ...apart, state, at: Date.now() };
    expect(barringClaim(runtime(["login-1"], [claim]), key)).toBe(bars ? claim : undefined);
  });
  it("of the tab itself is named before another tab's", () => {
    const own: PressClaim = { ...apart, state: "sent" };
    const rt = runtime([], [{ ...own, tabId: 2 }, own]);
    expect(barringClaim(rt, apart)).toBe(own);
  });
  it("of the earlier shape is still read", () => {
    expect(v.safeParse(pressClaimSchema, { ...key, state: "passed", itself: true }).success).toBe(
      true,
    );
  });
});

describe("what is kept", () => {
  it("is written before the claim is given, without a value", async () => {
    const rt = runtime();
    const claim = await claimPress(rt, key);
    const at = expect.any(Number) as number;
    expect(claim).toEqual({ ...key, state: "sent", at });
    expect(written.values).toEqual([
      expect.objectContaining({ presses: [{ ...key, state: "sent", at }] }),
    ]);
    await settlePress(rt, claim!, "refused", true);
    expect(written.values.at(-1)).toMatchObject({
      presses: [{ ...key, state: "refused", itself: true }],
    });
  });
  it("gives no claim that cannot be written", async () => {
    written.fails = true;
    await expect(claimPress(runtime(), key).catch(() => undefined)).resolves.toBeUndefined();
  });
  it("still bars a value whose refusal cannot be written", async () => {
    const rt = runtime(["login-1", "login-2"]);
    const claim = await claimPress(rt, key);
    written.fails = true;
    await settlePress(rt, claim!, "refused");
    expect(barringClaim(rt, { ...key, login: "login-2" })).toBe(claim);
  });
  it("is dropped of a login that is gone, unless the value was or may have been refused", async () => {
    const old = states.map((state): PressClaim => ({
      ...key,
      login: "gone",
      path: `/${state}`,
      state,
    }));
    const rt = runtime(["login-1"], old);
    await claimPress(rt, key);
    expect(rt.confirmFill.presses.map(({ path }) => path)).toEqual([
      "/sent",
      "/refused",
      "/confirm",
    ]);
  });
  it("is never more than its limit, past which nothing is pressed", async () => {
    const full = Array.from({ length: MAX_PRESS_CLAIMS }, (_, index): PressClaim => ({
      ...key,
      path: `/${index}`,
      state: "refused",
    }));
    const rt = runtime(["login-1"], full);
    expect(await claimPress(rt, key)).toBeUndefined();
    expect(rt.confirmFill.presses).toHaveLength(MAX_PRESS_CLAIMS);
  });
});
