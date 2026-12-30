// How a whole phone number is written in the page's input (ADR 0061 amendment of
// 2026-12-30). The worker gives it with its country's code (`+819000001234`). It goes in
// without the code only where the page says the same country, or says none on a Japanese page:
// a field that shows another country's code would make it another person's number.

import { fieldLabel, idList, ownLabel } from "../observation/extract-labels";
import { countriesIn, countryNamed } from "./country-names";
import { chooseOption } from "./select-option";
import { choosableOptions } from "./options";
import { inputValueMismatch } from "./fill-checks";
import { composedOrder, composedParent, containsAcross, formOf, queryAll, treeOf } from "./shadow";
import { choosable, textInput, writable } from "./target-state";
import { collapseText, fieldName, renderedText, shown, widthFolded } from "./text";

/** What goes into the input, and the country to choose beside it before. */
export type PhoneEntry = {
  text: string;
  choose?: { select: HTMLSelectElement; option: HTMLOptionElement };
};

/** A country's calling code in a text, with an area it names after it, as `+1 242`. */
const CODE = /\+\s?(\d{1,4}(?:[\s-]\d{3,4}(?!\d))?)(?![\d-])/gu;
/** A code said in words, as 「国番号: 81」. */
const CODE_WORDS = /(?:国番号|国コード|country code)\s*[:(]?\s*(\d{1,4})(?!\d)/giu;
/** A whole number after its code, as in an example. */
const WHOLE_NUMBER = /\+\s?\d(?:[\s()-]{0,2}\d){7,}/u;
/** A text that is a code alone, or a number after its code. */
const SHOWN_CODE = /^\(?\+\s?\d/u;
const CODE_ALONE = /^\(?\+\s?[\d\s-]+\)?$/u;
const JAPAN_VALUE = /^(?:jp|jpn)$/iu;
/** Any country but Japan. */
const ABROAD = /日本(?:国内)?以外|日本国外|outside (?:of )?japan/iu;
const COUNTRY = /country|region|calling code|dial(?:l?ing)? code|国番号|国コード|国・地域|^国$/iu;
/** What names an input for a calling code. */
const CODE_FIELD = /(?:country|calling|dial(?:l?ing)?)[\s_-]?code|国番号|国コード/iu;
/** What a list of countries that belongs to a phone number is labelled with, if anything. */
const PHONE = /phone|mobile|\btel\b|code|電話|携帯|番号|コード/iu;
/** What one that asks for something else about the person is. */
const PERSON = /resid|citizen|national|birth|address|shipping|国籍|居住|住所|住まい|出身/iu;
/** A country that is not Japan and whose calling code the page does not say. */
const UNKNOWN = "unknown";

const folded = (text: string | null | undefined) => collapseText(widthFolded(text ?? ""));

/** The calling codes `text` names, as digits. */
const codesIn = (text: string): string[] => [
  ...new Set(
    [...text.matchAll(CODE), ...text.matchAll(CODE_WORDS)].map((match) =>
      match[1]!.replace(/\D/gu, ""),
    ),
  ),
];

/** The one calling code `text` names. */
function codeIn(text: string): string | undefined {
  const codes = codesIn(text);
  return codes.length === 1 ? codes[0] : undefined;
}

/** The code a select's option stands for: its text's, else its value's. */
const optionCode = (option: HTMLOptionElement) =>
  codeIn(folded(option.text)) ?? /^\+(\d{1,4})$/u.exec(option.value.trim())?.[1];

/** The country a select's option names, as its ISO code. */
const optionCountry = (option: HTMLOptionElement): string | undefined =>
  JAPAN_VALUE.test(option.value.trim())
    ? "JP"
    : (countryNamed(option.text, option.ownerDocument) ??
      countriesIn(option.text, option.ownerDocument)[0]);

/**
 * The calling codes a text says for a number: each it names, Japan's for its name, and
 * `UNKNOWN` for another country's name without a code, or a whole number written with one.
 */
function countriesSaid(text: string, document: Document): string[] {
  if (!text) return [];
  if (WHOLE_NUMBER.test(text) || ABROAD.test(text)) return [UNKNOWN];
  const codes = codesIn(text);
  const named = countriesIn(text, document);
  const other = named.some((country) => country !== "JP");
  return [
    ...codes,
    ...(named.includes("JP") ? ["81"] : []),
    // Its own code says which country that is, unless that is Japan's.
    ...(other && codes.every((code) => code === "81") ? [UNKNOWN] : []),
  ];
}

/** Whether `element` is close to `input`: in one of the three boxes around it, or its form. */
function near(element: Element, input: Element): boolean {
  let box: Element | null = input;
  for (let level = 0; level < 3; level++) {
    box = box && composedParent(box);
    // The page's own box holds everything: only what stands in it beside the input is close.
    if (!box || (box.localName === "body" && level > 0)) return false;
    if (containsAcross(box, element)) return true;
    if (box.localName === "form") return false;
  }
  return false;
}

/** The fields and texts of the input's form, or of the page without one. */
type Around = {
  before: Element[];
  /** The elements that belong to the input: those that no other field parts from it. */
  all: Element[];
  /** The other text inputs, whether or not they take a value. */
  inputs: HTMLInputElement[];
  selects: HTMLSelectElement[];
  /** Whether no other field parts `node`, of a box around the input, from it. */
  mine: (node: Node) => boolean;
};

function around(input: HTMLInputElement): Around {
  const elements = queryAll(formOf(input) ?? input.ownerDocument.body, "*");
  const inputs = elements.filter(textInput).filter((entry) => entry !== input);
  const others = inputs.filter(writable);
  const previous = others.findLast((entry) => composedOrder(entry, input) < 0);
  const next = others.find((entry) => composedOrder(entry, input) > 0);
  const all = elements.filter(
    (entry) =>
      entry !== input &&
      !containsAcross(entry, input) &&
      (!previous || (composedOrder(entry, previous) > 0 && !containsAcross(entry, previous))) &&
      (!next || (composedOrder(entry, next) < 0 && !containsAcross(entry, next))),
  );
  // A field of another tree than the text's says nothing of its place, so the text counts.
  const from = (node: Node, field: Element | undefined, side: number) =>
    !field ||
    field.getRootNode() !== node.getRootNode() ||
    (field.compareDocumentPosition(node) & side) !== 0;
  return {
    before: all.filter((entry) => composedOrder(entry, input) < 0),
    all,
    inputs,
    selects: elements.filter((entry) => entry instanceof HTMLSelectElement),
    mine: (node) =>
      from(node, previous, Node.DOCUMENT_POSITION_FOLLOWING) &&
      from(node, next, Node.DOCUMENT_POSITION_PRECEDING),
  };
}

/**
 * Whether a list of country names is surely the number's, so that a choice in it changes nothing
 * else about the person: it shares a small box with the input, no form, or stands right in the
 * same one, and its label, if any, names a phone, a code or only a country.
 */
function numbersList(select: HTMLSelectElement, input: HTMLInputElement): boolean {
  const label = folded(fieldLabel(select));
  if (label && !PHONE.test(label) && (!COUNTRY.test(label) || PERSON.test(label))) return false;
  let box = composedParent(input);
  if (box === composedParent(select)) return true;
  for (let level = 0; level < 3 && box; level++, box = composedParent(box)) {
    if (box.localName === "form" || box.localName === "body") return false;
    if (containsAcross(box, select)) return true;
  }
  return false;
}

/** What the page says of the number's country: one, `other` for one it can't tell, or none. */
type Shown =
  | { select: HTMLSelectElement; said: ReadonlySet<string> }
  | { code: string }
  | "other"
  | undefined;

/** The options of a select that lists countries: most of them name one or its code. */
function countryList(select: HTMLSelectElement): "codes" | "names" | undefined {
  const options = [...select.options].filter((option) => option.value !== "");
  const most = (count: number) => count > 0 && count * 2 >= options.length;
  if (most(options.filter((option) => optionCode(option) !== undefined).length)) return "codes";
  return most(options.filter((option) => optionCountry(option) !== undefined).length)
    ? "names"
    : undefined;
}

const optionSays = (option: HTMLOptionElement): string[] => {
  const code = optionCode(option);
  if (code !== undefined) return [code];
  const country = optionCountry(option);
  return country === undefined ? [] : [country === "JP" ? "81" : UNKNOWN];
};

/** What another text input of the form says: a code in it, or that it takes one. */
function fieldSays(field: HTMLInputElement): string[] {
  if (!shown(field)) return [];
  const value = folded(field.value);
  if (CODE_ALONE.test(value)) return codesIn(value);
  const names = `${folded(ownLabel(field))} ${folded(field.placeholder)} ${field.name} ${field.id}`;
  if (/(?:^|\s)tel-country-code(?:\s|$)/iu.test(field.autocomplete) || CODE_FIELD.test(names)) {
    const code = /^(?:00)?([1-9]\d{0,3})$/u.exec(value)?.[1];
    return [code ?? UNKNOWN];
  }
  if (value === "" && CODE_ALONE.test(folded(field.placeholder))) return [UNKNOWN];
  const country = countryNamed(value, field.ownerDocument);
  return country === undefined ? [] : [country === "JP" ? "81" : UNKNOWN];
}

/** The text of `element`'s own text nodes that `mine` takes, when it is shown. */
const ownText = (element: Element, mine: (node: Node) => boolean) =>
  shown(element)
    ? folded(
        [...element.childNodes]
          .filter((node) => node.nodeType === Node.TEXT_NODE && mine(node))
          .map((node) => (node as Text).data)
          .join(" "),
      )
    : "";

/** The texts that name the input: its labels, its own names and its descriptions. */
const namesOf = (input: HTMLInputElement): string[] => [
  ...[
    ...(input.labels ?? []),
    ...["aria-labelledby", "aria-describedby"].flatMap((name) =>
      idList(input, name).flatMap((id) => treeOf(input).getElementById(id) ?? []),
    ),
  ].map((element) => folded(renderedText(element, 400))),
  folded(input.getAttribute("aria-label")),
  folded(input.title),
];

/** The names of an element that shows none of them as text, as a flag's picture. */
const namesGiven = (element: Element) =>
  ["aria-label", "title", "alt"].map((name) => folded(element.getAttribute(name))).join(" ");

/** The calling codes that the page says beside the input, other than by a select it chooses. */
function saidBeside(input: HTMLInputElement, { before, all, inputs, mine }: Around): Set<string> {
  const { ownerDocument } = input;
  const saidIn = (text: string) => countriesSaid(text, ownerDocument);
  const said = new Set([...namesOf(input).flatMap(saidIn), ...inputs.flatMap(fieldSays)]);
  const add = (codes: string[]) => {
    for (const code of codes) said.add(code);
  };
  for (let box = composedParent(input); box; box = composedParent(box)) {
    add(saidIn(ownText(box, mine)));
    if (box.localName === "form") break;
  }
  const ahead = new Set(before);
  for (const element of all) {
    if (!shown(element) || element instanceof HTMLSelectElement) continue;
    const text = folded(renderedText(element, 200));
    const says = `${text} ${namesGiven(element)}`.trim();
    // A code by itself, with a country's name or flag at most, counts wherever it stands.
    const bare = text
      .replace(CODE, "")
      .replace(/[^\p{L}\p{N}\p{RI}]+/gu, " ")
      .trim();
    const codes = codesIn(text);
    if (/^(?:[A-Z]{2,3})?$/u.test(bare) || countriesIn(bare, ownerDocument).length) add(codes);
    if (near(element, input))
      add(saidIn(`${ownText(element, mine)} ${namesGiven(element)}`.trim()));
    // A control that opens a list of countries.
    const control = element.matches(
      'button, [role="button"], [role="combobox"], [aria-haspopup]:not([aria-haspopup="false"])',
    );
    if (!control || !ahead.has(element)) continue;
    const listed = saidIn(says);
    add(listed);
    if (
      !listed.length &&
      (COUNTRY.test(says) ||
        (element.matches("[aria-haspopup], [role=combobox]") && near(element, input)))
    )
      said.add(UNKNOWN);
  }
  // A country's name beside its code is that code's.
  const codes = [...said].filter((code) => code !== UNKNOWN);
  if (codes.some((code) => code !== "81")) said.delete(UNKNOWN);
  return said;
}

function countryShown(input: HTMLInputElement): Shown {
  const page = around(input);
  const said = saidBeside(input, page);
  const own = new Set<Element>(page.all);
  const ahead = new Set<Element>(page.before);
  const lists = page.selects.flatMap((select) => {
    const list = countryList(select);
    return list ? [{ select, list }] : [];
  });
  // The one that belongs to the number: by codes, else by names beside the input.
  const coded = lists.filter(({ select, list }) => list === "codes" && own.has(select));
  const named = lists.filter(
    ({ select, list }) => list === "names" && ahead.has(select) && numbersList(select, input),
  );
  const [mine, ...more] = (coded.length ? coded : named).map(({ select }) => select);
  if (more.length) return "other";
  // Without one by codes, any other of the form that shows another country may be the number's.
  const shows = (select: HTMLSelectElement) => {
    const option = shown(select) ? select.selectedOptions[0] : undefined;
    return option ? optionSays(option) : [];
  };
  if (!coded.length)
    for (const { select } of lists)
      if (select !== mine)
        for (const code of shows(select)) {
          if (code !== "81") return "other";
          if (own.has(select)) said.add(code);
        }
  if (mine) {
    const usable: boolean = choosable(mine);
    if (usable) return { select: mine, said };
    // One the page draws over, or does not let a person choose from, says a country all the
    // same; a locked one says the one it shows.
    const [code] = shows(mine);
    if (code === undefined) return "other";
    said.add(code);
  }
  if (said.size) {
    const [code] = said;
    return said.size === 1 && code !== UNKNOWN ? { code: code! } : "other";
  }
  // The input holds a code already, or its example is a number with one.
  return SHOWN_CODE.test(folded(input.value)) || SHOWN_CODE.test(folded(input.placeholder))
    ? "other"
    : undefined;
}

/** Whether the input holds, or gives as its example, a number of another code than `code`. */
const showsOther = (input: HTMLInputElement, code: string) =>
  [folded(input.value), folded(input.placeholder)].some(
    (text) => SHOWN_CODE.test(text) && !text.replace(/\D/gu, "").startsWith(code),
  );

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
 * beside its own code, while nothing beside it says another country; or, where the page says no
 * country, on a Japanese page for a number of Japan. Everywhere else with its code, when the
 * input takes one.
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
    if (own(country.code) && !showsOther(input, country.code)) entry = short(country.code);
  } else if (country !== "other") {
    const { select, said } = country;
    const codeOf = (option: HTMLOptionElement) =>
      optionCode(option) ?? (optionCountry(option) === "JP" ? "81" : undefined);
    const now = select.selectedOptions[0];
    // The longest code that starts the number is its own, as `+1 242` beside `+1`.
    const mine = choosableOptions(select).filter((option) => own(codeOf(option)));
    const length = Math.max(...mine.map((option) => codeOf(option)!.length));
    const options = mine.filter((option) => codeOf(option)!.length === length);
    const option =
      now && options.includes(now) ? now : options.length === 1 ? options[0] : undefined;
    if (option && option !== now) entry = short(codeOf(option)!, { select, option });
    // What else the page says may change with a choice, which is checked again after it.
    else if (option && [...said].every(own) && !showsOther(input, codeOf(option)!))
      entry = short(codeOf(option)!);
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
