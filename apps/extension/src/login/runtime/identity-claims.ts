import * as v from "valibot";
import { writeConfirmState } from "./confirm-state";
import type { Runtime } from "./state";

// Which values Pateat sent, or was about to send, by the button of a page that only confirms who
// the person is (ADR 0035 amendment of 2026-12-31): once per login, page path and vault field,
// kept in the session's record of confirmation fills before anything is typed. No value is kept.

export const MAX_PRESS_CLAIMS = 200;
export const pressClaimSchema = v.strictObject({
  /** The confirmed login the page came after. */
  login: v.string(),
  tabId: v.number(),
  /** The login's origin, vault connection and item. */
  account: v.string(),
  path: v.string(),
  fieldId: v.string(),
  /**
   * `sent` before anything is typed, and until it is known what became of it; `unsent` when the
   * button was not pressed; `passed` once the tab showed another path; `refused` once the page
   * showed again or an error, or the site signed the tab out.
   */
  state: v.picklist(["sent", "unsent", "passed", "refused"]),
  /** The page sent its form by itself once the value was in, so typing it sends it. */
  itself: v.optional(v.literal(true)),
});
export type PressClaim = v.InferOutput<typeof pressClaimSchema>;
export type PressKey = Omit<PressClaim, "state" | "itself">;

const sameValue = (one: PressKey, other: PressKey) =>
  one.account === other.account && one.path === other.path && one.fieldId === other.fieldId;

/**
 * The claim that keeps `key` from being sent: the login's own, whatever became of it, or one of
 * an earlier login in this browser session whose value the site refused, or may have.
 */
export function barringClaim(rt: Runtime, key: PressKey): PressClaim | undefined {
  const same = rt.confirmFill.presses.filter((entry) => sameValue(entry, key));
  return (
    same.find(({ state }) => state === "refused") ??
    same.find(({ login }) => login === key.login) ??
    same.find(({ state }) => state === "sent")
  );
}

/** Keeps the claim before anything is typed. Undefined when that is not possible. */
export async function claimPress(rt: Runtime, key: PressKey): Promise<PressClaim | undefined> {
  const state = rt.confirmFill;
  if (!state.healthy || barringClaim(rt, key)) return undefined;
  // What went well, or was not sent, bars only its own login.
  const live = new Set(state.proofs.map(({ id }) => id));
  state.presses = state.presses.filter(
    (entry) => live.has(entry.login) || entry.state === "sent" || entry.state === "refused",
  );
  if (state.presses.length >= MAX_PRESS_CLAIMS) return undefined;
  const claim: PressClaim = { ...key, state: "sent" };
  state.presses.push(claim);
  await writeConfirmState(rt);
  return claim;
}

/** Keeps what became of a claim; one that cannot be written still bars its value. */
export async function settlePress(
  rt: Runtime,
  claim: PressClaim,
  state: PressClaim["state"],
  itself = false,
): Promise<void> {
  if (claim.state === state && !itself) return;
  claim.state = state;
  if (itself) claim.itself = true;
  await writeConfirmState(rt).catch(() => undefined);
}
