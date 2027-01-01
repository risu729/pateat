import { shownConfirmAccount } from "./confirm-shown";
import type { ConfirmWork } from "./confirm-state";
import { signedInByHand } from "./signed-in-by-hand";
import type { Runtime } from "./state";
import { frameKey } from "./steps";

// Whose page one that only confirms the person is, in a tab where Pateat did not log in (ADR 0035
// amendment of 2027-01-01): the account that the confirmation fill found by the page and the vault
// (`confirm-shown.ts`), and no other, asked again right before the press.

/** Why the account is not sure enough for a press, as the worker knows it. */
export function accountUnsure(rt: Runtime, work: ConfirmWork): string | undefined {
  if (work.shown !== "only") return undefined;
  // The page names no account that is this one's, so nothing but the vault says whose it is.
  if (work.otherShown) return "other-account";
  return signedInByHand(rt, work) ? "signed-in-by-hand" : undefined;
}

/** Whether the page and the vault, read anew, still tell the same account in the same way. */
export async function accountStill(rt: Runtime, work: ConfirmWork): Promise<boolean> {
  const { live, account, shown } = work;
  if (!shown) return true;
  const here = () => {
    const page = rt.documents.get(frameKey(live.document));
    return page?.document.documentId === live.document.documentId && page.path === live.path
      ? page
      : undefined;
  };
  const now = await shownConfirmAccount(rt, live, here).catch(() => undefined);
  return (
    now !== undefined &&
    !now.other &&
    now.source === (shown === "username" ? "shown" : shown) &&
    now.account.connectionId === account.connectionId &&
    now.account.itemId === account.itemId &&
    accountUnsure(rt, work) === undefined
  );
}
