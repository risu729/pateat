import { change, current } from "./attempt";
import { observe } from "./reconcile";
import { repairLog } from "./repair-run";
import { personPressed } from "./sign-in";
import type { Runtime } from "./state";
import type { Execution } from "./types";

/**
 * Notes that the login begins to wait for its step's elements in its document. The first
 * wait's start is kept for the step's later tries, so that a step the person made during an
 * earlier try still counts (ADR 0041 amendment of 2026-12-25).
 */
export function noteStepWait(rt: Runtime, run: Execution): void {
  const { documentId } = run.live.document;
  const { stepIndex } = run.metadata;
  const seen = run.stepWait;
  // Read on every try, as the tab's step may be forgotten or replaced by a later one.
  if (seen?.documentId === documentId && seen.stepIndex === stepIndex) personPressed(rt, run, seen);
  else run.stepWait = { documentId, stepIndex, since: Date.now(), pressed: false };
}

/**
 * Whether the login may go on at its step with `layout` (its own by default) on a page that
 * was claimed for repair there (ADR 0041 amendment of 2026-12-25). The service's answer
 * takes up to 90 seconds, in which the person may have gone on themselves. Whatever the
 * layout, a step of their own since the step's first wait holds it, as a page still being
 * sent would be sent again. A layout the login did not know before, as the one the repair
 * added, also needs the page as the login left it: on its path, with each input the login
 * filled shown and not edited since (`filled`, which reads no value), as a page swapped in
 * place may show a button of the same name. A page once found changed stays so; one that
 * could not be read is read again on the next try. Asks the page nothing unless a repair
 * was claimed at the step and the layout is new.
 */
export async function leftAsFilled(
  rt: Runtime,
  run: Execution,
  layout = run.recipe.layout,
): Promise<boolean> {
  const { live, stepWait: seen } = run;
  const asked = seen?.repair;
  if (
    !asked ||
    seen.documentId !== live.document.documentId ||
    seen.stepIndex !== run.metadata.stepIndex
  )
    return true;
  const changed = (reason: "person-step" | "fields-changed") => {
    if (seen.changed !== reason) repairLog(rt, live, run.recipe)("skipped", reason);
    seen.changed = reason;
    return false;
  };
  if (personPressed(rt, run, seen)) return changed("person-step");
  if (layout !== undefined && asked.known.includes(layout)) return true;
  if (seen.changed) return false;
  const observed = await observe(
    rt,
    run,
    asked.filled,
    asked.filled.map(() => "filled"),
  );
  // The observation's own policy check may have ended the login.
  if (!current(rt, run) || run.metadata.state !== "ready") return false;
  if (personPressed(rt, run, seen)) return changed("person-step");
  if (!observed) return false;
  return (
    (observed.path === live.path && observed.targets.every((state) => state === "unique")) ||
    changed("fields-changed")
  );
}

/**
 * Whether the login must not act on its page now (`leftAsFilled`): the try then ends as one
 * whose page changed, unless the login ended meanwhile.
 */
export async function heldAfterRepair(rt: Runtime, run: Execution): Promise<boolean> {
  if (await leftAsFilled(rt, run)) return false;
  if (current(rt, run) && run.metadata.state === "ready")
    await change(
      rt,
      run,
      { type: "FAILED", reason: "structural-mismatch" },
      undefined,
      "page-changed",
    );
  return true;
}
