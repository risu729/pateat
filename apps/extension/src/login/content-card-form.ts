import { MAX_CARD_FRAMES } from "@pateat/contracts";
import * as v from "valibot";
import { browser } from "wxt/browser";
import { sendMessage } from "../messaging/protocol";
import { extractCardObservation } from "../observation/extract-card";
import { describeCardFrames, type CardFrameElement } from "../observation/extract-card-frames";
import { frameElementShown } from "../page/card-shown";
import { cardFillFrameSchema } from "./card-fill-wire";
import { cardDescribeSchema, cardFrameMessageSchema, type CardDescribed } from "./card-form-wire";

/** How many nonces a frame remembers having reported, so it reports each once. */
const MAX_REPORTED = 64;
/**
 * How many nonces a frame reports within {@link REPORT_WINDOW_MS}, however many its top
 * page posts it: one description posts each frame one, and at most `MAX_CARD_FRAMES` in
 * all, so a page that posts nonces of its own, or posts the same ones again once they are
 * forgotten, sends the worker no more than one description's reports in each window.
 */
const MAX_REPORTS_PER_WINDOW = MAX_CARD_FRAMES;
/** The window {@link MAX_REPORTS_PER_WINDOW} counts in: as long as the worker waits for reports. */
const REPORT_WINDOW_MS = 1_000;

/**
 * This document's description for the card judgement (ADR 0035 amendment of 2026-12-11),
 * as `card.describe` answers it. A frame's document describes its own inputs; the tab's top
 * document, and a frame's document the worker asks for them (`max`, the most it may
 * describe: the worker asks only a frame of the page's site, ADR 0035 amendment of
 * 2026-12-18), describes its frame elements too (`describeCardFrames`), those inside its
 * frames of its own origin included, and posts each frame a new nonce (`card-frame`) that
 * the frame's content script reports to the worker, whose sender tells the worker which
 * frame, document and origin the element shows. The frame elements stay in `frames`, by
 * their IDs, until the next description of them.
 */
export function cardDocumentDescription(
  view: Window,
  frames: Map<string, WeakRef<CardFrameElement>>,
  top: Window | null = view.top,
  max?: number,
): CardDescribed {
  const result = extractCardObservation(view.document);
  if (!result.ok) return { ok: false, reason: result.reason };
  const { observation } = result;
  const document = top === view ? "top" : "frame";
  if (document === "frame" && max === undefined)
    return observation.candidates.length
      ? { ok: true, document, observation }
      : { ok: false, reason: "nothing" };
  const shown = describeCardFrames(view.document, max);
  frames.clear();
  const posted = shown.frames.flatMap((frame, at) => {
    const element = shown.elements[at]!;
    const target = element.contentWindow;
    if (!target) return [];
    const nonce = crypto.randomUUID();
    target.postMessage({ pateat: "card-frame", nonce }, "*");
    frames.set(frame.id, new WeakRef(element));
    return [{ ...frame, nonce }];
  });
  if (!observation.candidates.length && !posted.length) return { ok: false, reason: "nothing" };
  return { ok: true, document, observation, ...(posted.length ? { frames: posted } : {}) };
}

/**
 * Whether the frame element `element`, of this describing document or of a frame of its
 * origin inside it, shows its frame (`frameElementShown`), as does each frame element
 * around it up to this document: what a frame of another origin cannot read of the page
 * around it.
 */
function frameChainShown(element: Element, view: Window): boolean {
  for (let at: Element | null = element; at;) {
    if (!at.isConnected || !frameElementShown(at)) return false;
    const owner: Window | null = at.ownerDocument.defaultView;
    if (!owner) return false;
    if (owner === view) return true;
    try {
      at = owner.frameElement;
    } catch {
      return false;
    }
  }
  return false;
}

/**
 * A describing document's answer to the worker's `card.fill.frame` for the frame element
 * `id` of its last description of its frame elements: when it and each frame element
 * around it up to this document show its frame ({@link frameChainShown}), it posts the
 * frame a new nonce, as a description does, and answers it; the frame's report of it
 * (`card.frame`) tells the worker which document the element holds now. The tab's top
 * document vouches for its frame elements, and the document of a frame of the page's site
 * for those it described when the worker asked it (ADR 0035 amendment of 2026-12-18); the
 * worker asks the top document for that frame's own element too. An ID this document did
 * not describe last, or a frame element gone or hidden, answers no.
 */
export function vouchForFrame(
  view: Window,
  frames: ReadonlyMap<string, WeakRef<CardFrameElement>>,
  id: string,
): { ok: true; nonce: string } | { ok: false } {
  const element = frames.get(id)?.deref();
  const target = element?.contentWindow;
  if (!element || !target || !frameChainShown(element, view)) return { ok: false };
  const nonce = crypto.randomUUID();
  target.postMessage({ pateat: "card-frame", nonce }, "*");
  return { ok: true, nonce };
}

/**
 * Whether `source` is the window of a document around `view`: its parent, or any window
 * around that up to `top`. A describing document posts its frame elements' windows
 * directly, those inside its frames of its own origin included, so a frame in such a frame
 * hears from a window further up than its parent. A window's `parent` is readable across
 * origins.
 */
function postedAround(view: Window, top: Window, source: MessageEventSource | null): boolean {
  if (source === null) return false;
  for (let at = view.parent; ; at = at.parent) {
    if (source === at) return true;
    if (at === top || at.parent === at) return false;
  }
}

/**
 * Answers the worker's `card.describe` in this document ({@link cardDocumentDescription}),
 * and, in any frame of the tab, reports each nonce posted to it by a document around it to
 * the worker (`card.frame`) with the message's origin, up to {@link MAX_REPORTS_PER_WINDOW}
 * in each {@link REPORT_WINDOW_MS}: only a trusted message whose source is the window of
 * its parent or of any document around that up to the top page ({@link postedAround}), as
 * the top page and a describing frame of the page's site post their frame elements
 * directly, those nested in their frames of their own origin included. The worker takes a
 * nonce only when the message's origin, which the browser sets, is that of the document
 * that posted it (ADR 0035 amendment of 2026-12-18), so a frame of another site that reads
 * a nonce posted to it and posts it on to a frame inside it binds nothing, and a script of
 * another origin can make no report the worker takes. The binding trusts the describing document's origin: its own script, or one of a
 * frame of its origin, which can run code as its window, can post a frame any nonce, and
 * a frame's own script reads the nonce posted to it. A nonce misused that way only makes
 * the worker drop frames: one reported by two frames names neither, and one reported by
 * no frame leaves its element out. `top` is the tab's top window, which a test run in a
 * frame names. It also answers the worker's `card.fill.frame` for the frame elements this
 * document last described ({@link vouchForFrame}). Returns the cleanup.
 */
export function installCardFormContent(
  view: Window = window,
  { top = view.top }: { top?: Window | null } = {},
): () => void {
  const frames = new Map<string, WeakRef<CardFrameElement>>();
  const listener: Parameters<typeof browser.runtime.onMessage.addListener>[0] = (
    message,
    sender,
    respond,
  ) => {
    if (sender.id !== browser.runtime.id || sender.tab) return false;
    const vouch = v.safeParse(cardFillFrameSchema, message);
    if (vouch.success) {
      respond(vouchForFrame(view, frames, vouch.output.frame));
      return false;
    }
    const describe = v.safeParse(cardDescribeSchema, message);
    if (!describe.success) return false;
    respond(cardDocumentDescription(view, frames, top, describe.output.frames));
    return false;
  };
  const reported = new Set<string>();
  let budget = { start: Number.NEGATIVE_INFINITY, reports: 0 };
  const onMessage = (event: MessageEvent) => {
    if (!event.isTrusted || top === null || top === view) return;
    if (!postedAround(view, top, event.source)) return;
    const parsed = v.safeParse(cardFrameMessageSchema, event.data);
    if (!parsed.success) return;
    // Kept with the origin that posted it, which the worker matches.
    const key = `${event.origin} ${parsed.output.nonce}`;
    if (reported.has(key)) return;
    const now = Date.now();
    if (now - budget.start >= REPORT_WINDOW_MS) budget = { start: now, reports: 0 };
    if (budget.reports >= MAX_REPORTS_PER_WINDOW) return;
    budget.reports += 1;
    // A page posting nonces of its own fills no more than a few.
    if (reported.size >= MAX_REPORTED) reported.clear();
    reported.add(key);
    void sendMessage("card", {
      version: 1,
      type: "card.frame",
      nonce: parsed.output.nonce,
      origin: event.origin,
    }).catch(() => undefined);
  };
  browser.runtime.onMessage.addListener(listener);
  view.addEventListener("message", onMessage);
  return () => {
    browser.runtime.onMessage.removeListener(listener);
    view.removeEventListener("message", onMessage);
  };
}
