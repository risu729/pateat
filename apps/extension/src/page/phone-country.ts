// How a whole phone number is written in the page's input (ADR 0061 amendment of
// 2026-12-30). The worker gives it with its country's code (`+819000001234`). It goes in
// without the code only where the page says the same country, or says none on a Japanese page:
// a field that shows another country's code would make it another person's number.

import { chooseOption } from "./select-option";
import { choosableOptions } from "./options";
import { inputValueMismatch } from "./fill-checks";
import { composedOrder, composedParent, containsAcross, formOf, queryAll } from "./shadow";
import { choosable, textInput, writable } from "./target-state";
import { collapseText, fieldName, renderedText, shown, widthFolded } from "./text";

/** What goes into the input, and the country to choose beside it before. */
export type PhoneEntry = {
  text: string;
  choose?: { select: HTMLSelectElement; option: HTMLOptionElement };
};

/** A country's calling code in a text, with an area it names after it, as `+1 242`. */
const CODE = /\+\s?(\d{1,4}(?:[\s-]\d{3,4}(?!\d))?)(?![\d-])/gu;
/** A text that is a code alone, or a number after its code. */
const SHOWN_CODE = /^\(?\+\s?\d/u;
const JAPAN = /^(?:japan|日本|日本国)$/iu;
const JAPAN_VALUE = /^(?:jp|jpn)$/iu;
const COUNTRY = /country|region|calling code|dial(?:l?ing)? code|国番号|国コード|国・地域|^国$/iu;

const folded = (text: string | null | undefined) => collapseText(widthFolded(text ?? ""));

/** The one calling code `text` names, as digits. */
function codeIn(text: string): string | undefined {
  const codes = [...text.matchAll(CODE)].map((match) => match[1]!.replace(/\D/gu, ""));
  return codes.length === 1 ? codes[0] : undefined;
}

/** The code a select's option stands for: its text's, else its value's. */
const optionCode = (option: HTMLOptionElement) =>
  codeIn(folded(option.text)) ?? /^\+(\d{1,4})$/u.exec(option.value.trim())?.[1];

const namesJapan = (option: HTMLOptionElement) =>
  JAPAN.test(folded(option.text)) || JAPAN_VALUE.test(option.value.trim());

/** Whether `element` is close to `input`: in one of the three boxes around it. */
function near(element: Element, input: Element): boolean {
  let box: Element | null = input;
  for (let level = 0; level < 3; level++) {
    box = box && composedParent(box);
    if (!box || box.localName === "form" || box.localName === "body") return false;
    if (containsAcross(box, element)) return true;
  }
  return false;
}

/** The elements that belong to `input`: those of its form that no other field parts from it. */
function around(input: HTMLInputElement): { before: Element[]; all: Element[] } {
  const elements = queryAll(formOf(input) ?? input.ownerDocument.body, "*");
  const others = elements.filter((entry) => entry !== input && textInput(entry) && writable(entry));
  const previous = others.findLast((entry) => composedOrder(entry, input) < 0);
  const next = others.find((entry) => composedOrder(entry, input) > 0);
  const all = elements.filter(
    (entry) =>
      entry !== input &&
      !containsAcross(entry, input) &&
      (!previous || (composedOrder(entry, previous) > 0 && !containsAcross(entry, previous))) &&
      (!next || (composedOrder(entry, next) < 0 && !containsAcross(entry, next))),
  );
  return { before: all.filter((entry) => composedOrder(entry, input) < 0), all };
}

/** What the page says of the number's country: one, `other` for one it can't tell, or none. */
type Shown = { select: HTMLSelectElement } | { code: string } | "other" | undefined;

function countryShown(input: HTMLInputElement): Shown {
  const { before, all } = around(input);
  const selects = all.filter((entry) => entry instanceof HTMLSelectElement);
  const coded = selects.filter((select) => {
    const options = [...select.options].filter((option) => option.value !== "");
    const codes = options.filter((option) => optionCode(option) !== undefined);
    return codes.length > 0 && codes.length * 2 >= options.length;
  });
  const named = selects.filter(
    (select) =>
      near(select, input) &&
      before.includes(select) &&
      ([...select.options].some(namesJapan) || select.options.length > 100),
  );
  const [select, ...more] = coded.length ? coded : named;
  // One the page draws over, or does not let a person choose from, says a country all the same.
  if (select) return !more.length && choosable(select) ? { select } : "other";
  // A code written before the input, or a control that opens a list of countries.
  const codes = new Set<string>();
  let unknown = false;
  for (const element of before) {
    const control = element.matches(
      'button, [role="button"], [role="combobox"], [aria-haspopup]:not([aria-haspopup="false"])',
    );
    if (!shown(element)) continue;
    const text = folded(renderedText(element, 200));
    const says = `${text} ${folded(element.getAttribute("aria-label"))} ${folded(element.getAttribute("title"))}`;
    const code = codeIn(says);
    if (control && code) codes.add(code);
    else if (control && /\bjapan\b|日本/iu.test(says)) codes.add("81");
    else if (
      control &&
      (COUNTRY.test(says) ||
        (element.matches("[aria-haspopup], [role=combobox]") && near(element, input)))
    )
      unknown = true;
    else if (!control && code && /^\(?\+\s?[\d\s-]+\)?$/u.test(text)) codes.add(code);
  }
  if (codes.size === 1 && !unknown) return { code: [...codes][0]! };
  if (codes.size || unknown) return "other";
  // The input holds a code already, or its example is a number with one.
  return SHOWN_CODE.test(folded(input.value)) || SHOWN_CODE.test(folded(input.placeholder))
    ? "other"
    : undefined;
}

/** Whether the page reads as one for Japan, whose fields take a number without its code. */
function japanesePage(input: HTMLInputElement): boolean {
  if (/^0\d{1,4}[-\s]?\d{1,4}[-\s]?\d{3,4}$/u.test(folded(input.placeholder))) return true;
  const said = `${fieldName(input) ?? ""} ${input.placeholder}`;
  return /^ja\b/iu.test(input.ownerDocument.documentElement.lang)
    ? true
    : /[\u3040-\u30ff]|電話番号/u.test(said);
}

function takes(input: HTMLInputElement, text: string): boolean {
  if (inputValueMismatch(input, text) !== undefined) return false;
  // An input for digits alone takes no `+`.
  if (text.startsWith("+") && /^(?:numeric|decimal)$/iu.test(input.inputMode)) return false;
  if (!input.pattern) return true;
  try {
    return new RegExp(`^(?:${input.pattern})$`, "v").test(text);
  } catch {
    // The browser ignores a pattern it can't read.
    return true;
  }
}

/** `number` as a person writes it under the code `code`, which it must start with. */
const national = (number: string, code: string) =>
  `${code === "81" ? "0" : ""}${number.slice(code.length + 1)}`;

/**
 * How `number`, with its country's code, goes into `input`, or undefined when nothing the page
 * shows says how: without its code beside a select that shows its country or gets it chosen, or
 * beside its own code; or, where the page says no country, on a Japanese page for a number of
 * Japan. Everywhere else with its code, when the input takes one.
 */
export function phoneEntry(input: HTMLInputElement, number: string): PhoneEntry | undefined {
  const country = countryShown(input);
  const own = (code: string | undefined) => code !== undefined && number.startsWith(`+${code}`);
  const short = (code: string, choose?: PhoneEntry["choose"]): PhoneEntry | undefined => {
    const text = national(number, code);
    return takes(input, text) ? { text, ...(choose ? { choose } : {}) } : undefined;
  };
  let entry: PhoneEntry | undefined;
  if (country === undefined) {
    if (own("81") && japanesePage(input)) entry = short("81");
  } else if (country !== "other" && "code" in country) {
    if (own(country.code)) entry = short(country.code);
  } else if (country !== "other") {
    const { select } = country;
    const codeOf = (option: HTMLOptionElement) =>
      optionCode(option) ?? (namesJapan(option) ? "81" : undefined);
    const now = select.selectedOptions[0];
    // The longest code that starts the number is its own, as `+1 242` beside `+1`.
    const mine = choosableOptions(select).filter((option) => own(codeOf(option)));
    const length = Math.max(...mine.map((option) => codeOf(option)!.length));
    const options = mine.filter((option) => codeOf(option)!.length === length);
    const option =
      now && options.includes(now) ? now : options.length === 1 ? options[0] : undefined;
    if (option) entry = short(codeOf(option)!, option === now ? undefined : { select, option });
  }
  if (entry) return entry;
  return takes(input, number) ? { text: number } : undefined;
}

/**
 * Chooses the country `entry` needs, if any, and says whether the page then still takes the
 * number as `entry` wrote it. `chosen` hears the choice, which the next click checks again.
 */
export async function choosePhoneCountry(
  input: HTMLInputElement,
  number: string,
  entry: PhoneEntry,
  settle: () => Promise<unknown>,
  chosen?: (choice: [HTMLSelectElement, HTMLOptionElement]) => void,
): Promise<boolean> {
  const now = phoneEntry(input, number);
  if (now?.text !== entry.text || now.choose?.option !== entry.choose?.option) return false;
  const { choose } = entry;
  if (!choose) return true;
  if (!chooseOption(choose.select, choose.option)) return false;
  chosen?.([choose.select, choose.option]);
  // The page's own handlers may draw the input for the country.
  await settle();
  const after = phoneEntry(input, number);
  return after?.text === entry.text && after.choose === undefined;
}
