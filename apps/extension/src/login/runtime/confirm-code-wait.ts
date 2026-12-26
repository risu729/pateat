import type { LoginDocument, LoginOperation, LoginFieldTarget } from "@pateat/contracts";
import { report } from "./attempt";
import type { ConfirmCodeAccount } from "./confirm-code-account";
import type { LoginReport } from "./report";
import { forgetSentCode, type SentCodeWait } from "./sent-code";
import type { Runtime } from "./state";
import type { LiveDocument } from "./types";
import type { CodeWaitResult } from "../../service/code-waits";

// The wait for a code sent to the person that belongs to no login but to a page after one
// (ADR 0035 amendment of 2026-12-25): what it holds beside a login's, its log lines and its
// end. It stands in `Runtime.sentCodes` like a login's, in memory only.

/**
 * Why such a wait started: the person pressed a control that names sending a code
 * (`confirm-press`), or the first one that sends on a verification page's form or that a page
 * that led to a code page before shows (`confirm-known`), or a code's field showed
 * (`confirm-field`), or one where a login may start once its page is known (`confirm-start`,
 * ADR 0049 amendment of 2026-12-25). The last kind types nothing itself: the login that starts
 * takes it over (`takeStartWait`), and until then the person does not see it.
 */
export type ConfirmCodeReason =
  | "confirm-press"
  | "confirm-known"
  | "confirm-field"
  | "confirm-start";

/** The field a code goes in, and the document and path it shows on. */
export type ConfirmCodeField = {
  document: LoginDocument;
  /** The document's content script. */
  token: string;
  path: string;
  target: LoginFieldTarget;
  /** The page may move money: its code waits for the person's press of **Fill the code**. */
  money: boolean;
  /** Names this field, on its document and path, in the popup's press. */
  fillId: string;
  /** The person pressed **Fill the code** here before the code came. */
  approved?: true;
};

export type ConfirmCodeWait = {
  /** The wait's key in `Runtime.sentCodes` and its fill's attempt ID. */
  id: string;
  reason: ConfirmCodeReason;
  account: ConfirmCodeAccount;
  /** The document it started in, or the last one that showed its field, and its path there. */
  document: LoginDocument;
  path: string;
  /** The later documents of the tab, while no field showed. */
  pages: string[];
  /** A later page without a code's field where the person pressed something (`noFieldHere`). */
  passed?: { documentId: string; path: string };
  field?: ConfirmCodeField;
  /** A field it showed was of a page that may move money, so each later one counts as such. */
  money?: true;
  /** The service is asked for the code, once per wait. */
  asked?: true;
  /**
   * A code that came, until the person presses **Fill the code** on a page that may move
   * money, or until the field that went away meanwhile shows again.
   */
  held?: Exclude<CodeWaitResult, { status: unknown }>;
  /** Lets the worker stop again, which stays up from the moment a code is held. */
  release?: () => void;
  /** Its `arrived` line was logged. */
  logged?: true;
  /** Ends the wait when the service does: nothing else may ask it for its code any more. */
  timer?: ReturnType<typeof setTimeout>;
  /** The code's fill while the page runs it. */
  operation?: LoginOperation;
  /** The page was allowed to type it, so one that then leaves took the code. */
  authorized?: true;
};
/** A wait of a page after the login. */
export type ConfirmSentCode = SentCodeWait & { confirm: ConfirmCodeWait };

/** What the runtime keeps of these waits beside them, in memory only. */
export function createConfirmCodeState() {
  return {
    /** By tab, the registration under way; one that is replaced or ended is dropped. */
    asking: new Map<number, { site: string; confirm: ConfirmCodeWait }>(),
    /** By tab, the last message or press worked on, as each waits for the one before. */
    queues: new Map<number, Promise<unknown>>(),
    /** By tab and document ID, the paths where an automatic wait started (`USED_DOCUMENTS`). */
    used: new Map<number, Map<string, Set<string>>>(),
    /** By tab, the last code page the judge was asked about for a login ({@link pageKey}). */
    learning: new Map<number, string>(),
    /** By tab, the page its top document shows and the one before it. */
    pages: new Map<number, { documentId: string; page: SeenPage; before: SeenPage | undefined }>(),
    /** By tab, its last top documents that announced themselves, admitted or not. */
    announced: new Map<number, AnnouncedPage[]>(),
    /** By tab, what waits for its top document to be recorded (`confirmCodeMoved`). */
    recorded: new Map<number, (() => void)[]>(),
  };
}
/** A top document as it announced itself, for a press it reports before it is recorded. */
export type AnnouncedPage = Pick<LiveDocument, "document" | "token" | "url" | "incognito">;
type SeenPage = {
  origin: string;
  path: string;
  /** It showed a code's field. */
  asksCode?: true;
};

/** Whether the tab's page, on the path of `live`, showed a code's field in this document. */
export function pageAsksForCode(rt: Runtime, { document, path }: LiveDocument): boolean {
  const seen = document.frameId === 0 ? rt.confirmCodes.pages.get(document.tabId) : undefined;
  return (
    seen?.documentId === document.documentId &&
    seen.page.path === path &&
    seen.page.asksCode === true
  );
}

/** Names a document and its path. */
export const pageKey = ({ document, path }: LiveDocument): string =>
  `${document.documentId} ${path}`;

/** Whether the judge was asked about the page for a login's start (ADR 0049, 2026-12-25). */
export const learnsCodePage = (rt: Runtime, live: LiveDocument): boolean =>
  rt.confirmCodes.learning.get(live.document.tabId) === pageKey(live);

type Outcome = Extract<LoginReport, { type: "code-wait" }>["outcome"];

/** A `login.code-wait` line of such a wait, which has no recipe. */
export function reportConfirmCode(
  rt: Runtime,
  document: LoginDocument,
  outcome: Outcome,
  detail: {
    channel?: "email" | "sms" | "any";
    via?: "site" | "learned" | "model";
    reason?: string;
    waitedMs?: number;
  } = {},
): void {
  report(rt, document, {
    type: "code-wait",
    tabId: document.tabId,
    origin: document.origin,
    outcome,
    ...detail,
  });
}

/** Whether the wait is that of a page after a login. */
export const isConfirmCode = (wait: SentCodeWait): wait is ConfirmSentCode =>
  wait.confirm !== undefined;

/** The waits of pages after a login that did not end, of the whole browser. */
export const confirmCodes = (rt: Runtime): ConfirmSentCode[] =>
  [...rt.sentCodes.values()].filter(isConfirmCode).filter((wait) => !wait.ended);

/** The tab's wait of a page after its login, if it has one. */
export const confirmCodeIn = (rt: Runtime, tabId: number): ConfirmSentCode | undefined =>
  confirmCodes(rt).find((wait) => wait.tabId === tabId);

/**
 * Keeps the worker up while the wait holds a code, whose value is in its memory only: the
 * request that brought it is over, and nothing else would. Until the wait ends
 * (`dropConfirmHeld`), at its expiry at the latest.
 */
export function stayUp(rt: Runtime, { confirm }: ConfirmSentCode): void {
  if (confirm.release) return;
  const { promise, resolve } = Promise.withResolvers<void>();
  confirm.release = resolve;
  try {
    rt.options.keepAlive?.(promise);
  } catch {
    // The code stays held for as long as the worker runs.
  }
}

/** Ends the wait: a code that comes later is the person's. */
export function endConfirmCode(
  rt: Runtime,
  wait: ConfirmSentCode,
  reason: string,
  closed = false,
): void {
  if (wait.ended) return;
  reportConfirmCode(rt, wait.confirm.field?.document ?? wait.confirm.document, "ended", {
    channel: wait.channel,
    reason,
    waitedMs: Math.max(0, Date.now() - wait.registeredAt),
  });
  forgetSentCode(rt, wait.confirm.id, closed);
}

/** Ends the waits of a site or a tab, and drops their registrations under way. */
export function endConfirmCodes(
  rt: Runtime,
  of: { site?: string | undefined; tabId?: number | undefined },
  reason: string,
  closed = false,
): void {
  const matches = (site: string | undefined, tabId: number) =>
    (of.site !== undefined && site === of.site) || tabId === of.tabId;
  for (const [tabId, { site }] of rt.confirmCodes.asking)
    if (matches(site, tabId)) rt.confirmCodes.asking.delete(tabId);
  for (const wait of confirmCodes(rt))
    if (matches(wait.site, wait.tabId)) endConfirmCode(rt, wait, reason, closed);
}
