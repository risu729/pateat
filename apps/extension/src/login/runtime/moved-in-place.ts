import type { LoginHandler, LoginStep } from "@pateat/contracts";
import type { TargetCheck } from "../wire/primitives";
import { observe } from "./reconcile";
import { nextCodeSign, readSignInState } from "./sign-in";
import type { Runtime } from "./state";
import type { Execution } from "./types";

/** An input that no longer holds what the login typed: gone, not shown, or shown and empty. */
const emptied: ReadonlySet<TargetCheck> = new Set([
  "ok",
  "missing",
  "hidden-attr",
  "not-rendered",
  // Empty too, on a page that says it sent a code: the next one, by another way.
  "code-sent",
]);
/** An input that is gone or no longer shown. */
const left: ReadonlySet<TargetCheck> = new Set(["missing", "hidden-attr", "not-rendered"]);
/** Handlers that type nothing and whose press leads to a page that asks for a code. */
const leadsToCode: ReadonlySet<LoginHandler["kind"]> = new Set([
  "authenticator",
  "email-code",
  "code-destination",
]);

/** Remembers that the page at `path` refused a code, also once it no longer says so. */
export function rememberRefusal(run: Execution, path: string): void {
  (run.codeRefusedAt ??= new Set()).add(path);
}

/**
 * Whether the page took the press of this login's handler `index` and shows the next one in the
 * same document, though a button found as the handler's own still shows, as "Continue" does on
 * each page of a sign-in (ADR 0027 amendments of 2026-12-27, #1670). `steps` are the handler's as
 * this login runs them.
 *
 * At another path, none of the inputs they fill holds a value, and the page says of none that a
 * code was refused, nor said so at that path before (`codeRefusedAt`), as a message that closes by itself.
 * A page that only changed its address while it checks what was typed keeps the value, or
 * disables the input, and stays the handler's. After a press that typed nothing, the page must
 * ask for a code, as its press leads to; the page of a passkey's button, whose request the
 * person may still answer, stays held wherever it goes. So does one whose press was left to the
 * person under a CAPTCHA.
 *
 * At the handler's own path, the page after a press that typed something shows none of those
 * inputs any more but another one for a code, still empty, and refused none.
 * Words that may say so beside an emptied input of the handler keep the page held from then on.
 */
export async function movedInPlace(
  rt: Runtime,
  run: Execution,
  index: number,
  steps: readonly LoginStep[],
): Promise<boolean> {
  const handler = run.recipe.handlers?.[index];
  if (!handler || run.heldForCaptcha === true) return false;
  const inputs = steps.flatMap((step) =>
    step.kind === "fill" ? step.fields.map((field) => field.target) : [],
  );
  if (inputs.length > 24) return false;
  if (inputs.length === 0) {
    // Its own page takes the code too, so an input for one says nothing there.
    if (!leadsToCode.has(handler.kind) || (handler.kind === "code-destination" && handler.field))
      return false;
    const page = await readSignInState(rt, run);
    return page !== undefined && page.path !== handler.path && page.signs.s3;
  }
  const observed = await observe(
    rt,
    run,
    inputs,
    inputs.map(() => "next-code" as const),
    { explain: true },
  );
  if (!observed?.checks) return false;
  if (observed.path === handler.path) {
    // Such words may stand on the handler's page from the start, so they only keep it held.
    if (observed.checks.includes("code-refused")) run.heldRefused = index;
    if (run.heldRefused === index) return false;
    // A `detail` handler whose inputs the page only hides counts as shown again there.
    if (
      !observed.checks.every((check) =>
        handler.kind === "detail" ? check === "missing" : left.has(check),
      )
    )
      return false;
    const next = await nextCodeSign(rt, run);
    if (next === "refused") rememberRefusal(run, observed.path);
    if (next !== "empty" || run.codeRefusedAt?.has(observed.path)) return false;
    run.nextInPlace = observed.path;
    return true;
  }
  if (observed.checks.includes("code-refused")) rememberRefusal(run, observed.path);
  if (
    run.codeRefusedAt?.has(observed.path) ||
    !observed.checks.every((check) => emptied.has(check))
  )
    return false;
  run.nextInPlace = observed.path;
  return true;
}
