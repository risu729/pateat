import * as v from "valibot";
import {
  parseAttemptMetadata,
  type LoginAttemptMetadata,
  type LoginDocument,
} from "@pateat/contracts";
import { codeAskedSchema } from "../wire";
import { current, save } from "./attempt";
import { terminal } from "./attempt-state";
import { recordFor } from "./hold";
import { identify } from "./messages";
import { watchPersonsTyping } from "./sent-code";
import { awaitPersonsChannel } from "./sent-code-register";
import { keepRecord, quietly } from "./session-store";
import type { Runtime } from "./state";
import type { Execution, Sender } from "./types";

/**
 * Works on a document's word that the person had its page send a code, or answers undefined for
 * another message. Their press may have loaded another document already.
 */
export function codeAskedMessage(
  rt: Runtime,
  message: unknown,
  sender: Sender,
): Promise<void> | undefined {
  if (!v.safeParse(codeAskedSchema, message).success) return undefined;
  return identify(rt, sender).then(async (document) => {
    if (document) await quietly(rt, () => personAskedCode(rt, document));
    return undefined;
  });
}

/**
 * The person pressed the button that has the page send its code (ADR 0092 amendment of
 * 2026-12-25), as while the page is judged for the first time: Pateat does not press it again,
 * and types the code they asked for. The login's record keeps that first, whether or not it
 * waits for a code, so neither the document their press loads nor a worker that starts again
 * has the login press the button. The page may be gone, or its document still being admitted,
 * when its message is read: the admission then takes it from the record (`admitStart`).
 */
export async function personAskedCode(rt: Runtime, document: LoginDocument): Promise<void> {
  if (document.frameId !== 0) return;
  // The message may be what started this worker.
  await rt.vars.loaded;
  const run = rt.attempts.get(document.tabId);
  if (run && current(rt, run) && run.metadata.document.origin === document.origin) {
    if (terminal(run.metadata)) return;
    const { codeBy } = run.metadata;
    run.metadata = askedByPerson(run.metadata);
    awaitPersonsCode(rt, run, codeBy !== undefined);
    await save(rt, run);
    return;
  }
  const record = recordFor(rt, document.tabId, document.origin);
  // That of a running SSO flow presses no such button, and only the flow stores it (ADR 0085).
  if (!record || record.ssoParent || terminal(record)) return;
  const asked = askedByPerson(record);
  if (run?.metadata === record) {
    run.metadata = asked;
    awaitPersonsCode(rt, run, record.codeBy !== undefined);
  }
  await keepRecord(rt, asked);
}

/** The record of a login whose code is one the person asked for, by whichever way they took. */
const askedByPerson = (metadata: LoginAttemptMetadata): LoginAttemptMetadata =>
  parseAttemptMetadata({ ...metadata, codeAsked: true, codeBy: undefined });

/**
 * Has the login's wait bring the code the person asked for, unless it is on that page itself.
 * One for the mail Pateat chose on an earlier page (`choseMail`) is no such page's.
 */
function awaitPersonsCode(rt: Runtime, run: Execution, choseMail: boolean): void {
  const entered = run.metadata.handlers.some(({ index }) => {
    const kind = run.recipe.handlers?.[index]?.kind;
    return (kind === "code-destination" && !choseMail) || kind === "sent-code";
  });
  const wait = rt.sentCodes.get(run.metadata.id);
  if (entered || !wait || wait.ended || wait.stopped) return;
  void awaitPersonsChannel(rt, run, wait);
  watchPersonsTyping(rt, run);
}
