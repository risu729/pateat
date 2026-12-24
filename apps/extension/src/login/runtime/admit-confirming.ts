import { sameLoginDocument } from "@pateat/contracts";
import type { Shown, Readiness, LiveDocument } from "./types";
import { noteConfirmFill } from "./not-started";
import type { Runtime } from "./state";
import { cancelConfirm, sourceOf, type ConfirmWork } from "./confirm-state";
import { startsFor } from "./generation-scope";

/**
 * Answers a document that announces itself while the tab reads or fills a confirmation.
 * Undefined when that work ended, as the tab went on, and the document is admitted.
 */
export async function answerConfirming(
  rt: Runtime,
  confirming: ConfirmWork,
  {
    document,
    token,
    url,
    topUrl,
    shown,
  }: Pick<LiveDocument, "document" | "token" | "url"> & {
    topUrl: string | undefined;
    shown: Shown | undefined;
  },
  /** Whether this announcement is still the document's latest. */
  current: () => boolean,
): Promise<Readiness | undefined> {
  const same = sameLoginDocument(confirming.live.document, document);
  if (
    same &&
    confirming.live.url === url &&
    confirming.live.topUrl === topUrl &&
    confirming.live.token === token
  ) {
    const visit = rt.confirmVisits.get(document.tabId);
    const here =
      !confirming.generation &&
      visit !== undefined &&
      sameLoginDocument(visit.document, document) &&
      visit.path === confirming.live.path;
    if (here) noteConfirmFill(rt, confirming.live, shown, visit, sourceOf(confirming));
    // The page keeps watching the origin's first steps, as for `logged-in` (ADR 0062).
    const starts = await startsFor(rt, document.origin);
    if (!current()) return { ok: false, reason: "stale-document" };
    return {
      ok: false,
      reason: confirming.generation ? "generating" : "confirm-fill",
      starts,
      ...(here ? { confirm: visit.first } : {}),
    };
  }
  // The document moved in place, the tab shows another page, or the frame another
  // document: only the background's work stops. The document's own fill asks the
  // background again before it changes a field, so it stops too, while its content
  // script goes on reading the page for its next announcement.
  if (
    same ||
    document.frameId === confirming.live.document.frameId ||
    (document.frameId === 0 &&
      (confirming.topDocumentId !== document.documentId ||
        (confirming.live.topUrl ?? confirming.live.url) !== url))
  )
    cancelConfirm(rt, document.tabId);
  else return { ok: false, reason: "tab-busy" };
  return undefined;
}
