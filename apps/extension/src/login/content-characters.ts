import type { LoginStep } from "@pateat/contracts";
import * as v from "valibot";
import {
  characterGroupFrom,
  type CharacterControl,
  type CharacterGroup,
} from "../page/chosen-characters";
import { typeValue } from "../page/enter-value";
import { inputValueMismatch } from "../page/fill-checks";
import { nextFrame } from "../page/frames";
import { choosableOptions } from "../page/options";
import { chooseOption } from "../page/select-option";
import { sendMessage } from "../messaging/protocol";
import { formOf } from "../page/shadow";
import { choosable, writable } from "../page/target-state";
import { charactersAnswerSchema } from "./wire";

export { characterSecret } from "./wire";

type FillField = Extract<LoginStep, { kind: "fill" }>["fields"][number];

/**
 * How a secret's chosen characters are filled (ADR 0091): the content script finds the
 * group from the recipe field's first input by the page rule (`characterGroupFrom`) and
 * reads the positions the page names now; it sends the background those positions alone,
 * and gets back only the characters at them, never the whole value. Each character goes
 * into its input as a person types it (`typeValue`), or into its select as the option that
 * says it. Nothing about the positions, the value or the characters is logged or kept.
 */

/** Whether a member can be filled: a writable input, or a select a person can choose in. */
export const characterTakes = (element: Element | undefined) =>
  writable(element) || choosable(element);

/**
 * Each chosen characters field's group with its positions, by its first input, or
 * undefined when one is not found as many inputs as its recipe field names, so nothing is
 * filled (`characters-mismatch`).
 */
export function characterFields(
  fields: readonly FillField[],
  inputs: readonly (Element | undefined)[],
): Map<Element, CharacterGroup> | undefined {
  const found = new Map<Element, CharacterGroup>();
  for (const [index, { characters }] of fields.entries()) {
    if (characters === undefined) continue;
    const first = inputs[index];
    const group = first && characterGroupFrom(first);
    if (!first || group?.members.length !== characters) return undefined;
    found.set(first, group);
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
 * field, and answers them by first input; `refused` when the background gave none for a
 * field, as for a position past the value's end (`characters-refused`), and `unfit` when
 * one does not fit its input or select (`charactersFit`). Every answer is added to
 * `given`, which the caller clears however its step ends.
 */
export async function askCharacters(
  fields: readonly FillField[],
  inputs: readonly (Element | undefined)[],
  groups: ReadonlyMap<Element, CharacterGroup>,
  given: string[][],
  operation: { token: string; attemptId: string; operationId: string },
): Promise<Map<Element, string[]> | "refused" | "unfit"> {
  const answered = new Map<Element, string[]>();
  for (const [index, field] of fields.entries()) {
    const group = inputs[index] && groups.get(inputs[index]);
    if (!group) continue;
    const answer = v.safeParse(
      charactersAnswerSchema,
      // eslint-disable-next-line no-await-in-loop
      await sendMessage("login", {
        version: 1,
        type: "login.characters",
        ...operation,
        slot: field.slot,
        positions: group.positions,
      }),
    );
    if (!answer.success || !answer.output.ok) return "refused";
    given.push(answer.output.characters);
    if (!charactersFit(group, answer.output.characters)) return "unfit";
    answered.set(group.members[0]!, answer.output.characters);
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
  },
  chosen: [HTMLSelectElement, HTMLOptionElement][],
): Promise<Cause | "field-changed" | "refused" | undefined> {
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
    const stopped = await typeValue(member, character, setter, {
      beforeInput: last ? options.beforeInput : undefined,
      between: () => options.between() ?? (current(member) ? undefined : "field-changed"),
    });
    if (stopped) return stopped;
  }
  return undefined;
}
