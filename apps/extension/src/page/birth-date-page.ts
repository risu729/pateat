import { fieldWords } from "@pateat/contracts";
import { amountIn } from "./amount";
import {
  birthDateFields,
  emptyDate,
  labelledAsDate,
  type BirthDateField,
  type DateControl,
} from "./birth-date-fields";
import {
  contentAround,
  errorElements,
  headingsOf,
  inContent,
  picturedIn,
  regionNames,
  sentencesOf,
  showsError,
  titlesBefore,
  wholeText,
  type PageContent,
} from "./birth-date-parts";
import {
  accountArea,
  birthDateSaying,
  ofOthers,
  onlyLeaves,
  onlySends,
  otherPurpose,
  provesConfirming,
  withoutLayout,
} from "./birth-date-words";
import {
  asksBeside,
  isValueControl,
  oneButton,
  ownerOf,
  shownFields,
  type OneButton,
} from "./form-ask";
import { inChrome, siteNames, titleParts } from "./money";
import { sameWords } from "./money-signs";
import { presenceMiss } from "./presence";
import { composedParent, formOf, queryAll, readingPage } from "./shadow";
import { overlaid } from "./sign-in-layer";
import { unsolvedCaptcha } from "./sign-in-state";
import { visible } from "./targets";

// A page after the login that asks for nothing but the birth date, to confirm it (ADR 0035
// amendment of 2026-12-31; owner, 2026-12-31 04:35 UTC: Pateat fills it and submits it). Nothing
// here is a site's: the page itself must say, in words that say nothing else, that it confirms
// the birth date or who the person is. What is in doubt is none, as that costs the person one
// form while a wrong one gets their birth date.

/** Such a page: the date's inputs, and the one button that submits them. */
export interface BirthDatePage {
  fields: BirthDateField[];
  button: HTMLElement;
  form: HTMLFormElement | null;
}

/** The date's inputs, all that their form asks for, or all that the content asks for outside one. */
interface DateForm {
  asked: HTMLElement[];
  fields: BirthDateField[];
  form: HTMLFormElement | null;
  content: PageContent;
}

/** The page's one form that asks for a birth date and nothing else, whatever the page says. */
function dateForm(document: Document): DateForm | undefined {
  const asked = shownFields(document);
  const forms = new Map<HTMLFormElement | null, DateControl>();
  for (const field of asked)
    if (isValueControl(field) && !inChrome(field) && !forms.has(formOf(field)))
      forms.set(formOf(field), field);
  const found = [...forms].flatMap(([form, first]): DateForm[] => {
    const content = contentAround(first);
    if (!content) return [];
    const own = asked.filter(
      (field) => ownerOf(field) === form && (form !== null || inContent(content, field)),
    );
    const fields = own.every(isValueControl) ? birthDateFields(own) : undefined;
    return fields ? [{ asked, fields, form, content }] : [];
  });
  return found.length === 1 ? found[0] : undefined;
}

const controlsOf = ({ fields }: DateForm) => fields.map(({ control }) => control);

/**
 * What the page shows of a birth date it asks for, whatever its words: `refused` when it says
 * that a value was wrong, else `asked`; undefined when no form of it asks for one alone.
 */
export const birthDateState = (document: Document): "asked" | "refused" | undefined =>
  readingPage(() => {
    const date = dateForm(document);
    return date && (showsError(date.content, controlsOf(date)) ? "refused" : "asked");
  });

/** Whether the page asks for anything beside the date that is a secret, or belongs to its task. */
const asksMore = (date: DateForm): boolean =>
  asksBeside(date.asked, controlsOf(date), date.content);

/**
 * The one button that sends the date, whose name says nothing else ({@link oneButton}). Any
 * other button of the content must not be for another task.
 */
const submitOf = (document: Document, date: DateForm): OneButton | undefined =>
  oneButton(document, date.content, date.form, controlsOf(date), {
    leaves: onlyLeaves,
    sends: onlySends,
    other: otherPurpose,
  });

/** The words of an address's path, query and hash. */
function addressWords(address: URL): string {
  const said = `${address.pathname} ${address.search} ${address.hash}`;
  try {
    return fieldWords(decodeURIComponent(said));
  } catch {
    // It is no encoded text: its words are read as they stand.
    return fieldWords(said);
  }
}

/**
 * Whether the page's own words ask to confirm the birth date, and for nothing else:
 *
 * - The smallest part of the content around the date's inputs that asks for it before them
 *   holds nothing but sentences of known kinds ({@link birthDateSaying}), in pictures and text
 *   drawn by a style too.
 * - One of those, or a heading, proves that it confirms the date or the person
 *   ({@link provesConfirming}).
 * - Each heading of the content asks the same, or is the birth date's, the site's or the account
 *   area's name. So does what stands before that part as a title does ({@link titlesBefore}), and
 *   the names given to the form and the regions around it.
 * - Nothing else names another purpose or person: the rest of the content, the other headings,
 *   the title, and the addresses of the page, its form and its button.
 */
function asksToConfirm(
  document: Document,
  { fields, form, content }: DateForm,
  { button, part: around }: OneButton,
  leave: readonly Element[],
): boolean {
  const first = fields[0]!.control;
  const { heads, others } = headingsOf(content, first);
  const asks = (text: string) => ["ask", "identity", "name"].includes(birthDateSaying(text) ?? "");
  const site = siteNames(document);
  const isSite = (text: string) => site.has(sameWords(text)) && !otherPurpose(text);
  const known = (text: string) =>
    birthDateSaying(text) !== undefined || accountArea(text) || isSite(text);
  if (!heads.every((text) => asks(text) || accountArea(text))) return false;
  let part = around;
  while (
    !sentencesOf(part, content, { until: first, leave })?.some(
      (text) => birthDateSaying(text) === "ask",
    )
  ) {
    const parent: Element | null = part === content.root ? null : composedParent(part);
    if (!parent) return false;
    part = parent;
  }
  const said = sentencesOf(part, content, { leave });
  const rest = sentencesOf(content.root, content, { leave });
  if (!said?.every(known) || !rest) return false;
  if (![...said, ...heads].some(provesConfirming)) return false;
  if (
    ![
      ...picturedIn(part, content, { drawn: true }),
      ...titlesBefore(content, part, first, leave),
    ].every(known) ||
    !regionNames(first, form)
      .map(withoutLayout)
      .every((name) => !name || known(name))
  )
    return false;
  const addresses = [
    document.location.href,
    form && Element.prototype.getAttribute.call(form, "action"),
    button.getAttribute("formaction"),
  ].flatMap((address) => (address && URL.parse(address, document.baseURI)) || []);
  const beyond = [...rest, ...picturedIn(content.root, content)].filter((text) => !known(text));
  return (
    !beyond.some((text) => otherPurpose(text) || ofOthers(text)) &&
    ![
      ...others,
      ...titleParts(document.title).filter((text) => !site.has(sameWords(text))),
      ...addresses.map(addressWords),
    ].some(otherPurpose)
  );
}

/** How a page is read while Pateat fills it. */
export interface BirthDateReading {
  /** Whether a field holds what it should by now; by default, nothing. */
  filled?: (field: BirthDateField) => boolean;
  /** Errors do not count yet, as a page may say that the parts not typed yet are missing. */
  typing?: boolean;
}

/**
 * The page that asks only for a birth date and to confirm it, or undefined. One form of its
 * content asks for one birth date ({@link birthDateFields}) and nothing else, a person sees its
 * inputs, all of them empty unless `filled` says otherwise, and one button sends them
 * ({@link submitOf}). The page's words ask for that and nothing else ({@link asksToConfirm}).
 * It shows no error, no password, code or card input, no amount in its content and no CAPTCHA to
 * solve.
 */
export function birthDatePage(
  document: Document,
  { filled = ({ control }) => emptyDate(control), typing = false }: BirthDateReading = {},
): BirthDatePage | undefined {
  return readingPage(() => {
    const date = dateForm(document);
    if (!date || asksMore(date)) return undefined;
    const { fields, form, content } = date;
    if (
      !fields.every(
        (field) =>
          filled(field) && presenceMiss(field.control) === undefined && !overlaid(field.control),
      )
    )
      return undefined;
    const controls = controlsOf(date);
    if (!typing && (!fields.every(labelledAsDate) || showsError(content, controls)))
      return undefined;
    const submit = submitOf(document, date);
    if (!submit) return undefined;
    const { button, part } = submit;
    const inputs = controls.filter((control) => control instanceof HTMLInputElement);
    // A frame in the form may ask for something of its own, as a CAPTCHA or a card does.
    if (
      unsolvedCaptcha(document, inputs) ||
      queryAll<HTMLElement>(part, "iframe").some(visible) ||
      amountIn(wholeText(content)) ||
      !asksToConfirm(document, date, submit, typing ? errorElements(content, controls) : [])
    )
      return undefined;
    return { fields, button, form };
  });
}
