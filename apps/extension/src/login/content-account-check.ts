import type { LoginTarget } from "@pateat/contracts";
import { fillShowsNone, fillShowsOther, pressShowsOther } from "../page/accounts";
import { settled } from "../page/quiet";
import type { ExecuteCommand } from "./content-command";
import type { ContentSession } from "./content-session";
import {
  accountQuietMs,
  accountReserveMs,
  accountWaitMs,
  clearTyped,
  loadOrLimit,
  pagePath,
  switchFinder,
  switchTimeoutMs,
} from "./content-dom";

/** Why an operation stopped while it waited for the page to load. */
type Stop = "document-cancelled" | "operation-expired" | "page-changed";

/**
 * The account checks of one native operation (`executeNative`): its answer when the page
 * shows another account (`otherAccount`), and the check a fill left to the next click or
 * Enter (`deferredAccount`, ADR 0049 amendment of 2026-11-03), with its wait for the
 * page's load (`deferredLoad`) and the check itself (`deferredOther`), and a click's own
 * check (`clickOther`, ADR 0049 amendment of 2026-12-19). `fail` builds the operation's
 * failure, as `nativeStep`'s does.
 */
export function accountChecks<Failure extends object>(
  context: ContentSession,
  command: Pick<ExecuteCommand, "operation" | "account" | "accountSwitch" | "otherSwitch">,
  fail: (reason: "wrong-account" | "cancelled", detail?: Stop) => Failure,
) {
  const { operation } = command;
  // The page shows another account: its switch, the recipe's or the page's own (ADR
  // 0078), is clicked only by `login.switch`, once the background has recorded it.
  const otherAccount = (switches: {
    accountSwitch?: LoginTarget | undefined;
    otherSwitch?: true | undefined;
  }) => {
    const find = switchFinder(switches);
    const found = find?.() ?? [];
    const element = found.length === 1 ? found[0] : undefined;
    if (find && element instanceof HTMLElement) {
      context.pendingSwitch = {
        operationId: operation.operationId,
        attemptId: operation.attemptId,
        element,
        find,
        path: pagePath(),
        expiresAt: Date.now() + switchTimeoutMs,
      };
      return { ...fail("wrong-account"), switchable: true as const };
    }
    return fail("wrong-account");
  };
  const nothingShown = (deferred: NonNullable<typeof context.deferredAccount>) =>
    fillShowsNone(document, deferred);
  /**
   * Before a click or Enter's own checks: while a fill left its account check to it
   * (`deferredAccount`) and the page still shows no identifier and has not loaded, waits
   * for `load`, at most `accountWaitMs` and until `accountReserveMs` before the operation
   * expires (ADR 0082), or the document's cancel. With `always`, as for Enter (ADR 0064
   * amendment of 2026-12-24), any page that has not loaded is waited for. A wait that ran
   * out goes on.
   */
  const deferredLoad = async (always = false) => {
    const deferred = context.deferredAccount;
    if (document.readyState === "complete" || !(always || (deferred && nothingShown(deferred))))
      return undefined;
    await loadOrLimit(
      context.waits.signal,
      Math.max(0, Math.min(accountWaitMs, operation.expiresAt - accountReserveMs - Date.now())),
    );
    if (context.sso.cancelled(operation.attemptId)) return fail("cancelled", "document-cancelled");
    if (Date.now() >= operation.expiresAt) return fail("cancelled", "operation-expired");
    if (operation.step.path !== pagePath()) return fail("cancelled", "page-changed");
    return undefined;
  };
  /**
   * The check a fill left to this click or Enter, run with no wait just before the press:
   * on another account the values the fill typed are cleared and nothing is pressed. It
   * is used up by a submitting press or once the page shows an identifier; an advance
   * on a page that still shows none leaves it for the next press.
   */
  const deferredOther = (submit: boolean) => {
    const deferred = context.deferredAccount;
    if (!deferred) return undefined;
    if (!submit && nothingShown(deferred)) return undefined;
    context.deferredAccount = undefined;
    const other = fillShowsOther(document, deferred);
    deferred.username = "";
    if (!other) return undefined;
    clearTyped(deferred.inputs);
    return otherAccount(deferred);
  };
  /**
   * Before a fill presses the keys of a software keyboard its recipe does not name, whose
   * page may submit at the last one, so before the click a fill left its check to (ADR 0067
   * amendment of 2026-12-31): while the page shows no identifier, waits for it to settle, as
   * a fill on a keypad the recipe names does, once in a fill, then checks. A stop for
   * another account clears what the fill typed before.
   */
  let waited = false;
  const deferredBeforeKeys = async () => {
    const deferred = context.deferredAccount;
    if (!deferred) return undefined;
    if (!waited && nothingShown(deferred)) {
      waited = true;
      await settled(
        document,
        accountQuietMs,
        Math.min(Date.now() + accountWaitMs, operation.expiresAt - accountReserveMs),
      );
      if (context.sso.cancelled(operation.attemptId))
        return fail("cancelled", "document-cancelled");
      if (Date.now() >= operation.expiresAt) return fail("cancelled", "operation-expired");
      if (operation.step.path !== pagePath()) return fail("cancelled", "page-changed");
    }
    const other = deferredOther(false);
    return other && { ...other, mutation: "none" as const };
  };
  /**
   * A click's own check, for a click sent with the account, as the press of a login that
   * started at a `passkey` handler (ADR 0049 amendment of 2026-12-19): run just before the
   * press of `element`, with no wait, on the account shown beside it and in the page's
   * header, navigation and first headings (`pressShowsOther`). Another account shown there
   * presses nothing and ends `wrong-account`; the background sends no switch with such a
   * click. None shown, or the item's own, presses.
   */
  const clickOther = (element: Element) => {
    const { account } = command;
    if (operation.step.kind !== "click" || !account) return undefined;
    const { username } = account;
    account.username = "";
    return pressShowsOther(document, element, username) ? otherAccount(command) : undefined;
  };
  return { otherAccount, deferredLoad, deferredOther, deferredBeforeKeys, clickOther };
}
