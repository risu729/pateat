// Whether a frame's document shows in its tab's page, read from inside the frame (ADR 0086).

/** A watch of whether this document shows in its tab's page. */
export type FrameShown = {
  /** Whether the document shows now. */
  shown(): boolean;
  /** Settles at the observer's first reading, or at once without one. */
  read: Promise<void>;
  /** Ends the watch. */
  stop(): void;
};

/**
 * Whether each frame element from `view` up that this document may read, as one in a page
 * of its own origin, is rendered (not `display: none` nor `visibility: hidden`), more than
 * a pixel each way and in its page's viewport; and whether that reached the tab's page.
 */
function elementsShown(view: Window): { shown: boolean; top: boolean } {
  let current: Window = view;
  while (current.top !== current) {
    let element: Element | null;
    try {
      element = current.frameElement;
    } catch {
      element = null;
    }
    // A page of another origin around the frame: only the observer can tell.
    if (!element) return { shown: true, top: false };
    const parent = element.ownerDocument.defaultView;
    if (!parent) return { shown: false, top: false };
    const box = element.getBoundingClientRect();
    if (
      !element.checkVisibility({ visibilityProperty: true }) ||
      box.width <= 1 ||
      box.height <= 1 ||
      box.right <= 0 ||
      box.bottom <= 0 ||
      box.left >= parent.innerWidth ||
      box.top >= parent.innerHeight
    )
      return { shown: false, top: false };
    current = parent;
  }
  return { shown: true, top: true };
}

/**
 * The least `delay` an `IntersectionObserver` that tracks visibility takes (its version
 * 2): the observer reads at most this often, a bound of its readings and never a wait.
 */
const VISIBILITY_DELAY_MS = 100;

/**
 * Watches whether this document shows in its tab's page, so a frame's page is sent for
 * generation only once the person can see it (ADR 0086). The tab's own page always does.
 * A frame does while its viewport is more than a pixel each way and part of it lies in the
 * tab's viewport: read from its frame element where the page around it is of its own
 * origin, and otherwise as an `IntersectionObserver` with the implicit root reads it from
 * inside the frame. A `display: none`, empty, one-pixel or off-screen frame does not, and
 * one below the fold does once scrolled to. `changed` hears each change the observer or a
 * resize of the frame shows; a change of `visibility` around the frame, which neither
 * shows, is read at the next look. Without an observer, a frame inside a page of another
 * origin never shows.
 *
 * With `visible`, as the popup's card fill reads a frame (ADR 0035 amendment of
 * 2026-12-11), the observer also tracks visibility (`trackVisibility`, its version 2): a
 * frame shows only once the observer read it and only while the browser says nothing
 * covers it and it is drawn whole, untransformed and opaque (`isVisible`), which the page
 * around a frame of another origin cannot hide from it. A browser without that reading
 * never shows a frame then.
 */
export function watchFrameShown(
  view: Window,
  changed: () => void,
  { visible = false }: { visible?: boolean } = {},
): FrameShown {
  if (view.top === view)
    return { shown: () => true, read: Promise.resolve(), stop: () => undefined };
  const own = view as Window & typeof globalThis;
  const Observer = own.IntersectionObserver as typeof IntersectionObserver | undefined;
  // A browser that cannot tell whether the frame is covered reads it as hidden.
  const tracks =
    !visible ||
    (Observer?.prototype !== undefined &&
      "trackVisibility" in Observer.prototype &&
      own.IntersectionObserverEntry?.prototype !== undefined &&
      "isVisible" in own.IntersectionObserverEntry.prototype);
  // Unread until the observer's first reading, which comes at the frame's next rendering.
  let intersecting: boolean | undefined;
  // The observer also sees a frame clipped away by an ancestor's overflow or `clip-path`;
  // until its first reading, a frame whose elements all show up to the tab's page shows,
  // unless its visibility is tracked.
  const shown = () => {
    if (!tracks || view.innerWidth <= 1 || view.innerHeight <= 1) return false;
    const elements = elementsShown(view);
    return elements.shown && (intersecting ?? (!visible && elements.top));
  };
  let last = shown();
  const read = () => {
    if (shown() === last) return;
    last = !last;
    changed();
  };
  const first = Promise.withResolvers<void>();
  const observer =
    Observer && tracks
      ? new Observer(
          (entries) => {
            const entry = entries.at(-1);
            if (!entry) return;
            // A target clipped away by an ancestor's overflow still touches the clip's
            // edge, which counts as intersecting with no area; only a target with no area
            // of its own, as a root element of absolutely placed content, intersects so
            // when shown.
            const area = (rect: DOMRectReadOnly) => rect.width * rect.height;
            intersecting =
              entry.isIntersecting &&
              (area(entry.intersectionRect) > 0 || area(entry.boundingClientRect) === 0) &&
              (!visible ||
                (entry as IntersectionObserverEntry & { isVisible?: boolean }).isVisible === true);
            first.resolve();
            read();
          },
          visible
            ? ({ trackVisibility: true, delay: VISIBILITY_DELAY_MS } as IntersectionObserverInit)
            : undefined,
        )
      : undefined;
  if (!observer) first.resolve();
  observer?.observe(view.document.documentElement);
  view.addEventListener("resize", read);
  return {
    shown,
    read: first.promise,
    stop: () => {
      observer?.disconnect();
      first.resolve();
      view.removeEventListener("resize", read);
    },
  };
}
