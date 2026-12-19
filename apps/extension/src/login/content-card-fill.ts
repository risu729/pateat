import type { LoginMarkerTarget } from "@pateat/contracts";
import * as v from "valibot";
import { browser } from "wxt/browser";
import { sendMessage } from "../messaging/protocol";
import { observedPath } from "../observation/path";
import { brandOption, brandRadio } from "../page/card-brand";
import { cardHints } from "../page/card-hints";
import {
  cardChoiceRendered,
  cardControlHidden,
  cardControlRendered,
  cardControlShown,
  insideFrameArea,
  MIN_CARD_INPUT_PX,
  showCardChoice,
  showCardControl,
} from "../page/card-shown";
import { typeValue } from "../page/enter-value";
import { emptiedFill, fillBaseline, inputValueMismatch, rejectsFill } from "../page/fill-checks";
import {
  formDestinations,
  passiveDestinations,
  submitterDestinations,
  type FormDestination,
} from "../page/form-destination";
import { frameAreaOf, showTogether, type FrameArea } from "../page/frame-covered";
import { watchFrameShown, type FrameShown } from "../page/frame-shown";
import { nextFrame } from "../page/frames";
import { pageChange } from "../page/page-change";
import { chooseOption, optionFor } from "../page/select-option";
import { composedParent, formOf, readingPage, shadowRootOf, shadowRoots } from "../page/shadow";
import { choosable, writable } from "../page/target-state";
import { autocompleteTokens, findTargets } from "../page/targets";
import {
  CARD_FILL_SETTLE_MS,
  CARD_FILL_WATCH_MS,
  cardFillClearSchema,
  cardFillCommandSchema,
  cardFillGrantSchema,
  cardFillWatchingSchema,
  cardHintsRequestSchema,
  type CardDocumentCause,
  type CardDocumentCheck,
  type CardDocumentFailure,
  type CardDocumentResult,
  type CardFillCommand,
  type CardFillInput,
  type CardFillValue,
} from "./card-fill-wire";
import { acceptsSecret } from "./inputs";

// A document's side of the popup's card fill (ADR 0035 amendment of 2026-12-11): it checks
// the inputs the worker names, asks the worker for their values only once every check
// passed, fills them as a person would, and takes them back when the form changes
// afterwards. Card values never leave this handler; none is kept once filled.

/** The `autocomplete` tokens of sign-in and code inputs, which no card detail goes into. */
const signInTokens = ["username", "email", "current-password", "new-password", "one-time-code"];

/** One located input: an input, a select, or a card brand's radio buttons. */
type Located =
  | { kind: "input"; element: HTMLInputElement }
  | { kind: "select"; element: HTMLSelectElement }
  | { kind: "radios"; element: HTMLInputElement; radios: HTMLInputElement[] };

/**
 * The radio buttons of the document's own tree named `name`, read through the prototype;
 * with `form`, only those of that form, or with `null` those of none, as a radio group
 * is one form's.
 */
function radiosNamed(
  document: Document,
  name: string,
  form: HTMLFormElement | null | undefined,
): HTMLInputElement[] {
  return [...Document.prototype.getElementsByName.call(document, name)].filter(
    (element): element is HTMLInputElement =>
      element instanceof HTMLInputElement &&
      element.type === "radio" &&
      (form === undefined || formOf(element) === form),
  );
}

/**
 * The element an input of the command names: the one element its locator finds, or for a
 * card brand located by `name`, the radio buttons of that name, of `form` when it is
 * given, when they are two or more.
 */
function locate(
  document: Document,
  input: CardFillInput,
  form?: HTMLFormElement | null,
): Located | undefined {
  if (input.field === "card-brand" && input.target.by === "name") {
    const radios = radiosNamed(document, input.target.value, form);
    if (radios.length >= 2) return { kind: "radios", element: radios[0]!, radios };
  }
  const found = findTargets(document, input.target as LoginMarkerTarget);
  const [element] = found;
  if (found.length !== 1) return undefined;
  if (element instanceof HTMLInputElement) return { kind: "input", element };
  if (element instanceof HTMLSelectElement) return { kind: "select", element };
  return undefined;
}

/**
 * Whether a located element is one the input's card detail goes into: a card number or
 * its digit group, a security code and a whole expiry date by their fill rules
 * (`acceptsSecret`), an expiry date's part also in a single-choice select, a holder name
 * in a text input, and a brand in a single-choice select or a radio group with an enabled
 * button; never an input marked as a sign-in or code field.
 */
function fits(input: CardFillInput, located: Located): boolean {
  if (located.kind === "radios")
    return input.field === "card-brand" && located.radios.some((radio) => !radio.disabled);
  const { element } = located;
  if (autocompleteTokens(element).some((token) => signInTokens.includes(token))) return false;
  if (located.kind === "select")
    return (
      choosable(element) &&
      (input.field === "card-brand" ||
        (input.field === "card-expiry" && typeof input.part === "string"))
    );
  if (!writable(element)) return false;
  switch (input.field) {
    case "card-number":
      return acceptsSecret(element, "card-number");
    case "card-code":
      return acceptsSecret(element, "card-code");
    case "card-expiry":
      return acceptsSecret(element, typeof input.part === "string" ? "date-part" : "detail");
    case "card-name":
      return element.type === "text";
    default:
      return false;
  }
}

/**
 * Whether a located element is rendered to show (`cardControlRendered`), wherever it lies
 * against the viewport: a radio group by any of its buttons, as the one chosen is read
 * once known.
 */
const rendered = (located: Located) =>
  located.kind === "radios"
    ? located.radios.some((radio) => cardChoiceRendered(radio))
    : cardControlRendered(located.element);

/**
 * Brings a located element into view and reads whether it shows (`showCardControl`): a
 * radio group by `radio`, the button to choose, or before it is known by any of its
 * buttons. `whole`: its whole box lies in the viewport, as a frame's input's must.
 */
const showLocated = (located: Located, whole: boolean, radio?: HTMLInputElement) =>
  located.kind === "radios"
    ? radio
      ? showCardChoice(radio, { whole })
      : located.radios.some((entry) => showCardChoice(entry, { whole }))
    : showCardControl(located.element, { whole });

/**
 * The elements a located element shows by in a frame's viewport (`cardControlShown`): an
 * input itself, or a radio group's button `radio`, or before it is known each of its
 * buttons, by itself or one of its labels, as `showCardChoice` reads it.
 */
function shownBy(located: Located, radio?: HTMLInputElement): Element[] {
  const elements: Element[] =
    located.kind === "radios"
      ? (radio ? [radio] : located.radios).flatMap((entry) => [entry, ...(entry.labels ?? [])])
      : [located.element];
  return elements.filter((element) => cardControlShown(element, { whole: true }));
}

/**
 * Why a located element does not show now, read once its check failed: for a radio group,
 * the first reason other than `not-rendered` of the elements it shows by, as a styled
 * group's native buttons are not drawn; `not-shown` when one shows by the time it is read.
 */
function hiddenBy(located: Located, whole: boolean, radio?: HTMLInputElement): CardDocumentCheck {
  const elements: Element[] =
    located.kind === "radios"
      ? (radio ? [radio] : located.radios).flatMap((entry) => [entry, ...(entry.labels ?? [])])
      : [located.element];
  const reasons = elements.map((element) => cardControlHidden(element, { whole }));
  if (reasons.includes(undefined)) return "not-shown";
  return reasons.find((reason) => reason !== "not-rendered") ?? "not-rendered";
}

/** An input's name in the log: its card detail, and its part when it has one. */
const inputName = (input: CardFillInput) =>
  input.part === undefined ? input.field : `${input.field}:${input.part}`;

/** Which check failed, and at which input of the command when one did. */
type Miss = { check?: CardDocumentCheck | undefined; at?: number | undefined };

/**
 * Whether a located element of a frame shows whole in the tab's view, uncovered by the
 * page around the frame, as `frame` last read it (`insideFrameArea`), by one of the
 * elements it shows by ({@link shownBy}). Each such element passed `cardControlShown`
 * first, which finds what the frame draws over it, of `pointer-events: none` too, so the
 * root element's reading, which `insideFrameArea` takes for an element whose own reading
 * counts such a cover, never stands in for a covered one. With `area`, only its part in
 * view is read: the documents around the frame read what covers it.
 */
const inFrameArea = (
  frame: FrameShown,
  located: Located,
  radio: HTMLInputElement | undefined,
  area: boolean,
) =>
  shownBy(located, radio).some((element) =>
    insideFrameArea(element.getBoundingClientRect(), frame.reading(element), frame.reading(), {
      area,
    }),
  );

/**
 * Where a frame's located elements lie in its viewport, for the documents around it to
 * read what covers them (`frameAreaOf`; ADR 0035 amendment of 2026-12-19), once they are
 * brought into the tab's view together as far as they fit (`showTogether`): each input
 * and select, and a radio group's rendered buttons and labels (`cardControlRendered`; all
 * when none is), once `filled` only the one chosen. `undefined` for too many to send.
 */
function areaOf(view: Window, controls: readonly Located[], filled: boolean) {
  const elements = controls.flatMap((control): Element[] => {
    if (control.kind !== "radios") return [control.element];
    const chosen = control.radios.filter((radio) => radio.checked);
    const all = (filled && chosen.length ? chosen : control.radios).flatMap((radio) => [
      radio,
      ...(radio.labels ?? []),
    ]);
    const drawn = all.filter((element) => cardControlRendered(element));
    return drawn.length ? drawn : all;
  });
  showTogether(elements);
  return frameAreaOf(view, elements);
}

/** Whether `value` fits its located element before anything is filled. */
function valueFits(located: Located, value: CardFillValue): boolean {
  if (value.kind === "brand")
    return located.kind === "radios"
      ? brandRadio(located.radios, value.brand) !== undefined
      : located.kind === "select" && brandOption(located.element, value.brand) !== undefined;
  if (located.kind === "radios") return false;
  if (located.kind === "select") return optionFor(located.element, value) !== undefined;
  return (
    inputValueMismatch(located.element, value.value) === undefined &&
    (value.group === undefined || located.element.maxLength === value.group)
  );
}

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
type Filled = { clear(): boolean; stop(): void };

/** Where a document is, as its fill checks it against the judged one. */
export type CardFillPlace = (view: Window) => {
  protocol: string;
  origin: string;
  pathname: string;
};
const placeOf: CardFillPlace = (view) => ({
  protocol: view.location.protocol,
  origin: view.origin,
  pathname: view.location.pathname,
});

/**
 * Installs the document's card fill: `card.fill.document` checks and fills this document,
 * `card.fill.clear` takes back a fill of it, and `card.hints` answers the last four digits
 * and brand the page shows beside a card number's input. `top` is the tab's top window,
 * which a test run in a frame names, and `place` where the document is, which a test on
 * its own server names. Returns the cleanup.
 */
export function installCardFillContent(
  view: Window = window,
  { top = view.top, place = placeOf }: { top?: Window | null; place?: CardFillPlace } = {},
): () => void {
  const fills = new Map<string, Filled>();
  const listener: Parameters<typeof browser.runtime.onMessage.addListener>[0] = (
    message,
    sender,
    respond,
  ) => {
    if (sender.id !== browser.runtime.id || sender.tab) return false;
    const hints = v.safeParse(cardHintsRequestSchema, message);
    if (hints.success) {
      const found = findTargets(view.document, hints.output.target as LoginMarkerTarget);
      const input = found.length === 1 ? found[0] : undefined;
      // Only the hint tokens leave this handler, never the page's text (ADR 0061).
      respond(
        writable(input)
          ? { ok: true, ...cardHints(input, view.document.title) }
          : { ok: true, last4: [], brands: [] },
      );
      return false;
    }
    const clear = v.safeParse(cardFillClearSchema, message);
    if (clear.success) {
      // A fill still running is withdrawn; one filled and watched has its values taken back.
      const filled = fills.get(clear.output.fillId);
      fills.delete(clear.output.fillId);
      filled?.clear();
      filled?.stop();
      respond({ ok: true });
      return false;
    }
    const watching = v.safeParse(cardFillWatchingSchema, message);
    if (watching.success) {
      // A fill running or watched here still holds the values it typed (`watchFilled`).
      respond({ ok: true, watching: fills.has(watching.output.fillId) });
      return false;
    }
    const command = v.safeParse(cardFillCommandSchema, message);
    if (!command.success) return false;
    void fillDocument(view, top, command.output, fills, place).then(respond, () =>
      respond({ ok: false, reason: "field-changed" } satisfies CardDocumentResult),
    );
    return true;
  };
  browser.runtime.onMessage.addListener(listener);
  return () => {
    browser.runtime.onMessage.removeListener(listener);
    for (const filled of fills.values()) filled.stop();
    fills.clear();
  };
}

/**
 * Checks and fills one document for the popup's card fill ({@link checkAndFill}). While it
 * runs, `fills` holds it by its `fillId`, so the worker's `card.fill.clear`, which it sends
 * once it gave the document up, withdraws it: the fill stops at its next check, as before
 * it asks for the values, between the characters typed, or after the page's first
 * reaction and before its watch, and takes back what it typed. Its entry is removed when
 * it ends, or replaced by its watch's ({@link watchFilled}), so `fills` holds only fills
 * running or watched.
 */
export async function fillDocument(
  view: Window,
  top: Window | null,
  command: CardFillCommand,
  fills: Map<string, Filled>,
  place: CardFillPlace = placeOf,
): Promise<CardDocumentResult> {
  const withdrawn = new AbortController();
  const running: Filled = {
    clear: () => {
      withdrawn.abort();
      return false;
    },
    stop: () => withdrawn.abort(),
  };
  fills.set(command.fillId, running);
  try {
    return await checkAndFill(view, top, command, fills, place, withdrawn.signal);
  } finally {
    if (fills.get(command.fillId) === running) fills.delete(command.fillId);
  }
}

/**
 * Checks and fills one document for the popup's card fill. Before any value is asked
 * for: the document is the judged one (https, its origin and path, the command not
 * expired), each input is found once and is one its detail goes into (a brand's radio
 * group: the buttons of its name in the other inputs' form, or of none), all are in one
 * form or none, and each, brought into view in turn, shows (`showCardControl`). A
 * frame's document shows in the tab's page as the browser's visibility tracking reads it
 * (`watchFrameShown`), or by area alone once that tracking does not confirm it before
 * the values are asked for (ADR 0035 amendment of 2026-12-19), its viewport is at least
 * {@link MIN_CARD_INPUT_PX} each way and holds each input whole, and each input shows whole in the tab's view as the observer,
 * asked afresh once the input is in view, reads the input itself (`insideFrameArea`), as
 * that tracking does not see the page around the frame clip it. The worker gives a
 * frame its values only once the documents around it vouched for its frame element
 * (`card.fill.frame`), as that tracking sees no mask around it either; unconfirmed, the
 * frame sends where its inputs lie, which they read for covers there, and does again in
 * its answer once the values are typed.
 * No form or submit button around them sends them where the page
 * refuses (`formDestinations`, `submitterDestinations`). The worker then checks the
 * destinations off the document's origin and answers the values; the inputs and
 * destinations are checked again before each input is filled, that input (for a brand,
 * the button chosen) brought into view and shown, and the fill stops at the first that
 * changed, taking back what it filled. Once the page reacted, a replaced input or a new
 * destination takes the values back (`form-changed`); later ones too, while the form is
 * watched ({@link CARD_FILL_WATCH_MS}). Once `withdrawn` is aborted, the document is no
 * longer current: the fill stops at its next check.
 */
async function checkAndFill(
  view: Window,
  top: Window | null,
  command: CardFillCommand,
  fills: Map<string, Filled>,
  place: CardFillPlace,
  withdrawn: AbortSignal,
): Promise<CardDocumentResult> {
  const { document } = view;
  const fail = (
    reason: CardDocumentFailure,
    stage?: CardDocumentCause["stage"],
    miss?: Miss,
  ): CardDocumentResult => ({
    ok: false,
    reason,
    ...(stage && { cause: causeOf(command, stage, miss, stage === "enter" ? 0 : undefined) }),
  });
  const pageCurrent = () => {
    const here = place(view);
    return (
      !withdrawn.aborted &&
      here.protocol === "https:" &&
      here.origin === command.origin &&
      observedPath(here.pathname) === command.path &&
      Date.now() < command.expiresAt
    );
  };
  if (!pageCurrent()) return fail("page-changed");
  // A brand's radio group is the one of the other inputs' form: found first without it.
  const anchor = command.inputs
    .map((input) => locate(document, input))
    .filter((entry) => entry !== undefined)
    .toSorted((a, b) => Number(a.kind === "radios") - Number(b.kind === "radios"))[0];
  const owner = anchor ? formOf(anchor.element) : undefined;
  const find = (input: CardFillInput) => locate(document, input, owner);
  const located = command.inputs.map(find);
  const missing = located.indexOf(undefined);
  if (missing >= 0) return fail("input-missing", "find", { check: "not-found", at: missing });
  const controls = located as Located[];
  const elements = controls.map((entry) => entry.element);
  const twice = elements.findIndex((element, at) => elements.indexOf(element) !== at);
  if (twice >= 0) return fail("input-missing", "find", { check: "same-element", at: twice });
  const unfit = command.inputs.findIndex((input, at) => !fits(input, controls[at]!));
  if (unfit >= 0) return fail("input-missing", "find", { check: "not-fit", at: unfit });
  const form = formOf(elements[0]!);
  const apart = elements.findIndex((element) => formOf(element) !== form);
  if (apart >= 0) return fail("several-forms", "find", { at: apart });
  // A frame's inputs show whole in its viewport, which shows in the tab's page.
  const whole = top !== view;
  const frame: FrameShown | undefined = whole
    ? watchFrameShown(view, () => {}, { visible: true })
    : undefined;
  /**
   * Whether the browser's visibility tracking read the frame as visible. Once it did not,
   * before the values are asked for, the frame's readings count by their area alone, and
   * the documents around it read what covers it, before its values are given and once
   * they are typed (ADR 0035 amendment of 2026-12-19); from the ask on it no longer
   * changes, so a frame read visible then stays read so.
   */
  let confirmed = true;
  let asked = false;
  /** Reads `read` as the frame is read now, or by area alone once that lets it pass. */
  const confirmOrArea = (read: (area: boolean) => boolean): boolean => {
    if (read(!confirmed)) return true;
    if (!confirmed || asked || !read(true)) return false;
    confirmed = false;
    return true;
  };
  const frameShown = (watch: FrameShown) => confirmOrArea((area) => watch.shown({ area }));
  const inArea = (watch: FrameShown, control: Located, radio?: HTMLInputElement) =>
    confirmOrArea((area) => inFrameArea(watch, control, radio, area));
  try {
    if (frame) {
      if (view.innerWidth < MIN_CARD_INPUT_PX || view.innerHeight < MIN_CARD_INPUT_PX)
        return fail("input-hidden", "frame", { check: "frame-small" });
      // The frame's observer reads it at its next rendering, bounded by the command's end.
      const read = await settledBy(frame.read, command.expiresAt);
      if (!read) return fail("input-hidden", "frame", { check: "frame-unread" });
      if (!frameShown(frame)) return fail("input-hidden", "frame", { check: "frame-hidden" });
    }
    /**
     * The observer's fresh reading of the frame and of the elements `control` shows by in
     * the frame's viewport, bounded by the command's end: what failed, if anything.
     */
    const reread = async (
      watch: FrameShown,
      control: Located,
      radio?: HTMLInputElement,
    ): Promise<CardDocumentCheck | undefined> => {
      if (!(await settledBy(watch.fresh(shownBy(control, radio)), command.expiresAt)))
        return "stale";
      if (!pageCurrent()) return "page";
      return frameShown(watch) ? undefined : "frame-hidden";
    };
    /**
     * Brings a located element into view and reads whether it shows there, or why it does
     * not. In a frame, the observer reads the frame and the element afresh, and the element
     * must show whole in the tab's view; when it does not, as the page around the frame
     * scrolls it out of view, the element is scrolled into the tab's view and read afresh
     * once more.
     */
    const shows = async (
      control: Located,
      radio?: HTMLInputElement,
    ): Promise<CardDocumentCheck | undefined> => {
      if (!showLocated(control, whole, radio)) return hiddenBy(control, whole, radio);
      if (!frame) return undefined;
      const first = await reread(frame, control, radio);
      if (first) return first;
      if (inArea(frame, control, radio)) return undefined;
      const [element] = shownBy(control, radio);
      if (!element) return hiddenBy(control, whole, radio);
      // The browser scrolls the page around the frame too, of another origin or not.
      element.scrollIntoView({ block: "center", inline: "nearest", behavior: "instant" });
      const again = await reread(frame, control, radio);
      if (again) return again;
      return inArea(frame, control, radio) ? undefined : "outside-frame";
    };
    // Each input is brought into view in turn and read there.
    for (const [at, control] of controls.entries()) {
      // eslint-disable-next-line no-await-in-loop -- one scroll and reading at a time
      const check = await shows(control);
      if (check) return fail("input-hidden", "show", { check, at });
    }
    const formControls = elements as (HTMLInputElement | HTMLSelectElement)[];
    const destinations = (): FormDestination[] => [
      ...formControls.flatMap((element) => formDestinations(element, "fill")),
      ...submitterDestinations(formControls),
    ];
    const before = destinations();
    if (before.some((entry) => entry.kind === "refused")) return fail("form-destination");
    /** What is no longer as checked, in the order it is read; one reading of the page. */
    const differs = (current?: number, { unseen = true } = {}): Miss | undefined =>
      readingPage(() => {
        if (!pageCurrent()) return { check: "page" };
        for (const [at, input] of command.inputs.entries()) {
          const now = find(input);
          if (now === undefined || now.element !== elements[at]) return { check: "replaced", at };
          if (!fits(input, now)) return { check: "not-fit", at };
          if (at === current && now.kind !== "radios") {
            const hidden = cardControlHidden(now.element, { whole, unseen });
            if (hidden) return { check: hidden, at };
            if (frame && !inArea(frame, now)) return { check: "outside-frame", at };
          } else if (!rendered(now)) return { check: "not-rendered", at };
        }
        if (frame && !frameShown(frame)) return { check: "frame-hidden" };
        return JSON.stringify(destinations()) === JSON.stringify(before)
          ? undefined
          : { check: "destination" };
      });
    // No value is asked for once the document changed or the worker gave it up.
    if (!pageCurrent()) return fail("page-changed");
    asked = true;
    const area = frame && !confirmed ? areaOf(view, controls, false) : undefined;
    if (frame && !confirmed && !area) return fail("input-hidden", "frame", { check: "too-many" });
    const answer = await sendMessage("card", {
      version: 1,
      type: "card.fill.authorize",
      fillId: command.fillId,
      destinations: [
        ...new Set(before.flatMap((entry) => (entry.kind === "other-origin" ? [entry.url] : []))),
      ],
      lengths: elements.map((element) =>
        element instanceof HTMLInputElement && element.type !== "radio" ? element.maxLength : -1,
      ),
      ...(area && { area }),
    }).catch(() => undefined);
    const granted = v.safeParse(cardFillGrantSchema, answer);
    if (!granted.success || !granted.output.ok) return fail("not-authorized");
    const values = granted.output.values.map((value) => (value ? { ...value } : null));
    if (granted.output.values.length !== controls.length) return fail("not-authorized");
    try {
      const miss = differs();
      if (miss) return fail("field-changed", "enter", miss);
      const unfitting = values.findIndex(
        (value, at) => value !== null && !valueFits(controls[at]!, value),
      );
      if (unfitting >= 0) return fail("value-unfit", "enter", { check: "value", at: unfitting });
      return await enterValues(view, command, controls, values, fills, find, {
        differs,
        shows: (at, radio) => shows(controls[at]!, radio),
        destinations: () => passiveDestinations(formControls),
        withdrawn,
        area: frame && !confirmed ? () => areaOf(view, controls, true) : undefined,
      });
    } finally {
      for (const value of values) if (value?.kind === "text") value.value = "";
    }
  } finally {
    frame?.stop();
  }
}

/**
 * Settles once `promise` does, or at `until` (ms since the epoch): a bound (ADR 0082).
 * Whether `promise` settled first.
 */
async function settledBy(promise: Promise<void>, until: number): Promise<boolean> {
  let bound: ReturnType<typeof setTimeout> | undefined;
  const settled = await Promise.race([
    promise.then(() => true),
    new Promise<boolean>((resolve) => {
      bound = setTimeout(() => resolve(false), Math.max(0, until - Date.now()));
    }),
  ]);
  clearTimeout(bound);
  return settled;
}

/** A document's cause of failure at `stage`, by the check and input `miss` names. */
function causeOf(
  command: CardFillCommand,
  stage: CardDocumentCause["stage"],
  miss: Miss | undefined,
  typed?: number,
): CardDocumentCause {
  const input = miss?.at === undefined ? undefined : command.inputs[miss.at];
  return {
    stage,
    ...(input && { input: inputName(input) }),
    ...(miss?.check && { check: miss.check }),
    ...(typed !== undefined && { typed }),
  };
}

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
async function enterValues(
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
  /** Counts as edited each input touched whose value changed since. */
  const readTouched = () => {
    for (const [element, before] of touched) if (element.value !== before) edited.add(element);
    touched.clear();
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
      // own fill does.
      const between: { miss?: Miss | undefined } = {};
      // eslint-disable-next-line no-await-in-loop
      const typed = await typeValue(located.element, value.value, setter, {
        between: () => {
          between.miss = checks.differs(at, { unseen: false });
          return between.miss ? "field-changed" : undefined;
        },
      });
      value.value = "";
      if (typed === "refused") return stopped("value-unfit", "refused");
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
    const rejected = rejectsFill(inputs, baseline);
    watchFilled(view, command, controls, fills, { clear, unlisten, changed, settled });
    // The worker has the documents around a frame read its inputs once more, and takes the
    // values back (`card.fill.clear`) when they no longer show it.
    const area = checks.area?.();
    return { ok: true, ...(rejected && { rejected: true }), ...(area && { area }) };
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
 * added holds it; one attached later to an element already in the page is not.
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
  const entry: Filled = { clear: filled.clear, stop: end };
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
  (form ?? document).addEventListener("submit", end, { capture: true, signal: stop.signal });
  view.addEventListener("pagehide", end, { signal: stop.signal });
  // The person's edit, which may change no element, is read at the next frame too, also
  // in the shadow trees that hold the filled elements, whose `change` stays in them.
  for (const tree of editTrees(document, controls))
    for (const type of editEvents)
      tree.addEventListener(type, schedule, { capture: true, signal: stop.signal });
  for (const tree of [document, ...shadowRoots(document)]) watch(tree);
}
