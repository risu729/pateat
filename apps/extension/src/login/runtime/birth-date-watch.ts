import type { LoginAttemptMetadata } from "@pateat/contracts";
import { send } from "./attempt";
import { hasConfirmAuthentication } from "./confirm-state";
import { recordFor } from "./hold";
import type { Runtime } from "./state";
import { frameKey } from "./steps";
import type { LiveDocument } from "./types";

// Which top documents look for a page that asks only for the birth date (ADR 0035 amendment of
// 2026-12-31); `confirm-birth-date.ts` fills one.

/** The tab's confirmed login of the document's own origin. */
export function loginHere(
  rt: Runtime,
  tabId: number,
  origin: string,
): LoginAttemptMetadata | undefined {
  const record = recordFor(rt, tabId, origin);
  return record && hasConfirmAuthentication(rt, record) ? record : undefined;
}

/** Has the tab's top document look for such a page, once a login of its origin signed in there. */
export function watchBirthDate(rt: Runtime, tabId: number): void {
  void rt.confirmFill.loaded
    .then(() => {
      const live = rt.documents.get(frameKey({ tabId, frameId: 0 }));
      return live && loginHere(rt, tabId, live.document.origin)
        ? send(rt, live, { type: "login.birth-date.watch" })
        : undefined;
    })
    .catch(() => undefined);
}

/**
 * The tab's top document announced itself. The first one at another path may be the site's
 * sign-in page, which answers the last submit (`birthDateSignedOut`); any page after it is none.
 */
export function birthDateMoved(rt: Runtime, { document, path }: LiveDocument): void {
  const submitted = rt.birthDates.submitted.get(document.tabId);
  if (submitted) {
    const { documentId } = document;
    const { next } = submitted;
    if (
      submitted.origin !== document.origin ||
      (next && !(next.documentId === documentId && next.path === path))
    )
      rt.birthDates.submitted.delete(document.tabId);
    else if (submitted.path !== path) submitted.next = { documentId, path };
  }
  const waits = rt.birthDates.waiting.get(document.tabId);
  if (waits && waits.documentId !== document.documentId)
    rt.birthDates.waiting.delete(document.tabId);
  watchBirthDate(rt, document.tabId);
}
