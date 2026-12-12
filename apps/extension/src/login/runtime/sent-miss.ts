import { isGeneratedRecipeId, recipeHasRoute, type LoginRecipe } from "@pateat/contracts";
import { probeMode } from "./constants";
import { recipeInUse } from "./generation";
import { passkeyHeld, passwordHeld } from "./item-facts";
import { defaultUsernameHeld, usernameHeld } from "./sent-route";
export { sentRouteMiss } from "./sent-route";
import type { AdmitStartContext } from "./admit-context";
import type { Runtime } from "./state";

// Why the `sent` route was not taken, for the log and the popup (ADR 0092 amendment of
// 2026-12-11): told as `sent-not-taken:<why>` in place of the password route's refusal
// `password-empty:no-passkey`, for an item that holds a username and no password.

/** Why a login is kept from the route before its item is read, or undefined. */
export function sentMissBefore(
  request: { sent?: boolean; sentMiss?: string },
  kept: { handoff: boolean; signInFill: boolean; explicitMethod: unknown; browserSite: boolean },
): string | undefined {
  if (!request.sent) return request.sentMiss ?? "not-allowed";
  if (kept.handoff) return "sso-handoff";
  if (kept.signInFill) return "sign-in-fill";
  if (kept.explicitMethod) return "method-picked";
  if (kept.browserSite) return "passkey-browser-site";
  return undefined;
}

/**
 * The chosen item as the `sent` route reads it: held when it has a username the account
 * may fill and neither a password nor any passkey (`passkeyHeld`, fail closed); otherwise
 * a miss where it holds a username and no password but its passkey search could not
 * finish (`passkey-unknown`), or was not made (`unread`, without `passkeys`), and no miss
 * for an item the route never fits.
 */
export async function sentItemOf<
  Resolved extends {
    connection: Parameters<typeof defaultUsernameHeld>[0] & Parameters<typeof passwordHeld>[0];
    account: Parameters<typeof defaultUsernameHeld>[1] & { connectionId: string };
    binding: { slots: readonly { slot: string; fieldId: string }[] };
  },
>(
  rt: Runtime,
  origin: string,
  recipe: LoginRecipe,
  resolved: Resolved,
  known: { password: boolean },
  passkeys: boolean,
) {
  const has = recipeHasRoute(recipe, "sent");
  const username = has
    ? usernameHeld(resolved.connection, resolved.account, resolved.binding.slots)
    : defaultUsernameHeld(resolved.connection, resolved.account);
  if (!username || known.password || passwordHeld(resolved.connection, resolved.account.itemId))
    return { held: false as const, miss: undefined };
  if (!passkeys) return { held: false as const, miss: "unread" };
  const passkey = await passkeyHeld(rt, { ...resolved.account, origin });
  if (passkey === true) return { held: false as const, miss: undefined };
  if (passkey === undefined) return { held: false as const, miss: "passkey-unknown" };
  return { held: true as const, has, username };
}

/**
 * Whether a login kept from the route before its item was read (`miss`) names it: only for
 * the refusal `password-empty:no-passkey` of a login's first plan (`not-allowed` is a plan
 * on a later page or step), and never on a paused site, whose pick answers
 * `paused-no-password` from that refusal (ADR 0062).
 */
export function sentMissShown(miss: string, refused: { reason: string; detail?: unknown }) {
  return (
    miss !== "paused" &&
    miss !== "not-allowed" &&
    refused.reason === "no-route" &&
    refused.detail === "password-empty:no-passkey"
  );
}

/** The password route's refusal, told as the `sent` route's miss where it applies. */
export function sentNotTaken<Refused extends { ok: false; reason: string }>(
  refused: Refused,
  miss: string,
): Refused {
  return refused.reason === "no-route" &&
    !("unfit" in refused) &&
    "detail" in refused &&
    refused.detail === "password-empty:no-passkey"
    ? { ...refused, detail: `sent-not-taken:${miss}` }
    : refused;
}

/**
 * Which condition kept the repair that would learn a `sent` route the recipe lacks (ADR
 * 0058 A) from starting, in the order `admitStart` checks them, as the refusal's detail
 * `sent-not-taken:repair-<condition>` in place of the password route's, or undefined.
 */
export function sentRepairDetail(
  rt: Runtime,
  ctx: AdmitStartContext,
  deferred: unknown,
  pausedStart: boolean,
): string | undefined {
  const kept: [string, unknown][] = [
    ["resumed", ctx.previous],
    ["switched", ctx.switched],
    ["tab-asks", ctx.ask],
    ["chooser", ctx.chooser],
    ["shown-other", ctx.shownOther],
    ["deferred", deferred],
    ["later-start", ctx.later],
    ["paused", pausedStart],
    ["probe", probeMode && ctx.document.origin === rt.vars.origin],
    ["not-generated", !isGeneratedRecipeId(ctx.recipe.id)],
    ["no-repairs", !rt.generation?.claimRepair || !rt.repairs],
    ["recipe-in-use", recipeInUse(rt, ctx.recipe.id)],
  ];
  const skipped = kept.find(([, value]) => Boolean(value))?.[0];
  return skipped && `sent-not-taken:repair-${skipped}`;
}
