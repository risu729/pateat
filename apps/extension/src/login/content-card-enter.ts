// Card values stay in this document: each is wiped once typed, and none is sent on.
import { sendMessage } from "../messaging/protocol";
import { brandOption, brandRadio } from "../page/card-brand";
import { typeOrPress } from "../page/keypad-typing";
import { emptiedFill, fillBaseline, fillRejection } from "../page/fill-checks";
import type { FormDestination } from "../page/form-destination";
import type { FrameArea } from "../page/frame-covered";
import { nextFrame } from "../page/frames";
import { pageChange } from "../page/page-change";
import { chooseOption, optionFor } from "../page/select-option";
import { composedParent, formOf, shadowRootOf, shadowRoots } from "../page/shadow";
import { writable } from "../page/target-state";
import {
  CARD_FILL_SETTLE_MS,
  CARD_FILL_WATCH_MS,
  type CardDocumentCheck,
  type CardDocumentFailure,
  type CardDocumentResult,
  type CardFillCommand,
  type CardFillInput,
  type CardFillValue,
} from "./card-fill-wire";
import { type Located, untouched } from "./content-card-controls";
import { inputName, type Miss, causeOf } from "./content-card-cause";
import { watchSubmission, type SubmissionWatch } from "./content-card-submit";

/** What an element held before the fill, to put back when the values are taken back. */
type Before =
  | { kind: "input"; element: HTMLInputElement }
  | { kind: "select"; element: HTMLSelectElement; index: number }
  | { kind: "radios"; radios: HTMLInputElement[]; checked: HTMLInputElement | undefined };

/** The checks a fill makes again while it puts the values in. */
type FillChecks = {
  /**
   * What is no longer as checked, if anything: the inputs, destinations and frame are
   * still those checked, each input rendered, and with `at` that one shown in the viewport
   * now; without `unseen`, as between the characters typed into it, read only by what
   * clicks find over it (`cardControlShown`).
   */
  differs(at?: number, options?: { unseen?: boolean }): Miss | undefined;
  /**
   * Brings the input at `at` into view and reads whether it shows, or why it does not;
   * `radio` to choose.
   */
  shows(at: number, radio?: HTMLInputElement): Promise<CardDocumentCheck | undefined>;
  destinations(): FormDestination[];
  /** Aborted once the worker gave the fill up (`card.fill.clear`) while it ran. */
  withdrawn: AbortSignal;
  /**
   * For a frame the browser could not confirm visible, where its filled inputs lie now,
   * which its answer carries for the documents around it to read once more.
   */
  area?: (() => FrameArea | undefined) | undefined;
};

/**
 * A document's fill by its `fillId`: while it runs, `clear` and `stop` withdraw it, so it
 * stops at its next check and takes back what it typed; once filled, `clear` takes its
 * values back unless the person edited them, and `stop` ends its watch.
 */
export type Filled = { clear(): boolean; stop(): void };

/** The events that tell of the person's edit of an input. */
const editEvents = ["beforeinput", "input", "change"];

/**
 * `document` and the shadow roots, open or closed, that hold the located elements: the
 * trees whose listeners hear the person's edits of them.
 */
function editTrees(document: Document, controls: readonly Located[]): (Document | ShadowRoot)[] {
  const trees = new Set<Document | ShadowRoot>([document]);
  for (const control of controls)
    for (const element of control.kind === "radios" ? control.radios : [control.element]) {
      const root = element.getRootNode();
      if (root instanceof ShadowRoot) trees.add(root);
    }
  return [...trees];
}

/** Puts each value in, then watches the filled form. */
export async function enterValues(
  view: Window,
  command: CardFillCommand,
  controls: readonly Located[],
  values: (CardFillValue | null)[],
  fills: Map<string, Filled>,
  find: (input: CardFillInput) => Located | undefined,
  checks: FillChecks,
): Promise<CardDocumentResult> {
  const { document } = view;
  const setter = Object.getOwnPropertyDescriptor(
    (view as Window & typeof globalThis).HTMLInputElement.prototype,
    "value",
  )?.set;
  if (!setter) return { ok: false, reason: "field-changed" };
  const filled: Before[] = [];
  /** The input of the command being filled, which a cause names when no other is. */
  let current: number | undefined;
  /** Elements the person edited since the fill began, which are never taken back. */
  const edited = new WeakSet<Element>();
  /**
   * Inputs the person began to edit (a trusted `beforeinput`) with the value each held
   * then, until the watch's next check, at the next frame, or the fill's end reads whether
   * it changed: a page may cancel the edit, which leaves the value as it was, or make it
   * itself, which fires no trusted `input`. No value is held here longer.
   */
  const touched = new Map<HTMLInputElement, string>();
  /**
   * Counts as edited each input touched whose value changed since. An edit that begins now
   * (`beginning`) has changed nothing yet, so its input is read again.
   */
  const readTouched = (beginning = false) => {
    for (const [element, before] of touched) if (element.value !== before) edited.add(element);
    if (!beginning) touched.clear();
  };
  /**
   * Pateat's own click on a radio button runs, whose `input` and `change` the browser
   * fires as trusted events.
   */
  let clicking = false;
  const onEdit = (event: Event) => {
    if (!event.isTrusted || clicking) return;
    // The element itself, also inside a shadow tree the listener's tree holds.
    const [target] = event.composedPath();
    if (!(target instanceof Element)) return;
    if (event.type !== "beforeinput") edited.add(target);
    else if (target instanceof HTMLInputElement && !touched.has(target))
      touched.set(target, target.value);
  };
  // Events in a shadow tree reach the document with the host as their target, and a
  // `change` does not leave the tree: each filled element's shadow root listens too.
  const trees = editTrees(document, controls);
  for (const tree of trees)
    for (const type of editEvents) tree.addEventListener(type, onEdit, true);
  const unlisten = () => {
    for (const tree of trees)
      for (const type of editEvents) tree.removeEventListener(type, onEdit, true);
    touched.clear();
  };
  const clear = (): boolean => {
    readTouched();
    let cleared = false;
    for (const entry of filled) {
      if (entry.kind === "input") {
        const { element } = entry;
        if (!element.isConnected || edited.has(element) || element.value === "") continue;
        setter.call(element, "");
        element.dispatchEvent(new Event("input", { bubbles: true }));
        element.dispatchEvent(new Event("change", { bubbles: true }));
        cleared = true;
      } else if (entry.kind === "select") {
        const { element, index } = entry;
        if (!element.isConnected || edited.has(element) || element.selectedIndex === index)
          continue;
        element.selectedIndex = index;
        element.dispatchEvent(new Event("input", { bubbles: true }));
        element.dispatchEvent(new Event("change", { bubbles: true }));
        cleared = true;
      } else {
        const { radios, checked } = entry;
        if (radios.some((radio) => edited.has(radio) || !radio.isConnected)) continue;
        const flipped = radios.filter((radio) => radio.checked !== (radio === checked));
        for (const radio of flipped) radio.checked = radio === checked;
        // As a person's choice does, on the button that changed.
        for (const radio of flipped) {
          radio.dispatchEvent(new Event("input", { bubbles: true }));
          radio.dispatchEvent(new Event("change", { bubbles: true }));
        }
        cleared ||= flipped.length > 0;
      }
    }
    return cleared;
  };
  /**
   * Stops the fill and takes back what it filled: its cause names the check, its input
   * (by default the one being filled), and how many inputs were begun before the stop.
   */
  const stopped = (
    reason: CardDocumentFailure,
    miss: Miss | CardDocumentCheck,
    stage: "enter" | "after" = "enter",
  ): CardDocumentResult => {
    const typed = filled.length;
    clear();
    unlisten();
    const named = typeof miss === "string" ? { check: miss } : miss;
    const at = named.at ?? (stage === "enter" ? current : undefined);
    return { ok: false, reason, cause: causeOf(command, stage, { ...named, at }, typed) };
  };
  /**
   * Whether nothing filled is left to take back: each filled element was edited by the
   * person or is gone, as `clear` leaves those alone.
   */
  const settled = () => {
    readTouched();
    return filled.every((entry) =>
      entry.kind === "radios"
        ? entry.radios.some((radio) => edited.has(radio) || !radio.isConnected)
        : edited.has(entry.element) || !entry.element.isConnected,
    );
  };
  /** Whether the person edited any element filled. */
  const editedAny = (beginning?: boolean) => {
    readTouched(beginning);
    return filled.some((entry) => entry.kind !== "radios" && edited.has(entry.element));
  };
  const auto = command.form === "verification" && command.mode === "auto";
  try {
    for (const [at, value] of values.entries()) {
      if (value === null) continue;
      current = at;
      const located = controls[at]!;
      // The page's handlers for the previous input run first.
      // eslint-disable-next-line no-await-in-loop
      if (filled.length) await nextFrame(view);
      let miss = checks.differs();
      if (miss) return stopped("field-changed", miss);
      // What the person or the page put in since is never replaced by an automatic fill.
      if (auto && !untouched(located)) return stopped("not-empty", {});
      if (located.kind === "radios") {
        if (value.kind !== "brand") return stopped("value-unfit", "value");
        const radio = brandRadio(located.radios, value.brand);
        if (!radio) return stopped("value-unfit", "value");
        // The button chosen shows, not only another of its group.
        // eslint-disable-next-line no-await-in-loop
        const hidden = await checks.shows(at, radio);
        if (hidden) return stopped("input-hidden", hidden);
        miss = checks.differs();
        if (miss) return stopped("field-changed", miss);
        filled.push({
          kind: "radios",
          radios: located.radios,
          checked: located.radios.find((entry) => entry.checked),
        });
        clicking = true;
        try {
          if (!radio.checked) radio.click();
        } finally {
          clicking = false;
        }
        if (!radio.checked) return stopped("field-changed", "not-chosen");
        continue;
      }
      if (located.kind === "select") {
        const option =
          value.kind === "brand"
            ? brandOption(located.element, value.brand)
            : optionFor(located.element, value);
        if (!option) return stopped("value-unfit", "value");
        // eslint-disable-next-line no-await-in-loop
        const hidden = await checks.shows(at);
        if (hidden) return stopped("input-hidden", hidden);
        miss = checks.differs();
        if (miss) return stopped("field-changed", miss);
        filled.push({
          kind: "select",
          element: located.element,
          index: located.element.selectedIndex,
        });
        if (!chooseOption(located.element, option)) return stopped("field-changed", "not-chosen");
        continue;
      }
      if (value.kind !== "text") return stopped("value-unfit", "value");
      // The whole cover check runs as the input is brought into view and once it is
      // typed; between, only what clicks find over it is read again, as walking the whole
      // page for each character is slow on a large one.
      // eslint-disable-next-line no-await-in-loop
      const hidden = await checks.shows(at);
      if (hidden) return stopped("input-hidden", hidden);
      miss = checks.differs(at, { unseen: false });
      if (miss) return stopped("field-changed", miss);
      filled.push({ kind: "input", element: located.element });
      // The person pressed Fill: a value already in the input is replaced, as Bitwarden's
      // own fill does, but for one the page's own keys entered, which Pateat never clears
      // (ADR 0067).
      const between: { miss?: Miss | undefined } = {};
      // eslint-disable-next-line no-await-in-loop
      const typed = await typeOrPress(located.element, value.value, setter, {
        between: () => {
          between.miss = checks.differs(at, { unseen: false });
          return between.miss ? "field-changed" : undefined;
        },
        keys: { stop: checks.withdrawn },
      });
      value.value = "";
      if (typed && typed !== "field-changed") return stopped("value-unfit", "refused");
      if (typed) return stopped("field-changed", between.miss ?? {});
      miss = checks.differs(at);
      if (miss) return stopped("field-changed", miss);
    }
    current = undefined;
    const inputs = filled.flatMap((entry) => (entry.kind === "radios" ? [] : [entry.element]));
    const baseline = fillBaseline(inputs);
    const shownDestinations = JSON.stringify(checks.destinations());
    /** Why the filled form no longer takes the values: an input replaced, or a new destination. */
    const changedBy = (): "gone" | Miss | undefined => {
      const now = command.inputs.map(find);
      if (controls.every((entry) => !entry.element.isConnected)) return "gone";
      const at = now.findIndex(
        (entry, index) => entry !== undefined && entry.element !== controls[index]!.element,
      );
      if (at >= 0) return { check: "replaced", at };
      return JSON.stringify(checks.destinations()) === shownDestinations
        ? undefined
        : { check: "destination" };
    };
    const changed = () => {
      const by = changedBy();
      return by === "gone" ? by : by && "changed";
    };
    // The page's first reaction, bounded (ADR 0082), or the worker's giving the fill up.
    await pageChange(document, Date.now() + CARD_FILL_SETTLE_MS, checks.withdrawn);
    // A fill the worker gave up keeps no value, and is not watched.
    if (checks.withdrawn.aborted) return stopped("page-changed", "withdrawn", "after");
    const differed = changedBy();
    if (differed && differed !== "gone") return stopped("form-changed", differed, "after");
    if (emptiedFill(inputs, baseline, (input) => writable(input)))
      return stopped("form-changed", "emptied", "after");
    const rejection = fillRejection(inputs, baseline);
    // The input the page marked, by its detail, for the log; none for an alert or status.
    const at = controls.findIndex(
      (control) => control.element === inputs[rejection?.fieldIndex ?? -1],
    );
    watchFilled(view, command, controls, fills, {
      clear,
      unlisten,
      changed,
      settled,
      submission: (end, signal) =>
        command.form === "verification"
          ? watchSubmission(
              view,
              command,
              { controls, inputs, find, edited: editedAny, end },
              signal,
            )
          : undefined,
    });
    // The worker has the documents around a frame read its inputs once more, and takes the
    // values back (`card.fill.clear`) when they no longer show it.
    const area = checks.area?.();
    const marked = at < 0 ? {} : { rejectedInput: inputName(command.inputs[at]!) };
    return {
      ok: true,
      ...(rejection && { rejected: rejection.detail, ...marked }),
      ...(area && { area }),
    };
  } catch {
    // A page's handler or a broken element threw while Pateat filled: nothing stays.
    return stopped("field-changed", "threw", current === undefined ? "after" : "enter");
  }
}

/**
 * Watches a filled form until it is submitted, its document is left, every filled
 * element was edited by the person or is gone (`settled`), or {@link CARD_FILL_WATCH_MS}
 * passed: a replaced input or a new destination takes the values back and tells the
 * worker (`card.fill.changed`). The worker's `card.fill.clear` takes them back too. The
 * page's DOM changes in the document and its shadow trees, and the person's edits, are
 * read together at its next frame, so a page that changes all the time is checked at
 * most once a frame, and a quiet one not at all. A shadow tree is watched once an element
 * added holds it; one attached later to an element already in the page is not. A card
 * verification form is watched past its submission for the page's answer in place
 * (`watchSubmission`), with its values left as they were sent.
 */
function watchFilled(
  view: Window,
  command: CardFillCommand,
  controls: readonly Located[],
  fills: Map<string, Filled>,
  filled: {
    clear(): boolean;
    unlisten(): void;
    changed(): "gone" | "changed" | undefined;
    settled(): boolean;
    /** Follows the form's submission, for a card verification form only. */
    submission(end: () => void, signal: AbortSignal): SubmissionWatch | undefined;
  },
) {
  const { document } = view;
  const stop = new AbortController();
  const form = formOf(controls[0]!.element);
  const options: MutationObserverInit = { subtree: true, childList: true, attributes: true };
  const watched = new WeakSet<Node>();
  const watch = (tree: Document | ShadowRoot) => {
    if (watched.has(tree)) return;
    watched.add(tree);
    observer.observe(tree, options);
  };
  /** Watches each shadow tree held by `element` or an element under it, nested ones too. */
  const watchUnder = (element: Element) => {
    for (const host of [element, ...Element.prototype.querySelectorAll.call(element, "*")]) {
      const root = shadowRootOf(host);
      if (!root || watched.has(root)) continue;
      watch(root);
      for (const child of root.children) watchUnder(child);
    }
  };
  const observer = new MutationObserver((records) => {
    // Each element added is scanned once, through the outermost one added that holds it.
    const added = new Set<Element>();
    for (const record of records)
      for (const node of record.addedNodes)
        if (node.nodeType === Node.ELEMENT_NODE && node.isConnected) added.add(node as Element);
    for (const element of added) {
      let inside = false;
      for (let at = composedParent(element); at && !inside; at = composedParent(at))
        inside = added.has(at);
      if (!inside) watchUnder(element);
    }
    schedule();
  });
  // The watch's end, a bound only (ADR 0082).
  const bound = setTimeout(() => end(), CARD_FILL_WATCH_MS);
  const end = () => {
    stop.abort();
    observer.disconnect();
    clearTimeout(bound);
    filled.unlisten();
    if (fills.get(command.fillId)?.stop === entry.stop) fills.delete(command.fillId);
  };
  const submission = filled.submission(end, stop.signal);
  const entry: Filled = {
    clear: () => !submission?.submitted() && filled.clear(),
    stop: end,
  };
  fills.set(command.fillId, entry);
  /** A check is due at the page's next frame. */
  let pending = false;
  function schedule(): void {
    if (pending || stop.signal.aborted) return;
    pending = true;
    void nextFrame(view).then(check, check);
  }
  function check(): void {
    pending = false;
    if (stop.signal.aborted) return;
    if (submission?.submitted()) return submission.read();
    const state = filled.changed();
    if (state === "changed" && filled.clear())
      void sendMessage("card", {
        version: 1,
        type: "card.fill.changed",
        fillId: command.fillId,
      }).catch(() => undefined);
    if (state || filled.settled()) end();
  }
  // A submitted form carries the values the person sent; the watch ends there.
  if (!submission)
    (form ?? document).addEventListener("submit", end, { capture: true, signal: stop.signal });
  view.addEventListener("pagehide", end, { signal: stop.signal });
  // The person's edit, which may change no element, is read at the next frame too, also
  // in the shadow trees that hold the filled elements, whose `change` stays in them.
  for (const tree of editTrees(document, controls))
    for (const type of editEvents)
      tree.addEventListener(type, schedule, { capture: true, signal: stop.signal });
  for (const tree of [document, ...shadowRoots(document)]) watch(tree);
}
