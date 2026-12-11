import type { LoginMarkerTarget } from "@pateat/contracts";
import * as v from "valibot";
import { browser } from "wxt/browser";
import { sendMessage } from "../messaging/protocol";
import { observedPath } from "../observation/path";
import { brandOption, brandRadio } from "../page/card-brand";
import { cardHints } from "../page/card-hints";
import { cardChoiceShown, cardControlShown, scrollIntoViewIfOut } from "../page/card-shown";
import { typeValue } from "../page/enter-value";
import { emptiedFill, fillBaseline, inputValueMismatch, rejectsFill } from "../page/fill-checks";
import {
  formDestinations,
  passiveDestinations,
  submitterDestinations,
  type FormDestination,
} from "../page/form-destination";
import { watchFrameShown, type FrameShown } from "../page/frame-shown";
import { nextFrame } from "../page/frames";
import { pageChange } from "../page/page-change";
import { chooseOption, optionFor } from "../page/select-option";
import { formOf } from "../page/shadow";
import { choosable, writable } from "../page/target-state";
import { autocompleteTokens, findTargets } from "../page/targets";
import {
  cardFillClearSchema,
  cardFillCommandSchema,
  cardFillGrantSchema,
  cardHintsRequestSchema,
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

/**
 * How long after a fill the document waits, at most, for the page's first reaction before
 * it answers: a bound on a wait for the page's next change (ADR 0082).
 */
export const CARD_FILL_SETTLE_MS = 500;
/**
 * How long a filled form is watched for a replaced input or a new destination, at most;
 * the watch ends sooner when the form is submitted or the document is left.
 */
export const CARD_FILL_WATCH_MS = 10 * 60 * 1000;

/** The `autocomplete` tokens of sign-in and code inputs, which no card detail goes into. */
const signInTokens = ["username", "email", "current-password", "new-password", "one-time-code"];

/** One located input: an input, a select, or a card brand's radio buttons. */
type Located =
  | { kind: "input"; element: HTMLInputElement }
  | { kind: "select"; element: HTMLSelectElement }
  | { kind: "radios"; element: HTMLInputElement; radios: HTMLInputElement[] };

/** The radio buttons of the document's own tree named `name`, read through the prototype. */
function radiosNamed(document: Document, name: string): HTMLInputElement[] {
  return [...Document.prototype.getElementsByName.call(document, name)].filter(
    (element): element is HTMLInputElement =>
      element instanceof HTMLInputElement && element.type === "radio",
  );
}

/**
 * The element an input of the command names: the one element its locator finds, or for a
 * card brand located by `name`, the radio buttons of that name when they are two or more.
 */
function locate(document: Document, input: CardFillInput): Located | undefined {
  if (input.field === "card-brand" && input.target.by === "name") {
    const radios = radiosNamed(document, input.target.value);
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

/** Whether a located element shows to the person (`cardControlShown`). */
const shownNow = (located: Located) =>
  located.kind === "radios"
    ? located.radios.some((radio) => cardChoiceShown(radio))
    : cardControlShown(located.element);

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

/** A filled document's values, which `clear` takes back unless the person edited them. */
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
      const filled = fills.get(clear.output.fillId);
      fills.delete(clear.output.fillId);
      filled?.clear();
      filled?.stop();
      respond({ ok: true });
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
 * Checks and fills one document for the popup's card fill. Before any value is asked
 * for: the document is the judged one (https, its origin and path, the command not
 * expired), each input is found once and is one its detail goes into, all are in one
 * form or none, each shows (`cardControlShown`), a frame's document shows in the tab's
 * page (`watchFrameShown`), and no form or submit button around them sends them where
 * the page refuses (`formDestinations`, `submitterDestinations`). The worker then checks
 * the destinations off the document's origin and answers the values; the inputs and
 * destinations are checked again before each input is filled, and the fill stops at the
 * first that changed, taking back what it filled. Once the page reacted, a replaced input
 * or a new destination takes the values back (`form-changed`); later ones too, while the
 * form is watched ({@link CARD_FILL_WATCH_MS}).
 */
export async function fillDocument(
  view: Window,
  top: Window | null,
  command: CardFillCommand,
  fills: Map<string, Filled>,
  place: CardFillPlace = placeOf,
): Promise<CardDocumentResult> {
  const { document } = view;
  const fail = (reason: CardDocumentFailure): CardDocumentResult => ({ ok: false, reason });
  const pageCurrent = () => {
    const here = place(view);
    return (
      here.protocol === "https:" &&
      here.origin === command.origin &&
      observedPath(here.pathname) === command.path &&
      Date.now() < command.expiresAt
    );
  };
  if (!pageCurrent()) return fail("page-changed");
  const located = command.inputs.map((input) => locate(document, input));
  if (located.some((entry) => entry === undefined)) return fail("input-missing");
  const controls = located as Located[];
  const elements = controls.map((entry) => entry.element);
  if (new Set(elements).size !== elements.length) return fail("input-missing");
  if (command.inputs.some((input, at) => !fits(input, controls[at]!))) return fail("input-missing");
  const form = formOf(elements[0]!);
  if (elements.some((element) => formOf(element) !== form)) return fail("several-forms");
  const frame: FrameShown | undefined = top === view ? undefined : watchFrameShown(view, () => {});
  try {
    // The frame's observer reads it at its next rendering.
    await nextFrame(view);
    if (frame && !frame.shown()) return fail("input-hidden");
    scrollIntoViewIfOut(elements[0]!);
    if (!controls.every(shownNow)) return fail("input-hidden");
    const formControls = elements as (HTMLInputElement | HTMLSelectElement)[];
    const destinations = (): FormDestination[] => [
      ...formControls.flatMap((element) => formDestinations(element, "fill")),
      ...submitterDestinations(formControls),
    ];
    const before = destinations();
    if (before.some((entry) => entry.kind === "refused")) return fail("form-destination");
    const unchanged = () =>
      pageCurrent() &&
      command.inputs.every((input, at) => {
        const now = locate(document, input);
        return (
          now !== undefined && now.element === elements[at] && fits(input, now) && shownNow(now)
        );
      }) &&
      (!frame || frame.shown()) &&
      JSON.stringify(destinations()) === JSON.stringify(before);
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
    }).catch(() => undefined);
    const granted = v.safeParse(cardFillGrantSchema, answer);
    if (!granted.success || !granted.output.ok) return fail("not-authorized");
    const values = granted.output.values.map((value) => (value ? { ...value } : null));
    if (granted.output.values.length !== controls.length) return fail("not-authorized");
    try {
      if (!unchanged()) return fail("field-changed");
      if (values.some((value, at) => value !== null && !valueFits(controls[at]!, value)))
        return fail("value-unfit");
      return await enterValues(view, command, controls, values, fills, {
        unchanged,
        destinations: () => passiveDestinations(formControls),
      });
    } finally {
      for (const value of values) if (value?.kind === "text") value.value = "";
    }
  } finally {
    frame?.stop();
  }
}

/** Puts each value in, then watches the filled form. */
async function enterValues(
  view: Window,
  command: CardFillCommand,
  controls: readonly Located[],
  values: (CardFillValue | null)[],
  fills: Map<string, Filled>,
  checks: { unchanged: () => boolean; destinations: () => FormDestination[] },
): Promise<CardDocumentResult> {
  const { document } = view;
  const setter = Object.getOwnPropertyDescriptor(
    (view as Window & typeof globalThis).HTMLInputElement.prototype,
    "value",
  )?.set;
  if (!setter) return { ok: false, reason: "field-changed" };
  const filled: Before[] = [];
  /** Elements the person edited since the fill began, which are never taken back. */
  const edited = new WeakSet<Element>();
  const onEdit = (event: Event) => {
    if (event.isTrusted && event.target instanceof Element) edited.add(event.target);
  };
  for (const type of ["beforeinput", "input", "change"])
    document.addEventListener(type, onEdit, true);
  const unlisten = () => {
    for (const type of ["beforeinput", "input", "change"])
      document.removeEventListener(type, onEdit, true);
  };
  const clear = (): boolean => {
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
        for (const radio of radios) radio.checked = radio === checked;
        cleared = true;
      }
    }
    return cleared;
  };
  const stopped = (reason: CardDocumentFailure): CardDocumentResult => {
    clear();
    unlisten();
    return { ok: false, reason };
  };
  for (const [at, value] of values.entries()) {
    if (value === null) continue;
    const located = controls[at]!;
    // The page's handlers for the previous input run first.
    // eslint-disable-next-line no-await-in-loop
    if (filled.length) await nextFrame(view);
    if (!checks.unchanged()) return stopped("field-changed");
    if (located.kind === "radios") {
      if (value.kind !== "brand") return stopped("value-unfit");
      const radio = brandRadio(located.radios, value.brand);
      if (!radio) return stopped("value-unfit");
      filled.push({
        kind: "radios",
        radios: located.radios,
        checked: located.radios.find((entry) => entry.checked),
      });
      if (!radio.checked) radio.click();
      if (!radio.checked) return stopped("field-changed");
      continue;
    }
    if (located.kind === "select") {
      const option =
        value.kind === "brand"
          ? brandOption(located.element, value.brand)
          : optionFor(located.element, value);
      if (!option) return stopped("value-unfit");
      filled.push({
        kind: "select",
        element: located.element,
        index: located.element.selectedIndex,
      });
      if (!chooseOption(located.element, option)) return stopped("field-changed");
      continue;
    }
    if (value.kind !== "text") return stopped("value-unfit");
    filled.push({ kind: "input", element: located.element });
    // The person pressed Fill: a value already in the input is replaced, as Bitwarden's
    // own fill does.
    // eslint-disable-next-line no-await-in-loop
    const typed = await typeValue(located.element, value.value, setter, {
      between: () => (checks.unchanged() ? undefined : "field-changed"),
    });
    value.value = "";
    if (typed === "refused") return stopped("value-unfit");
    if (typed) return stopped("field-changed");
  }
  const inputs = filled.flatMap((entry) => (entry.kind === "radios" ? [] : [entry.element]));
  const baseline = fillBaseline(inputs);
  const shownDestinations = JSON.stringify(checks.destinations());
  /** Why the filled form no longer takes the values: an input replaced, or a new destination. */
  const changed = (): "gone" | "changed" | undefined => {
    const now = command.inputs.map((input) => locate(document, input));
    if (controls.every((entry) => !entry.element.isConnected)) return "gone";
    if (now.some((entry, at) => entry !== undefined && entry.element !== controls[at]!.element))
      return "changed";
    return JSON.stringify(checks.destinations()) === shownDestinations ? undefined : "changed";
  };
  // The page's first reaction, bounded (ADR 0082).
  await pageChange(document, Date.now() + CARD_FILL_SETTLE_MS);
  if (changed() === "changed" || emptiedFill(inputs, baseline, (input) => writable(input)))
    return stopped("form-changed");
  const rejected = rejectsFill(inputs, baseline);
  watchFilled(view, command, controls, fills, { clear, unlisten, changed });
  return rejected ? { ok: true, rejected: true } : { ok: true };
}

/**
 * Watches a filled form until it is submitted, its document is left, every filled
 * element was edited by the person or gone, or {@link CARD_FILL_WATCH_MS} passed: a
 * replaced input or a new destination takes the values back and tells the worker
 * (`card.fill.changed`). The worker's `card.fill.clear` takes them back too.
 */
function watchFilled(
  view: Window,
  command: CardFillCommand,
  controls: readonly Located[],
  fills: Map<string, Filled>,
  filled: { clear(): boolean; unlisten(): void; changed(): "gone" | "changed" | undefined },
) {
  const { document } = view;
  const stop = new AbortController();
  const form = formOf(controls[0]!.element);
  const end = () => {
    stop.abort();
    filled.unlisten();
    if (fills.get(command.fillId)?.stop === entry.stop) fills.delete(command.fillId);
  };
  const entry: Filled = { clear: filled.clear, stop: end };
  fills.set(command.fillId, entry);
  // A submitted form carries the values the person sent; the watch ends there.
  (form ?? document).addEventListener("submit", end, { capture: true, signal: stop.signal });
  view.addEventListener("pagehide", end, { signal: stop.signal });
  void (async () => {
    const until = Date.now() + CARD_FILL_WATCH_MS;
    while (!stop.signal.aborted && Date.now() < until) {
      // eslint-disable-next-line no-await-in-loop
      await pageChange(document, until, stop.signal);
      if (stop.signal.aborted) return;
      const state = filled.changed();
      if (state === "gone") break;
      if (state === "changed") {
        if (filled.clear())
          void sendMessage("card", {
            version: 1,
            type: "card.fill.changed",
            fillId: command.fillId,
          }).catch(() => undefined);
        break;
      }
    }
    end();
  })();
}
