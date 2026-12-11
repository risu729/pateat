import * as v from "valibot";
import { cardFillFrameAnswerSchema } from "./card-fill-wire";
import type { CardFrameReports } from "./card-form-describe";
import type { CardDocumentState } from "./card-form-state";

// The worker's check, before a frame's document gets its card values, that the tab's top
// page still shows that frame (ADR 0035 amendment of 2026-12-11). A frame of another
// origin cannot read what the page around it draws over or around it, as a mask or a
// polygon clip: the top document, whose content script reads the frame element and each
// one around it, vouches for them.

/** Sends one message to one document of a tab. */
export type CardFrameSend = (
  target: { tabId: number; frameId: number; documentId: string },
  message: unknown,
) => Promise<unknown>;

/**
 * Settles with `promise`'s value, or with `undefined` at `until` (ms since the epoch, by
 * `now`): a bound, never a wait (ADR 0082).
 */
async function by<T>(promise: Promise<T>, until: number, now: () => number) {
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
 * Whether the tab's top document vouches for the frame element that shows `entry`, a
 * frame's document of the fill, by `until`: it answers `card.fill.frame` for the element's
 * ID in its last description with a nonce once that element and each frame element
 * around it show their frames (`vouchForFrame`), and the frame that reports that nonce
 * (`card.frame`, which only the browser's sender names) is `entry`'s own frame and
 * document. A top document that does not answer, an element it does not find or reads
 * as hidden, a report from another document or none by `until` answers false.
 */
export async function frameVouched(
  options: { reports: CardFrameReports; send: CardFrameSend; now?: () => number },
  fill: { tabId: number; top: string },
  entry: CardDocumentState,
  until: number,
): Promise<boolean> {
  const { reports, send, now = Date.now } = options;
  if (entry.document !== "frame" || entry.frame === undefined) return false;
  // Reports are kept from before the ask: the frame may report before the answer comes.
  const watch = reports.watch(fill.tabId);
  try {
    const answer = await by(
      send(
        { tabId: fill.tabId, frameId: 0, documentId: fill.top },
        { version: 1, type: "card.fill.frame", frame: entry.frame },
      ).catch(() => undefined),
      until,
      now,
    );
    const parsed = v.safeParse(cardFillFrameAnswerSchema, answer);
    if (!parsed.success || !parsed.output.ok) return false;
    const [report] = await watch.frames([parsed.output.nonce], Math.max(0, until - now()));
    return report?.documentId === entry.documentId && report.frameId === entry.frameId;
  } finally {
    watch.stop();
  }
}
