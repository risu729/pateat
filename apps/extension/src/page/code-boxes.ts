import { observedAutocompleteTokens, SPLIT_CODE_LENGTH } from "@pateat/contracts";
import { codeInput } from "../login/inputs";
import { characterMember } from "./chosen-characters";
import { describedField, noDescribedLimit, unmarkedDigit } from "./code-submission";
import { presence } from "./presence";
import { formOf, queryAll, readOnce } from "./shadow";
import { autocompleteTokens } from "./targets";

// The boxes of a code split into one input per character that may hold letters (ADR 0027
// amendment of 2026-12-25), and the locator of a split code whose inputs nothing names.

const marksField: ReadonlySet<string> = new Set(
  observedAutocompleteTokens.filter((token) => token !== "one-time-code"),
);

/**
 * Whether `input` has the shape of one box of such a code: a text input of `maxlength` 1
 * with no `inputmode` or `text`, whose `autocomplete` names nothing the page's description
 * shows but `one-time-code`, as Steam's
 * `<input maxlength="1" autocomplete="none" role="button" type="text">`. Alone it says
 * nothing: a middle initial's input has the same shape ({@link letterBoxes}).
 */
export function letterBox(input: Pick<HTMLInputElement, "type" | "maxLength" | "getAttribute">) {
  const mode = input.getAttribute("inputmode")?.trim().toLowerCase() ?? "";
  return (
    input.type === "text" &&
    input.maxLength === 1 &&
    (mode === "" || mode === "text") &&
    !autocompleteTokens(input).some((token) => marksField.has(token))
  );
}

/** Whether `input` is a fill field the page's description shows, locked or not. */
const shownField = (input: HTMLInputElement) =>
  describedField(input) && presence(input) === "visible";
const locked = (input: HTMLInputElement) => input.matches(":disabled") || input.readOnly;
/** A shown input of one character a code goes in: digits only, or letters too. */
const digitBox = (input: HTMLInputElement) => input.maxLength === 1 && codeInput(input);
const box = (input: HTMLInputElement) => letterBox(input) || digitBox(input);
const codeLong = (inputs: readonly HTMLInputElement[]) =>
  inputs.length >= SPLIT_CODE_LENGTH.sent && inputs.length <= SPLIT_CODE_LENGTH.max;

/**
 * The codes of the page split into one input per character, in page order: for each form,
 * and for the inputs of no form, its shown boxes when there are 4 to 8 of them, locked ones
 * included, as a page may lock its boxes while it checks the code or enable them one by
 * one. With a {@link letterBox} among them the form must ask for nothing else: no other
 * field a person can type in now and, in a form, no shown select or text area.
 */
function readCodes(document: Document): HTMLInputElement[][] {
  const controls = queryAll<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>(
    document,
    "input, select, textarea",
  );
  return [...Map.groupBy(controls, formOf)].flatMap(([form, members]) => {
    const inputs = members.filter((member) => member instanceof HTMLInputElement);
    // Counted by shape first, which costs less: few forms hold four inputs of one character.
    if (inputs.filter(box).length < SPLIT_CODE_LENGTH.sent) return [];
    const boxes = inputs.filter((input) => box(input) && shownField(input));
    if (!codeLong(boxes)) return [];
    const asksElse = () =>
      members.some((member) =>
        member instanceof HTMLInputElement
          ? !box(member) && !locked(member) && shownField(member)
          : form !== null && presence(member) === "visible",
      );
    return boxes.some(letterBox) && asksElse() ? [] : [boxes];
  });
}

/** Each box of a code that may hold letters, with every box of its code. */
const readLetterBoxes = (document: Document) =>
  new Map(
    readOnce(document, readCodes)
      .filter((boxes) => boxes.some(letterBox))
      .flatMap((boxes) => boxes.map((member) => [member, boxes] as const)),
  );

/**
 * The boxes of the code `input` is one of, in page order, when the code may hold letters: 4
 * to 8 shown inputs of one form (or of no form) that take one character each, at least one
 * of them a {@link letterBox} and the others inputs a code goes in ({@link codeInput}), in a
 * form that asks for nothing else. A locked box counts: whoever types checks that it is
 * writable. Undefined for any other input.
 */
export const letterBoxes = (input: HTMLInputElement): HTMLInputElement[] | undefined =>
  box(input) ? readOnce(input.ownerDocument, readLetterBoxes).get(input) : undefined;

/**
 * The codes of the page split into 6 to 8 digit inputs whose first shows no `maxlength`, as
 * `splitCodeInputs` reads them: every shown fill field of the form, or of no form, takes a
 * digit ({@link unmarkedDigit}), as Tigerair Taiwan's six `<input type="number">`. Read by
 * shape alone, so that a message the page adds to a label moves no locator: whether they
 * look like a code's is asked when a page is described (`codeBoxesTarget`).
 */
function readUnlimitedCodes(document: Document): HTMLInputElement[][] {
  const inputs = queryAll<HTMLInputElement>(document, "input").filter(describedField);
  return [...Map.groupBy(inputs, formOf).values()].flatMap((members) => {
    // Counted by shape first, which costs less.
    if (members.filter(unmarkedDigit).length < SPLIT_CODE_LENGTH.totp) return [];
    const fields = members.filter(shownField);
    return fields.length >= SPLIT_CODE_LENGTH.totp &&
      fields.length <= SPLIT_CODE_LENGTH.max &&
      noDescribedLimit(fields[0]!) &&
      fields.every((field) => unmarkedDigit(field) && !characterMember(field))
      ? [fields]
      : [];
  });
}

/**
 * The first input of each code on the page split into `length` inputs, of one character
 * each or by {@link readUnlimitedCodes}, which a `code-boxes` locator names (ADR 0027
 * amendments of 2026-12-25).
 */
export const codeBoxesOf = (document: Document, length: number): HTMLInputElement[] => [
  ...new Set(
    [...readOnce(document, readCodes), ...readOnce(document, readUnlimitedCodes)].flatMap((boxes) =>
      boxes.length === length ? [boxes[0]!] : [],
    ),
  ),
];
