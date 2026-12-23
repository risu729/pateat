import { frameKey } from "./steps";
import { current } from "./attempt";
import type { LoginFieldPage, LoginFieldRequest } from "../vault";
import type { Execution } from "./types";
import type { Runtime } from "./state";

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

/** Reads one field of a running login's own item, with the page a remote source checks. */
export function readField(
  rt: Runtime,
  run: Execution,
  request: LoginFieldRequest,
): Promise<string | undefined> {
  return rt.fields(request, { page: () => pageOf(rt, run) });
}
