import {
  continuesRecipe,
  extendsRecipe,
  type LoginAttemptMetadata,
  type LoginRecipe,
} from "@pateat/contracts";
import type { ListOffer } from "./types";

/**
 * Which revision of its recipe a resumed login goes on with, where the recipe now has
 * another one than its record, or `none` when the login ends.
 * - `next`: the newer revision only adds handlers or markers (ADR 0027).
 * - `recorded`: the login's own, `held` by this worker. The cache lags behind it, or the
 *   newer one goes on after its last step: that revision is taken over on the page, after
 *   the same checks as an answer to the continuation (ADR 0018).
 * After a restart this worker holds none to compare.
 */
export function runningRevision(
  previous: Pick<
    LoginAttemptMetadata,
    "operationEffect" | "operationId" | "stepIndex" | "stepCount" | "signInFill" | "continuation"
  >,
  held: LoginRecipe | undefined,
  next: LoginRecipe,
): "next" | "recorded" | "none" {
  if (!held) return "none";
  if (next.revision < held.revision) return "recorded";
  if (extendsRecipe(held, next)) return "next";
  if (previous.stepIndex + 1 !== previous.stepCount) return "none";
  const { continuation } = previous;
  // The final advance ran, or a sign-in fill waits for the page after its last step.
  const after =
    previous.operationEffect === "advance" ||
    (previous.signInFill === true &&
      continuation !== undefined &&
      "after" in continuation &&
      continuation.after === previous.stepIndex);
  if (after && continuesRecipe(held, next)) return "recorded";
  // The page replaces the final advance click the login stands at, with its request
  // recorded and nothing in flight (ADR 0018 amendment of 2026-11-03).
  const before =
    previous.operationId === undefined &&
    continuation !== undefined &&
    "before" in continuation &&
    continuation.before === previous.stepIndex;
  return before && continuesRecipe(held, next, { replacesLast: true }) ? "recorded" : "none";
}

type List = Pick<ListOffer, "names" | "other" | "otherMiss">;

/**
 * Whether a list of accounts, or a page that asks for an identifier alone, is held back from
 * generation because its site is signed in, and the reason to log, if any. The page right
 * after a sign-in is never sent as a list (ADR 0028) or for an identifier alone (ADR 0016),
 * such as a profile page with an email field; its sign-in entry is refused later. Nor is a
 * list while another tab's login of the origin authenticated within the hour, as on a
 * signed-in dashboard listing the site's accounts by email opened in a new tab, unless the
 * tab asks for an account (ADR 0028, owner 2026-10-17). **Log in now** sends both.
 */
export function heldBackSignedIn(page: {
  list: List | undefined;
  /** The page asks for an identifier alone. */
  identifier: boolean;
  /** The page also offers a sign-in entry. */
  entry: boolean;
  manual: boolean;
  /** The tab asks for an account. */
  asking: boolean;
  afterSignIn: boolean;
  elsewhere: boolean;
}): { log: "after-sign-in" | "signed-in-elsewhere" | undefined } | undefined {
  const { list } = page;
  if (page.manual) return undefined;
  if (list) {
    const held = page.afterSignIn
      ? "after-sign-in"
      : page.elsewhere && !page.asking
        ? "signed-in-elsewhere"
        : undefined;
    // Logged for a list with an email, one with a control for another account, or an
    // offered entry only: short texts alone are ordinary browsing.
    if (held) return { log: !list.names || list.other || page.entry ? held : undefined };
  }
  return page.identifier && page.afterSignIn ? { log: "after-sign-in" } : undefined;
}

/**
 * Whether a sign-in form or list of accounts is sent for generation, from the matching
 * vault items (`scope`) and what their usernames say of the list (`listed`, read where
 * both are there). A list by names is sent only when one names a matching item's username
 * or it has a control for another account. A list on a page whose path holds a username is
 * not sent: the page would be refused as `username-shown` once read (owner 2026-10-12 19:45
 * UTC).
 */
export function sendsPage<Scope extends object>(
  scope: Scope | undefined,
  list: List | undefined,
  listed: { names: string[]; inPath: boolean; email: boolean } | undefined,
):
  | {
      /** The page is sent for these items. */
      scope: Scope;
      /** The shown texts to hide from the page sent, of a list only. */
      names: string[] | undefined;
    }
  | {
      scope: undefined;
      /** Why the list names no account, or undefined when the vault said nothing of it. */
      miss: string | undefined;
      /** No shown name fits an item, so a passkey button beside the list is sent alone. */
      button: boolean;
      /** The page may still be sent as the site's sign-in entry. */
      entry: boolean;
    } {
  const names = list?.names ? listed?.names : undefined;
  // The page shows a control to sign in with another account (ADR 0028, owner 2026-10-12
  // 19:11 UTC), as Instagram's list of a profile whose username is not the item's: then
  // every shown text is hidden from the page sent, as a possible account name, and the
  // login continues through that control.
  const otherOnly = !names?.length && list?.names && list.other ? list.names : undefined;
  // A list by email lists no account a matching item's username that is not an email can
  // be chosen by: it is sent only for its control for another account.
  const unmatched = list && !list.names && !list.other && listed?.email === false;
  const inPath = listed?.inPath === true;
  if (scope && !inPath && !unmatched && (!list?.names || names?.length || otherOnly))
    return { scope, names: list && (otherOnly ?? names ?? []) };
  return {
    scope: undefined,
    miss: inPath
      ? "username-in-path"
      : unmatched
        ? "no-email-username"
        : list?.names && scope
          ? (list.otherMiss ?? "no-name-match")
          : undefined,
    button: !!list?.names && !inPath && !names?.length && !otherOnly,
    entry: !inPath && !!list?.names,
  };
}
