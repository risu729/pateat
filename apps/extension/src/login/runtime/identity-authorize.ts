import * as v from "valibot";
import { identityAuthorizeSchema, identityRefusedSchema } from "../wire";
import { authorizeConfirmation } from "./confirm-fill";
import { confirmCurrent } from "./confirm-scope";
import { accountStill, accountUnsure } from "./identity-account";
import { identityRefused } from "./identity-press";
import type { Runtime } from "./state";
import { frameKey } from "./steps";
import type { Sender } from "./types";

// What the document asks and tells of a page that only confirms who the person is (ADR 0035
// amendment of 2026-12-31, `identity-press.ts`).

/** Works on such a message, or answers undefined for another one. */
export function identityMessage(
  rt: Runtime,
  message: unknown,
  sender: Sender,
): Promise<boolean | void> | undefined {
  const asked = v.safeParse(identityAuthorizeSchema, message);
  if (asked.success) return authorizePress(rt, asked.output, sender);
  const refused = v.safeParse(identityRefusedSchema, message);
  if (!refused.success) return undefined;
  const { token, pressId } = refused.output;
  const live =
    sender.tab?.id === undefined
      ? undefined
      : rt.documents.get(frameKey({ tabId: sender.tab.id, frameId: 0 }));
  if (live && live.token === token && live.document.documentId === sender.documentId)
    identityRefused(rt, live, pressId);
  return Promise.resolve();
}

/**
 * Whether the page may press its button now: its fill is still the tab's, with everything it was
 * allowed under read anew, without a login also whose page it is, its form goes only where the login's item allows (ADR 0051), and
 * nothing was pressed or sent on the page meanwhile. Answered true once.
 */
async function authorizePress(
  rt: Runtime,
  { token, pressId, destinations }: v.InferOutput<typeof identityAuthorizeSchema>,
  sender: Sender,
): Promise<boolean> {
  const tabId = sender.tab?.id;
  const work = tabId === undefined ? undefined : rt.confirmFill.work.get(tabId);
  const operation = work?.operation;
  const press = work?.press;
  if (!work || !operation || press?.id !== pressId || press.stage !== "typed") return false;
  const { attemptId, operationId, document } = operation;
  const request = { token, attemptId, operationId };
  if (!(await accountStill(rt, work))) return false;
  for (const destination of destinations.length ? destinations : [undefined]) {
    const url = destination === undefined ? undefined : URL.parse(destination);
    if (url === null) return false;
    // eslint-disable-next-line no-await-in-loop
    if ((await authorizeConfirmation(rt, request, sender, url)) !== true) return false;
  }
  const { pageReach } = rt.options;
  const reach = await pageReach?.of(document.tabId, {
    documentId: document.documentId,
    path: work.live.path,
  });
  if (
    reach !== "link" ||
    work.operation !== operation ||
    work.press !== press ||
    press.stage !== "typed" ||
    accountUnsure(rt, work) !== undefined ||
    !confirmCurrent(rt, work)
  )
    return false;
  press.stage = "pressed";
  // What the page leads to was reached by a pressed button.
  void pageReach?.acted(document.tabId);
  return true;
}
