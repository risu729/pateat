import * as v from "valibot";
import type { FrameArea } from "../page/frame-covered";
import { cardFillFrameAnswerSchema, type CardDocumentCheck } from "./card-fill-wire";
import type { CardFrameReports } from "./card-form-describe";
import type { CardDocumentState, CardFrameState } from "./card-form-state";

// The worker's check, before a frame's document gets its card values, that the tab's top
// page still shows that frame (ADR 0035 amendment of 2026-12-11). A frame of another
// origin cannot read what the page around it draws over or around it, as a mask or a
// polygon clip: the top document, whose content script reads the frame element and each
// one around it, vouches for them, and for a frame a frame of the page's site described,
// that frame's document first (amendment of 2026-12-18). For a frame whose visibility the
// browser could not confirm, each of them also reads what covers the frame's inputs
// (amendment of 2026-12-19).

/**
 * Whether the documents around a frame vouched for it, or the check that stopped it and
 * the document around the frame that refused it (`top`, `frame-1`, ...), when one did.
 */
export type FrameVouch =
  | { ok: true }
  | { ok: false; check: CardDocumentCheck; around?: string | undefined };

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
 * fill, vouch for it by `until` (with `area`, where its inputs lie in its viewport, each
 * also shows the inputs there, and answers their area in its own viewport for the next
 * one out; ADR 0035 amendment of 2026-12-19): the document that described its frame element (the tab's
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
  area?: FrameArea,
): Promise<FrameVouch> {
  const unvouched = { ok: false, check: "unvouched" } as const;
  if (entry.document !== "frame" || entry.frame === undefined) return unvouched;
  let frame = fill.frames.find(
    (bound) =>
      bound.id === entry.frame &&
      bound.frameId === entry.frameId &&
      bound.documentId === entry.documentId,
  );
  let inner = area;
  // One step for each describing document: never more than the frames listed.
  for (let steps = 0; frame && steps <= fill.frames.length; steps += 1) {
    const holder = frame.holder;
    const around = holder
      ? fill.frames.find(
          (bound) => bound.frameId === holder.frameId && bound.documentId === holder.documentId,
        )
      : undefined;
    if (holder && !around?.origin) return unvouched;
    // oxlint-disable-next-line no-await-in-loop -- each document around the frame in turn
    const vouched = await vouchedBy(
      options,
      fill.tabId,
      holder
        ? { frameId: holder.frameId, documentId: holder.documentId, origin: around!.origin! }
        : { frameId: 0, documentId: fill.top, origin: fill.topOrigin },
      { id: holder?.id ?? frame.id, frameId: frame.frameId, documentId: frame.documentId },
      until,
      inner,
    );
    if (!vouched.ok) return vouched;
    if (!holder) return { ok: true };
    inner = vouched.area;
    frame = around;
  }
  return unvouched;
}

/**
 * Whether the describing document `by` vouches for its frame element `element.id` (with
 * `area`, showing the inputs there too, answering their area in its viewport), and the
 * frame that reports the nonce it posts, from `by`'s origin, is `element`'s frame and
 * document.
 */
async function vouchedBy(
  options: { reports: CardFrameReports; send: CardFrameSend; now?: () => number },
  tabId: number,
  by: { frameId: number; documentId: string; origin: string },
  element: { id: string; frameId: number; documentId: string },
  until: number,
  area: FrameArea | undefined,
): Promise<{ ok: true; area?: FrameArea | undefined } | Extract<FrameVouch, { ok: false }>> {
  const unvouched = { ok: false, check: "unvouched" } as const;
  const { reports, send, now = Date.now } = options;
  // Reports are kept from before the ask: the frame may report before the answer comes.
  const watch = reports.watch(tabId, by.origin);
  try {
    const answer = await bounded(
      send(
        { tabId, frameId: by.frameId, documentId: by.documentId },
        { version: 1, type: "card.fill.frame", frame: element.id, ...(area && { area }) },
      ).catch(() => undefined),
      until,
      now,
    );
    const parsed = v.safeParse(cardFillFrameAnswerSchema, answer);
    if (!parsed.success) return unvouched;
    const { output } = parsed;
    if (!output.ok)
      return output.check
        ? { ok: false, check: output.check, ...(output.around && { around: output.around }) }
        : unvouched;
    // Asked with the inputs' area, the document answers it in its own viewport.
    if (area && !output.area) return unvouched;
    const [report] = await watch.frames([output.nonce], Math.max(0, until - now()));
    if (report?.documentId !== element.documentId || report.frameId !== element.frameId)
      return unvouched;
    return { ok: true, ...(output.area && { area: output.area }) };
  } finally {
    watch.stop();
  }
}
