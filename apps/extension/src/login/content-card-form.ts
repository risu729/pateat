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
 * document describes its own and its frame elements (`describeCardFrames`), those inside
 * its frames of its own origin included, and posts each frame a new nonce (`card-frame`)
 * that the frame's content script reports to the worker, whose sender tells the worker
 * which frame, document and origin the element shows. The frame elements stay in
 * `frames`, by their IDs, until the next description.
 */
export function cardDocumentDescription(
  view: Window,
  frames: Map<string, WeakRef<CardFrameElement>>,
  top: Window | null = view.top,
): CardDescribed {
  const result = extractCardObservation(view.document);
  if (!result.ok) return { ok: false, reason: result.reason };
  const { observation } = result;
  if (top !== view)
    return observation.candidates.length
      ? { ok: true, document: "frame", observation }
      : { ok: false, reason: "nothing" };
  const shown = describeCardFrames(view.document);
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
  return { ok: true, document: "top", observation, ...(posted.length ? { frames: posted } : {}) };
}

/**
 * Whether the frame element `element`, of this top document or of a frame of its origin
 * inside it, shows its frame (`frameElementShown`), as does each frame element around it
 * up to this document: what a frame of another origin cannot read of the page around it.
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
 * The top document's answer to the worker's `card.fill.frame` for the frame element `id`
 * of its last description: when it and each frame element around it show its frame
 * ({@link frameChainShown}), it posts the frame a new nonce, as a description does, and
 * answers it; the frame's report of it (`card.frame`) tells the worker which document
 * the element holds now. A frame's document, an ID no longer described, or a frame
 * element gone or hidden answers no.
 */
export function vouchForFrame(
  view: Window,
  top: Window | null,
  frames: ReadonlyMap<string, WeakRef<CardFrameElement>>,
  id: string,
): { ok: true; nonce: string } | { ok: false } {
  if (top !== view) return { ok: false };
  const element = frames.get(id)?.deref();
  const target = element?.contentWindow;
  if (!element || !target || !frameChainShown(element, view)) return { ok: false };
  const nonce = crypto.randomUUID();
  target.postMessage({ pateat: "card-frame", nonce }, "*");
  return { ok: true, nonce };
}

/**
 * Answers the worker's `card.describe` in this document ({@link cardDocumentDescription}),
 * and, in any frame of the tab, reports each nonce the tab's top page posts it to the
 * worker (`card.frame`), up to {@link MAX_REPORTS_PER_WINDOW} in each
 * {@link REPORT_WINDOW_MS}: only a trusted message whose source is the top page's window,
 * so a script of another origin, in this frame or a frame around or inside it, can make
 * none. The binding trusts the top page's origin: the top page's own script, or one of a
 * frame of its origin, which can run code as the top page's window, can post a frame any
 * nonce, and a frame's own script reads the nonce posted to it. A nonce misused that way
 * only makes the worker drop frames: one reported by two frames names neither, and one
 * reported by no frame leaves its element out. A frame nested in a frame of the top
 * page's origin reports too, as the top page describes and posts it. `top` is the tab's
 * top window, which a test run in a frame names. In the top document it also answers the
 * worker's `card.fill.frame` ({@link vouchForFrame}). Returns the cleanup.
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
      respond(vouchForFrame(view, top, frames, vouch.output.frame));
      return false;
    }
    if (!v.is(cardDescribeSchema, message)) return false;
    respond(cardDocumentDescription(view, frames, top));
    return false;
  };
  const reported = new Set<string>();
  let budget = { start: Number.NEGATIVE_INFINITY, reports: 0 };
  const onMessage = (event: MessageEvent) => {
    if (!event.isTrusted || top === null || top === view || event.source !== top) return;
    const parsed = v.safeParse(cardFrameMessageSchema, event.data);
    if (!parsed.success || reported.has(parsed.output.nonce)) return;
    const now = Date.now();
    if (now - budget.start >= REPORT_WINDOW_MS) budget = { start: now, reports: 0 };
    if (budget.reports >= MAX_REPORTS_PER_WINDOW) return;
    budget.reports += 1;
    // A page posting nonces of its own fills no more than a few.
    if (reported.size >= MAX_REPORTED) reported.clear();
    reported.add(parsed.output.nonce);
    void sendMessage("card", {
      version: 1,
      type: "card.frame",
      nonce: parsed.output.nonce,
    }).catch(() => undefined);
  };
  browser.runtime.onMessage.addListener(listener);
  view.addEventListener("message", onMessage);
  return () => {
    browser.runtime.onMessage.removeListener(listener);
    view.removeEventListener("message", onMessage);
  };
}
