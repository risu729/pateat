import {
  loginFieldSource,
  typesUsernameAlone,
  type LoginAttemptMetadata,
  type VaultConnectionMetadata,
} from "@pateat/contracts";
import { loginUsernameFieldId } from "../vault";
import type { AdmitStartContext } from "./admit-context";
import { stopsPastPlan } from "./attempt-state";
import { inOwnStepDocument } from "./sign-in";
import type { Runtime } from "./state";
import type { Execution } from "./types";

// The `sent` route (ADR 0092, delivery 8): an item with a username and neither a password
// nor a passkey types its username on the start page and presses the button that makes
// the site send a code or a sign-in link, tried after every other route.

/**
 * Whether a new login on this page may take the `sent` route: each press makes the site
 * send a mail, so only a new login in the tab's top document does, in any tab, shown or
 * not (ADR 0092 amendment of 2026-12-18), an automatic re-login after a logout included
 * (ADR 0062 A; amendment of 2026-12-20) after a login that signed in, never after one
 * that did not, a resumed login, a paused site, a later step's start (ADR 0049) or an
 * account chooser's login (ADR 0028); `planFor` also keeps it from a login that only
 * fills.
 */
export function sentRouteAllowed(ctx: AdmitStartContext): boolean {
  return sentRouteMiss(ctx) === undefined;
}

/**
 * Whether the login's `sent` route pressed its button and submitted the address alone: no
 * handler of it ran yet, as one that types the sent code would. A failure the site shows
 * then, as an unknown address or a browser check that did not pass, refuses no credential
 * (ADR 0029 amendment of 2026-12-25).
 */
export function addressSubmitted(run: Pick<Execution, "metadata">): boolean {
  const { route, operationEffect, handlers } = run.metadata;
  return route === "sent" && operationEffect === "submit" && handlers.length === 0;
}

/**
 * Whether the login, watched or not, reads the document its `sent` route's press ran in,
 * with only the address submitted (ADR 0029 amendment of 2026-12-24). Without the press in
 * memory, as after a worker restart, it does not.
 */
export function onSentPage(rt: Runtime, run: Execution): boolean {
  return addressSubmitted(run) && inOwnStepDocument(rt, run);
}

/**
 * Whether the login only waits for the person (`formWait`) beside the form its `sent`
 * route's press left shown, or on a page after a failure shown: their own start of another
 * login in the tab then replaces it, as for an address the site does not know (ADR 0029
 * amendments of 2026-12-25).
 */
export const addressWaiting = (
  record: Pick<LoginAttemptMetadata, "id">,
  run: Pick<Execution, "metadata" | "addressWaiting"> | undefined,
): boolean =>
  run?.metadata.id === record.id &&
  run.addressWaiting === true &&
  ["awaiting-result", "reconciling"].includes(run.metadata.state) &&
  (addressSubmitted(run) || run.metadata.failureShown === true);

/**
 * Whether the login opens a sign-in link the site mails after its press (ADR 0092): one on the
 * `sent` route, or, in the tab's own page, one whose `password` route types the username alone
 * and runs from its start to its end, whatever the item holds (amendment of 2026-12-25). A
 * stop just past the plan's last step, as for an item with a passkey and no password, cuts
 * none of its steps (amendment of 2026-12-26).
 */
export function followsSentLink({ recipe, metadata }: Pick<Execution, "recipe" | "metadata">) {
  return (
    metadata.route === "sent" ||
    (metadata.route === "password" &&
      typesUsernameAlone(recipe) &&
      metadata.startStep === undefined &&
      (metadata.stopAt === undefined || stopsPastPlan(metadata)) &&
      metadata.fillOnly !== true &&
      metadata.signInFill !== true &&
      metadata.ssoHandoff !== true &&
      metadata.chooser === undefined &&
      metadata.document.frameId === 0)
  );
}

/** Why `sentRouteAllowed` refuses this login, for the log, or undefined when it allows it. */
export function sentRouteMiss(ctx: AdmitStartContext): string | undefined {
  if (ctx.document.frameId !== 0) return "frame";
  if (ctx.unconfirmed === true) return "relogin-unconfirmed";
  if (ctx.previous !== undefined) return "resumed";
  if (ctx.paused) return "paused";
  if (ctx.later !== undefined) return "later-start";
  if (ctx.chooser !== undefined) return "chooser";
  return undefined;
}

/**
 * Whether the plan's `username` slot reads a field of the item that the account may fill
 * and that holds a value, directly or through a Linked field, from the catalog's value-free
 * `empty` flags. No value is read.
 */
export function usernameHeld(
  connection: Pick<VaultConnectionMetadata, "items">,
  account: { itemId: string; fieldIds: readonly string[] },
  slots: readonly { slot: string; fieldId: string }[],
): boolean {
  const item = connection.items.find((entry) => entry.id === account.itemId);
  const fieldId = slots.find((entry) => entry.slot === "username")?.fieldId;
  if (!item || !fieldId || !account.fieldIds.includes(fieldId)) return false;
  const source = loginFieldSource(item, fieldId);
  return item.fields.some((field) => field.id === source && field.empty !== true);
}

/**
 * Whether the item's built-in username, the one a recipe without the `sent` route would
 * type on it, is a field the account may fill that holds a value, from the catalog's
 * value-free `empty` flags (ADR 0092, delivery 8). No value is read.
 */
export function defaultUsernameHeld(
  connection: Pick<VaultConnectionMetadata, "provider" | "items">,
  account: { itemId: string; fieldIds: readonly string[] },
): boolean {
  const fieldId = loginUsernameFieldId(connection, account.itemId);
  const item = connection.items.find((entry) => entry.id === account.itemId);
  return (
    fieldId !== undefined &&
    account.fieldIds.includes(fieldId) &&
    item?.fields.some((field) => field.id === fieldId && field.empty !== true) === true
  );
}
