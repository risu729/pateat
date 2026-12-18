import * as v from "valibot";
import { cardFillFrameAnswerSchema } from "./card-fill-wire";
import type { CardFrameReports } from "./card-form-describe";
import type { CardDocumentState, CardFrameState } from "./card-form-state";

// The worker's check, before a frame's document gets its card values, that the tab's top
// page still shows that frame (ADR 0035 amendment of 2026-12-11). A frame of another
// origin cannot read what the page around it draws over or around it, as a mask or a
// polygon clip: the top document, whose content script reads the frame element and each
// one around it, vouches for them, and for a frame a frame of the page's site described,
// that frame's document first (amendment of 2026-12-18).

/** Sends one message to one document of a tab. */
export type CardFrameSend = (
  target: { tabId: number; frameId: number; documentId: string },
  message: unknown,
) => Promise<unknown>;

/**
 * Settles with `promise`'s value, or with `undefined` at `until` (ms since the epoch, by
 * `now`): a bound, never a wait (ADR 0082).
 */
async function bounded<T>(promise: Promise<T>, until: number, now: () => number) {
  let bound: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<undefined>((resolve) => {
        bound = setTimeout(() => resolve(undefined), Math.max(0, until - now()));
      }),
    ]);
  } finally {
    clearTimeout(bound);
  }
}

/**
 * Whether the documents around the frame that shows `entry`, a frame's document of the
 * fill, vouch for it by `until`: the document that described its frame element (the tab's
 * top document, or the document of a frame of the page's site that described it, its
 * `holder`; ADR 0035 amendment of 2026-12-18) answers `card.fill.frame` for the element's
 * ID in its last description with a nonce once that element and each frame element around
 * it up to that document show their frames (`vouchForFrame`), and the frame that reports
 * that nonce (`card.frame`, which only the browser's sender names), posted from that
 * document's origin, is `entry`'s own frame and document. A holder's own frame element is
 * vouched for the same way in turn, up to the top document. A document that does not
 * answer, an element it does not find or reads as hidden, a report from another document,
 * one posted from another origin, or none by `until` answers false.
 */
export async function frameVouched(
  options: { reports: CardFrameReports; send: CardFrameSend; now?: () => number },
  fill: {
    tabId: number;
    top: string;
    topOrigin: string;
    /** The page's frames as the state bound them. */
    frames: readonly CardFrameState[];
  },
  entry: CardDocumentState,
  until: number,
): Promise<boolean> {
  if (entry.document !== "frame" || entry.frame === undefined) return false;
  let frame = fill.frames.find(
    (bound) =>
      bound.id === entry.frame &&
      bound.frameId === entry.frameId &&
      bound.documentId === entry.documentId,
  );
  // One step for each describing document: never more than the frames listed.
  for (let steps = 0; frame && steps <= fill.frames.length; steps += 1) {
    const holder = frame.holder;
    const around = holder
      ? fill.frames.find(
          (bound) => bound.frameId === holder.frameId && bound.documentId === holder.documentId,
        )
      : undefined;
    if (holder && !around?.origin) return false;
    // oxlint-disable-next-line no-await-in-loop -- each document around the frame in turn
    const vouched = await vouchedBy(
      options,
      fill.tabId,
      holder
        ? { frameId: holder.frameId, documentId: holder.documentId, origin: around!.origin! }
        : { frameId: 0, documentId: fill.top, origin: fill.topOrigin },
      { id: holder?.id ?? frame.id, frameId: frame.frameId, documentId: frame.documentId },
      until,
    );
    if (!vouched) return false;
    if (!holder) return true;
    frame = around;
  }
  return false;
}

/**
 * Whether the describing document `by` vouches for its frame element `element.id`, and the
 * frame that reports the nonce it posts, from `by`'s origin, is `element`'s frame and
 * document.
 */
async function vouchedBy(
  options: { reports: CardFrameReports; send: CardFrameSend; now?: () => number },
  tabId: number,
  by: { frameId: number; documentId: string; origin: string },
  element: { id: string; frameId: number; documentId: string },
  until: number,
): Promise<boolean> {
  const { reports, send, now = Date.now } = options;
  // Reports are kept from before the ask: the frame may report before the answer comes.
  const watch = reports.watch(tabId, by.origin);
  try {
    const answer = await bounded(
      send(
        { tabId, frameId: by.frameId, documentId: by.documentId },
        { version: 1, type: "card.fill.frame", frame: element.id },
      ).catch(() => undefined),
      until,
      now,
    );
    const parsed = v.safeParse(cardFillFrameAnswerSchema, answer);
    if (!parsed.success || !parsed.output.ok) return false;
    const [report] = await watch.frames([parsed.output.nonce], Math.max(0, until - now()));
    return report?.documentId === element.documentId && report.frameId === element.frameId;
  } finally {
    watch.stop();
  }
}
