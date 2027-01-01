import {
  attemptPlan,
  loginStepEffect,
  sameLoginDocument,
  type LoginAttemptMetadata,
  type LoginDocument,
  type LoginOperation,
} from "@pateat/contracts";
import type { Runtime } from "./state";
import { selfSubmitStep } from "./steps";
import type { Execution, KeypadPress, LiveDocument } from "./types";

/**
 * Whether the step, once delivered, may send the site a credential Pateat typed: a submit,
 * any later step with an effect once this login's password is in, or a fill its page may
 * submit by itself. Never a step that asks for a passkey, whose answer is recorded when it
 * is made, the `sent` route's press, which submits the address alone, or a login that only
 * fills, which the person submits, unless it is about to press a software keyboard's keys.
 */
function sendsCredential(
  run: Execution,
  operation: LoginOperation,
  press: Pick<KeypadPress, "stepIndex"> | undefined,
): boolean {
  const { recipe, metadata } = run;
  if ((metadata.fillOnly || metadata.signInFill) && !press) return false;
  const plan = attemptPlan(recipe, metadata);
  const handler = plan?.[operation.stepIndex]?.handler;
  if (handler === undefined && metadata.route !== "password") return false;
  if (handler !== undefined && recipe.handlers?.[handler]?.kind === "passkey") return false;
  const { step } = operation;
  if (step.kind === "click" || (step.kind === "fill" && step.effect !== "prepare"))
    return (
      loginStepEffect(step) === "submit" ||
      // From the plan, which a worker restart after the password's fill does not lose.
      (plan ?? [])
        .slice(0, operation.stepIndex + 1)
        .some(
          (entry) =>
            entry.step.kind === "fill" &&
            entry.step.fields.some((field) => field.slot === "password"),
        )
    );
  return selfSubmitStep(recipe, metadata, operation.stepIndex, press) === "fill";
}

/**
 * Tells `options.credentialSent` of a step that may sign the tab in, just before it goes to
 * the page: a site may start the browser's automatic passkey upgrade before it moves on, and
 * so before the login is known to be signed in (ADR 0007 amendment of 2026-12-25). Told of
 * the login's origin and, for a frame's login, the top page's, as `noteSignedIn` is. `press`:
 * the fill is about to press the page's software keyboard, which its recipe need not name.
 */
export function noteCredentialSent(
  rt: Runtime,
  run: Execution,
  operation: LoginOperation,
  press?: Pick<KeypadPress, "stepIndex">,
): void {
  const { credentialSent, signingIn, pageMoney, pageReach } = rt.options;
  if (!(credentialSent || signingIn || pageMoney || pageReach)) return;
  const sends = sendsCredential(run, operation, press);
  // The page is the login's own, so what it says of money names the site (ADR 0035).
  void pageMoney?.loginActed(run.live.document.tabId, run.metadata.id, sends);
  // What it leads to is reached by the login alone (ADR 0035 amendment of 2026-12-31).
  void pageReach?.loginActed(run.live.document.tabId, topPageOf(run.live));
  if (!sends) return;
  const { account, pageOrigin } = run.metadata;
  const origins = new Set([account.origin, pageOrigin ?? account.origin]);
  noteOrigins(rt, run.live.document.tabId, run.metadata.id, origins);
}

/**
 * The same once the watched login `metadata` sends the pictures or checkboxes that a mail named,
 * on `path` of the tab's top document (ADR 0092, third amendment of 2026-12-31): no step of its
 * recipe does.
 */
export function noteChoicesSent(
  rt: Runtime,
  { id, account, pageOrigin }: LoginAttemptMetadata,
  { tabId, documentId }: LoginDocument,
  path: string,
): void {
  void rt.options.pageMoney?.loginActed(tabId, id, true);
  void rt.options.pageReach?.loginActed(tabId, { documentId, path });
  noteOrigins(rt, tabId, id, new Set([account.origin, pageOrigin ?? account.origin]));
}

function noteOrigins(rt: Runtime, tabId: number, login: string, origins: Set<string>): void {
  noteSigningIn(rt, login, origins);
  for (const origin of origins)
    try {
      rt.options.credentialSent?.(tabId, origin);
    } catch {
      // Never changes the login.
    }
}

/** The document as the tab's page, unless it is a frame's. */
const topPageOf = ({ document: { frameId, documentId }, path }: LiveDocument) =>
  frameId === 0 ? { documentId, path } : undefined;

/** Tells `options.signingIn` that `login` at `origins` may be signing in now (ADR 0095). */
export function noteSigningIn(rt: Runtime, login: string, origins: Iterable<string>): void {
  try {
    rt.options.signingIn?.(login, [...origins]);
  } catch {
    // Never changes the login.
  }
}

/**
 * The person submitted a sign-in on `document`: with what a login of it filled for them to
 * submit, that login may be signing in now (ADR 0095).
 */
export function notePersonSubmitted(rt: Runtime, document: LoginDocument): void {
  const run = rt.attempts.get(document.tabId);
  if (!run || !(run.metadata.fillOnly || run.metadata.signInFill)) return;
  if (!sameLoginDocument(run.live.document, document)) return;
  const { id, account, pageOrigin } = run.metadata;
  void rt.options.pageMoney?.loginActed(document.tabId, id, true);
  void rt.options.pageReach?.loginActed(document.tabId, topPageOf(run.live));
  noteSigningIn(rt, id, new Set([account.origin, pageOrigin ?? account.origin]));
}
