import type { LoginAttemptMetadata } from "@pateat/contracts";
import { keep, quietly } from "./session-store";
import { frameKey } from "./steps";
import type { Runtime } from "./state";

/**
 * An ended login whose watch ran out on the page that stopped it, with the tab's first other
 * top document since, which alone may start its last watch (ADR 0027 amendment of 2026-12-25).
 */
export function followedBy(
  metadata: LoginAttemptMetadata,
  documentId: string | undefined,
): LoginAttemptMetadata {
  const { lapsedWatch, document } = metadata;
  return lapsedWatch === undefined ||
    lapsedWatch.next !== undefined ||
    documentId === undefined ||
    documentId === document.documentId
    ? metadata
    : { ...metadata, lapsedWatch: { ...lapsedWatch, next: documentId } };
}

/** The same for a watch that just ran out, with the top document the tab shows now. */
export const followedByShown = (rt: Runtime, metadata: LoginAttemptMetadata) =>
  followedBy(
    metadata,
    rt.documents.get(frameKey({ tabId: metadata.document.tabId, frameId: 0 }))?.document.documentId,
  );

/**
 * Records a top document of a tab, of any origin and whether Pateat runs there or not, as the
 * one after each such login of the tab, so no later page of the site starts that watch.
 */
export function noteNextDocument(rt: Runtime, tabId: number, documentId: string): void {
  for (const stored of [...rt.persisted.values()]) {
    if (stored.document.tabId !== tabId || !stored.lapsedWatch) continue;
    const next = followedBy(stored, documentId);
    if (next === stored) continue;
    const run = rt.attempts.get(tabId);
    if (run?.metadata.id === stored.id) run.metadata = followedBy(run.metadata, documentId);
    void quietly(rt, () => keep(rt, next, false));
  }
}
