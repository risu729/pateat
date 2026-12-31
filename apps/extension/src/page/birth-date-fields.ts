import type { DatePart } from "@pateat/contracts";
import { fieldWords } from "@pateat/contracts";
import { cardHintIn } from "../observation/card-words";
import { fieldDescription, fieldLabel, ownLabel } from "../observation/extract-labels";
import { inputValueMismatch } from "./fill-checks";
import { optionFor } from "./select-option";
import { birthDateSaying, birthDateWords, namesOnlyBirthDate } from "./birth-date-words";
import { choosable, codeMarked, writable } from "./target-state";
import { autocompleteTokens } from "./targets";

// The inputs of one birth date, and what each of them wants (ADR 0035 amendment of 2026-12-31):
// three for its year, month and day, each named as such, or one whose format the page states.
// An order of month and day that the page does not state is never guessed.

export type DateControl = HTMLInputElement | HTMLSelectElement;
/** A birth date as text: four digits, then two and two. */
export type BirthDate = Record<DatePart, string>;

/** One input or select of the date, and the text it takes of it. */
export interface BirthDateField {
  control: DateControl;
  /** The part of the date it takes; one input for the whole date has none. */
  part?: DatePart;
  /** What it takes, with `YYYY`, `MM` and `DD` for the parts. */
  format: string;
}

/** Words that name a birth date in the `name` or `id` of an input, as `DobDay` and `birth_year`. */
const birthNames = /\b(?:dob|bday|birth|birthday|birthdate|seinengappi)\b/iu;

const partWords: Record<DatePart, RegExp> = {
  year: /\b(?:y|yy|yyyy|yr|years?)\b|年|西暦/iu,
  month: /\b(?:m|mm|months?)\b|月/iu,
  day: /\b(?:d|dd|days?)\b|日/iu,
};
const parts = ["year", "month", "day"] as const satisfies DatePart[];
const partFormats: Record<DatePart, string> = { year: "YYYY", month: "MM", day: "DD" };

/** A text without the words that name the whole date, whose `day` and 年月日 say no part. */
const besideBirth = (text: string) =>
  fieldWords(text.normalize("NFKC"))
    .replaceAll(/\bdob(?=[a-z])/giu, "dob ")
    .replaceAll(
      /\b(?:date\s+of\s+birth|birth\s?date|birthday|birth|dob|bday)\b|生年月日|誕生日/giu,
      " ",
    );
/** The one part of a date that a text names; none for a text that names several. */
function partNamed(text: string): DatePart | undefined {
  const words = besideBirth(text);
  const named = parts.filter((part) => partWords[part].test(words));
  return named.length === 1 ? named[0] : undefined;
}

/** The unit right after an input, as 「[ ]年[ ]月[ ]日」 writes it. */
function unitAfter(control: DateControl): string {
  const next = control.nextSibling;
  const text = (next?.textContent ?? "").trim();
  return /^[年月日]$/u.test(text) ? text : "";
}

/** The texts that the page itself ties to a control: its label, hint, name and unit. */
const textsOf = (control: DateControl): string[] => [
  ownLabel(control),
  control instanceof HTMLInputElement
    ? control.placeholder
    : // A select's hint is its first option, as "Day".
      (control.options[0]?.text ?? ""),
  control.name,
  control.id,
  unitAfter(control),
];

/** The part a control takes, where all that names one agree. */
function partOf(control: DateControl): DatePart | undefined {
  const tokens = autocompleteTokens(control);
  const marked = parts.filter((part) => tokens.includes(`bday-${part}`));
  if (marked.length > 1) return undefined;
  const named = new Set([...marked, ...textsOf(control).flatMap((text) => partNamed(text) ?? [])]);
  const [part] = named;
  return named.size === 1 ? part : undefined;
}

const example: BirthDate = { year: "1990", month: "12", day: "28" };
/** The text `field` takes of `date`. */
export const dateText = ({ format }: Pick<BirthDateField, "format">, date: BirthDate): string =>
  format.replace("YYYY", date.year).replace("MM", date.month).replace("DD", date.day);

/** Whether a control has room for its text of `date`, or an option that says it. */
export const fitsDate = (field: BirthDateField, date: BirthDate): boolean =>
  field.control instanceof HTMLSelectElement
    ? optionFor(field.control, { value: dateText(field, date), part: field.part }) !== undefined
    : inputValueMismatch(field.control, dateText(field, date)) === undefined;

/** Whether a control holds its text of `date`, perhaps as the page writes it, as 4 for 04. */
export function holdsDate(field: BirthDateField, date: BirthDate): boolean {
  const { control, part } = field;
  const text = dateText(field, date);
  if (control instanceof HTMLSelectElement) {
    const option = optionFor(control, { value: text, part });
    return option !== undefined && control.selectedOptions[0] === option;
  }
  const digits = (value: string) => value.normalize("NFKC").replaceAll(/[^0-9]/gu, "");
  return part === undefined
    ? digits(control.value) === digits(text)
    : /^[0-9]{1,4}$/u.test(control.value) && Number(control.value) === Number(text);
}

/** Whether a control holds nothing: an input no text, a select an option without a number. */
export const emptyDate = (control: DateControl): boolean =>
  control instanceof HTMLSelectElement
    ? !/\p{N}/u.test(control.selectedOptions[0]?.text ?? "") &&
      !/[1-9]/u.test(control.selectedOptions[0]?.value ?? "")
    : control.value === "" && !control.validity.badInput;

/** A date's format as a page states it, as `DD/MM/YYYY`, `YYYYMMDD` or 「年/月/日」. */
const statedFormats =
  /(?<![A-Z])YYYY([-/. ]?)MM\1DD(?![A-Z])|年([-/.])月\2日|(?<![A-Z])(?:DD([-/. ]?)MM\3|MM([-/. ]?)DD\4)YYYY(?![A-Z])/gu;
/** A date the page gives as an example, as 1990/04/01, the year first or a day after the 12th. */
const statedExamples =
  /(?<!\d)(?:(?:19|20)\d{2}([-/.]?)(?:0[1-9]|1[0-2])\1(?:0[1-9]|[12]\d|3[01])|(?:1[3-9]|2\d|3[01])([-/.])(?:0[1-9]|1[0-2])\2(?:19|20)\d{2}|(?:0[1-9]|1[0-2])([-/.])(?:1[3-9]|2\d|3[01])\3(?:19|20)\d{2})(?!\d)/gu;

/** The formats that a text states for a whole date. */
function formatsIn(text: string): string[] {
  const said = text.normalize("NFKC").toUpperCase();
  const written = [...said.matchAll(statedFormats)].map(([format]) =>
    format.replace("年", "YYYY").replace("月", "MM").replace("日", "DD"),
  );
  const given = [...said.matchAll(statedExamples)].map(([date]) => {
    const mark = /[-/.]/u.exec(date)?.[0] ?? "";
    const [first = ""] = mark ? date.split(mark) : [date];
    if (first.length >= 4) return ["YYYY", "MM", "DD"].join(mark);
    return (Number(first) > 12 ? ["DD", "MM", "YYYY"] : ["MM", "DD", "YYYY"]).join(mark);
  });
  return [...written, ...given];
}

/** Whether a control's texts hint at a card's, but for a whole date, whose end looks like an expiry. */
const hintsAtCard = (control: DateControl): boolean =>
  cardHintIn(
    [fieldLabel(control) ?? "", ...textsOf(control)].map((text) =>
      text.normalize("NFKC").replaceAll(new RegExp(statedFormats, "giu"), " "),
    ),
  );

/** The one input of a whole birth date, by its own name and with a format the page states. */
function wholeDate(control: DateControl): BirthDateField | undefined {
  if (!(control instanceof HTMLInputElement)) return undefined;
  const label = fieldLabel(control);
  const said = [label ?? "", ...textsOf(control), fieldDescription(control, label) ?? ""];
  const named =
    autocompleteTokens(control).includes("bday") ||
    said.some((text) => birthDateWords.test(text.normalize("NFKC"))) ||
    [control.name, control.id].some((name) => birthNames.test(fieldWords(name)));
  if (!named) return undefined;
  // What the browser's own date input holds has one format, whatever it shows.
  if (control.type === "date") return { control, format: "YYYY-MM-DD" };
  if (!["text", "tel", "number"].includes(control.type)) return undefined;
  const formats = new Set([...said, control.title].flatMap(formatsIn));
  const [format] = formats;
  return formats.size === 1 && format !== undefined ? { control, format } : undefined;
}

/**
 * Whether the texts that label a field say nothing but the date, a part of it or how to write
 * it, as "Day" and "Date of birth (DD/MM/YYYY)" do.
 */
export const labelledAsDate = ({ control }: BirthDateField): boolean =>
  [
    ownLabel(control),
    fieldLabel(control),
    control.title,
    control instanceof HTMLInputElement ? control.placeholder : undefined,
  ].every((text) => {
    const saying = text ? birthDateSaying(text) : "name";
    return saying !== undefined && saying !== "contact";
  });

/**
 * What each of `controls`, all the fields of one form, takes of one birth date, or undefined
 * when they ask for anything else, do not each say what they take, or have no room for it.
 */
export function birthDateFields(controls: readonly DateControl[]): BirthDateField[] | undefined {
  if (
    controls.some(
      (control) =>
        (!writable(control) && !choosable(control)) ||
        codeMarked(control) ||
        hintsAtCard(control) ||
        // `DobDay` is a birth date's, `PassportIssueDay` is not.
        ![control.name, control.id].every(namesOnlyBirthDate) ||
        autocompleteTokens(control).some(
          (token) => token !== "off" && token !== "on" && !token.startsWith("bday"),
        ),
    )
  )
    return undefined;
  const [only] = controls;
  let fields: BirthDateField[];
  if (controls.length === 1) {
    const whole = wholeDate(only!);
    if (!whole) return undefined;
    fields = [whole];
  } else {
    if (controls.length !== 3) return undefined;
    fields = controls.flatMap((control) => {
      const typed =
        control instanceof HTMLSelectElement || ["text", "tel", "number"].includes(control.type);
      const part = typed ? partOf(control) : undefined;
      return part ? [{ control, part, format: partFormats[part] }] : [];
    });
    if (new Set(fields.map(({ part }) => part)).size !== 3) return undefined;
  }
  // The room for a date's text is known before the date is; which options a select has for it
  // is not.
  return fields.every(
    (field) => field.control instanceof HTMLSelectElement || fitsDate(field, example),
  )
    ? fields
    : undefined;
}
