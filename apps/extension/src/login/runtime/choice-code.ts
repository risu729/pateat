import * as v from "valibot";
import {
  sameLoginDocument,
  type LoginAttemptMetadata,
  type LoginDocument,
} from "@pateat/contracts";
import { newId } from "@pateat/contracts/ids";
import { registrableSite } from "@pateat/contracts/site";
import {
  CODE_WAIT_CLOCK_SLACK_MS,
  learnedCodeWaitSenders,
  recipientFits,
  type CodeWaitHandle,
  type CodeWaitResult,
} from "../../service/code-waits";
import type { CodeNoticeReason, CodeWaitShown } from "../code-wait-wire";
import { CONFIRM_CODE_ATTEMPT_PREFIX } from "../sign-in-fill-page";
import { loginUsernameFieldId } from "../vault";
import { choiceCodeSchema } from "../wire";
import { send } from "./attempt";
import { terminal } from "./attempt-state";
import {
  confirmCodeAccount,
  confirmCodePage,
  confirmPageNow,
  eligibleItem,
  type ConfirmCodePage,
} from "./confirm-code-account";
import { reportConfirmCode } from "./confirm-code-wait";
import { readAfterLogin } from "./field-read";
import { tabAttempt } from "./hold";
import { identify } from "./messages";
import { documentSettings, heldSettings } from "./plan-2";
import type { Runtime } from "./state";
import { forgetResult } from "./sent-code";
import { sentCodeShown } from "./sent-code-shown";
import { frameKey } from "./steps";
import type { LiveDocument, Sender } from "./types";

// A mailed one-time password that is chosen, not typed (ADR 0092 amendment of 2026-12-31;
// owner, 2026-12-31 04:35 UTC): the tab's page shows pictures or checkboxes, the service
// compares their names with the words of the site's mail, and the page's document chooses the
// ones it names. It runs on a page a login stopped at as well as on one after a login, and
// Pateat never presses the button beside them. Such a wait stands beside a login's own
// (`Runtime.sentCodes`), as each takes another mail.

type Account = { connectionId: string; itemId: string };

/** A page's wait, in memory only (`Runtime.choiceCodes`, by tab). */
export type ChoiceCodeWait = {
  site: string;
  document: LoginDocument;
  /** The document's content script. */
  token: string;
  path: string;
  names: string[];
  account: Account;
  startedAt: number;
  handle?: CodeWaitHandle;
  controller: AbortController;
  /** Its mail came: nothing is waited for any more. */
  arrived?: true;
  /** Why it ended. */
  ended?: Reason;
  noticed?: true;
};
/** Why a wait ended, for the log, and for the person when its mail came all the same. */
type Reason =
  | "chosen"
  | "typed"
  | "unwatched"
  | "closed"
  | "stopped"
  | "replaced"
  | "account"
  | "recipient-differs"
  | "recipient-unread"
  | "failed"
  | "expired"
  | "spoiled"
  | "ambiguous"
  | "unreadable";

/** What the popup says of mail that came for a wait that ended so. */
const told: Partial<Record<Reason, CodeNoticeReason>> = {
  typed: "typed",
  unwatched: "unwatched",
  closed: "closed",
  stopped: "stopped",
  "recipient-differs": "recipient-differs",
  "recipient-unread": "recipient-unread",
  spoiled: "spoiled",
  ambiguous: "ambiguous",
  unreadable: "unreadable",
};

/** Says once that the site's mail came and nothing was chosen, as fumi does not notify of it. */
function notice(rt: Runtime, wait: ChoiceCodeWait): void {
  if (wait.noticed) return;
  wait.noticed = true;
  void rt.codeNotices
    .add(wait.site, {
      channel: "email",
      kind: "choice",
      reason: (wait.ended && told[wait.ended]) ?? "ended",
    })
    .catch(() => undefined);
}

/** What the badge and the popup show of the tab's wait, while its mail did not come. */
export function choiceCodeShown(rt: Runtime, tabId: number): CodeWaitShown | undefined {
  const wait = rt.choiceCodes.get(tabId);
  return wait?.handle &&
    !wait.arrived &&
    Date.now() <= wait.handle.expires + CODE_WAIT_CLOCK_SLACK_MS
    ? { channel: "email", expires: wait.handle.expires }
    : undefined;
}

/** The badge shows what the popup does: a login's own wait goes before this one. */
const showBadge = (rt: Runtime, tabId: number) =>
  rt.badge.codeWait?.(tabId, sentCodeShown(rt, tabId));

/**
 * Ends the tab's wait. Its registration goes from the service, and mail that the service gave
 * it as it ended is told of.
 */
export function endChoiceCode(rt: Runtime, tabId: number, reason: Reason): boolean {
  const wait = rt.choiceCodes.get(tabId);
  if (!wait) return false;
  rt.choiceCodes.delete(tabId);
  wait.ended = reason;
  wait.controller.abort();
  if (!wait.handle) return true;
  showBadge(rt, tabId);
  reportConfirmCode(rt, wait.document, "ended", {
    channel: "email",
    reason: `choice-${reason}`,
    waitedMs: Math.max(0, Date.now() - wait.startedAt),
  });
  if (wait.arrived) {
    void rt.codeWaits?.ackCodeWait(wait.handle);
    return true;
  }
  void rt.codeWaits
    ?.removeCodeWait(wait.handle)
    .then((given) => (given ? notice(rt, wait) : undefined))
    .catch(() => undefined);
  return true;
}

/** The login that runs or is watched in the tab, or undefined once it ended. */
function loginHere(rt: Runtime, tabId: number): LoginAttemptMetadata | undefined {
  const login = tabAttempt(rt, tabId);
  return login && !terminal(login) ? login : undefined;
}

/**
 * The page and account whose password `live` has chosen, read anew each time: the account of
 * the login that stopped there, or, without one, that of a page after a login by the rules of
 * a typed code (`confirmCodeAccount`). Both need the settings to let Pateat fill such pages.
 */
async function accountHere(
  rt: Runtime,
  live: LiveDocument,
): Promise<{ page: ConfirmCodePage; account: Account } | undefined> {
  const login = loginHere(rt, live.document.tabId);
  if (!login) {
    const page = await confirmCodePage(rt, live);
    const found = page && (await confirmCodeAccount(rt, page));
    return found && { page, account: found.account };
  }
  const { origin, tabId } = live.document;
  const flow = rt.sso.flows.get(tabId);
  if (
    registrableSite(login.account.origin) !== registrableSite(origin) ||
    login.ssoChild ||
    (flow !== undefined && flow.ended !== true)
  )
    return undefined;
  const page = await confirmPageNow(rt, live);
  const { connectionId, itemId } = login.account;
  if (!page || !(await eligibleItem(rt, page, { origin, connectionId, itemId }))) return undefined;
  return loginHere(rt, tabId)?.id === login.id
    ? { page, account: { connectionId, itemId } }
    : undefined;
}

/**
 * Whether the answer to a document's announcement has it look for such choices: on a page
 * where a code of a page after the login may be typed (`codes`), and on one of the site that a
 * login of the tab has sent its form to.
 */
export async function choicesHere(
  rt: Runtime,
  sender: Sender,
  token: string,
  codes: boolean,
): Promise<{ choices?: true }> {
  if (codes) return { choices: true };
  if (!rt.codeWaits || sender.frameId !== 0 || sender.tab?.id === undefined) return {};
  const live = rt.documents.get(frameKey({ tabId: sender.tab.id, frameId: 0 }));
  if (live?.token !== token || live.document.documentId !== sender.documentId) return {};
  const login = loginHere(rt, sender.tab.id);
  if (
    !login?.submissions ||
    registrableSite(login.account.origin) !== registrableSite(live.document.origin) ||
    !(await confirmPageNow(rt, live, undefined, () => documentSettings(rt, live)))
  )
    return {};
  return { choices: true };
}

/** The document the wait stands for, while the tab shows it. */
function liveOf(rt: Runtime, wait: Pick<ChoiceCodeWait, "document" | "token">) {
  const live = rt.documents.get(frameKey(wait.document));
  return live?.token === wait.token && sameLoginDocument(live.document, wait.document)
    ? live
    : undefined;
}

/** Works on what a document says of its choices, or answers undefined for another message. */
export function choiceCodeMessage(
  rt: Runtime,
  message: unknown,
  sender: Sender,
): Promise<void> | undefined {
  const parsed = v.safeParse(choiceCodeSchema, message);
  if (!parsed.success) return undefined;
  const { token, path, names, chosen } = parsed.output;
  return (async () => {
    if (!rt.codeWaits || sender.frameId !== 0) return;
    const document = await identify(rt, sender);
    if (!document) return;
    const { tabId } = document;
    if (names) {
      await begin(rt, { document, token, path, names });
      return;
    }
    const wait = rt.choiceCodes.get(tabId);
    if (wait?.token === token && wait.path === path && sameLoginDocument(wait.document, document))
      endChoiceCode(rt, tabId, chosen ? "typed" : "unwatched");
  })().catch(() => undefined);
}

/** Registers the wait of the choices a page shows, and has them chosen once its mail came. */
async function begin(
  rt: Runtime,
  shown: Pick<ChoiceCodeWait, "document" | "token" | "path" | "names">,
): Promise<void> {
  const { document, path, names } = shown;
  const { tabId, origin } = document;
  const site = registrableSite(origin);
  const live = liveOf(rt, shown);
  if (!live || site === undefined || !rt.codeWaits) return;
  const before = rt.choiceCodes.get(tabId);
  // The document tells its choices again whenever it announces itself.
  if (
    before?.token === shown.token &&
    before.path === path &&
    sameLoginDocument(before.document, document) &&
    JSON.stringify(before.names) === JSON.stringify(names)
  )
    return;
  const startedAt = Date.now();
  const wait: ChoiceCodeWait = {
    ...shown,
    site,
    account: { connectionId: "", itemId: "" },
    startedAt,
    controller: new AbortController(),
  };
  endChoiceCode(rt, tabId, "replaced");
  rt.choiceCodes.set(tabId, wait);
  const drop = () => {
    if (rt.choiceCodes.get(tabId) === wait) rt.choiceCodes.delete(tabId);
  };
  try {
    const here = await accountHere(rt, live);
    if (!here || here.page.live.path !== path || wait.ended) return drop();
    wait.account = here.account;
    const settings = await heldSettings(rt).catch(() => undefined);
    const registration = await rt.codeWaits.registerCodeWait({
      origin,
      // A signed-in page's may name the person, and no model is asked about such mail.
      title: "",
      channel: "email",
      kind: "choice",
      choices: names,
      // The site sent its mail as the page opened, or by the press that led to it.
      sentSince: 0,
      ...(settings?.ok
        ? { senders: learnedCodeWaitSenders(settings.snapshot.settings.codeSenders, site) }
        : {}),
    });
    if (registration.kind !== "registered") {
      reportConfirmCode(rt, document, registration.kind === "failed" ? "failed" : "unavailable", {
        channel: "email",
        reason: "choice",
      });
      return drop();
    }
    const { handle } = registration;
    if (wait.ended) {
      if (await rt.codeWaits.removeCodeWait(handle)) notice(rt, wait);
      return;
    }
    wait.handle = handle;
    showBadge(rt, tabId);
    reportConfirmCode(rt, document, "registered", { channel: "email", reason: "choice" });
  } catch (error) {
    drop();
    throw error;
  }
  void rt.codeWaits
    .awaitCodeWait(wait.handle, { signal: wait.controller.signal })
    .then((result) => came(rt, tabId, wait, result))
    .catch(() => {
      if (rt.choiceCodes.get(tabId) === wait) endChoiceCode(rt, tabId, "failed");
    });
}

/** The service answered: the choices the mail names are chosen, or the wait ends without. */
async function came(
  rt: Runtime,
  tabId: number,
  wait: ChoiceCodeWait,
  result: CodeWaitResult,
): Promise<void> {
  const end = (reason: Reason) => {
    if (rt.choiceCodes.get(tabId) === wait) endChoiceCode(rt, tabId, reason);
  };
  if ("status" in result) {
    if (result.status === "stopped") return;
    const { status } = result;
    const reason =
      status === "failed"
        ? result.error === "unreadable"
          ? "unreadable"
          : "failed"
        : status === "gone"
          ? "expired"
          : status;
    end(reason);
    if (["spoiled", "ambiguous", "unreadable"].includes(reason)) notice(rt, wait);
    return;
  }
  // Read as the wait ended: the mail was this page's, and nothing was chosen.
  if (wait.ended) {
    notice(rt, wait);
    forgetResult(result);
    return;
  }
  wait.arrived = true;
  showBadge(rt, tabId);
  reportConfirmCode(rt, wait.document, "arrived", {
    channel: result.channel,
    via: result.via,
    reason: "choice",
    waitedMs: Math.max(0, Date.now() - wait.startedAt),
  });
  const refused =
    result.kind === "choice"
      ? await choose(rt, wait, result.chosen, result.recipient).catch(() => "failed" as const)
      : "unreadable";
  forgetResult(result);
  end(refused ?? "chosen");
  if (refused) notice(rt, wait);
}

/** Has the page choose, once its account and the mail's recipient are checked anew. */
async function choose(
  rt: Runtime,
  wait: ChoiceCodeWait,
  chosen: number[],
  recipient: string | null,
): Promise<Reason | undefined> {
  const live = liveOf(rt, wait);
  const here = live && (await accountHere(rt, live));
  if (!here || here.page.live.path !== wait.path) return "unwatched";
  const { connectionId, itemId } = wait.account;
  if (here.account.connectionId !== connectionId || here.account.itemId !== itemId)
    return "account";
  const account = { origin: wait.document.origin, connectionId, itemId };
  const item = await eligibleItem(rt, here.page, account);
  if (!item) return "account";
  const shown = () => (wait.ended ? undefined : liveOf(rt, wait));
  const fieldId = loginUsernameFieldId(item.connection, itemId);
  if (fieldId !== undefined) {
    const username = await readAfterLogin(
      rt,
      { account, connection: item.connection, fieldId },
      CONFIRM_CODE_ATTEMPT_PREFIX + newId(),
      shown,
    ).catch(() => null);
    if (username === null) return wait.ended ?? "recipient-unread";
    if (username && recipientFits(recipient, username) === "differs") return "recipient-differs";
  }
  const now = shown();
  if (!now) return wait.ended ?? "unwatched";
  const answer = (await send(rt, now, {
    type: "login.choice-code.choose",
    path: wait.path,
    names: wait.names,
    chosen,
  }).catch(() => undefined)) as { ok?: unknown } | undefined;
  return answer?.ok === true ? undefined : (wait.ended ?? "unwatched");
}

/** The tab's top document announced itself: the wait of the one before it ends. */
export function choiceCodeMoved(rt: Runtime, { document }: LiveDocument): void {
  const wait = rt.choiceCodes.get(document.tabId);
  if (wait && wait.document.documentId !== document.documentId)
    endChoiceCode(rt, document.tabId, "unwatched");
}

/** The tab shows a page of another site: the wait of the one before it ends. */
export function choiceCodeLeft(rt: Runtime, tabId: number, site: string | undefined): void {
  const wait = rt.choiceCodes.get(tabId);
  if (wait && wait.site !== site) endChoiceCode(rt, tabId, "unwatched");
}

/** The settings, a pause or the vault changed: a wait whose page they no longer allow ends. */
export async function recheckChoiceCodes(rt: Runtime): Promise<void> {
  await Promise.all(
    [...rt.choiceCodes].map(async ([tabId, wait]) => {
      // One being chosen or registered checks its page itself.
      if (!wait.handle || wait.arrived) return;
      const live = liveOf(rt, wait);
      const here = live && (await accountHere(rt, live).catch(() => undefined));
      const same =
        here?.account.connectionId === wait.account.connectionId &&
        here.account.itemId === wait.account.itemId;
      if (!same && rt.choiceCodes.get(tabId) === wait) endChoiceCode(rt, tabId, "account");
    }),
  );
}
