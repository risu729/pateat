import type { LoginOperation } from "@pateat/contracts";
import { loginFillsUsername, loginUsernameFieldId, RemoteReadError } from "../vault";
import { readField } from "./field-read";
import { timed } from "./spans";
import type { Authorized, Execution } from "./types";
import type { Runtime } from "./state";

/** Whether the step is the press of a login that started at a `passkey` handler. */
export const pressCompared = (
  run: Execution,
  { step, stepIndex }: Pick<LoginOperation, "step" | "stepIndex">,
) =>
  step.kind === "click" &&
  run.metadata.startHandler !== undefined &&
  stepIndex === run.metadata.startStep;

/**
 * The item's username to compare with the account the page shows before a step, or
 * undefined when the step is not compared or the username cannot be read (the page is then
 * not compared). A step that fills a secret but not the username, such as a password page
 * for a remembered account, must not show another account (owner decision, 2026-10-11);
 * nor must the page of the press a login that started at a `passkey` handler makes there
 * (ADR 0049 amendment of 2026-12-19). Throws `RemoteReadError` when a remote source did
 * not give it, as such a source fails more often: the step must not go on uncompared.
 */
export async function shownAccountUsername(
  rt: Runtime,
  run: Execution,
  operation: Pick<LoginOperation, "step" | "stepIndex">,
  authorized: Pick<Authorized, "connection" | "binding">,
  values: readonly { secret?: string | undefined }[],
): Promise<string | undefined> {
  const { connection } = authorized;
  const { itemId } = run.metadata.account;
  const { step } = operation;
  const compared =
    step.kind === "fill"
      ? values.some((entry) => entry.secret) &&
        !step.fields.some((field) =>
          authorized.binding.slots.some(
            (entry) =>
              entry.slot === field.slot && loginFillsUsername(connection, itemId, entry.fieldId),
          ),
        )
      : pressCompared(run, operation);
  const fieldId = compared ? loginUsernameFieldId(connection, itemId) : undefined;
  if (!fieldId) return undefined;
  try {
    return await timed(rt, run, "vaultMs", () =>
      readField(rt, run, { account: run.metadata.account, connection, fieldId }),
    );
  } catch (error) {
    if (error instanceof RemoteReadError) throw error;
    return undefined;
  }
}
