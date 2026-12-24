import { MAX_CARD_FRAMES, type CardFrame } from "@pateat/contracts";
import { isHtmlElement } from "../page/node-kind";
import { closestAcross, queryAll, readingPage } from "../page/shadow";
import { liveRegions } from "./extract-labels";
import { headingElements, nearFrameTexts } from "./extract-near-text";
import { uncutText, visibleText, withoutNumbers } from "./extract-text";

/**
 * A frame element as the describing document shows it, before the worker adds the frame's
 * origin: with `parent`, the ID of the described frame whose document holds the element,
 * for a frame inside a frame of the describing document's own origin.
 */
export type ShownCardFrame = Omit<CardFrame, "origin">;

/** An `<iframe>` or `<frame>` element, of any document's realm. */
export type CardFrameElement = HTMLIFrameElement | HTMLFrameElement;

/** How many headings and texts around a frame element its description holds. */
const maxAround = 3;
/** The largest coordinate or size a description holds, in CSS pixels. */
const maxPixels = 100_000;

const clamp = (value: number, low: number) => Math.min(maxPixels, Math.max(low, Math.round(value)));

/** A page text with every number hidden (`withoutNumbers`), cut at 120 characters. */
const hidden = (raw: string | null | undefined) => {
  const text = uncutText(raw);
  return text === undefined ? undefined : withoutNumbers(text);
};

/**
 * Whether a frame element shows in the top page: rendered (not `display: none`, nor
 * `visibility: hidden`) with a viewport, inside its border, of more than a pixel each way,
 * as a frame's page counts as shown (ADR 0086). A tracking pixel or an unrendered frame
 * says nothing of a payment form.
 */
export const cardFrameShown = (frame: HTMLElement) =>
  frame.checkVisibility({ visibilityProperty: true }) &&
  frame.clientWidth > 1 &&
  frame.clientHeight > 1;

/**
 * Whether `element` is an `<iframe>` or `<frame>`, read from the element (`node-kind.ts`):
 * one of a frame's own document belongs to that frame's realm.
 */
const isFrameElement = (element: Element): element is CardFrameElement =>
  isHtmlElement(element) && (element.localName === "iframe" || element.localName === "frame");

/**
 * The document `frame` shows when this realm may read it: one of the top page's origin.
 * `contentDocument` is `null` for a frame of another origin, whose content is never read.
 */
function sameOriginDocument(frame: CardFrameElement): Document | null {
  try {
    return frame.contentDocument;
  } catch {
    return null;
  }
}

/**
 * Where the viewport of `frame`'s document starts in the top page's viewport, given the
 * frame element's `box` there: inside its border and padding.
 */
function contentOrigin(
  frame: CardFrameElement,
  box: { x: number; y: number },
): { x: number; y: number } {
  const style = frame.ownerDocument.defaultView?.getComputedStyle(frame);
  const padding = (side: string) => Number.parseFloat(style?.getPropertyValue(side) ?? "") || 0;
  return {
    x: box.x + frame.clientLeft + padding("padding-left"),
    y: box.y + frame.clientTop + padding("padding-top"),
  };
}

/**
 * The frame elements of a describing document, the top page or a frame of its site the
 * worker asked (ADR 0035 amendments of 2026-12-11, "judge from the top page only", and of
 * 2026-12-18), for the card judgement, in page order, shadow trees included, up to `max`
 * (16 at most): each shown `<iframe>` or `<frame>` (`cardFrameShown`) as `frame:1`,
 * `frame:2`…, with its `title`, `id` and `name`, its box in CSS pixels of the top page's
 * viewport, the up to three nearest shown headings before it in page order (none inside a
 * live region) and up to three short texts around it (`nearFrameTexts`) that repeat
 * neither its title nor those headings and hold two letters or more. Every text has its
 * numbers hidden (`withoutNumbers`), an `id` and `name` included, since the card
 * judgement's texts show none.
 *
 * A shown frame whose document is of the describing document's origin, which
 * `contentDocument` alone lets this realm read, is walked into right after its own
 * description, so its frame elements are described too, as Oracle Cloud's frame of
 * `shop.oracle.com` inside a frame of `cloud.oracle.com`: each with its box offset by every
 * frame around it, its headings and texts from the document that holds it, which the
 * describing document's origin wrote, and `parent`, the ID of the frame whose document
 * holds it. Nothing is read from a frame's document of another origin, which could claim
 * to be anything: only the side of it that this origin shows. The worker asks such a
 * frame's own document to describe its frame elements when it is of the page's site
 * (`describeCardPage`). `elements` holds each frame element at its description's index,
 * for the device to tell which frame each describes.
 */
export function describeCardFrames(
  document: Document,
  max = MAX_CARD_FRAMES,
): {
  frames: ShownCardFrame[];
  elements: CardFrameElement[];
} {
  const limit = Math.min(max, MAX_CARD_FRAMES);
  return readingPage(() => {
    const frames: ShownCardFrame[] = [];
    const elements: CardFrameElement[] = [];
    const walk = (held: Document, offset: { x: number; y: number }, parent?: string) => {
      let headings: string[] = [];
      for (const element of queryAll<HTMLElement>(held, `${headingElements}, iframe, frame`)) {
        if (frames.length >= limit) return;
        if (!isFrameElement(element)) {
          if (closestAcross(element, liveRegions)) continue;
          const text = visibleText(element);
          const shown = text === undefined ? undefined : withoutNumbers(text);
          if (shown)
            headings = [...headings.filter((heading) => heading !== shown), shown].slice(
              -maxAround,
            );
          continue;
        }
        if (!cardFrameShown(element)) continue;
        const own = element.getBoundingClientRect();
        const box = { x: own.x + offset.x, y: own.y + offset.y };
        const title = hidden(element.title);
        const elementId = hidden(element.id);
        const name = hidden(element.getAttribute("name"));
        const repeated = new Set([title, ...headings]);
        const near = nearFrameTexts(element, (raw) => {
          const text = withoutNumbers(raw);
          return !repeated.has(text) &&
            (text.replace(/\[(?:email|masked|number)\]/gu, "").match(/\p{L}/gu)?.length ?? 0) >= 2
            ? text
            : undefined;
        });
        const id = `frame:${frames.length + 1}`;
        frames.push({
          id,
          ...(parent ? { parent } : {}),
          ...(title ? { title } : {}),
          ...(elementId ? { elementId } : {}),
          ...(name ? { name } : {}),
          box: {
            x: clamp(box.x, -maxPixels),
            y: clamp(box.y, -maxPixels),
            width: clamp(own.width, 0),
            height: clamp(own.height, 0),
          },
          ...(headings.length ? { headings: [...headings] } : {}),
          ...(near.length ? { nearText: near.slice(0, maxAround) } : {}),
        });
        elements.push(element);
        const inner = sameOriginDocument(element);
        if (inner) walk(inner, contentOrigin(element, box), id);
      }
    };
    walk(document, { x: 0, y: 0 });
    return { frames, elements };
  });
}
