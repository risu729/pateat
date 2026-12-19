import { frameElementShown } from "./card-shown";

// Whether a frame's document shows in its tab's page, read from inside the frame (ADR 0086).

/** One reading of a target by a frame's observer. */
export type FrameReading = {
  /**
   * The part of the target's box in the tab's view (its `intersectionRect`), in the frame
   * viewport's coordinates.
   */
  area: DOMRectReadOnly;
  /**
   * Whether the observer read the target as intersecting and, tracking visibility, as
   * visible (`isVisible`): nothing covers that part, and it is drawn untransformed and
   * opaque. Always false without visibility tracking.
   */
  visible: boolean;
};

/** A watch of whether this document shows in its tab's page. */
export type FrameShown = {
  /**
   * Whether the document shows now. With `area`, as once the browser could not confirm
   * that a frame whose visibility is tracked is visible (ADR 0035 amendment of
   * 2026-12-19), the observer's reading counts by its area in view alone, and the
   * documents around the frame read what covers it.
   */
  shown(options?: { area?: boolean }): boolean;
  /** Settles at the observer's first reading, or at once without one. */
  read: Promise<void>;
  /**
   * The observer's last reading of the frame's root element, or with `element` of that
   * element as {@link FrameShown.fresh} last asked for it; `undefined` before a reading,
   * without an observer or in the tab's own page. A reading is taken again only when the
   * observer reports, as at a change of whether the target intersects or shows: after a
   * scroll take a fresh one.
   */
  reading(element?: Element): FrameReading | undefined;
  /**
   * Asks the observer for new readings of the root element and of `elements`, as
   * observing anew makes it report at the frame's next rendering; settles once each of
   * them was read, or at once without an observer. The elements an earlier call asked for
   * are no longer read.
   */
  fresh(elements?: readonly Element[]): Promise<void>;
  /** Ends the watch. */
  stop(): void;
};

/**
 * Whether each frame element from `view` up that this document may read, as one in a page
 * of its own origin, is rendered (not `display: none` nor `visibility: hidden`), more than
 * a pixel each way and in its page's viewport, and with `visible` shows its frame as the
 * card fill reads it (`frameElementShown`: no mask, SVG filter or clip-path other than a
 * box around it, drawn opaque enough and not clipped below the least size); and whether
 * that reached the tab's page.
 */
function elementsShown(view: Window, visible: boolean): { shown: boolean; top: boolean } {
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
      box.top >= parent.innerHeight ||
      (visible && !frameElementShown(element))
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
 * covers its root element and it is drawn untransformed and opaque (`isVisible`). That
 * reading sees neither a mask nor an SVG filter of the page around the frame, reads a
 * `clip-path` there only by its bounding box, and does not see an ancestor's `overflow`
 * or `clip-path` clip the frame at all. So each frame element up the chain that this
 * document may read, in a page of its own origin, must show its frame
 * (`frameElementShown`, in {@link elementsShown}: no mask, SVG filter or `clip-path`
 * other than an `inset()` or a reference box on it or around it, drawn at an opacity of
 * at least 0.5 and at least 8 CSS pixels each way once clipped); past a page of another
 * origin, the card fill's worker asks the tab's top document to read the frame elements
 * by the same rules (`card.fill.frame`) before it gives the frame its values. The
 * reading also covers only
 * the root element's box, which need not hold the frame's
 * content (absolutely placed content, a short root element, or one as tall as the
 * viewport whose content scrolls past it), so the card fill also reads each input itself
 * with the same observer ({@link FrameShown.fresh}, {@link FrameShown.reading}) once it is
 * in view. A root element with no box can say nothing of whether it is covered; its
 * frame shows while it intersects, and the card fill then needs each input's own reading
 * visible. Once the root element leaves the tab's view, as a frame scrolls its content
 * past a root element as tall as its viewport, the frame shows while an element last read
 * has a part in view. A browser without that reading never shows a frame then.
 */
export function watchFrameShown(
  view: Window,
  changed: () => void,
  { visible = false }: { visible?: boolean } = {},
): FrameShown {
  if (view.top === view)
    return {
      shown: () => true,
      read: Promise.resolve(),
      reading: () => undefined,
      fresh: () => Promise.resolve(),
      stop: () => undefined,
    };
  const own = view as Window & typeof globalThis;
  const Observer = own.IntersectionObserver as typeof IntersectionObserver | undefined;
  // A browser that cannot tell whether the frame is covered reads it as hidden.
  const tracks =
    !visible ||
    (Observer?.prototype !== undefined &&
      "trackVisibility" in Observer.prototype &&
      own.IntersectionObserverEntry?.prototype !== undefined &&
      "isVisible" in own.IntersectionObserverEntry.prototype);
  // Unread until the observer's first reading, which comes at the frame's next rendering:
  // whether the root element intersects with some area, and whether it is also visible.
  let intersecting: { area: boolean; visible: boolean } | undefined;
  let rootReading: FrameReading | undefined;
  /** The elements the last fresh reading asked for, and their readings. */
  const observed = new Set<Element>();
  const readings = new Map<Element, FrameReading>();
  /** The targets a fresh reading waits for, and its end once all of them were read. */
  let next: { waiting: Set<Element>; done: PromiseWithResolvers<void> } | undefined;
  const size = (rect: DOMRectReadOnly) => rect.width * rect.height;
  // The observer also sees a frame clipped away by an ancestor's overflow or `clip-path`;
  // until its first reading, a frame whose elements all show up to the tab's page shows,
  // unless its visibility is tracked.
  const shown = ({ area = false }: { area?: boolean } = {}) => {
    if (!tracks || view.innerWidth <= 1 || view.innerHeight <= 1) return false;
    const elements = elementsShown(view, visible);
    if (!elements.shown) return false;
    if (intersecting === undefined) return !visible && elements.top;
    return (
      (area ? intersecting.area : intersecting.visible) ||
      (visible && [...readings.values()].some((entry) => size(entry.area) > 0))
    );
  };
  let last = shown();
  const read = () => {
    if (shown() === last) return;
    last = !last;
    changed();
  };
  const first = Promise.withResolvers<void>();
  const target = view.document.documentElement;
  const visibleOf = (entry: IntersectionObserverEntry) =>
    visible &&
    entry.isIntersecting &&
    (entry as IntersectionObserverEntry & { isVisible?: boolean }).isVisible === true;
  const take = (entries: IntersectionObserverEntry[]) => {
    let root: IntersectionObserverEntry | undefined;
    for (const entry of entries) {
      next?.waiting.delete(entry.target);
      if (entry.target === target) root = entry;
      else if (observed.has(entry.target))
        readings.set(entry.target, { area: entry.intersectionRect, visible: visibleOf(entry) });
    }
    if (root) {
      // A target clipped away by an ancestor's overflow still touches the clip's edge,
      // which counts as intersecting with no area; only a target with no area of its own,
      // as a root element of absolutely placed content, intersects so when shown. Such a
      // one is never read as visible, so whether it is covered is left to the readings
      // of the elements the card fill reads.
      const empty = size(root.boundingClientRect) === 0;
      const area = root.isIntersecting && (size(root.intersectionRect) > 0 || empty);
      intersecting = { area, visible: area && (!visible || visibleOf(root) || empty) };
      rootReading = { area: root.intersectionRect, visible: visibleOf(root) };
      first.resolve();
    }
    if (entries.length) read();
    if (next && !next.waiting.size) next.done.resolve();
  };
  const observer =
    Observer && tracks
      ? new Observer(
          take,
          visible
            ? ({ trackVisibility: true, delay: VISIBILITY_DELAY_MS } as IntersectionObserverInit)
            : undefined,
        )
      : undefined;
  if (!observer) first.resolve();
  observer?.observe(target);
  view.addEventListener("resize", read);
  return {
    shown,
    read: first.promise,
    reading: (element = target) => (element === target ? rootReading : readings.get(element)),
    fresh: (elements = []) => {
      if (!observer) return Promise.resolve();
      // A reading queued before this one is older than the request.
      take(observer.takeRecords());
      next?.done.resolve();
      for (const element of observed) observer.unobserve(element);
      observed.clear();
      readings.clear();
      for (const element of elements) if (element !== target) observed.add(element);
      const targets = new Set([target, ...observed]);
      next = { waiting: new Set(targets), done: Promise.withResolvers<void>() };
      const reading = next.done.promise;
      for (const element of targets) {
        observer.unobserve(element);
        observer.observe(element);
      }
      return reading;
    },
    stop: () => {
      observer?.disconnect();
      first.resolve();
      next?.done.resolve();
      view.removeEventListener("resize", read);
    },
  };
}
