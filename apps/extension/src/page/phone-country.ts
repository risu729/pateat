// How a whole phone number is written in the page's input (ADR 0061 amendment of
// 2026-12-30). The worker gives it with its country's code (`+819000001234`). It goes in
// without the code only where the page says the same country, or says none on a Japanese page:
// a field that shows another country's code would make it another person's number.

import { fieldLabel, idList, ownLabel } from "../observation/extract-labels";
import {
  CODE,
  codeBefore,
  codesIn,
  countryList,
  endsInPlus,
  folded,
  labelsCode,
  UNKNOWN,
  type CountryList,
} from "./country-list";
import { countriesIn, countryNamed } from "./country-names";
import { chooseOption } from "./select-option";
import { choosableOptions } from "./options";
import { inputValueMismatch } from "./fill-checks";
import { besideForm, flow } from "./form-block";
import { isElement, isText } from "./node-kind";
import { composedOrder, composedParent, containsAcross, formOf, queryAll, treeOf } from "./shadow";
import { choosable, textInput, writable } from "./target-state";
import { fieldName, renderedText, shown } from "./text";

/** What goes into the input, and the country to choose beside it before. */
export type PhoneEntry = {
  text: string;
  choose?: { select: HTMLSelectElement; option: HTMLOptionElement };
};

/** A whole number after its code, as in an example. */
const WHOLE_NUMBER = /\+\s?\d(?:[\s()-]{0,2}\d){7,}/u;
/** A text that is a code alone, or a number after its code. */
const SHOWN_CODE = /^\(?\+\s?\d/u;
const CODE_ALONE = /^\(?\+\s?[\d\s-]+\)?$/u;
/** Any country but Japan. */
const ABROAD = /日本(?:国内)?以外|日本国外|outside (?:of )?japan/iu;
const COUNTRY = /country|region|calling code|dial(?:l?ing)? code|国番号|国コード|国・地域|^国$/iu;
/** What a list of countries that belongs to a phone number is labelled with, if anything. */
const PHONE = /phone|mobile|\btel\b|code|電話|携帯|番号|コード/iu;
/** What one that asks for something else about the person is. */
const PERSON = /resid|citizen|national|birth|address|shipping|国籍|居住|住所|住まい|出身/iu;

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

/** The fields and texts of the input's form and beside it, or of the page without one. */
type Around = {
  before: Element[];
  /** The elements that belong to the input: those that no other field parts from it. */
  all: Element[];
  /** The other text inputs, whether or not they take a value. */
  inputs: HTMLInputElement[];
  selects: HTMLSelectElement[];
  /** Whether no other field parts `node`, of a box around the input, from it. */
  mine: (node: Node) => boolean;
  /** Whether `node` stands beside the form (`besideForm`), and there in its nearest box. */
  outside: (node: Node) => boolean;
  close: (node: Node) => boolean;
  /** The texts beside the form that no element there holds. */
  texts: Text[];
  /** The texts and fields in the order they render, and the text right before a field. */
  order: (Text | Element)[];
  textBefore: (field: Element) => string;
};

function around(input: HTMLInputElement): Around {
  const { body } = input.ownerDocument;
  const owner = formOf(input);
  // An input that only names its form stands elsewhere on the page.
  const form = owner && containsAcross(owner, input) ? owner : undefined;
  const beside = form && besideForm(form);
  const roots = form && beside ? [...beside.before, form, ...beside.after] : [body];
  const elements = roots.flatMap((root) =>
    root === form || root === body
      ? queryAll(root as Element, "*")
      : isElement(root)
        ? [root, ...queryAll(root, "*")]
        : [],
  );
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
  const order = flow(roots);
  const outside = (node: Node) => form !== undefined && !containsAcross(form, node);
  return {
    before: all.filter((entry) => composedOrder(entry, input) < 0),
    all,
    inputs,
    selects: elements.filter((entry) => entry instanceof HTMLSelectElement),
    mine: (node) =>
      from(node, previous, Node.DOCUMENT_POSITION_FOLLOWING) &&
      from(node, next, Node.DOCUMENT_POSITION_PRECEDING),
    outside,
    close: (node) =>
      outside(node) && [...(beside?.close ?? [])].some((root) => containsAcross(root, node)),
    texts: roots.filter(isText),
    order,
    textBefore: (field) => {
      const text = order[order.indexOf(field) - 1];
      return isText(text) ? folded(text.data) : "";
    },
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
  | { select: HTMLSelectElement; list: CountryList; said: ReadonlySet<string> }
  | { code: string }
  | "other"
  | undefined;

/**
 * What another text input says: a code in it, or that it takes one, also by the text right
 * before it, as a `+`.
 */
function fieldSays(field: HTMLInputElement, before: string): string[] {
  if (!shown(field)) return [];
  const value = folded(field.value);
  if (CODE_ALONE.test(value)) return codesIn(value);
  const names = `${folded(ownLabel(field))} ${folded(field.placeholder)} ${field.name} ${field.id}`;
  if (
    /(?:^|\s)tel-country-code(?:\s|$)/iu.test(field.autocomplete) ||
    labelsCode(names) ||
    codeBefore(before)
  ) {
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
function saidBeside(input: HTMLInputElement, page: Around): Set<string> {
  const { before, all, inputs, mine, outside, close } = page;
  const { ownerDocument } = input;
  const saidIn = (text: string) => countriesSaid(text, ownerDocument);
  // A whole number beside the form, as the site's own, says nothing of the one it asks for.
  const saidAt = (node: Node, text: string) =>
    outside(node) && WHOLE_NUMBER.test(text) ? [] : saidIn(text);
  const said = new Set([
    ...namesOf(input).flatMap(saidIn),
    ...inputs.flatMap((field) =>
      outside(field) && !close(field)
        ? CODE_ALONE.test(folded(field.value)) && shown(field)
          ? codesIn(folded(field.value))
          : []
        : fieldSays(field, page.textBefore(field)),
    ),
  ]);
  const add = (codes: string[]) => {
    for (const code of codes) said.add(code);
  };
  for (let box = composedParent(input); box; box = composedParent(box)) {
    add(saidIn(ownText(box, mine)));
    if (box.localName === "form") break;
  }
  // A code by itself, with a country's name or flag at most, counts wherever it stands.
  const alone = (text: string) => {
    const bare = text
      .replace(CODE, "")
      .replace(/[^\p{L}\p{N}\p{RI}]+/gu, " ")
      .trim();
    return /^(?:[A-Z]{2,3})?$/u.test(bare) || countriesIn(bare, ownerDocument).length
      ? codesIn(text)
      : [];
  };
  for (const node of page.texts) {
    if (!mine(node)) continue;
    const text = folded(node.data);
    add(close(node) ? saidAt(node, text) : alone(text));
  }
  // The `+` may stand in an element of its own before the digits, or before the input.
  page.order.forEach((node, at) => {
    const next = page.order[at + 1];
    if (!isText(node) || !next || !mine(node) || !endsInPlus(folded(node.data))) return;
    if (next === input) said.add(UNKNOWN);
    else if (isText(next) && mine(next) && /^\d/u.test(folded(next.data)))
      add(saidAt(next, `+${folded(next.data)}`));
  });
  const ahead = new Set(before);
  for (const element of all) {
    if (!shown(element) || element instanceof HTMLSelectElement) continue;
    const text = folded(renderedText(element, 200));
    const says = `${text} ${namesGiven(element)}`.trim();
    add(alone(text));
    // Beside the form, a country without a code counts only in the nearest box.
    if (outside(element) && !close(element)) continue;
    const beside = near(element, input) || close(element);
    if (beside) add(saidAt(element, `${ownText(element, mine)} ${namesGiven(element)}`.trim()));
    // A control that opens a list of countries.
    const control = element.matches(
      'button, [role="button"], [role="combobox"], [aria-haspopup]:not([aria-haspopup="false"])',
    );
    if (!control || !ahead.has(element)) continue;
    const listed = saidAt(element, says);
    add(listed);
    if (
      !listed.length &&
      (COUNTRY.test(says) || (element.matches("[aria-haspopup], [role=combobox]") && beside))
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
    const list = countryList(select, page.textBefore(select));
    // Far from the form only one by codes is surely the number's.
    const far = page.outside(select) && !page.close(select);
    return !list || (far && !(list !== "unread" && list.codes)) ? [] : [{ select, list }];
  });
  // The one that belongs to the number: by codes, else by names beside the input. One beside the
  // form says its country, but the form may not send a choice in it.
  const usual = lists.flatMap(({ select, list }) =>
    list === "unread" || page.outside(select) ? [] : [{ select, list }],
  );
  const coded = usual.filter(({ select, list }) => list.codes && own.has(select));
  const named = usual.filter(
    ({ select, list }) => !list.codes && ahead.has(select) && numbersList(select, input),
  );
  const [mine, ...more] = coded.length ? coded : named;
  if (more.length) return "other";
  // Without one by codes, any other of the form that shows another country may be the number's,
  // as may one for a country's code that can't be read.
  const shows = ({ select, list }: (typeof lists)[number]) => {
    const option = shown(select) ? select.selectedOptions[0] : undefined;
    if (list === "unread") return option || own.has(select) ? [UNKNOWN] : [];
    const says = option ? list.says(option) : [];
    return !says.length && list.codes && page.outside(select) && shown(select) ? [UNKNOWN] : says;
  };
  if (!coded.length)
    for (const entry of lists)
      if (entry.select !== mine?.select)
        for (const code of shows(entry)) {
          if (code !== "81") return "other";
          if (own.has(entry.select)) said.add(code);
        }
  if (mine) {
    if (choosable(mine.select)) return { ...mine, said };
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
    const { codeOf } = country.list;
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
