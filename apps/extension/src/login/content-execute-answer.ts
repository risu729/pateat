import type { ExecuteCommand, Respond } from "./content-command";
import type { TargetState } from "./wire";

/**
 * Answers a native login operation once it ended (`executeNative`): its result with the
 * operation and document it is for, and the next step's elements measured before the
 * effect (`measured`) when it succeeded or left a click to the person under a CAPTCHA. A
 * thrown execution may already have mutated the page, so it never advertises a safe
 * retry. The command's values and the chosen characters given for it (`characters`, ADR
 * 0091) are cleared either way.
 */
export function answerExecution(
  run: Promise<{ ok: boolean; reason?: string }>,
  command: ExecuteCommand,
  respond: Respond,
  measured: () => {
    before?: TargetState[] | undefined;
    siblingsBefore?: TargetState[][] | undefined;
  },
  characters: readonly string[][] = [],
): void {
  void run
    .then(
      (result) => {
        const { before, siblingsBefore } = measured();
        const kept = result.ok || result.reason === "captcha";
        return respond({
          ...result,
          ...(before && kept ? { before } : {}),
          ...(siblingsBefore && kept ? { siblingsBefore } : {}),
          operationId: command.operation.operationId,
          documentId: command.operation.document.documentId,
        });
      },
      () =>
        respond({
          ok: false,
          reason: "cancelled",
          detail: "threw",
          mutation: "possible",
          operationId: command.operation.operationId,
          documentId: command.operation.document.documentId,
        }),
    )
    .finally(() => {
      for (const entry of command.values) entry.value = "";
      for (const given of characters) given.fill("");
      if (command.account) command.account.username = "";
      delete command.destination?.username;
      if (command.list) {
        command.list.username = "";
        command.list.others.fill("");
      }
    });
}
