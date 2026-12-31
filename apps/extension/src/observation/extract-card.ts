import { maskedAttribute, pageObservationSchema, type LoginMarkerTarget } from "@pateat/contracts";
import { closestAcross, containsAcross, formOf, queryAll, readingPage } from "../page/shadow";
import { observedPath, redactsPath } from "./path";
import { tokenSegment } from "./token-segment";
import type { Draft, ObservationResult } from "./extract-types";
import { describeOffKeypads, describeSelects, siteSearch } from "./extract-candidates";
import { enabled, fillTypes, maxCandidates, presence, visible } from "./extract-controls";
import { groupLabel } from "./extract-labels";
import { locatorIndex, locate, type LocatorIndex } from "./extract-locators";
import { observe } from "./extract-observe";
import { observedText, uncutText, visibleText, withoutNumbers } from "./extract-text";
import { cardHintInput } from "./card-words";

// A payment page's description for the card judgement (ADR 0035 amendment of 2026-12-11):
// one document's inputs, selects and radio groups, every number of its texts hidden.

type Entry = { form: HTMLFormElement | null; draft: Draft };

/** The locators that name an element by the page's text, which may hold no number. */
const textLocators = new Set(["text", "label", "accessible-name", "password-form-text"]);

/**
 * What the page itself states a group of radio buttons is for: its `<fieldset>`'s `<legend>`, or
 * the `aria-label` of a radio group container or of the `<fieldset>`. With `apart`, a container
 * that holds that element too heads more than the group, and does not count.
 */
export function radioGroupName(
  radios: readonly HTMLInputElement[],
  apart?: Element,
): string | undefined {
  const around = (selector: string) => {
    const container = radios[0] && closestAcross(radios[0], selector);
    return container &&
      radios.every((radio) => containsAcross(container, radio)) &&
      !(apart && containsAcross(container, apart))
      ? container
      : undefined;
  };
  // The radio group container may be a form, whose controls hide its own members.
  const ariaLabel = (element: Element | undefined) =>
    element ? uncutText(Element.prototype.getAttribute.call(element, "aria-label")) : undefined;
  const fieldset = around("fieldset");
  const legend = fieldset && Element.prototype.querySelector.call(fieldset, ":scope > legend");
  return (
    (legend ? visibleText(legend) : undefined) ??
    ariaLabel(around("[role~='radiogroup' i]")) ??
    ariaLabel(fieldset)
  );
}

/**
 * The radio buttons of `document` grouped by their `name` (ADR 0035 amendment of
 * 2026-12-11), each group as one `radio-group` candidate, so a card brand's choice, as
 * "Card Type" with Visa, Mastercard, Amex and JCB, can be named: native radio buttons of
 * the document's own tree (no shadow tree) that share a `name` no other element of the
 * document carries, all in one form or all outside every form, at least two of them
 * there (shown, or a styled one whose label shows) and one enabled. The group is located
 * by that `name`, which must be an attribute value a locator takes, hold no email address
 * or long number (`observedText`) and look like no token (`tokenSegment`), as a signed-in
 * page's attributes; its label is {@link radioGroupName} or the text that labels
 * the buttons by layout (`groupLabel`). Its choices are never described, as a select's
 * options are not.
 */
export function radioGroups(document: Document): (Entry & { target: LoginMarkerTarget })[] {
  const byName = Map.groupBy(
    queryAll<HTMLInputElement>(document, "input[type='radio' i]").filter(
      (radio) => radio.getRootNode() === document && radio.name !== "",
    ),
    (radio) => radio.name,
  );
  return [...byName].flatMap(([name, radios]) => {
    const first = radios[0]!;
    const form = formOf(first);
    const shown = radios.filter(
      (radio) =>
        presence(radio) !== "absent" || [...(radio.labels ?? [])].some((label) => visible(label)),
    );
    const target = { by: "name" as const, value: name };
    if (
      // Through the prototypes: a page's element named `getElementsByName` hides the
      // document's own (`form-native.ts`).
      Document.prototype.getElementsByName.call(document, name).length !== radios.length ||
      radios.some((radio) => formOf(radio) !== form) ||
      shown.length < 2 ||
      !radios.some((radio) => enabled(radio)) ||
      !/^[\x21-\x7e]{1,120}$/u.test(name) ||
      observedText(name) !== name ||
      tokenSegment(name)
    )
      return [];
    const label = radioGroupName(radios) ?? groupLabel(radios);
    return [
      {
        form,
        draft: { element: first, role: "radio-group" as const, ...(label ? { label } : {}) },
        target,
      },
    ];
  });
}

/**
 * Describes one document of a payment page for the card judgement (ADR 0035 amendment of
 * 2026-12-11) as `pageObservationSchema` takes it: its title, headings and the inputs that
 * may take a card's detail, every number of their texts hidden (`withoutNumbers`), as on
 * a signed-in page, since a payment page shows prices, order numbers and the person's own
 * details. The inputs are the shown, enabled text, email, tel, number and password inputs
 * that are no site search, the shown single-choice selects (`describeSelects`) and the
 * radio groups (`radioGroups`); never a button, link, checkbox or text area, and none of a
 * login page's own descriptions of an input (a split identifier's part, a secret's chosen
 * characters, a software keypad or a click layer). Each is located as a signed-in page's
 * field is, by an attribute that holds no email address, long number or token, an
 * `autocomplete` token or its visible name, which, as every text locator of a payment
 * page's description, may hold no number. Where that leaves out an input that hints at a
 * card (`cardHintInput`), every input may keep an attribute with a long number, hidden
 * before it leaves the device (`cardLocator`). One without a locator is left out. Inputs
 * that hint at a card come first: the description is incomplete only when one of them has
 * no locator or is past the 48 candidates it holds, so the judgement refuses it rather
 * than miss the card. A path segment that may carry a token is sent as
 * `REDACTED_PATH_SEGMENT` (`observedPath`), and an attribute that may be one locates
 * nothing. A document with no such input is still described: a top document whose card
 * inputs are all in frames lists the frames instead.
 */
export function extractCardObservation(
  document: Document = globalThis.document,
): ObservationResult {
  return readingPage(() => describeCard(document));
}

function describeCard(document: Document): ObservationResult {
  const location = document.location;
  if (!location) return { ok: false, reason: "unsupported-page" };
  const tokens = redactsPath(location.pathname);
  const index = locatorIndex(document);
  const inputs: Entry[] = describeOffKeypads(document, index).flatMap((entry) =>
    entry.kind === "candidate" &&
    fillTypes[entry.draft.role] !== undefined &&
    !siteSearch(entry.draft.element)
      ? [{ form: entry.form, draft: entry.draft }]
      : [],
  );
  const hinted = (entry: Entry) =>
    (entry.draft.element instanceof HTMLInputElement ||
      entry.draft.element instanceof HTMLSelectElement) &&
    cardHintInput(entry.draft.element);
  const fields = [...inputs, ...describeSelects(document)];
  const attributes = locators(fields, index, tokens, false);
  // A page that names its card inputs only by numbered attributes names the others beside
  // them the same way, such as an expiry date's.
  const numbered = fields.some((entry, at) => !attributes[at] && hinted(entry));
  const targets = numbered ? locators(fields, index, tokens, true) : attributes;
  let complete = true;
  const located = fields.flatMap((entry, at) => {
    const target = targets[at];
    const hint = hinted(entry);
    if (target) return [{ ...entry, target, hint }];
    if (hint) complete = false;
    return [];
  });
  const ranked = [
    ...located.filter((entry) => entry.hint),
    ...located.filter((entry) => !entry.hint),
    ...radioGroups(document).map((entry) => ({ ...entry, hint: false })),
  ];
  if (ranked.slice(maxCandidates).some((entry) => entry.hint)) complete = false;
  const chosen = ranked
    .slice(0, maxCandidates)
    .map(({ form, draft, target }) => ({ form, draft, target }));
  return observe(
    document,
    chosen,
    complete,
    (text) => withoutNumbers(text),
    undefined,
    undefined,
    observedPath(location.pathname),
    false,
    pageObservationSchema,
  );
}

/** Each input's locator (`cardLocator`), in the order given. */
const locators = (
  fields: readonly Entry[],
  index: LocatorIndex,
  tokens: boolean,
  numbered: boolean,
) => fields.map((entry) => cardLocator(entry.draft.element, index, tokens, numbered));

/**
 * A card input's locator, as `extractCardObservation` takes it: `locate`'s, with
 * attributes redacted as a signed-in page's and visible names, but never a text locator
 * that holds a number. With `numbered`, an input none of those names keeps an `id` or
 * `name` with a long number in it, as `VC8403-001_RS0001_month` (ADR 0035 amendment of
 * 2026-12-25): the device fills by it, and the number is hidden before the description
 * leaves the device (`maskedCardFormRequest`). Never one that holds an address or may be a
 * token.
 */
function cardLocator(
  element: HTMLElement,
  index: LocatorIndex,
  tokens: boolean,
  numbered: boolean,
): LoginMarkerTarget | undefined {
  const target = locate(element, index, { redactAttributes: true, labels: true, tokens });
  if (target && !(textLocators.has(target.by) && /\p{Number}/u.test(target.value))) return target;
  if (!numbered) return undefined;
  const named = locate(element, index, { tokens: true });
  if ((named?.by !== "id" && named?.by !== "name") || named.within) return undefined;
  const masked = maskedAttribute(named.value);
  const plain = observedText(masked, Number.POSITIVE_INFINITY) === masked && !masked.includes("@");
  return plain && masked.length <= 120 ? named : undefined;
}
