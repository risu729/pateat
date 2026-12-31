import { characterGroups } from "../page/chosen-characters";
import { mentionsPosition } from "../page/ordinal";
import { composedOrder } from "../page/shadow";
import { groupLabel } from "./extract-labels";
import type { Chosen, Draft } from "./extract-types";

/** The locators a chosen character's input may have: an attribute, never its text. */
const attributeLocators = new Set(["id", "name", "test-id", "data-test"]);

/**
 * The selects of the page's chosen characters groups (ADR 0091), which a login page's
 * description shows as `select` candidates instead of controls it cannot act on.
 */
export function characterSelects(document: Document): Set<Element> {
  return new Set(
    characterGroups(document).flatMap(({ members }) =>
      members.filter((member) => member instanceof HTMLSelectElement),
    ),
  );
}

/** A draft without a text that names a position, which changes on every visit. */
function withoutPositions(draft: Draft): Draft {
  const { label, placeholder, description, ...rest } = draft;
  const keep = (text: string | undefined) =>
    text !== undefined && !mentionsPosition(text) ? text : undefined;
  return {
    ...rest,
    ...(keep(label) === undefined ? {} : { label }),
    ...(keep(placeholder) === undefined ? {} : { placeholder }),
    ...(keep(description) === undefined ? {} : { description }),
  };
}

/**
 * A login page's chosen elements with each input of a secret's chosen characters
 * (`characterGroups`, ADR 0091) marked as such: its group, numbered `k1`, `k2`... in page
 * order, its place in it from 1 and how many inputs it has, never the position the page
 * names next to it. A group counts only when every member is a chosen password or tel
 * input or select located by an attribute. No member keeps a text that names a position
 * (`mentionsPosition`), and the first one takes the text that labels the group by layout
 * (`groupLabel`) as its label, as the sentence "Please enter the indicated characters from
 * your Security Code" tells which secret it asks for while each input's own label, as
 * "PIN Seeds", does not. `unmarked` holds the selects of a group that does not count,
 * which the description cannot show. The inputs of a group that is not marked, as one
 * asking for positions 1, 2, 3... or one not every member of which counts, stay ordinary
 * candidates without a text that names a position either.
 */
export function withCharacterMembers(
  document: Document,
  chosen: readonly Chosen[],
): { chosen: Chosen[]; unmarked: Set<Element> } {
  const drafts = new Map(chosen.map((entry) => [entry.draft.element, entry]));
  const unmarked = new Set<Element>();
  const groups = characterGroups(document)
    .map(({ members }) => members)
    .filter((members) => {
      const counts = members.every((member) => {
        const entry = drafts.get(member);
        return (
          entry !== undefined &&
          ["password", "tel", "select"].includes(entry.draft.role) &&
          attributeLocators.has(entry.target.by)
        );
      });
      if (!counts)
        for (const member of members) if (member instanceof HTMLSelectElement) unmarked.add(member);
      return counts;
    })
    .sort((left, right) => composedOrder(left[0]!, right[0]!));
  const marked = new Map<Element, Chosen>();
  for (const [index, members] of groups.entries()) {
    const sentence = groupLabel(members);
    const label = sentence !== undefined && !mentionsPosition(sentence) ? sentence : undefined;
    for (const [at, member] of members.entries()) {
      const entry = drafts.get(member)!;
      // As a split part's (`withSplitParts`), a member's keypad is found when it is filled.
      const { keypad: _keypad, ...draft } = withoutPositions(entry.draft);
      marked.set(member, {
        ...entry,
        draft: {
          ...draft,
          ...(at === 0 && label ? { label } : {}),
          characters: { group: `k${index + 1}`, member: at + 1, of: members.length },
        },
      });
    }
  }
  // Every group's inputs, those asking for positions 1, 2, 3... too (`characterGroups`).
  const members = new Set<Element>(
    characterGroups(document, true).flatMap((group) => group.members),
  );
  return {
    chosen: chosen
      .filter((entry) => !unmarked.has(entry.draft.element))
      .map(
        (entry) =>
          marked.get(entry.draft.element) ??
          (members.has(entry.draft.element)
            ? { ...entry, draft: withoutPositions(entry.draft) }
            : entry),
      ),
    unmarked,
  };
}
