import type { LoginStep } from "@pateat/contracts";
import * as v from "valibot";
import {
  characterGroupFrom,
  type CharacterControl,
  type CharacterGroup,
} from "../page/chosen-characters";
import { typeOrPress, type KeypadStop, type KeypadUse } from "../page/keypad-typing";
import { inputValueMismatch } from "../page/fill-checks";
import { nextFrame } from "../page/frames";
import { choosableOptions } from "../page/options";
import { chooseOption } from "../page/select-option";
import { sendMessage } from "../messaging/protocol";
import { formOf } from "../page/shadow";
import { choosable, writable } from "../page/target-state";
import { acceptsSecret } from "./inputs";
import { characterSecret, charactersAnswerSchema, type LoginSecretKind } from "./wire";

type FillField = Extract<LoginStep, { kind: "fill" }>["fields"][number];
/** A chosen characters field's group, by its first input, with the field's slot. */
type FieldGroup = CharacterGroup & { slot: string };

/**
 * How a secret's chosen characters are filled (ADR 0091): the content script finds the
 * group from the recipe field's first input by the page rule (`characterGroupFrom`) and
 * reads the positions the page names now; it sends the background those positions alone,
 * and gets back only the characters at them, never the whole value. Each character goes
 * into its input as a person types it (`typeOrPress`), or into its select as the option that
 * says it. Nothing about the positions, the value or the characters is logged or kept.
 */

/** Whether a member can be filled: a writable input, or a select a person can choose in. */
export const characterTakes = (element: Element | undefined) =>
  writable(element) || choosable(element);

/**
 * Whether `secret` may go into `input` as `field`'s value: a chosen characters field's
 * only as a password or Hidden value (`characterSecret`), any other's as `acceptsSecret`
 * says. The first box a `code-boxes` locator names takes a code, though alone it may say
 * nothing of one, as a number input without a length: the fill puts one digit in it.
 */
export const fieldAccepts = (
  field: FillField,
  input: CharacterControl,
  secret: LoginSecretKind | undefined,
) =>
  field.characters
    ? characterSecret(secret)
    : acceptsSecret(input, secret) || (secret === "otp" && field.target.by === "code-boxes");

/**
 * Each chosen characters field's group with its positions and slot, by its first input, in
 * field order, or undefined when one is not found as many inputs as its recipe field
 * names, so nothing is filled (`characters-mismatch`).
 */
export function characterFields(
  fields: readonly FillField[],
  inputs: readonly (Element | undefined)[],
): Map<Element, FieldGroup> | undefined {
  const found = new Map<Element, FieldGroup>();
  for (const [index, { characters, slot }] of fields.entries()) {
    if (characters === undefined) continue;
    const first = inputs[index];
    const group = first && characterGroupFrom(first);
    if (!first || group?.members.length !== characters) return undefined;
    found.set(first, { ...group, slot });
  }
  return found;
}

/** Whether the page rule still finds the same members at the same positions. */
export function sameGroup(group: CharacterGroup): boolean {
  const now = group.members[0] && characterGroupFrom(group.members[0]);
  return (
    now?.members.length === group.members.length &&
    now.members.every((member, at) => member === group.members[at]) &&
    now.positions.every((position, at) => position === group.positions[at])
  );
}

/**
 * The option of `select` a person chooses for `character`: the one whose value is it and
 * whose text is it too or empty. An option whose text says another character, as a select
 * whose values are indexes (`value="3"` for `D`), is never chosen for its value.
 */
function characterOption(select: HTMLSelectElement, character: string) {
  const options = choosableOptions(select).filter(
    (option) => option.value === character && [character, ""].includes(option.text.trim()),
  );
  return options.length === 1 ? options[0] : undefined;
}

/** Whether each of `characters` fits its member: one character, or one option that says it. */
export function charactersFit(group: CharacterGroup, characters: readonly string[]): boolean {
  return (
    characters.length === group.members.length &&
    group.members.every((member, at) =>
      member instanceof HTMLSelectElement
        ? characterOption(member, characters[at]!) !== undefined
        : inputValueMismatch(member, characters[at]!) === undefined,
    )
  );
}

/**
 * Asks the background for the characters at each field's positions, one request per
 * field in field order, and answers them by first input. Nothing is filled on a failure:
 * `characters-refused` when the background gave none for a field, as for a position past
 * the value's end, and no detail when one does not fit its input or select
 * (`charactersFit`), each a `value-mismatch`. Every answer is added to `given`, which the
 * caller clears however its step ends.
 */
export async function askCharacters(
  groups: ReadonlyMap<Element, FieldGroup>,
  given: string[][],
  token: string,
  operation: { attemptId: string; operationId: string },
): Promise<Map<Element, string[]> | { detail: "characters-refused" | undefined }> {
  const answered = new Map<Element, string[]>();
  for (const [first, group] of groups) {
    const answer = v.safeParse(
      charactersAnswerSchema,
      // eslint-disable-next-line no-await-in-loop
      await sendMessage("login", {
        version: 1,
        type: "login.characters",
        token,
        attemptId: operation.attemptId,
        operationId: operation.operationId,
        slot: group.slot,
        positions: group.positions,
      }),
    );
    if (!answer.success || !answer.output.ok) return { detail: "characters-refused" };
    given.push(answer.output.characters);
    if (!charactersFit(group, answer.output.characters)) return { detail: undefined };
    answered.set(first, answer.output.characters);
  }
  return answered;
}

/**
 * Types each character into its member in turn, a frame apart for the page's handlers,
 * as `typeSplit` types an identifier's parts (ADR 0089); a select gets the option that
 * says its character, and is added to `chosen`, which the next click checks it still
 * shows. `between` runs after every wait, and every member is checked to still be the
 * group's at the same positions (`sameGroup`), fillable and in the first one's form before
 * it is filled. A stop leaves the characters typed so far. `beforeInput` runs before the
 * last member's last `input` event.
 */
export async function typeCharacters<Cause extends string>(
  group: CharacterGroup,
  characters: readonly string[],
  setter: (this: HTMLInputElement, value: string) => void,
  options: {
    beforeInput?: (() => void) | undefined;
    between: () => Cause | undefined;
    /** For a page that takes its characters only from its software keyboard (ADR 0067). */
    keys?: KeypadUse<Cause | "field-changed"> | undefined;
  },
  chosen: [HTMLSelectElement, HTMLOptionElement][],
): Promise<Cause | "field-changed" | KeypadStop | undefined> {
  if (!charactersFit(group, characters)) return "refused";
  const form = formOf(group.members[0]!);
  const current = (member: CharacterControl) =>
    characterTakes(member) && formOf(member) === form && sameGroup(group);
  for (const [at, member] of group.members.entries()) {
    const last = at === group.members.length - 1;
    if (at > 0) {
      // eslint-disable-next-line no-await-in-loop
      await nextFrame();
      const stopped = options.between();
      if (stopped) return stopped;
    }
    if (!current(member)) return "field-changed";
    const character = characters[at]!;
    if (member instanceof HTMLSelectElement) {
      if (last) options.beforeInput?.();
      const option = characterOption(member, character);
      if (!option || !chooseOption(member, option)) return "refused";
      chosen.push([member, option]);
      continue;
    }
    // eslint-disable-next-line no-await-in-loop
    const stopped = await typeOrPress(member, character, setter, {
      beforeInput: last ? options.beforeInput : undefined,
      between: () => options.between() ?? (current(member) ? undefined : "field-changed"),
      keys: options.keys,
    });
    if (stopped) return stopped;
  }
  return undefined;
}
