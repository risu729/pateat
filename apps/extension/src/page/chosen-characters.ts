import { CHARACTER_MEMBERS } from "@pateat/contracts";
import { takesCharacters } from "./keypad";
import { ordinalPosition } from "./ordinal";
import { choosableOptions } from "./options";
import { composedParent, controlsOf, formOf, queryAll, treeOf } from "./shadow";
import { autocompleteTokens, visible } from "./targets";
import { renderedText } from "./text";

/**
 * Chosen characters of a secret (ADR 0091, owner 2026-12-09 16:25 UTC): a page that asks
 * for a few characters of a password or another secret, one per input, at positions it
 * names next to each input and changes on every visit, as Santander International's three
 * password inputs of `maxlength` 1 under "1st", "2nd" and "8th". The page rule is its own,
 * apart from a code split one digit per input (ADR 0027, `splitCodeInputs`) and from an
 * identifier split over several inputs (ADR 0089, `splitGroups`); only the typing code is
 * shared. No site is named (ADR 0033).
 *
 * The positions are read from the page each time and never kept: nothing about which
 * positions a page asked for is remembered across pages or visits (owner's condition,
 * 2026-12-09 16:25:31 UTC).
 */

/** An input or select one character of the secret goes in. */
export type CharacterControl = HTMLInputElement | HTMLSelectElement;
/** A group of such controls with the position the page names next to each, in page order. */
export type CharacterGroup = { members: CharacterControl[]; positions: number[] };

/** Input types whose order the rule reads: another such input between two breaks a group. */
const textLike = new Set(["text", "email", "tel", "number", "password", "search", "url"]);
/** The form controls a member's own area holds no other of (`areaOf`). */
const formControls = "input:not([type='hidden' i]), select, textarea, button";
/** How much text of one source is read; a longer one loses its cut last piece. */
const textLimit = 400;
/** Splits a source's text into the pieces of its blocks, each read whole. */
const separator = "\n";

/** A member's name: its `name`, else its `id`, as a stem with a number after it. */
function numbered(control: CharacterControl): { stem: string; number: string } | undefined {
  const match = /^(.*?)(\d+)$/u.exec(control.name || control.id);
  return match && match[1] ? { stem: match[1], number: match[2]! } : undefined;
}

/** Whether a control is shown, enabled and writable, as a person could fill it. */
const usable = (control: CharacterControl) =>
  visible(control) &&
  !control.matches(":disabled") &&
  (!(control instanceof HTMLInputElement) || takesCharacters(control));

/**
 * Whether `input` may take one character: a password or tel input of `maxlength` 1 that
 * is not marked `one-time-code`. A text input never is, as a Hidden value never goes
 * into one (ADR 0013).
 */
const characterInput = (input: HTMLInputElement) =>
  (input.type === "password" || input.type === "tel") &&
  input.maxLength === 1 &&
  !autocompleteTokens(input).includes("one-time-code");

/**
 * Whether `select` offers single characters: a single-choice select with two or more
 * options a person could choose that have a value, each of one character (code point).
 * An option without a value, as a placeholder, is left out.
 */
function characterSelect(select: HTMLSelectElement): boolean {
  if (select.multiple) return false;
  const options = choosableOptions(select).filter((option) => option.value !== "");
  return options.length >= 2 && options.every((option) => [...option.value].length === 1);
}

/** A control that may be a group's member, before its name and position are read. */
export const characterCandidate = (control: Element): control is CharacterControl =>
  (control instanceof HTMLInputElement && characterInput(control)) ||
  (control instanceof HTMLSelectElement && characterSelect(control));

/** The shown text-like inputs and selects of `form` (or of no form), in page order. */
function sequence(form: HTMLFormElement | null, document: Document): CharacterControl[] {
  return controlsOf(form, document).filter(
    (control): control is CharacterControl =>
      ((control instanceof HTMLInputElement && textLike.has(control.type)) ||
        control instanceof HTMLSelectElement) &&
      visible(control),
  );
}

/**
 * The outermost element around `member` that holds no other form control, as the column
 * of Santander's heading row "1st" and its input; undefined when its parent already holds
 * another. The search stops at a form and the body.
 */
function areaOf(member: CharacterControl): Element | undefined {
  let area: Element | undefined;
  for (
    let node = composedParent(member);
    node && node !== member.ownerDocument.body && !(node instanceof HTMLFormElement);
    node = composedParent(node)
  ) {
    if (queryAll(node, formControls).some((control) => control !== member)) break;
    area = node;
  }
  return area;
}

/** The pieces of an element's rendered text, by its blocks; a cut last piece is left out. */
function pieces(element: Element): string[] {
  const text = renderedText(element, textLimit, { separator });
  if (text === undefined) return [];
  const all = text.split(separator);
  return text.length > textLimit ? all.slice(0, -1) : all;
}

/** The pieces of the text of the elements an attribute of `member` names by `id`. */
function referenced(member: CharacterControl, attribute: string): string[] {
  const ids = member.getAttribute(attribute)?.split(/\s+/u).filter(Boolean) ?? [];
  return ids.flatMap((id) => {
    const element = treeOf(member).getElementById(id);
    return element ? pieces(element) : [];
  });
}

/**
 * The one position the page names for `member`, or undefined when it names none or
 * several: read from its own `<label>` elements, `aria-labelledby`, `aria-label`,
 * `aria-describedby`, `title` and `placeholder`, and from the text of its area
 * (`areaOf`), each piece whole (`ordinalPosition`). Every source is read rather than the
 * first one, as a field's label is (`fieldLabel`): Santander's inputs share the label
 * "MW Seeds", and their position is only in the heading above each.
 */
export function memberPosition(member: CharacterControl): number | undefined {
  const area = areaOf(member);
  const texts = [
    ...[...(member.labels ?? [])].flatMap(pieces),
    ...referenced(member, "aria-labelledby"),
    ...referenced(member, "aria-describedby"),
    member.getAttribute("aria-label") ?? "",
    member.title,
    member instanceof HTMLInputElement ? member.placeholder : "",
    ...(area ? pieces(area) : []),
  ];
  const positions = new Set(
    texts.flatMap((text) => {
      const position = ordinalPosition(text);
      return position === undefined ? [] : [position];
    }),
  );
  return positions.size === 1 ? [...positions][0] : undefined;
}

/**
 * The positions of a group's members, when the page names one for each, all different
 * and increasing in page order. When the page is read to find groups (`fromStart` false),
 * not exactly 1, 2, 3...: inputs that ask for every character from the first are a whole
 * value's boxes, as a short code split one character per box. A login that fills a recipe
 * field known to take chosen characters (`fromStart` true) accepts them, as a page that
 * chooses its positions anew may ask for the first ones; the background still never gives
 * a value's every character (`chosenCharacters`).
 */
function positionsOf(
  members: readonly CharacterControl[],
  fromStart: boolean,
): number[] | undefined {
  const positions: number[] = [];
  for (const member of members) {
    const position = memberPosition(member);
    if (position === undefined) return undefined;
    if (positions.length > 0 && position <= positions.at(-1)!) return undefined;
    positions.push(position);
  }
  return fromStart || positions.some((position, at) => position !== at + 1) ? positions : undefined;
}

/**
 * The group that starts at `controls[at]`, or undefined: that control and the ones right
 * after it whose name (else id) has the same stem and the numbers 1, 2, 3... in order, 2
 * to 4 of them, all inputs or all selects, each a member (`characterCandidate`) a person
 * could fill, with the positions of `positionsOf` (`fromStart` as there). A run of such
 * names longer than four, or one with another control, is no group.
 */
function groupAt(
  controls: readonly CharacterControl[],
  at: number,
  fromStart = false,
): CharacterGroup | undefined {
  const first = controls[at];
  const name = first && numbered(first);
  if (!name || name.number !== "1") return undefined;
  const members = [first];
  for (let next = at + 1; next < controls.length; next += 1) {
    const other = numbered(controls[next]!);
    if (other?.stem !== name.stem || other.number !== String(members.length + 1)) break;
    members.push(controls[next]!);
  }
  if (
    members.length < CHARACTER_MEMBERS.min ||
    members.length > CHARACTER_MEMBERS.max ||
    !members.every(
      (member) =>
        member instanceof HTMLSelectElement === first instanceof HTMLSelectElement &&
        characterCandidate(member) &&
        usable(member),
    )
  )
    return undefined;
  const positions = positionsOf(members, fromStart);
  return positions && { members, positions };
}

/** Every group of `form` or of no form (`null`), in page order; `fromStart` as in `groupAt`. */
function groupsOf(
  form: HTMLFormElement | null,
  document: Document,
  fromStart = false,
): CharacterGroup[] {
  const controls = sequence(form, document);
  const groups: CharacterGroup[] = [];
  for (let at = 0; at < controls.length; at += 1) {
    const group = groupAt(controls, at, fromStart);
    if (!group) continue;
    groups.push(group);
    at += group.members.length - 1;
  }
  return groups;
}

/**
 * Every chosen characters group the page shows (`groupAt`), by form, in page order. With
 * `fromStart`, a group whose positions are 1, 2, 3... counts too, as for the page's
 * description, which names no position of any group: a page that draws its positions
 * anew may ask for the first ones on some visit (ADR 0091).
 */
export function characterGroups(document: Document, fromStart = false): CharacterGroup[] {
  const forms = new Set(
    queryAll(document, "input, select")
      .filter(characterCandidate)
      .map((control) => formOf(control)),
  );
  return [...forms].flatMap((form) => groupsOf(form, document, fromStart));
}

/**
 * The group whose first member is `first`, found from it by the same rule as
 * `characterGroups`, with the positions the page names now, as a login finds the other
 * inputs of a recipe field that names only the first one. The recipe already says the
 * field takes chosen characters, so positions 1, 2, 3... are a group here too
 * (`positionsOf`).
 */
export function characterGroupFrom(first: Element): CharacterGroup | undefined {
  if (!characterCandidate(first)) return undefined;
  const controls = sequence(formOf(first), first.ownerDocument);
  const at = controls.indexOf(first);
  return at < 0 ? undefined : groupAt(controls, at, true);
}

/**
 * Whether `element` is a member of a chosen characters group, which is never a code input
 * (ADR 0091), as an identifier's split part is not (ADR 0089).
 */
export function characterMember(element: Element): boolean {
  if (!characterCandidate(element)) return false;
  return groupsOf(formOf(element), element.ownerDocument).some((group) =>
    group.members.includes(element),
  );
}
