import { MAX_CARD_FRAMES, type CardFrame } from "@pateat/contracts";
import { closestAcross, queryAll, readingPage } from "../page/shadow";
import { liveRegions } from "./extract-labels";
import { headingElements, nearFrameTexts } from "./extract-near-text";
import { uncutText, visibleText, withoutNumbers } from "./extract-text";

/** A frame element as the top page shows it, before the worker adds the frame's origin. */
export type ShownCardFrame = Omit<CardFrame, "origin">;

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
const frameShown = (frame: HTMLElement) =>
  frame.checkVisibility({ visibilityProperty: true }) &&
  frame.clientWidth > 1 &&
  frame.clientHeight > 1;

/**
 * The top page's frame elements for its card judgement (ADR 0035 amendment of 2026-12-11,
 * 「トップ側だけで判定」), in page order, shadow trees included, up to 16: each shown
 * `<iframe>` or `<frame>` (`frameShown`) as `frame:1`, `frame:2`…, with its `title`, `id`
 * and `name`, its box in CSS pixels of the top page's viewport, the up to three nearest
 * shown headings before it in page order (none inside a live region) and up to three
 * short texts around it (`nearFrameTexts`) that repeat neither its title nor those
 * headings and hold two letters or more. Every text has its numbers hidden
 * (`withoutNumbers`), an `id` and `name` included, since the card judgement's texts show
 * none. Nothing is read from a frame's own document, which may be of another origin and
 * could claim to be anything: only the top page's side of it. `elements` holds each frame
 * element at its description's index, for the device to tell which frame each describes.
 */
export function describeCardFrames(document: Document): {
  frames: ShownCardFrame[];
  elements: HTMLElement[];
} {
  return readingPage(() => {
    const frames: ShownCardFrame[] = [];
    const elements: HTMLElement[] = [];
    let headings: string[] = [];
    for (const element of queryAll<HTMLElement>(document, `${headingElements}, iframe, frame`)) {
      if (frames.length >= MAX_CARD_FRAMES) break;
      if (!(element instanceof HTMLIFrameElement || element instanceof HTMLFrameElement)) {
        if (closestAcross(element, liveRegions)) continue;
        const text = visibleText(element);
        const shown = text === undefined ? undefined : withoutNumbers(text);
        if (shown)
          headings = [...headings.filter((heading) => heading !== shown), shown].slice(-maxAround);
        continue;
      }
      if (!frameShown(element)) continue;
      const box = element.getBoundingClientRect();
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
      frames.push({
        id: `frame:${frames.length + 1}`,
        ...(title ? { title } : {}),
        ...(elementId ? { elementId } : {}),
        ...(name ? { name } : {}),
        box: {
          x: clamp(box.x, -maxPixels),
          y: clamp(box.y, -maxPixels),
          width: clamp(box.width, 0),
          height: clamp(box.height, 0),
        },
        ...(headings.length ? { headings: [...headings] } : {}),
        ...(near.length ? { nearText: near.slice(0, maxAround) } : {}),
      });
      elements.push(element);
    }
    return { frames, elements };
  });
}
