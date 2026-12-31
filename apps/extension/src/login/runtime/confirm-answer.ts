// The vault field of a verification page's slot that nothing names on this device: the one that
// answers the question the page asks (ADR 0027 amendment of 2026-12-31).
import {
  customFieldReference,
  type LoginBindingTemplate,
  type LoginRecipe,
  type LoginStep,
} from "@pateat/contracts";
import type { confirmAccount } from "./confirm-scope";
import type { ConfirmStop, ConfirmWork } from "./confirm-state";
import { answerFields, answerFor } from "./detail-once";
import { detailOwner } from "./detail-source";
import type { Runtime } from "./state";

type Found = NonNullable<Awaited<ReturnType<typeof confirmAccount>>>;

const builtIn = new Set(["username", "password", "totp"]);

/** The one custom slot of a step, or none: every slot of a page is named by one source. */
const customSlot = (step: Extract<LoginStep, { kind: "fill" }>) => {
  const custom = step.fields.filter(({ slot }) => !builtIn.has(slot));
  return custom.length === 1 ? custom[0] : undefined;
};

/** Whether a saved binding of the recipe or this device's slot map names a field for `slot`. */
async function named(rt: Runtime, recipe: LoginRecipe, found: Found, slot: string) {
  const names = (template: LoginBindingTemplate | undefined) =>
    template?.some((entry) => entry.slot === slot) === true;
  return (
    found.snapshot.snapshot.settings.bindings.some(
      (entry) =>
        entry.recipeId === recipe.id && entry.origin === recipe.origin && names(entry.slots),
    ) || names(await rt.generation?.slotFields(recipe.id).catch(() => undefined))
  );
}

/**
 * Finds the login item's field that answers the secret question the page asks at the step's one
 * custom slot, as a login does (`answerFor`, ADR 0061), and keeps it in `work` for the plans of
 * this fill. The label of the input, as 「秘密のこたえ」, is the slot's name and often the same on
 * every page of the kind, while the field is named after the question. `found`, or why the fill
 * stops: `plan` when no field or more than one answers it.
 *
 * `unready` waits until the page shows the step's input and says why it does not, and is asked
 * only where the item has a field that could answer. The page compares the names; its text
 * stays there.
 */
export async function findAnswer(
  rt: Runtime,
  work: ConfirmWork,
  recipe: LoginRecipe,
  step: Extract<LoginStep, { kind: "fill" }>,
  found: Found,
  unready: () => Promise<ConfirmStop | undefined>,
): Promise<"found" | ConfirmStop> {
  const field = customSlot(step);
  if (!field || (await named(rt, recipe, found, field.slot))) return "plan";
  const owner = detailOwner(rt, work.account, found.catalog);
  if (!owner) return "plan";
  const { settings } = found.snapshot.snapshot;
  const answers = answerFields(rt, { settings, catalog: found.catalog }, owner);
  // A field linked without a question is taken by its name as the whole question, as any
  // other: a part of the page's text, as a label, is no question of a verification page
  // (`hiddenQuestion`).
  const linked = answers.linked.filter(({ ask }) => "question" in ask);
  if (!linked.length && !answers.named.length) return "plan";
  const waits = await unready();
  if (waits) return waits;
  const answer = await answerFor(rt, work.live, work.live.path, field.target, {
    linked,
    named: answers.named,
  });
  // Only the login item's own fields answer a question; the plan reads no other item.
  const reference =
    answer?.source.itemId === work.account.itemId
      ? customFieldReference(found.item.fields, answer.source.fieldId)
      : undefined;
  if (!answer || !reference) return "plan";
  work.answer = { slot: field.slot, field: reference, ask: answer.ask };
  return "found";
}

/** What the page must still ask as the value `findAnswer` found for `slot` is typed. */
export const answerAsk = (work: ConfirmWork, slot: string) =>
  work.answer?.slot === slot ? work.answer.ask : undefined;
