import { writable } from "../page/target-state";
import { CODE_SETTLE_MS } from "../page/code-submission";
import { emptiedFill, fillBaseline, fillRejection } from "../page/fill-checks";
import { pause, fillSettleMs } from "./content-dom";
import type { NativeStep } from "./content-native-step";
import type { FillForm, FillShape } from "./content-fill-form";

type Baseline = ReturnType<typeof fillBaseline>;

/**
 * A code page that submits the code by itself must not get a click as well: the
 * button is clicked only when nothing showed a submission during the watch. Its
 * status regions may announce that submission, so only alerts and the field's own
 * marks reject the code (ADR 0027). Answers how the fill ended.
 */
export async function settleCode(
  { nativeCancelled, fail }: NativeStep,
  { inputs }: FillForm,
  { split }: FillShape,
  code: { submitted: () => boolean },
  baseline: Baseline,
) {
  const until = Date.now() + CODE_SETTLE_MS;
  while (!nativeCancelled() && Date.now() < until) {
    if (code.submitted()) return fail("submitted");
    // eslint-disable-next-line no-await-in-loop
    await pause(50);
  }
  if (nativeCancelled()) return fail("cancelled", "document-cancelled");
  if (code.submitted()) return fail("submitted");
  const rejection = fillRejection(split ?? inputs, baseline, { statuses: false });
  if (rejection)
    return fail(
      "fill-rejected",
      rejection.detail,
      rejection.fieldIndex === undefined ? undefined : split ? 0 : rejection.fieldIndex,
    );
  return { ok: true, mutation: "possible" };
}

/**
 * A preparing fill is followed by a click; the page's own validation must accept
 * the values first. An effectful fill has already submitted through its event.
 * Answers its failure, if any.
 */
export async function settleFill(
  { operation, answered, effects, nativeCancelled, fail }: NativeStep,
  { checked }: FillForm,
  baseline: Baseline,
) {
  await pause(fillSettleMs);
  if (nativeCancelled()) return fail("cancelled", "document-cancelled");
  // The page replaced the form, perhaps signing in by itself; the background
  // observes the page instead of clicking.
  if (checked.inputs.some((input) => !input.isConnected))
    return fail("structural-mismatch", "form-replaced");
  // A page that cleared a filled, still writable input changed its form. Repair
  // that structure before reading required/ARIA/feedback as a rejected value; a
  // page that set its form up as it loaded was sent nothing, so the step is retried.
  // One that was given chosen characters, with no key pressed that could have
  // submitted (ADR 0067), ends at once and is never filled again in this visit: a
  // retry would let it ask for other positions (ADR 0091).
  const emptied = emptiedFill(checked.inputs, baseline, writable);
  if (emptied === "loaded" && answered.length && !effects.keyPressed)
    return fail("cancelled", "form-changed");
  if (emptied === "loaded" && !effects.keyPressed && !operation.signInFill) effects.mutated = false;
  if (emptied) return fail("structural-mismatch", "form-changed");
  const rejection = fillRejection(checked.inputs, baseline);
  if (rejection)
    return fail("fill-rejected", rejection.detail, checked.fieldOf(rejection.fieldIndex));
  return undefined;
}
