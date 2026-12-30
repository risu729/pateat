import { type PasskeyPolicy } from "@risu729/recludat-provider/webauthn";
import { senderDocumentOrigin } from "../messaging/sender";
import type { MoneySigns } from "../page/money-signs";

import { type RelatedOrigins } from "./related-origins";
import { type PasskeyCandidate, type PasskeyCandidates, type PasskeyDisplay } from "./select";
import { CHOOSER_MAX_WAIT_MS, CHOOSER_MIN_WAIT_MS, type RuntimeResult } from "./wire";

/** The browser-supplied sender of a bridge message. */
export type Sender = {
  id?: string | undefined;
  tab?: { id?: number | undefined; incognito?: boolean | undefined } | undefined;
  frameId?: number | undefined;
  documentId?: string | undefined;
  documentLifecycle?: string | undefined;
  origin?: string | undefined;
  url?: string | undefined;
};

/** One vault item, by its local connection. */
export type PasskeyItem = { readonly connectionId: string; readonly itemId: string };

/**
 * The page request a source answers. The managed vault sends the request on, so Recludat
 * checks it again itself (ADR 0093); the local vault needs none of this.
 */
export type PasskeyPageRequest = {
  readonly document: { tabId: number; documentId: string; origin: string };
  readonly url: string;
  readonly incognito: boolean;
  readonly request: unknown;
  /** The RP ID the request was admitted for. */
  readonly rpId: string;
  readonly userActivation: boolean;
  /** The item of the login the answer belongs to, if one runs. */
  readonly login?: PasskeyItem | undefined;
};

/** Account-bound credential source. It owns site policy and keeps private keys out of this layer. */
export interface PasskeySource<TCandidate extends PasskeyCandidate = PasskeyCandidate> {
  /**
   * Stored passkeys with this RP ID that may answer this origin, or none if not permitted;
   * with `only`, just that item's. `page` is the requesting page and whether its login runs,
   * whose account then comes before any other choice.
   */
  candidates(
    origin: string,
    rpId: string,
    signal: AbortSignal,
    only?: PasskeyItem,
    page?: { url: string; login: boolean },
  ): Promise<PasskeyCandidates<TCandidate> | undefined>;
  /**
   * The RP IDs of the item's stored passkeys, each once, for a related origins check (ADR
   * 0084); undefined when they cannot be read, as in a locked vault.
   */
  rpIds?(item: PasskeyItem): Promise<readonly string[] | undefined>;
  sign(
    candidate: TCandidate,
    authenticatorData: Uint8Array<ArrayBuffer>,
    clientDataHash: Uint8Array<ArrayBuffer>,
    signal: AbortSignal,
    page: PasskeyPageRequest,
  ): Promise<Uint8Array>;
  /**
   * The login username of each candidate's item, by position, where the settings let it be
   * read as a fill would (ADR 0080); `undefined` for one that cannot be. Compared with the
   * address a page shows, only inside the extension (ADR 0028 amendment of 2026-11-17).
   */
  loginUsernames?(
    candidates: readonly TCandidate[],
    signal: AbortSignal,
    page: PasskeyPageRequest,
  ): Promise<readonly (string | undefined)[]>;
  /**
   * Whether a master password is right for the candidate's account, before a `reprompt`
   * candidate signs; throws when the vault cannot tell. Without it such a candidate never signs.
   */
  verifyMasterPassword?(candidate: TCandidate, password: string): Promise<boolean>;
}

/** What the user did in the chooser window, by position in the offered list. */
export type PasskeyChoice =
  | { readonly kind: "chosen"; readonly index: number; readonly makeDefault: boolean }
  /**
   * "Use the browser": "Just once" (`browser`) or "Always for this site" (`browser-site`);
   * or the window was closed, or it could not be shown.
   */
  | { readonly kind: "browser" | "browser-site" | "closed" | "unavailable" };

/** What a request did besides its answer, told once it was handed back. */
export type After<TCandidate> = {
  /** The passkey chosen in the window, to save as the site default. */
  remember?: TCandidate;
  /** The passkey that signed the assertion. */
  signed?: TCandidate;
  /** Signed with no login of the tab and no choice in the window. */
  silent?: true;
  /** "Always for this site" was chosen: the hostname joins the browser's sites (ADR 0007). */
  browserSite?: true;
};

/** What the relay read of a request's page as it came. */
export type PageRead = { readonly path: string; readonly signs: MoneySigns };

/** A passkey request that names its credentials after the login of its tab (ADR 0035). */
export type ReverificationPage = {
  readonly tabId: number;
  readonly origin: string;
  readonly documentId: string;
  readonly incognito: boolean;
  /** The person or their agent pressed something on the page just before. */
  readonly userActivation: boolean;
  /** What the isolated world read as the request came; absent when it could not. */
  readonly page?: PageRead | undefined;
};
/**
 * What the login runtime decides for it (ADR 0035 amendment of 2026-12-30): the item of the
 * tab's login answers, if one passkey of it fits and `still` says so again once it signed; or
 * the request is handed on, with why.
 */
export type ReverificationDecision =
  | { readonly item: PasskeyItem; readonly still: () => Promise<boolean> }
  | { readonly reason: string };

/** Opens Pateat's chooser window for one request (ADR 0021) and settles when it is answered. */
export interface PasskeyChooser {
  choose(input: {
    readonly tabId: number;
    readonly origin: string;
    readonly rpId: string;
    /**
     * The site default, if offered, comes first and is `preferred`. A `reprompt` entry is
     * chosen only after `verify` accepts the master password typed for it.
     */
    readonly entries: readonly (PasskeyDisplay & {
      readonly preferred?: boolean;
      readonly reprompt?: boolean;
    })[];
    /** Whether a master password typed for the entry at `index` is right; throws if unknown. */
    readonly verify?: (index: number, password: string) => Promise<boolean>;
    /** The window asks the master password for a password login's one entry (ADR 0021). */
    readonly purpose?: "login";
    /** The origin has a site default; making another passkey default replaces it. */
    readonly replacesDefault: boolean;
    /**
     * Automatic login of the site is paused (ADR 0062): the window opens for any match, no
     * entry is the default, and a choice stays for this sign-in unless the person ticks the box.
     */
    readonly paused?: boolean;
    /** Aborted when the request ends any other way; the window then closes. */
    readonly signal: AbortSignal;
  }): Promise<PasskeyChoice>;
}

/**
 * How long the chooser may keep a request open, from when the background received it: the
 * caller's `timeout`, raised to `CHOOSER_MIN_WAIT_MS`, and never past `CHOOSER_MAX_WAIT_MS`.
 */
export function chooserWaitMs(timeoutMs: number | undefined): number {
  if (timeoutMs === undefined) return CHOOSER_MAX_WAIT_MS;
  return Math.min(Math.max(timeoutMs, CHOOSER_MIN_WAIT_MS), CHOOSER_MAX_WAIT_MS);
}

/**
 * Value-free account of one bridged request, for the extension's own console only: the outcome or
 * delegate reason, and how many stored passkeys the vault returned, the request accepted and the
 * site default named. Credential IDs, user handles and item IDs are never included.
 */
export interface PasskeyRequestReport {
  /** The requesting tab, which paces how many reports one page can cause. */
  readonly tabId: number;
  readonly origin: string;
  readonly outcome: RuntimeResult["kind"];
  readonly reason?: string;
  readonly rpId?: string;
  readonly allowCredentials?: number;
  readonly stored?: number;
  readonly accepted?: number;
  readonly siteDefault?: number;
  readonly siteDefaultAccepted?: number;
  readonly siteDefaultItem?: PasskeyCandidates["siteDefault"];
  readonly complete?: boolean;
  /**
   * How the chooser window ended, when one was opened: a choice, or the request's wait running
   * out (`timeout`) or the request being cancelled (`cancelled`) while it was open.
   */
  readonly chooser?: PasskeyChoice["kind"] | "timeout" | "cancelled";
  /** The site treated its saved default as unset, so the chooser asked (ADR 0063). */
  readonly defaultUnset?: boolean;
  /** The request's mediation, when it names one (ADR 0034). */
  readonly mediation?: "optional" | "conditional" | "required" | "silent" | "immediate" | "other";
  readonly uiMode?: "immediate";
  /**
   * Why the login's item could not answer a conditional request the login gave it, which
   * then waited for that login again (ADR 0034).
   */
  readonly answerFailed?: string;
  /**
   * A delegated request came while a login of the tab and origin had not ended, so another
   * provider, such as the Bitwarden extension, may have shown its prompt during that login.
   */
  readonly duringLogin?: boolean;
  /**
   * The request was answered, or handed on, for a login of the tab that moved to the page
   * from another origin (ADR 0036 amendment of 2026-11-17).
   */
  readonly movedLogin?: boolean;
  /**
   * The page showed another matching account than the site default, so the chooser asked
   * with that account first (`other`), or the request was handed on where it could not
   * (ADR 0028 amendment of 2026-11-17). Never the address or a username.
   */
  readonly pageAccount?: "other";
  /**
   * A conditional request that named its credentials, with no login of its page and no
   * recipe on its path, was answered with the one vault passkey it named, or handed on with
   * why (ADR 0034 amendment of 2026-11-17). Never a credential ID or a username.
   */
  readonly namedCredential?: boolean;
  /**
   * The request asked for a passkey again after the tab's login (ADR 0035): an `assertion` is
   * no login's answer, but one given after a press on that page (amendment of 2026-12-30).
   */
  readonly reverification?: boolean;
  /**
   * Automatic login of the page's site was paused (ADR 0062), so the request was answered only
   * through the chooser window, or handed on when it could not open.
   */
  readonly paused?: boolean;
  /**
   * Why a request was `cancelled` (the page cancelled it, or settings changed) or which step
   * threw for an `assertion-failed` delegation (ADR 0019).
   */
  readonly cause?: PasskeyStopCause;
  /**
   * For an `invalid-request` delegation, the request member that broke its bounds and that
   * member's size, never its value.
   */
  readonly invalid?: string;
  readonly invalidLength?: number;
}
/**
 * Who cancelled a request (`page-cancelled`, `settings-changed`), or the step that threw:
 * the check for a site whose requests go to the browser, the wait for a login's decision on
 * a conditional request, the login's account lookup, the passkey lookup, the chooser
 * window, or signing.
 */
export type PasskeyStopCause =
  | "page-cancelled"
  | "settings-changed"
  | "browser-site-lookup"
  | "login-wait"
  | "account-lookup"
  | "passkey-lookup"
  | "chooser"
  | "signing";
export type ReportDetail = {
  -readonly [
    K in Exclude<keyof PasskeyRequestReport, "tabId" | "origin" | "outcome" | "reason">
  ]?: PasskeyRequestReport[K];
};

const MEDIATIONS = ["optional", "conditional", "required", "silent", "immediate"] as const;
/** A request's mediation for its report, never the page's own text; none when it names none. */
export function mediationOf(request: unknown): PasskeyRequestReport["mediation"] {
  if (typeof request !== "object" || request === null || !("mediation" in request))
    return undefined;
  const { mediation } = request;
  if (mediation === undefined) return undefined;
  return MEDIATIONS.find((entry) => entry === mediation) ?? "other";
}

/**
 * What the login runtime decides for a `conditional` request (ADR 0034): answer it with the
 * item of the login of its page, which is told whether the answer went back; hand it on,
 * with why; or withhold it after that login signed in.
 */
export type ConditionalDecision =
  | {
      readonly kind: "answer";
      readonly item: PasskeyItem;
      readonly answered: (signed: boolean) => void;
      /**
       * Whether the request's page still shows the path it came on, asked again once the
       * assertion is signed, right before it leaves; one that moved is handed on as
       * `page-moved` (ADR 0034 amendment of 2026-11-17).
       */
      readonly stillOnPath?: () => Promise<boolean>;
    }
  | {
      /**
       * No login of its page answers it and no recipe starts on its path, but it names its
       * credentials right after the person's own sign-in step: it is answered with the
       * vault passkey it names, if exactly one is (ADR 0034 amendment of 2026-11-17, the
       * exception to rule 2).
       */
      readonly kind: "named";
      /** As for `answer`: whether the page still shows the path it came on. */
      readonly stillOnPath?: () => Promise<boolean>;
    }
  | {
      readonly kind: "delegate";
      readonly reason: string;
      /**
       * It named its credentials with no recipe on its path, and was handed on (ADR 0034
       * amendment of 2026-11-17): logged as `namedCredential`.
       */
      readonly named?: true;
    }
  | { readonly kind: "withhold" };

export const MAX_OPERATIONS = 32;
/** One document cannot exhaust the shared operation budget. */
export const MAX_DOCUMENT_OPERATIONS = 4;

/**
 * The origin of a bridge message's top document, from the browser-supplied sender only:
 * frame 0 of a tab, with a document ID, whose URL has that origin.
 */
export function senderOrigin(sender: Sender, extensionId: string): string | undefined {
  if (
    sender.id !== extensionId ||
    sender.tab?.id === undefined ||
    sender.frameId !== 0 ||
    typeof sender.documentId !== "string"
  )
    return undefined;
  return senderDocumentOrigin(sender);
}

/** Thrown once the list shows the request's hostname as one whose requests go to the browser. */
export class ListedSite extends Error {}

/** Settles with `pending`, or rejects with the signal's reason once it aborts. */
export function abortable<T>(pending: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    if (signal.aborted) onAbort();
    signal.addEventListener("abort", onAbort, { once: true });
    pending.then(resolve, reject).finally(() => signal.removeEventListener("abort", onAbort));
  });
}

export type PasskeyRuntimeOptions<TCandidate extends PasskeyCandidate> = {
  extensionId: string;
  /**
   * Refuses a request that waits for no autofill choice and is not answered, instead of
   * handing it to the browser: a managed browser shows no dialog, so its page would wait for
   * good (ADR 0093 amendment of 2026-12-30).
   */
  refuseUnanswered?: boolean;
  /** Current page permissions, checked before lookup and immediately before signing. */
  pagePermission?: (input: {
    tabId: number;
    origin: string;
    documentId: string;
    conditional: boolean;
    userActivation: boolean;
    allowCredentials: boolean;
    /** `decideReverification` decides this request, which `reverification` named one. */
    reverification?: true;
  }) => Promise<string | undefined>;
  timeoutMs?: () => number;
  /**
   * Per-origin presence and verification policy; the initial policy when absent. Read
   * for each request, so a changed setting applies to the next one.
   */
  policy?: (origin: string) => PasskeyPolicy | Promise<PasskeyPolicy>;
  /** Receives a value-free report of each finished request. */
  report?: (report: PasskeyRequestReport) => void;
  /**
   * Asks the user when several passkeys match and no site default is among them, or for any
   * match on a paused site (ADR 0062).
   */
  chooser?: PasskeyChooser;
  /**
   * Whether the origin's hostname is one whose passkey requests go to the browser, added by
   * the chooser's "Always for this site" (ADR 0007). Such a request is handed on whatever
   * its mediation. The list is read alongside the first lookups, so the request's deadline
   * runs as it would without it, and is awaited before any signing, chooser or login wait.
   */
  browserSite?: (origin: string) => Promise<boolean> | boolean;
  /**
   * Adds the origin's hostname to those sites when the person chose "Always for this site".
   * Called only after the request was handed on, because a settings save cancels pending
   * passkey requests.
   */
  addBrowserSite?: (origin: string) => Promise<void>;
  /**
   * Saves a passkey chosen in the window as the origin's site default. Called only after the
   * assertion was handed back, because a settings save cancels pending passkey requests.
   */
  remember?: (origin: string, candidate: TCandidate) => Promise<void>;
  /**
   * The vault item of a login that has not ended in this tab and origin (ADR 0027), or
   * that just completed in the requesting document, whose second factor it asks for (ADR
   * 0029, amended 2026-11-17). Its request is answered with that item only, never the
   * site default or the chooser.
   */
  loginAccount?: (
    tabId: number,
    origin: string,
    documentId?: string,
  ) => Promise<PasskeyItem | undefined> | PasskeyItem | undefined;
  /**
   * Whether a request `loginAccount` names the item of comes from a page that may move money,
   * after a press on a page since the login's last step: it is handed on as `confirm-money`, as
   * after the login (ADR 0035 amendment of 2026-12-30).
   */
  leftLogin?: (
    tabId: number,
    origin: string,
    documentId: string,
    page: PageRead,
  ) => Promise<boolean>;
  /**
   * The running login of the tab whose page moved to `origin`, another origin, at most 30
   * seconds after the login's last step (ADR 0036 amendment of 2026-11-17, the owner's
   * option D): its item, its own origin, and whether `origin` is of its site. When
   * `loginAccount` names none, the request is answered with that item only, as a running
   * login's, if `origin` is of the login's site or the request's RP ID is one the login's
   * origin may use, by itself or by the RP's list (ADR 0084).
   */
  movedLogin?: (
    tabId: number,
    origin: string,
    documentId: string,
  ) =>
    | Promise<(PasskeyItem & { origin: string; sameSite: boolean }) | undefined>
    | (PasskeyItem & { origin: string; sameSite: boolean })
    | undefined;
  /**
   * Told of each request of a top document that does not wait for an autofill choice
   * (conditional mediation), so a login can tell that the page asked for a passkey after
   * its submission (ADR 0029: S5). Never changes the answer.
   */
  requested?: (tabId: number, origin: string) => void;
  /**
   * Told of every passkey request of a top document, a conditional one and one handed to the
   * browser unread among them, so a login whose click on the page's passkey button led to
   * none can tell (ADR 0034 amendment of 2026-12-25). `prompts` is false for a conditional
   * request alone; one left unread may be either. Never changes the answer.
   */
  asked?: (tabId: number, origin: string, prompts: boolean, documentId: string | undefined) => void;
  /**
   * Told once Pateat no longer works on a request that `requested` or a conditional one named,
   * whether it was answered, handed on or cancelled. Never changes the answer.
   */
  finished?: () => void;
  /**
   * Told of each assertion returned to a page, with the RP ID it was made for and the
   * passkey that signed it, so a login that then moves to that site's other origin can
   * complete (ADR 0022). Never changes the answer.
   */
  answered?: (
    tabId: number,
    origin: string,
    rpId: string,
    signed: TCandidate,
    /**
     * `silent` when Pateat signed by itself, with no login of the tab and no choice in the
     * chooser window, which the relogin guard counts (ADR 0062); the tab's window kind; the
     * top document the assertion went to.
     */
    facts?: { silent?: true; incognito: boolean; documentId: string },
  ) => void;
  /**
   * Whether a request of the origin treats the site's saved default as unset: the person's
   * own request, of no running login, then opens the chooser with every passkey that fits
   * and none preselected, also for one passkey (ADR 0063: a site that asks every time after
   * a pick that did not make its account the default). `paused` does the same for a site
   * whose automatic login is paused (ADR 0062): the window says so, and where it cannot open
   * the request is handed on as `paused`. A conditional request gets here without a login
   * only when it names its credentials, and is then handed on instead of asking, as
   * `paused` or `default-unset` (ADR 0034 amendment of 2026-11-17); this covers the relogin
   * guard too. A value that cannot be read counts as false.
   */
  defaultUnset?: (
    origin: string,
    incognito: boolean,
  ) => Promise<boolean | "paused"> | boolean | "paused";
  /**
   * Whether the tab's Pateat login of the origin signed in and no logout was detected
   * since. A request there that names its credentials is a re-verification while signed
   * in, a `confirm` page (ADR 0035): `decideReverification` says what becomes of it. Not
   * one of the document the login just completed in, which asks for its second factor
   * (ADR 0029, amended 2026-11-17). `named` asks for a conditional request answered by its
   * named credentials (ADR 0034 amendment of 2026-11-17): a passkey answer outside a login
   * that signed another page of the tab in counts as signed in too.
   */
  reverification?: (
    tabId: number,
    origin: string,
    documentId: string,
    named?: boolean,
  ) => Promise<boolean>;
  /**
   * Whose passkey answers such a request outside conditional mediation, or why none does (ADR
   * 0035 amendment of 2026-12-30). Without it each is handed on as `confirm-fill`.
   */
  decideReverification?: (page: ReverificationPage) => Promise<ReverificationDecision>;
  /**
   * Decides a `conditional` request of a top document through the login of its page
   * (ADR 0034). Without it, conditional requests are handed on (ADR 0007).
   */
  conditional?: (input: {
    tabId: number;
    origin: string;
    documentId: string;
    signal: AbortSignal;
    /** Whether the page's tab is incognito, as its sender says; it keeps its own pauses. */
    incognito: boolean;
    /** The page's own path as it made the request, unchecked (ADR 0034). */
    path?: string;
    /** The request names its credentials (`allowCredentials`). */
    namesCredentials?: boolean;
  }) => Promise<ConditionalDecision>;
  /**
   * Reads whether an RP lists the page's origin, for a request whose RP ID belongs to
   * another site (WebAuthn related origins, ADR 0084). Without it such a request is handed
   * on, as before.
   */
  relatedOrigins?: RelatedOrigins;
  /**
   * Holds vault replacement off while the vault is read and signed with for a request,
   * until the returned function is called (ADR 0025).
   */
  hold?: () => Promise<() => void>;
};

export type Operation = {
  documentId: string;
  controller: AbortController;
  /** The chooser window opened for it, so a person decides or has decided. */
  asked: boolean;
  /** The window is open, waiting for that person. */
  choosing: boolean;
  /** Who cancelled the operation, for its report. */
  cancelledBy?: "page-cancelled" | "settings-changed";
  /** A conditional request waiting for a login's decision, which reads no settings yet. */
  parked: boolean;
};
