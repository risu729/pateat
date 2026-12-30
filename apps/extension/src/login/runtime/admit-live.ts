import { sameLoginDocument } from "@pateat/contracts";
import { observedPath } from "../../observation/path";
import type { LiveDocument } from "./types";
import { previousPage } from "./markers";
import type { Runtime } from "./state";
import type { AdmitContext } from "./admit-context";
import { startsTimeAgain } from "./admit-policy";

/** The document as this announcement shows it, with what it keeps of the earlier one. */
export function nextLive(
  rt: Runtime,
  oldLive: LiveDocument | undefined,
  page: Pick<LiveDocument, "document" | "token" | "url"> & {
    topUrl: string | undefined;
    incognito: boolean | undefined;
  },
  {
    start,
    signIn,
    shown,
    list,
    entryHello,
    unoffered,
  }: Pick<AdmitContext, "start" | "signIn" | "shown" | "list" | "entryHello" | "unoffered">,
  receivedAt: number,
): LiveDocument {
  const { document, token, url, topUrl, incognito } = page;
  const sameDocument = oldLive !== undefined && sameLoginDocument(oldLive.document, document);
  const path = observedPath(new URL(url).pathname);

  const previousUrl = previousPage(rt, document, oldLive, sameDocument, path);

  const pick = rt.picked.get(document.tabId);
  const choosing =
    rt.pending.get(document.tabId)?.document.documentId === document.documentId ||
    (pick?.attemptId === undefined && pick?.documentId === document.documentId);
  const announcing = Boolean(start || signIn || entryHello || list);
  // A sign-in shown without a ready first step counts as showing it again too.
  const showsSignIn = announcing || Boolean(shown && (shown.miss || shown.later || shown.accounts));
  const restart = startsTimeAgain(sameDocument ? oldLive : undefined, {
    path,
    showsSignIn,
    choosing,
  });
  // What the document keeps of its current path: nothing once its time starts again.
  const keepsPath = sameDocument && oldLive.path === path && !restart;
  const now = Date.now();

  return {
    document,
    token,
    url,
    path,
    ...(topUrl ? { topUrl } : {}),
    ...(incognito === undefined ? {} : { incognito }),
    ...(previousUrl ? { previousUrl } : {}),
    // The page after a robot check knows how long it lasted (`soonAfter`).
    ...(oldLive?.robotCheck
      ? {
          robotCheck: sameDocument
            ? oldLive.robotCheck
            : { ...oldLive.robotCheck, until: oldLive.robotCheck.until ?? now },
        }
      : {}),
    // A document announcing again on the same path logs each generation skip once.
    ...(sameDocument && oldLive.matchedAgain ? { matchedAgain: true as const } : {}),
    ...(sameDocument && oldLive.path === path && oldLive.generationSkip
      ? {
          generationSkip: oldLive.generationSkip,
          ...(oldLive.generationSkipDetail
            ? { generationSkipDetail: oldLive.generationSkipDetail }
            : {}),
        }
      : {}),
    ...(sameDocument && oldLive.path === path && oldLive.notStarted
      ? { notStarted: oldLive.notStarted }
      : {}),
    // Its content script compares the account the page names once.
    ...(sameDocument && oldLive.token === token && oldLive.siteAsked
      ? { siteAsked: true as const }
      : {}),
    // A secret answer reported on this path, until the path offers a sign-in form instead.
    ...(signIn?.path !== path &&
    ((unoffered?.path === path && unoffered.why === "text-answer") ||
      (sameDocument && oldLive.path === path && oldLive.textAnswer))
      ? { textAnswer: true as const }
      : {}),
    seenAt: sameDocument ? oldLive.seenAt : now,
    // When it first announced a sign-in on this path, for the local log (ADR 0019).
    ...(announcing
      ? { shownAt: (keepsPath && oldLive.shownAt) || receivedAt }
      : keepsPath && oldLive.shownAt !== undefined
        ? { shownAt: oldLive.shownAt }
        : {}),
    // A new object, so time a request of the earlier one adds later stays with it.
    timing:
      sameDocument && !restart
        ? oldLive.timing
        : { since: receivedAt, serviceMs: 0, networkMs: 0, personMs: 0 },
    // Kept until the document shows a sign-in that starts the time again, so a sign-in it
    // shows later on a path it moved to after the login still does.
    ...(sameDocument && oldLive.loginStarted && !(restart && showsSignIn)
      ? { loginStarted: true as const }
      : {}),
    ...(sameDocument && oldLive.path === path && oldLive.entryRefusals
      ? { entryRefusals: oldLive.entryRefusals }
      : {}),
    ...(sameDocument && oldLive.path === path && oldLive.timedOut
      ? { timedOut: oldLive.timedOut }
      : {}),
    ...(sameDocument && oldLive.path === path && oldLive.entryPast
      ? { entryPast: true as const }
      : {}),
    // Kept while the document reports nothing else of this path, as once its entry is stored.
    ...(shown?.path === path && shown.opens
      ? { opens: shown.opens }
      : sameDocument && oldLive.path === path && oldLive.opens && !announcing && !shown
        ? { opens: oldLive.opens }
        : {}),
  };
}
