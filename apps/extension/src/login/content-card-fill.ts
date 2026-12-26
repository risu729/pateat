// A document's side of the popup's card fill (ADR 0035 amendment of 2026-12-11): it checks
// the inputs the worker names, asks the worker for their values only once every check
// passed, fills them as a person would, and takes them back when the form changes
// afterwards. Card values never leave this handler; none is kept once filled. A card
// verification form's automatic fill (amendment of 2026-12-25) also needs empty inputs and
// a page that names no payment. Nothing is ever pressed.
import * as v from "valibot";
import type { LoginMarkerTarget } from "@pateat/contracts";
import { browser } from "wxt/browser";
import { sendMessage } from "../messaging/protocol";
import { cardCodeHintInput, cardHintInputs } from "../observation/card-words";
import { ownInputTexts } from "../observation/input-texts";
import { observedPath } from "../observation/path";
import { cardHints } from "../page/card-hints";
import { namesPayment } from "../page/card-payment";
import { cardControlHidden, MIN_CARD_INPUT_PX } from "../page/card-shown";
import {
  formDestinations,
  passiveDestinations,
  submitterDestinations,
  type FormDestination,
} from "../page/form-destination";
import { watchFrameShown, type FrameShown } from "../page/frame-shown";
import { settledBy } from "../page/page-change";
import { formOf, readingPage } from "../page/shadow";
import { writable } from "../page/target-state";
import { findTargets } from "../page/targets";
import {
  cardAccountRequestSchema,
  cardCodeRequestSchema,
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
} from "./card-fill-wire";
import {
  type Located,
  locate,
  fits,
  rendered,
  showLocated,
  shownBy,
  hiddenBy,
  inFrameArea,
  areaOf,
  untouched,
  valueFits,
} from "./content-card-controls";
import { type Miss, causeOf } from "./content-card-cause";
import { type Filled, enterValues } from "./content-card-enter";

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
 * `card.fill.clear` takes back a fill of it, `card.hints` answers the last four digits
 * and brand the page shows beside a card number's input, and `card.account` the texts that
 * belong to the input for a paying bank account's last digits. `top` is the tab's top window,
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
    const account = v.safeParse(cardAccountRequestSchema, message);
    if (account.success) {
      const found = findTargets(view.document, account.output.target as LoginMarkerTarget);
      const input = found.length === 1 ? found[0] : undefined;
      respond({
        ok: true,
        ...(writable(input) ? ownInputTexts(input) : { labels: [], texts: [] }),
      });
      return false;
    }
    const codes = v.safeParse(cardCodeRequestSchema, message);
    if (codes.success) {
      const named = (targets: readonly LoginMarkerTarget[]) =>
        targets.flatMap((target) => findTargets(view.document, target));
      const inputs = named(codes.output.codes);
      const fields = named(codes.output.fields);
      respond({
        ok: true,
        same: fields.some((field) => inputs.includes(field)),
        hinted: fields.some(
          (field) => field instanceof HTMLInputElement && cardCodeHintInput(field),
        ),
      });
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
      // A fill running or watched here still holds the values it typed (`watchFilled` in
      // content-card-enter.ts).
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
 * it ends, or replaced by its watch's (`watchFilled`), so `fills` holds only fills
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
 * watched (`CARD_FILL_WATCH_MS`). Once `withdrawn` is aborted, the document is no
 * longer current: the fill stops at its next check.
 *
 * An automatic fill of a card verification form (ADR 0035 amendment of 2026-12-25) goes on
 * only while every input is empty or shows its first choice, the page shows no other card
 * input and names no payment (`namesPayment`), read before anything is scrolled and again
 * right before the values are asked for; the inputs once more before each is filled. The
 * person's own fill of such a form replaces what stands there, and only tells the worker
 * that the page may take a payment.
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
  const formControls = elements as (HTMLInputElement | HTMLSelectElement)[];
  const verification = command.form === "verification";
  const auto = verification && command.mode === "auto";
  /** Another card input of the page than those judged, such as a number added since. */
  const otherInput = () => cardHintInputs(document).some((input) => !formControls.includes(input));
  /** Why an automatic fill leaves the page to the person, read before its values are asked for. */
  const yields = (): CardDocumentResult | undefined => {
    if (!auto) return undefined;
    const taken = controls.findIndex((control) => !untouched(control));
    if (taken >= 0) return fail("not-empty", "find", { at: taken });
    if (otherInput()) return fail("field-changed", "find", { check: "other-input" });
    return namesPayment(formControls) ? fail("payment-page") : undefined;
  };
  const yielded = yields();
  if (yielded) return yielded;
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
        if (auto && unseen && otherInput()) return { check: "other-input" };
        return JSON.stringify(destinations()) === JSON.stringify(before)
          ? undefined
          : { check: "destination" };
      });
    // No value is asked for once the document changed or the worker gave it up.
    if (!pageCurrent()) return fail("page-changed");
    const late = yields();
    if (late) return late;
    const payment = verification && !auto && namesPayment(formControls);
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
      const result = await enterValues(view, command, controls, values, fills, find, {
        differs,
        shows: (at, radio) => shows(controls[at]!, radio),
        destinations: () => passiveDestinations(formControls),
        withdrawn,
        area: frame && !confirmed ? () => areaOf(view, controls, true) : undefined,
      });
      return result.ok && payment ? { ...result, payment: true } : result;
    } finally {
      for (const value of values) if (value?.kind === "text") value.value = "";
    }
  } finally {
    frame?.stop();
  }
}
