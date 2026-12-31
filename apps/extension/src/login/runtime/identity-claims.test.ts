import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  barringClaim,
  claimPress,
  MAX_PRESS_CLAIMS,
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

describe("what is kept", () => {
  it("is written before the claim is given, without a value", async () => {
    const rt = runtime();
    const claim = await claimPress(rt, key);
    expect(claim).toEqual({ ...key, state: "sent" });
    expect(written.values).toEqual([
      expect.objectContaining({ presses: [{ ...key, state: "sent" }] }),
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
