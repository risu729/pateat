// A page that resets a password and asks for an authenticator app's code on the way (ADR 0035
// amendment of 2027-01-02): the code goes into its one empty field, by the same path and the same
// checks as a verification page's fill. Nothing else is filled and nothing is pressed.
import { TOTP_HANDLER_SLOT, type LoginFieldTarget, type LoginRecipe } from "@pateat/contracts";
import { browser } from "wxt/browser";
import { clearChoice, offerChoice } from "./choice";
import { choose } from "./choice-save";
import { runConfirmWork } from "./confirm-admit";
import {
  eligibleItem,
  provenLogins,
  resetCodePage,
  type ConfirmCodePage,
} from "./confirm-code-account";
import { resetClaim } from "./confirm-fill";
import { confirmPickFor } from "./confirm-pick-scope";
import { shownAccount } from "./confirm-shown";
import {
  confirmBusy,
  confirmScopeKey,
  hasConfirmClaim,
  pressPending,
  type ConfirmStop,
  type NoAccount,
} from "./confirm-state";
import { recordFor } from "./hold";
import { settleConfirmFill } from "./not-started";
import { codeFieldOf, frameKey } from "./steps";
import type { Runtime } from "./state";
import type { LiveDocument } from "./types";

/** The page as a recipe with one step, which is made for its one fill and never stored. */
const resetRecipe = ({ document, path }: LiveDocument, target: LoginFieldTarget): LoginRecipe => ({
  version: 1,
  id: "reset-page",
  revision: 1,
  origin: document.origin,
  pageKind: "confirm",
  slots: [TOTP_HANDLER_SLOT],
  maxSubmissions: 1,
  steps: [{ kind: "fill", path, effect: "prepare", fields: [{ slot: TOTP_HANDLER_SLOT, target }] }],
});

type Account = { connectionId: string; itemId: string };

/** What is known of whose password the page resets. */
type Found =
  /** With `only`, the page's one match, which another may join once the vault changes. */
  | { account: Account; only?: true }
  /** The accounts that the person or the agent may choose from. */
  | { candidates: Account[] }
  | { stoppedAt: NoAccount };

const sameAccount = (one: Account, other: Account) =>
  one.connectionId === other.connectionId && one.itemId === other.itemId;

/**
 * The account whose password the page resets, the first that holds: the one the tab is signed in
 * with by a login of the site; the one a login here would use because the person picked it, an
 * agent named it or it is the only match; of several, the one whose username the page shows, the
 * one of the tab's last login, which the reset often follows, or the site's default. Else those
 * to choose from, as also where an agent's names leave it open, or why no account is known.
 * An item that asks for the master password is the account too: the fill then stops, and no
 * other account's code goes in instead.
 */
async function resetAccount(
  rt: Runtime,
  page: ConfirmCodePage,
  here: () => LiveDocument | undefined,
): Promise<Found> {
  const { live, snapshot } = page;
  const { tabId, origin } = live.document;
  const usable = async ({ connectionId, itemId }: Account) =>
    (await eligibleItem(rt, page, { origin, connectionId, itemId }, true)) !== undefined;
  const [login, ...others] = provenLogins(rt, live);
  if (
    login &&
    others.every(({ account }) => sameAccount(account, login.account)) &&
    // An item of another origin of the site may not match this page.
    (login.account.origin === origin || (await usable(login.account)))
  )
    return { account: login.account };
  const chosen = await choose(rt, snapshot, live);
  const refused = "reason" in chosen;
  if (refused && (chosen.reason !== "account-ambiguous" || !chosen.candidates?.length)) {
    const { reason, detail } = chosen;
    return { stoppedAt: `no-account:${reason}${detail ? `:${detail}` : ""}` };
  }
  const candidates = refused ? [...(chosen.candidates ?? [])] : [];
  if (refused && chosen.named) return { candidates };
  if (!refused && chosen.source !== "default")
    return { account: chosen, ...(chosen.source === "match" ? { only: true as const } : {}) };
  if (!here()) return { candidates: [] };
  const found = await shownAccount(rt, live, here);
  if (found?.shown.source === "shown") return { account: found.shown.account };
  const tried = recordFor(rt, tabId, origin)?.account;
  if (tried && (await usable(tried))) return { account: tried };
  return refused ? { candidates } : { account: chosen };
}

/** Whether the account's item makes an authenticator app's code that may be used here. */
async function makesCode(
  rt: Runtime,
  page: ConfirmCodePage,
  account: Account,
  recipe: LoginRecipe,
): Promise<boolean> {
  const { origin } = page.live.document;
  const own = await eligibleItem(rt, page, { origin, ...account });
  const field = own && codeFieldOf(own.connection, account.itemId, [], recipe);
  // One that may not be used at all says so itself, as the fill stops.
  return !own || (field !== undefined && own.fieldIds.includes(field));
}

/**
 * The page on `path` of `live` resets a password and shows the one empty field `target` for an
 * authenticator app's code. It is filled once per document and path. A login that ended in the
 * tab, or only waits for its result, does not hold it: a reset often follows one that failed.
 */
export async function fillResetCode(
  rt: Runtime,
  live: LiveDocument,
  path: string,
  target: LoginFieldTarget,
): Promise<void> {
  const { tabId, frameId, documentId, origin } = live.document;
  const page = await resetCodePage(rt, live);
  const here = () =>
    rt.documents.get(frameKey(live.document)) === live && live.path === path ? live : undefined;
  const held = () =>
    !here() ||
    confirmPickFor(rt, live) !== undefined ||
    pressPending(rt, tabId) ||
    confirmBusy(rt, tabId) ||
    hasConfirmClaim(rt, resetClaim(live));
  if (page?.live.path !== path) return;
  // The page took this path in place: it announces itself there and tells of its field again.
  if (page.live !== live) {
    await browser.tabs
      .sendMessage(tabId, { version: 1, type: "login.reconnect" }, { frameId, documentId })
      .catch(() => undefined);
    return;
  }
  if (held()) return;
  const found = await resetAccount(rt, page, here);
  if (held()) return;
  const stop = (stoppedAt: ConfirmStop | NoAccount) =>
    settleConfirmFill(rt, live, path, "confirm-fill-stopped", false, "reset", stoppedAt);
  if ("stoppedAt" in found) return stop(found.stoppedAt);
  if ("candidates" in found) {
    // The popup offers no choice beside a login's record; the agent of a managed browser may
    // still name an account.
    if (!rt.options.agentAccounts && recordFor(rt, tabId, origin))
      return stop("no-account:account-ambiguous");
    offerChoice(rt, live.document, found.candidates.slice(0, 100));
    return;
  }
  // A choice offered here before is made by now.
  if (rt.pending.get(tabId)?.document.documentId === documentId) clearChoice(rt, tabId);
  const { connectionId, itemId } = found.account;
  const account = { origin, connectionId, itemId };
  const recipe = resetRecipe(live, target);
  const makes = await makesCode(rt, page, account, recipe);
  if (held()) return;
  if (!makes) return stop("no-code");
  runConfirmWork(
    rt,
    { live, document: live.document, key: frameKey(live.document) },
    {
      live,
      id: "reset",
      account,
      shown: "reset",
      ...(found.only ? { onlyScope: confirmScopeKey(page.snapshot) } : {}),
    },
    recipe,
    resetClaim(live),
  );
}
