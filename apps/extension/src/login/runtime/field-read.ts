import { LOGIN_OPERATION_MS } from "@pateat/contracts";
import { frameKey } from "./steps";
import { current } from "./attempt";
import type { LoginFieldPage, LoginFieldRequest } from "../vault";
import type { Execution } from "./types";
import type { Runtime } from "./state";

/** A read that took longer than its login waits for one. Its late value is dropped. */
export const READ_EXPIRED = Symbol("read-expired");

function pageOf(rt: Runtime, run: Execution): LoginFieldPage | undefined {
  if (!current(rt, run)) return undefined;
  const { document, url, topUrl, incognito } = run.live;
  const top =
    document.frameId === 0
      ? document
      : rt.documents.get(frameKey({ tabId: document.tabId, frameId: 0 }))?.document;
  if (!top) return undefined;
  return {
    attemptId: run.metadata.id,
    document,
    topDocumentId: top.documentId,
    url,
    topUrl: topUrl ?? url,
    // A browser that did not say counts as incognito, the stricter of the two.
    incognito: incognito ?? true,
  };
}

/**
 * Reads one field for a running login's step, for at most as long as an operation is valid
 * (`LOGIN_OPERATION_MS`), counted from the start of this read: a step may read several, and
 * a code sent to the person may come before them. A failed read rejects as the source's.
 */
export async function readField(
  rt: Runtime,
  run: Execution,
  request: LoginFieldRequest,
): Promise<string | undefined | typeof READ_EXPIRED> {
  const lapse = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const expired = new Promise<typeof READ_EXPIRED>((resolve) => {
    timer = setTimeout(() => {
      resolve(READ_EXPIRED);
      lapse.abort();
    }, LOGIN_OPERATION_MS);
  });
  try {
    const read = rt.fields(request, { signal: lapse.signal, page: () => pageOf(rt, run) });
    return await Promise.race([read, expired]);
  } finally {
    clearTimeout(timer);
  }
}
