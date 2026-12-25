import { finishedLogin, type LoginAttemptMetadata } from "@pateat/contracts";
import type { LiveDocument } from "./types";

/**
 * Whether a login ran on another site than the one the tab shows now, in the page or in one
 * of its frames. The tab left that site, so the login never holds a document of this one.
 */
export const leftSite = (
  record: Pick<LoginAttemptMetadata, "document" | "account" | "pageOrigin">,
  siteOrigin: string,
): boolean => {
  const site = record.document.frameId === 0 ? record.account.origin : record.pageOrigin;
  return site !== undefined && site !== siteOrigin;
};

/**
 * Whether the tab's login, which runs in another frame, keeps this document from its own.
 * Not after a new page of the tab, nor for the page that is read for the login's result
 * because the login's frame went away (ADR 0086).
 */
export const heldByOtherFrame = (
  owner: Pick<LoginAttemptMetadata, "document" | "account" | "pageOrigin"> | undefined,
  page: { frameId: number; siteOrigin: string; newPage: boolean; frameMoved: boolean },
): boolean =>
  owner !== undefined &&
  !leftSite(owner, page.siteOrigin) &&
  owner.document.frameId !== page.frameId &&
  !page.newPage &&
  !page.frameMoved;

/**
 * Whether an announcement of a document the worker knows repeats an earlier one, so nothing
 * is admitted. A document may announce again when its form appears or its URL changes in
 * place, but never while it already carries a login, unless the login finished and the
 * tab's page now watches for its first step again (ADR 0062), the login is watched and its
 * first step shows in a later document (ADR 0027), or the login switched accounts and the
 * document, changed in place, announces itself as a new page (ADR 0078). The last two hold
 * in a frame as in the tab's page (ADR 0086).
 */
export function repeatsAnnouncement(
  announcement: {
    documentId: string;
    /** The document is the tab's page, not a frame of it. */
    top: boolean;
    /** Another content script of the document announced before. */
    otherToken: boolean;
    /** The SSO flow of the tab asked the document to announce its new URL. */
    refreshingSso: boolean;
    /** It announces itself as a new page after an account switch. */
    switchedInPlace: boolean;
    /** It shows a first step on its path, not only a `passkey` handler. */
    showsStart: boolean;
  },
  /** The login the document carries. */
  carried: Pick<LoginAttemptMetadata, "state" | "outcome" | "watch"> | undefined,
): boolean {
  if (announcement.otherToken) return true;
  if (!carried || announcement.refreshingSso) return false;
  const again =
    (announcement.top && finishedLogin(carried)) ||
    (announcement.switchedInPlace &&
      carried.state === "blocked" &&
      carried.outcome === "account-switched") ||
    (carried.watch !== undefined &&
      announcement.showsStart &&
      announcement.documentId !== carried.watch.documentId);
  return !again;
}

/**
 * Whether the document's time for its next login starts again (ADR 0019, owner 2026-11-03):
 * on a new document (`old` is undefined); once a locked vault can be read, since unlocking
 * comes before any login, or once the saved account's item arrived with a vault sync; when the document announces from another path it moved to in
 * place, as a single-page site's route to its sign-in; and when it shows a sign-in again
 * after a login it started, as after a sign-out in place, unless the popup offers it a
 * choice of account or the person picked one, as after a fill-only login, whose next login
 * counts from the login before it.
 */
export const startsTimeAgain = (
  old: Pick<LiveDocument, "reason" | "path" | "loginStarted"> | undefined,
  page: { path: string; showsSignIn: boolean; choosing: boolean },
): boolean =>
  !old ||
  old.reason === "vault-unavailable" ||
  old.reason === "item-missing" ||
  old.reason === "item-unreadable" ||
  old.path !== page.path ||
  (old.loginStarted === true && page.showsSignIn && !page.choosing);
