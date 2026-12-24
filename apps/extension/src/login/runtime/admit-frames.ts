import {
  recoverLoginAttempt,
  sameLoginDocument,
  transitionLoginAttempt,
  type LoginAttemptMetadata,
  type LoginDocument,
} from "@pateat/contracts";
import { keep } from "./session-store";
import { frameKey } from "./steps";
import { send, reportAttempt } from "./attempt";
import { clearChoice } from "./choice";
import type { Readiness } from "./types";
import { tabAttempt } from "./hold";
import { terminal } from "./attempt-state";
import { frameMoveFits, framePresent } from "./moves";
import type { Runtime } from "./state";

/**
 * Settles the login a frame of the tab runs when a page of the tab announces itself: which
 * frames went away with an old page, and whether the login ends, moves to this page or is
 * still there. A `password` login in a frame whose page this page replaced right after its
 * step or during its watch is kept in `rt.leftFrames` until a hello of the top page ends the
 * login, so the page announcing again, or a hello that went stale, still reads it (ADR 0086).
 */
export async function settleFrames(
  rt: Runtime,
  document: LoginDocument,
  /** The document replaces the tab's page. */
  replaces: boolean,
  /** Whether this announcement is still the document's latest. */
  current: () => boolean,
): Promise<
  | { answer: Readiness }
  | {
      /** The tab's page is new, and not only the parent of the frame with the login. */
      newPage: boolean;
      /** The tab's login, as recorded once its frames are settled. */
      owner: LoginAttemptMetadata | undefined;
      /** The login of a frame that went away, which this page is read for. */
      frameMoved: LoginAttemptMetadata | undefined;
    }
> {
  let newPage = replaces;
  let owner = tabAttempt(rt, document.tabId);

  if (newPage) {
    // Frames of this page may have announced before it did. Only documents that no
    // longer answer went away with the old page.
    // A frame that does not answer in time counts as still there.
    const frames = [...rt.documents].filter(
      ([, entry]) => entry.document.tabId === document.tabId && entry.document.frameId !== 0,
    );
    const answers = await Promise.all(
      frames.map(([, entry]) =>
        Promise.race([
          send(rt, entry, { type: "login.observe", path: entry.path, targets: [] }).then(
            () => true,
            () => false,
          ),
          new Promise<boolean>((resolve) => setTimeout(resolve, 1000, true)),
        ]),
      ),
    );
    for (const [index, [other]] of frames.entries())
      if (!answers[index]) {
        const gone = rt.documents.get(other);
        rt.documents.delete(other);
        if (gone) rt.ssoChoices?.documentChanged(gone.document, "document-gone");
        // A choice that waited in a frame of the old page ends with it, badge and all.
        const framed = rt.pending.get(document.tabId);
        if (framed && frameKey(framed.document) === other) clearChoice(rt, document.tabId);
      }
    if (!current()) return { answer: { ok: false, reason: "stale-document" } };
    owner = tabAttempt(rt, document.tabId);
    const holder = owner && rt.documents.get(frameKey(owner.document));
    if (owner && owner.document.frameId !== 0) {
      if (holder && sameLoginDocument(holder.document, owner.document)) {
        // The frame holding the attempt is still there, so this page is its parent.
        newPage = false;
      } else if (!terminal(owner) && frameMoveFits(rt, owner, document.tabId)) {
        rt.leftFrames.set(document.tabId, owner.id);
      } else if (!terminal(owner)) {
        // The frame's page is gone: its attempt ends without resubmitting, whatever
        // origin the new page has.
        const run = rt.attempts.get(document.tabId);
        const ended = transitionLoginAttempt(run?.metadata ?? recoverLoginAttempt(owner), {
          type: "NAVIGATED",
          document,
        });
        if (run) run.metadata = ended;
        reportAttempt(rt, ended, run?.recipe);
        try {
          await keep(rt, ended);
        } catch {
          return { answer: { ok: false, reason: "storage-unavailable" } };
        }
        if (!current()) return { answer: { ok: false, reason: "stale-document" } };
        owner = ended;
      }
    }
  }

  // A top page announcing while the tab's framed login has no document of its frame, as
  // after a worker restart, asks the frame whether it is still there when the login may
  // end on this page (`frameMoveFits`, as during its watch).
  if (
    document.frameId === 0 &&
    owner &&
    owner.document.frameId !== 0 &&
    !terminal(owner) &&
    rt.leftFrames.get(document.tabId) !== owner.id &&
    !rt.documents.has(frameKey(owner.document)) &&
    frameMoveFits(rt, owner, document.tabId)
  ) {
    const recorded = owner;
    const present = await framePresent(document.tabId, recorded.document.frameId);
    if (!current()) return { answer: { ok: false, reason: "stale-document" } };
    owner = tabAttempt(rt, document.tabId);
    if (!present && owner?.id === recorded.id && !rt.documents.has(frameKey(owner.document)))
      rt.leftFrames.set(document.tabId, owner.id);
  }

  // The top page of a tab whose framed login's frame went away, with the new page above
  // or after the tab's URL changed in place (`frameLeftInPlace`), is read for that
  // login's result. A login that ended, or whose frame announced again, keeps no move.
  let frameMoved: LoginAttemptMetadata | undefined;
  if (
    document.frameId === 0 &&
    owner &&
    owner.document.frameId !== 0 &&
    rt.leftFrames.get(document.tabId) === owner.id
  ) {
    const frame = rt.documents.get(frameKey(owner.document));
    if (terminal(owner) || (frame && sameLoginDocument(frame.document, owner.document)))
      rt.leftFrames.delete(document.tabId);
    else frameMoved = owner;
  }

  // Read together: a frame that announces before the caller goes on changes none of them.
  return { newPage, owner, frameMoved };
}
