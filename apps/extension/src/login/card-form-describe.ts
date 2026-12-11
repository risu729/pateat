import {
  cardFormRequestSchema,
  loginOriginSchema,
  MAX_CARD_FRAMES,
  type CardFormRequest,
} from "@pateat/contracts";
import * as v from "valibot";
import { browser, type Browser } from "wxt/browser";
import { senderDocumentOrigin } from "../messaging/sender";
import { cardDescribedSchema, cardFrameReportSchema, type CardDescribe } from "./card-form-wire";

// The worker's side of describing one document of a payment page for the card judgement
// (ADR 0035 amendment of 2026-12-11): it asks the document, then learns from the browser
// which frame each of the top page's frame elements shows, and that frame's origin.

type Sender = Browser.runtime.MessageSender;

/**
 * How long the worker waits, at most, for the frames of a described top page to report
 * the nonces it posted them. It waits on the reports and only ends at this bound when a
 * frame has none, as one still loading or without the content script (ADR 0082).
 */
export const CARD_FRAME_REPORT_MS = 1_000;

/**
 * How many nonces one watch keeps reports of: a description posts at most
 * `MAX_CARD_FRAMES`, and the rest only the top page's own script could make, which may
 * only make a description drop its frames.
 */
const MAX_WATCHED_NONCES = MAX_CARD_FRAMES * 4;

/** Which frame of the tab one of the top page's frame elements shows. */
export type CardFrameBinding = {
  /** The frame element's ID in the description, as `frame:2`. */
  id: string;
  frameId: number;
  documentId: string;
  /**
   * The frame document's origin as the browser gave it; none when it is opaque or no
   * HTTP(S) origin, and then the frame is not in the request and neither it nor any frame
   * inside it is filled (`cardFrameFillRoles`).
   */
  origin?: string;
  /**
   * The ID of the nearest listed frame around this one, for an element inside a frame of
   * the top page's origin; none for a frame of the top page itself.
   */
  parent?: string;
};

/** One document's description, ready for the card judgement's call. */
export type CardDescription = {
  request: Omit<CardFormRequest, "deviceModel">;
  /**
   * For a top document: the frames its frame elements show, by their IDs: each the request
   * lists, and each without an origin, which it does not.
   */
  frames: CardFrameBinding[];
};

/**
 * Why a document gave no description: it did not answer (`no-answer`), answered something
 * else (`unexpected-answer`), could not be described (`unsupported-page`,
 * `no-candidates`, `no-locator`), or has nothing to judge (`nothing`): a frame without
 * inputs, or a top document without inputs or a frame the browser named with an HTTP(S)
 * origin.
 */
export type CardDescribeFailure =
  | "no-answer"
  | "unexpected-answer"
  | "unsupported-page"
  | "no-candidates"
  | "no-locator"
  | "nothing";

type Report = { frameId: number; documentId: string; origin: string | undefined };

/**
 * The frames' reports of the nonces their top page posted them (`card.frame`), kept only
 * for a tab whose top page is being described: each with the frame's ID, document and
 * origin as the browser's sender gives them, for up to `MAX_WATCHED_NONCES` nonces a
 * watch.
 */
export function createCardFrameReports() {
  const watches = new Map<number, Set<{ reports: Map<string, Report[]>; heard(): void }>>();
  return {
    /** The background's `card` area: takes one frame's report, answering nothing. */
    report(request: unknown, sender: Sender): undefined {
      const parsed = v.safeParse(cardFrameReportSchema, request);
      const tabId = sender.tab?.id;
      if (
        !parsed.success ||
        tabId === undefined ||
        typeof sender.frameId !== "number" ||
        sender.frameId === 0 ||
        typeof sender.documentId !== "string"
      )
        return undefined;
      for (const watch of watches.get(tabId) ?? []) {
        if (!watch.reports.has(parsed.output.nonce) && watch.reports.size >= MAX_WATCHED_NONCES)
          continue;
        const reports = watch.reports.getOrInsertComputed(parsed.output.nonce, () => []);
        // A frame reports each nonce once; the same frame twice is no second frame.
        if (!reports.some((report) => report.documentId === sender.documentId))
          reports.push({
            frameId: sender.frameId,
            documentId: sender.documentId,
            origin: senderDocumentOrigin(sender),
          });
        watch.heard();
      }
      return undefined;
    },
    /**
     * Starts keeping `tabId`'s reports, before its top page is asked: a frame may report
     * before that page's answer arrives. `frames` waits until each nonce has a report or
     * `boundMs` passed, and gives the frame that reported each, when exactly one did; a
     * nonce two frames reported, which only the top page's own script could make, names
     * none. `stop` ends the watch.
     */
    watch(tabId: number) {
      let heard = () => undefined as void;
      const watch = { reports: new Map<string, Report[]>(), heard: () => heard() };
      watches.getOrInsertComputed(tabId, () => new Set()).add(watch);
      return {
        async frames(nonces: readonly string[], boundMs: number): Promise<(Report | undefined)[]> {
          const all = () => nonces.every((nonce) => watch.reports.has(nonce));
          if (!all())
            await new Promise<void>((resolve) => {
              const timer = setTimeout(resolve, boundMs);
              heard = () => {
                if (!all()) return;
                clearTimeout(timer);
                resolve();
              };
            });
          heard = () => undefined;
          return nonces.map((nonce) => {
            const reports = watch.reports.get(nonce) ?? [];
            return reports.length === 1 ? reports[0] : undefined;
          });
        },
        stop() {
          const tab = watches.get(tabId);
          tab?.delete(watch);
          if (tab?.size === 0) watches.delete(tabId);
        },
      };
    },
  };
}
export type CardFrameReports = ReturnType<typeof createCardFrameReports>;

/** Sends `card.describe` to one document of a tab. */
export type CardDescribeSend = (
  target: { tabId: number; frameId: number; documentId: string },
  message: CardDescribe,
) => Promise<unknown>;

const sendToDocument: CardDescribeSend = (target, message) =>
  browser.tabs.sendMessage(target.tabId, message, {
    frameId: target.frameId,
    documentId: target.documentId,
  });

/**
 * Describes one document of a tab for the card judgement (ADR 0035 amendment of
 * 2026-12-11): its own answer to `card.describe`, which must say it is the top document
 * exactly when it is the tab's top frame, and, for the top document, its frame elements,
 * each with the origin of the frame it shows as the browser gives it. A frame element is
 * matched to its frame by the nonce its top page posted it, which only that frame's
 * content script reports, within {@link CARD_FRAME_REPORT_MS}; an element no frame
 * reported, as one still loading or showing `about:blank`, is left out of the request and
 * the bindings, so the judgement does not cover it and a later description sends it
 * again. A frame whose origin is opaque, as a sandboxed one's, or no HTTP(S) origin is
 * left out of the request too, never sent as a frame without an origin; its binding stays,
 * without an origin, so neither it nor a frame inside it is filled. A frame inside a frame of the top page's origin keeps, in
 * its binding only, the nearest listed frame around it (`parent`), for the device to judge
 * it by its outermost frame of another site (`cardFrameFillRoles`); the request does not
 * carry it. The request is checked as the service checks it (`cardFormRequestSchema`).
 */
export async function describeCardDocument(
  options: {
    reports: CardFrameReports;
    send?: CardDescribeSend;
    boundMs?: number;
  },
  target: { tabId: number; frameId: number; documentId: string },
): Promise<
  { ok: true; description: CardDescription } | { ok: false; reason: CardDescribeFailure }
> {
  const { reports, send = sendToDocument, boundMs = CARD_FRAME_REPORT_MS } = options;
  const watch = reports.watch(target.tabId);
  try {
    const answer = await send(target, { version: 1, type: "card.describe" }).catch(() => undefined);
    if (answer === undefined) return { ok: false, reason: "no-answer" };
    const parsed = v.safeParse(cardDescribedSchema, answer);
    if (!parsed.success) return { ok: false, reason: "unexpected-answer" };
    const described = parsed.output;
    if (!described.ok) return { ok: false, reason: described.reason };
    if ((described.document === "top") !== (target.frameId === 0))
      return { ok: false, reason: "unexpected-answer" };
    const shown = described.frames ?? [];
    const found = await watch.frames(
      shown.map((frame) => frame.nonce),
      boundMs,
    );
    // A frame two elements' nonces name, which only the top page's own script could make,
    // shows neither.
    const shared = (report: Report) =>
      found.filter((other) => other?.documentId === report.documentId).length > 1;
    const frames: CardFrameBinding[] = [];
    // A frame element's parent left out, as one still loading, gives way to the nearest
    // listed frame around it: every frame the top page walked into was of the top page's
    // own origin, so no frame of another site is skipped on the way to the top.
    const parentOf = (id: string | undefined): string | undefined => {
      for (let at = id; at !== undefined; at = shown.find((frame) => frame.id === at)?.parent)
        if (frames.some((frame) => frame.id === at)) return at;
      return undefined;
    };
    const listed = shown.flatMap(({ nonce: _nonce, parent: shownParent, ...frame }, at) => {
      const report = found[at];
      if (!report || report.documentId === target.documentId || shared(report)) return [];
      const origin =
        report.origin !== undefined && v.is(loginOriginSchema, report.origin)
          ? report.origin
          : undefined;
      const parent = parentOf(shownParent);
      frames.push({
        id: frame.id,
        frameId: report.frameId,
        documentId: report.documentId,
        ...(origin === undefined ? {} : { origin }),
        ...(parent === undefined ? {} : { parent }),
      });
      return origin === undefined ? [] : [{ ...frame, origin }];
    });
    const request = v.safeParse(cardFormRequestSchema, {
      version: 1,
      document: described.document,
      observation: described.observation,
      ...(listed.length ? { frames: listed } : {}),
    });
    if (!request.success)
      return {
        ok: false,
        reason:
          described.observation.candidates.length || listed.length
            ? "unexpected-answer"
            : "nothing",
      };
    return { ok: true, description: { request: request.output, frames } };
  } finally {
    watch.stop();
  }
}
