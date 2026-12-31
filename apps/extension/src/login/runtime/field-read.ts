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
 * The scope of a read that a remote source checks: the page of `shown`, asked for each time,
 * for the fill `attemptId`. `shown` gives the document while the work the value is for still
 * holds and the tab still shows it, and nothing once it does not, which ends the read.
 */
export const pageScope = (
  rt: Runtime,
  attemptId: string,
  shown: () => LiveDocument | undefined,
) => ({
  page(): LoginFieldPage | undefined {
    const live = shown();
    const page = live && pageOf(rt, live);
    return page && { ...page, attemptId };
  },
});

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
  const shown = () => (current(rt, run) ? run.live : undefined);
  return rt.fields(request, { detail, ...pageScope(rt, run.metadata.id, shown) });
}

/**
 * Reads one field for a page after the login (ADR 0035), where no step can be tried again:
 * the page is filled once at most. A remote read that ran out of time gave nothing to the
 * page, so it is made once more. The source refuses that read when `shown` gives no document.
 * `detail` as for {@link readField}.
 */
export async function readAfterLogin(
  rt: Runtime,
  request: LoginFieldRequest,
  attemptId: string,
  shown: () => LiveDocument | undefined,
  detail = false,
): Promise<string | undefined> {
  const read = () => rt.fields(request, { detail, ...pageScope(rt, attemptId, shown) });
  try {
    return await read();
  } catch (error) {
    if (!(error instanceof RemoteReadError && error.expired)) throw error;
    return read();
  }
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
