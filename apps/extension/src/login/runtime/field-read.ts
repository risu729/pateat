import { frameKey } from "./steps";
import { current } from "./attempt";
import { LOGIN_OPERATION_MS } from "@pateat/contracts";
import { loginUsernameFieldId, RemoteReadError } from "../vault";
import type { LoginFieldPage, LoginFieldRequest, PageUsernameRead } from "../vault";
import type { Execution, LiveDocument } from "./types";
import type { Runtime } from "./state";

type Page = Omit<LoginFieldPage, "attemptId">;

/** The page a remote source checks a read of `live`'s document against, while it is known. */
export function pageOf(rt: Runtime, live: LiveDocument): Page | undefined {
  const { document, url, topUrl, incognito } = live;
  const top =
    document.frameId === 0
      ? document
      : rt.documents.get(frameKey({ tabId: document.tabId, frameId: 0 }))?.document;
  if (!top) return undefined;
  return {
    document,
    topDocumentId: top.documentId,
    url,
    topUrl: topUrl ?? url,
    // A browser that did not say counts as incognito, the stricter of the two.
    incognito: incognito ?? true,
  };
}

/**
 * Reads one field of a running login's own item, or with `detail` of another item that gives
 * its page a detail (ADR 0061), with the page a remote source checks.
 */
export function readField(
  rt: Runtime,
  run: Execution,
  request: LoginFieldRequest,
  detail = false,
): Promise<string | undefined> {
  return rt.fields(request, {
    detail,
    page() {
      const page = current(rt, run) ? pageOf(rt, run.live) : undefined;
      return page && { ...page, attemptId: run.metadata.id };
    },
  });
}

/**
 * The login usernames of the accounts in `reads`, for a comparison with what `live`'s page
 * shows or for hiding them from it, in that order; `undefined` for one that cannot be read.
 * The caller chose them, so none is matched with the page again. The local vault's are read
 * one at a time, each only once the caller asks for it. A remote source reads all of them
 * together while `wanted`. When that read fails, or the caller still compares once a login's
 * operation would have expired, this throws a `RemoteReadError`: a connection may have been
 * revoked, so the caller compares nothing more.
 */
export async function* pageUsernames(
  rt: Runtime,
  live: LiveDocument,
  reads: readonly PageUsernameRead[],
  wanted: () => boolean = () => true,
): AsyncGenerator<string | undefined, void, undefined> {
  if (rt.usernames) {
    if (!reads.length) return;
    const key = frameKey(live.document);
    const values = await rt.usernames(reads, {
      page() {
        const held = wanted() ? rt.documents.get(key) : undefined;
        return held?.document.documentId === live.document.documentId
          ? pageOf(rt, held)
          : undefined;
      },
    });
    const expires = Date.now() + LOGIN_OPERATION_MS;
    try {
      for (const index of reads.keys()) {
        if (Date.now() >= expires) throw new RemoteReadError(true);
        yield values[index];
      }
    } finally {
      values.fill(undefined);
    }
    return;
  }
  for (const { connection, itemId } of reads) {
    const fieldId = loginUsernameFieldId(connection, itemId);
    // Serial reads through the shared vault host, as for a fill.
    yield fieldId === undefined
      ? undefined
      : // eslint-disable-next-line no-await-in-loop
        await rt
          .fields({
            account: { origin: live.document.origin, connectionId: connection.id, itemId },
            connection,
            fieldId,
          })
          .catch(() => undefined);
  }
}
