import { loginFieldSource, type VaultConnectionMetadata } from "@pateat/contracts";
import type { AdmitStartContext } from "./admit-context";

// The `sent` route (ADR 0092, delivery 8): an item with a username and neither a password
// nor a passkey types its username on the start page and presses the button that makes
// the site send a code or a sign-in link, tried after every other route.

/**
 * Whether a new login on this page may take the `sent` route: each press makes the site
 * send a mail, so only a page the person opened does: the tab's top document, shown in its
 * window (`shownTab`), never a resumed login, an automatic re-login after a logout (ADR
 * 0062 A), a paused site, a later step's start (ADR 0049) or an account chooser's login
 * (ADR 0028); `planFor` also keeps it from a login that only fills.
 */
export function sentRouteAllowed(ctx: AdmitStartContext, shownTab: boolean): boolean {
  return (
    shownTab &&
    ctx.document.frameId === 0 &&
    ctx.relogin !== true &&
    ctx.previous === undefined &&
    !ctx.paused &&
    ctx.later === undefined &&
    ctx.chooser === undefined
  );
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
