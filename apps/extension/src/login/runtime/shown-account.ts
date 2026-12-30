import { attemptPlan, type LoginOperation } from "@pateat/contracts";
import { emailUsername } from "../../page/account-list";
import { loginFillsUsername, loginUsernameFieldId, RemoteReadError } from "../vault";
import { readField } from "./field-read";
import { timed } from "./spans";
import type { Authorized, Execution } from "./types";
import type { Runtime } from "./state";

type Step = Pick<LoginOperation, "step" | "stepIndex">;

/**
 * Whether the step is the press that has the site send a code to an address or a phone the page
 * shows (ADR 0092 amendment of 2026-12-30).
 */
export function pressSends(run: Execution, { step, stepIndex }: Step): boolean {
  const own = attemptPlan(run.recipe, run.metadata)?.[stepIndex]?.handler;
  const handler = own === undefined ? undefined : run.recipe.handlers?.[own];
  return (
    step.kind === "click" &&
    (handler?.kind === "email-code" || (handler?.kind === "code-destination" && !handler.field))
  );
}

/**
 * What such a press is held to: the item's username, where the page compares it and it is an
 * email address, and a mail where the login chose one.
 */
export const sendsTo = ({ metadata }: Execution, username: string | undefined) => ({
  ...(username !== undefined && emailUsername(username) ? { username } : {}),
  ...(metadata.codeBy ? { channel: metadata.codeBy } : {}),
});

/**
 * Whether the step's press is compared with the item's username: that of a login that started
 * at a `passkey` handler, or one that has a code sent ({@link pressSends}) on a page that
 * compares the address it shows.
 */
export const pressCompared = (run: Execution, operation: Step) =>
  (operation.step.kind === "click" &&
    run.metadata.startHandler !== undefined &&
    operation.stepIndex === run.metadata.startStep) ||
  (run.comparesDestination === true && pressSends(run, operation));

/**
 * The item's username to compare with the account the page shows before a step, or
 * undefined when the step is not compared or the username cannot be read (the page is then
 * not compared). A step that fills a secret but not the username, such as a password page
 * for a remembered account, must not show another account (owner decision, 2026-10-11);
 * nor must the page of the press a login that started at a `passkey` handler makes there
 * (ADR 0049 amendment of 2026-12-19), or the address the press has a code sent to. Throws
 * `RemoteReadError` when a remote source did not give it, as such a source fails more often:
 * the step must not go on uncompared.
 */
export async function shownAccountUsername(
  rt: Runtime,
  run: Execution,
  operation: Step,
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
