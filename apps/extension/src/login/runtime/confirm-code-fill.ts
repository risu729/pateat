import * as v from "valibot";
import { browser } from "wxt/browser";
import {
  LOGIN_OPERATION_MS,
  onlyChoicesSince,
  sameLoginDocument,
  SENT_CODE_HANDLER_SLOT,
  type LoginOperation,
} from "@pateat/contracts";
import { newId } from "@pateat/contracts/ids";
import { senderDocumentOrigin } from "../../messaging/sender";
import { recipientFits, type CodeWaitResult } from "../../service/code-waits";
import { CONFIRM_CODE_ATTEMPT_PREFIX } from "../sign-in-fill-page";
import { loginUsernameFieldId } from "../vault";
import { executionResultSchema } from "../wire";
import { send } from "./attempt";
import { confirmCodeCurrent } from "./confirm-code-account";
import type { ConfirmCodeField, ConfirmSentCode } from "./confirm-code-wait";
import { readAfterLogin } from "./field-read";
import { accountDestinationRefusal } from "./step-destination";
import { frameKey } from "./steps";
import type { Runtime } from "./state";
import type { LiveDocument, Sender } from "./types";

/** The document that shows the wait's field, while it is still the tab's. */
function liveOf(rt: Runtime, wait: ConfirmSentCode): LiveDocument | undefined {
  const { field } = wait.confirm;
  const live = field && rt.documents.get(frameKey(field.document));
  return live && live.token === field.token && sameLoginDocument(live.document, field.document)
    ? live
    : undefined;
}

type Code = Exclude<CodeWaitResult, { status: unknown }>;
type Checked =
  | {
      ok: true;
      page: NonNullable<Awaited<ReturnType<typeof confirmCodeCurrent>>>;
      field: ConfirmCodeField;
      username: string | undefined;
    }
  | { ok: false; reason: "unwatched" | "recipient-unread" | "recipient-differs" };

/**
 * Whether the code may go into the wait's field now (ADR 0035 amendment of 2026-12-25): the
 * page, its account and the settings are read again, and the address the code was sent to is
 * compared with the item's username on the device. An item whose username cannot be read
 * takes none, as the code may have gone to another address; one that cannot be compared, as
 * an SMS's number, is the one-wait rule's.
 */
export async function checkConfirmCode(
  rt: Runtime,
  wait: ConfirmSentCode,
  recipient: Code["recipient"],
): Promise<Checked> {
  const { account, field } = wait.confirm;
  const live = liveOf(rt, wait);
  const page = live && (await confirmCodeCurrent(rt, live, account));
  if (!field || !page || page.live.path !== field.path) return { ok: false, reason: "unwatched" };
  const fieldId = loginUsernameFieldId(page.connection, account.account.itemId);
  const here = () => !wait.ended && wait.confirm.field === field && liveOf(rt, wait) === live;
  let unread = false;
  const username =
    fieldId === undefined
      ? undefined
      : await readAfterLogin(
          rt,
          { account: account.account, connection: page.connection, fieldId },
          wait.confirm.id,
          () => (here() ? page.live : undefined),
        ).catch(() => {
          unread = true;
          return undefined;
        });
  if (unread) return { ok: false, reason: "recipient-unread" };
  if (username && recipientFits(recipient, username) === "differs")
    return { ok: false, reason: "recipient-differs" };
  return here() ? { ok: true, page, field, username } : { ok: false, reason: "unwatched" };
}

/** Why a page after the login did not take the code; `money` when it waits for the person. */
export type ConfirmCodeRefusal =
  | "typed"
  | "not-sent"
  | "letters"
  | "unwatched"
  | "money"
  | "recipient-unread"
  | "recipient-differs";

const refusals: Partial<Record<string, ConfirmCodeRefusal>> = {
  "code-typed": "typed",
  "code-not-sent": "not-sent",
  "code-letters": "letters",
  "code-page": "money",
};

/**
 * Types the code into the wait's field and sends nothing: no click, no Enter, and no choice
 * about this browser. Undefined once it is in; a page that leaves as it goes in took it.
 */
export async function fillConfirmCode(
  rt: Runtime,
  wait: ConfirmSentCode,
  code: string,
  recipient: Code["recipient"],
  asked: "auto" | "person",
): Promise<ConfirmCodeRefusal | undefined> {
  const { confirm } = wait;
  const checked = await checkConfirmCode(rt, wait, recipient);
  if (!checked.ok) return checked.reason;
  const { field } = checked;
  // It went away since, which `fieldGone` heard.
  if (confirm.field !== field) return "unwatched";
  const operation: LoginOperation = {
    version: 1,
    attemptId: confirm.id,
    operationId: newId(),
    document: field.document,
    policyRevision: checked.page.snapshot.snapshot.revision,
    stepIndex: 0,
    step: {
      kind: "fill",
      effect: "prepare",
      path: field.path,
      fields: [{ slot: SENT_CODE_HANDLER_SLOT, target: field.target }],
    },
    expiresAt: Date.now() + LOGIN_OPERATION_MS,
  };
  const values = [{ slot: SENT_CODE_HANDLER_SLOT, value: code, secret: "otp" as const }];
  const account = checked.username ? { username: checked.username } : undefined;
  confirm.operation = operation;
  delete confirm.authorized;
  try {
    let left = false;
    const answer = await send(rt, checked.page.live, {
      type: "login.execute",
      operation,
      values,
      code: {},
      confirmCode: asked,
      ...(account ? { account } : {}),
    }).catch(() => {
      left = true;
      return undefined;
    });
    // A page that sends its form itself once the code is in may be gone before it answers.
    if (left) return confirm.authorized ? undefined : "unwatched";
    const parsed = v.safeParse(executionResultSchema, answer);
    if (
      !parsed.success ||
      parsed.output.operationId !== operation.operationId ||
      parsed.output.documentId !== field.document.documentId
    )
      return "unwatched";
    if (parsed.output.ok) return undefined;
    return refusals[parsed.output.detail ?? ""] ?? "unwatched";
  } finally {
    for (const value of values) value.value = "";
    if (account) account.username = "";
    if (confirm.operation === operation) delete confirm.operation;
  }
}

/**
 * Whether the document may type the code it was sent, or send its form to `destination`,
 * read anew; undefined for an operation that is no such code's.
 */
export async function authorizeConfirmCode(
  rt: Runtime,
  request: { token: string; attemptId: string; operationId: string },
  sender: Sender,
  destination?: URL,
): Promise<boolean | undefined> {
  if (!request.attemptId.startsWith(CONFIRM_CODE_ATTEMPT_PREFIX)) return undefined;
  const wait = rt.sentCodes.get(request.attemptId);
  const confirm = wait?.confirm;
  const operation = confirm?.operation;
  const origin = senderDocumentOrigin(sender);
  if (
    !confirm ||
    !operation ||
    sender.id !== browser.runtime.id ||
    origin === undefined ||
    sender.tab?.id === undefined ||
    sender.frameId === undefined ||
    !sender.documentId ||
    confirm.field?.token !== request.token ||
    operation.operationId !== request.operationId ||
    !sameLoginDocument(operation.document, {
      tabId: sender.tab.id,
      frameId: sender.frameId,
      documentId: sender.documentId,
      origin,
    })
  )
    return false;
  const current = () =>
    confirm.operation === operation &&
    !wait.ended &&
    !wait.typed &&
    Date.now() < operation.expiresAt;
  const live = rt.documents.get(frameKey(operation.document));
  const page = live && (await confirmCodeCurrent(rt, live, confirm.account));
  if (
    !page ||
    page.live.path !== operation.step.path ||
    !onlyChoicesSince(page.snapshot.snapshot, operation.policyRevision)
  )
    return false;
  if (
    destination &&
    (await accountDestinationRefusal(
      rt,
      {
        origin: operation.document.origin,
        account: confirm.account.account,
        policyRevision: operation.policyRevision,
      },
      destination,
    ))
  )
    return false;
  if (!current()) return false;
  if (!destination) confirm.authorized = true;
  return true;
}
