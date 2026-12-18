import * as v from "valibot";
import { browser } from "wxt/browser";
import { sendMessage } from "../messaging/protocol";
import { cardHintInputs } from "../observation/card-words";
import { cardFrameShown } from "../observation/extract-card-frames";
import { ELEMENT_DEFINED } from "../page/element-definitions";
import { nextFrame } from "../page/frames";
import { queryAll, shadowRoots } from "../page/shadow";
import { cardAskSchema, cardDescribeSchema } from "./card-form-wire";

/**
 * The least time between two looks at the document for card hints: a page that changes
 * every frame, as a spinner does, is read once per this much, not every frame. It spaces
 * looks the page's changes start; it never waits for the page (ADR 0082).
 */
export const CARD_HINT_GAP_MS = 500;

/**
 * Events after which a hint may show without a DOM change the observer sees: a stylesheet
 * or frame loading, a CSS animation or transition ending, a popover or `<details>`
 * toggling. Heard while capturing, in the document and each shadow tree.
 */
const treeEvents = ["load", "animationend", "transitionend", "toggle"] as const;

/**
 * Watches this document for a payment page's local hint (ADR 0035 amendment of
 * 2026-12-11: `showsCardHint`, read in the document that holds the input) and tells the
 * worker (`card.page`) when one first shows and when an input with a hint shows that did
 * not before. A tab's top document the worker asked about (`card.ask`), or that showed a
 * hint itself, and a frame's document the worker asked to describe its frame elements (a
 * frame of the page's site, ADR 0035 amendment of 2026-12-18), also tell when a shown
 * frame element appears that they did not show before, since a frame added later is
 * judged again. It looks at the page's own signals,
 * never at set times (ADR 0082): a DOM change in the document or one of its shadow trees,
 * one of {@link treeEvents}, a same-document URL change or a custom element defined, at
 * the next frame and at most once per {@link CARD_HINT_GAP_MS}. A same-document URL
 * change to another path is a new page: what it showed before counts as new again, and so
 * is a document the browser restores from its back/forward cache (`pageshow` with
 * `persisted`), whose state the worker dropped when the tab left it.
 * `secure` limits it to https documents, the only ones the worker sends; a test page
 * served over http names it. Returns the cleanup.
 */
export function installCardHintWatch(
  view: Window = window,
  {
    top = view.top,
    secure = view.location.protocol === "https:",
  }: { top?: Window | null; secure?: boolean } = {},
): () => void {
  if (!secure) return () => undefined;
  const { document } = view;
  const isTop = top === view;
  let inputs = new WeakSet<Element>();
  let frames = new WeakSet<Element>();
  /** Whether new frame elements are reported: once asked, or once a hint showed here. */
  let engaged = false;
  /**
   * Whether this document reports new frame elements at all: the top document, and a
   * frame's once the worker asked it to describe its own.
   */
  let describes = isTop;
  let path = view.location.pathname;
  let cancelled = false;
  const report = (hint: boolean, asked?: true) =>
    void sendMessage("card", {
      version: 1,
      type: "card.page",
      hint,
      ...(asked ? { asked } : {}),
    }).catch(() => undefined);
  /** The shown frame elements of this document, none new from now on. */
  const shownFrames = () =>
    queryAll<HTMLElement>(document, "iframe, frame").filter((frame) => cardFrameShown(frame));
  const observed = new WeakSet<Node>();
  const listening = new AbortController();
  const observer = new MutationObserver(() => schedule());
  const watchTrees = () => {
    for (const tree of [document, ...shadowRoots(document)]) {
      if (observed.has(tree)) continue;
      observed.add(tree);
      observer.observe(tree, { subtree: true, childList: true, attributes: true });
      for (const type of treeEvents)
        tree.addEventListener(type, schedule, {
          capture: true,
          passive: true,
          signal: listening.signal,
        });
    }
  };
  /** Counts everything the document shows as not reported yet. */
  const forget = () => {
    inputs = new WeakSet();
    frames = new WeakSet();
    engaged = false;
  };
  function check(): void {
    if (cancelled) return;
    watchTrees();
    if (view.location.pathname !== path) {
      path = view.location.pathname;
      forget();
    }
    const hinted = cardHintInputs(document);
    const freshInput = hinted.some((input) => !inputs.has(input));
    for (const input of hinted) inputs.add(input);
    let freshFrame = false;
    if (describes)
      for (const frame of shownFrames()) {
        if (!frames.has(frame) && engaged) freshFrame = true;
        frames.add(frame);
      }
    if (freshInput) engaged = true;
    if (freshInput || freshFrame) report(hinted.length > 0);
  }
  let scheduled = false;
  let lookedAt = Number.NEGATIVE_INFINITY;
  function schedule(): void {
    if (scheduled || cancelled) return;
    scheduled = true;
    const look = async () => {
      await nextFrame(view);
      scheduled = false;
      lookedAt = Date.now();
      check();
    };
    const gap = lookedAt + CARD_HINT_GAP_MS - Date.now();
    if (gap <= 0) void look();
    else setTimeout(() => void look(), gap);
  }
  const navigation = (view as unknown as { navigation?: EventTarget }).navigation;
  const windowOptions = { passive: true, signal: listening.signal };
  view.addEventListener("popstate", schedule, windowOptions);
  view.addEventListener(ELEMENT_DEFINED, schedule, windowOptions);
  navigation?.addEventListener("currententrychange", schedule, windowOptions);
  view.addEventListener(
    "pageshow",
    (event) => {
      if (!event.persisted) return;
      forget();
      schedule();
    },
    windowOptions,
  );
  /** From now on, a frame element this document did not show yet is reported. */
  const engage = () => {
    if (!engaged) for (const frame of shownFrames()) frames.add(frame);
    engaged = true;
  };
  // The worker asks the tab's top document to report itself, as when a frame showed a hint
  // or the popup opened, and a frame of the page's site to describe its frame elements,
  // which `installCardFormContent` answers.
  const listener: Parameters<typeof browser.runtime.onMessage.addListener>[0] = (
    message,
    sender,
    respond,
  ) => {
    if (sender.id !== browser.runtime.id || sender.tab) return false;
    if (!isTop) {
      const describe = v.safeParse(cardDescribeSchema, message);
      if (describe.success && describe.output.frames !== undefined) {
        describes = true;
        engage();
      }
      return false;
    }
    if (!v.is(cardAskSchema, message)) return false;
    engage();
    report(cardHintInputs(document).length > 0, true);
    // The answer only says the script heard; the report's sender names the document.
    respond(true);
    return false;
  };
  browser.runtime.onMessage.addListener(listener);
  check();
  return () => {
    cancelled = true;
    observer.disconnect();
    listening.abort();
    browser.runtime.onMessage.removeListener(listener);
  };
}
