import type { LoginOperation } from "@pateat/contracts";
import { authorizeConfirmation } from "./confirm-fill";
import { RELOGIN_WINDOW_MS } from "./constants";
import { noteCredentialSent } from "./credential-sent";
import { withholdSpans } from "./spans";
import type { Runtime } from "./state";
import type { Execution, Sender } from "./types";

/**
 * Whether the fill `operation` of `tabId` may press the keys its page draws (ADR 0067
 * amendment of 2026-12-31), noting that it did. A page may send the value at its last key and
 * show the same fields again when it was wrong. A login has its own guard against that
 * (ADR 0062); a `passive` fill, which Pateat repeats for each document, has none, so its keys
 * are pressed once in 10 minutes for the same fields of the same page in the tab, whoever
 * pressed them last. The popup's **Fill**, and the account chosen there, are one press each of
 * the person's and no such fill.
 */
export function mayPressKeys(
  rt: Runtime,
  tabId: number,
  { document, step, operationId }: Pick<LoginOperation, "document" | "step" | "operationId">,
  passive: boolean,
): boolean {
  if (step.kind !== "fill") return false;
  const now = Date.now();
  for (const [key, { at }] of rt.pressedFields)
    if (now - at < 0 || now - at >= RELOGIN_WINDOW_MS) rt.pressedFields.delete(key);
  const slots = step.fields.map(({ slot }) => slot);
  const key = JSON.stringify([tabId, document.origin, step.path, ...slots]);
  const last = rt.pressedFields.get(key);
  if (passive && last && last.operationId !== operationId) return false;
  rt.pressedFields.set(key, { operationId, at: now });
  return true;
}

/**
 * Whether a fill after the login may press them, or undefined when the request is of no such
 * fill. A code sent to the person is typed once by its own rules (ADR 0092).
 */
export async function confirmationPress(
  rt: Runtime,
  request: { token: string; attemptId: string; operationId: string },
  sender: Sender,
): Promise<boolean | undefined> {
  const allowed = await authorizeConfirmation(rt, request, sender);
  const tabId = sender.tab?.id;
  if (!allowed || tabId === undefined) return allowed;
  const work = rt.confirmFill.work.get(tabId);
  const fill = work?.operation;
  return fill?.operationId !== request.operationId || mayPressKeys(rt, tabId, fill, !work?.pick);
}

/** Notes that a login's fill is about to press its first key. */
export function noteKeypadPress(rt: Runtime, run: Execution, operation: LoginOperation): void {
  // How long the presses take would tell the value's length (ADR 0067).
  withholdSpans(rt, run.metadata.id);
  const { operationId, stepIndex } = operation;
  rt.keypadPresses.set(run.metadata.id, { operationId, stepIndex });
  noteCredentialSent(rt, run, operation, { stepIndex });
}
