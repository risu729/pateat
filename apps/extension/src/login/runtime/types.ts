import {
  type DetailLink,
  type LoginFieldTarget,
  type SignInDetail,
  type LoginAccountBinding,
  type LoginChoiceAccount,
  type LoginAttemptMetadata,
  type LoginDocument,
  type LoginHandler,
  type LoginOperation,
  type LoginChooserRecipe,
  type LoginRecipe,
  type LoginTarget,
  type PasswordStopMiss,
  type LocalSettings,
  type SavedLoginBinding,
  type SemanticSlot,
  type SettingsSnapshot,
  type VaultCatalog,
  type VaultConnectionMetadata,
} from "@pateat/contracts";
import { type Browser } from "wxt/browser";
import {
  type unofferedReasons,
  type LoginReadiness,
  type ShownLater,
  type StartMiss,
  type TargetState,
} from "../wire";
import { type AskReason } from "../choice-wire";
import { type DetailCandidate } from "../details";
import { type CustomFieldOffer } from "../generation-slots";
import { type EntryMiss, type OtherMiss } from "../../page/account-list";
import { type SignInDecision } from "../sign-in-state";
import type { ConditionalDecision } from "../../passkeys/runtime";
import { type MoveMiss, type AccountSource } from "./report";
import {
  type DetailOffer,
  type PairedQuestion,
  type PendingChoice,
  type PickedAccount,
} from "./session-schemas";

export /**
 * The sign-in state of ADR 0029 for a page no check explained, and whether a later reading
 * in the fully loaded document agreed, which every outcome but logging needs. `reshown`:
 * read on the sign-in form shown again in the first new document after the submission.
 */
type SignInReading = {
  decision: SignInDecision;
  confirmed: boolean;
  reshown?: true;
  /**
   * With `reshown`: the page shows the sign-in form with its password input and no other
   * sign of a sign-in going on or done (no S3, S4, S5 or E sign), so the login did not go
   * through and the tab asks again (ADR 0021 D).
   */
  formAgain?: true;
  /**
   * The page shows a sign-in input of the recipe and no other sign (`onlyForm`), which the
   * popup tells the person (ADR 0029 amendment of 2026-12-24).
   */
  formShown?: true;
  /**
   * Its only evidence is a signed-in marker that the page showed before the watched login
   * began, which proves nothing (ADR 0029 amendment of 2026-12-30).
   */
  markerSeen?: true;
  /**
   * The HTTP status of an error page the site answered the login's submission with, which
   * shows no sign and no evidence of a sign-in (ADR 0029 amendment of 2026-12-25).
   */
  errorPage?: number;
  /**
   * The page shows a password input (S2) and no CAPTCHA (S4): after an `advance` whose next
   * step never showed, the page a repair continues (ADR 0041 section 4).
   */
  asksPassword?: true;
  /**
   * The page shows an input for a one-time code (S3) and no CAPTCHA (S4): a sign-in form
   * kept hidden beside it does not keep the page from the judge (ADR 0029 amendment of
   * 2026-11-22).
   */
  asksCode?: true;
  /**
   * The page is only a robot check in place of the site's page, which comes as the tab's next
   * document (ADR 0029 amendment of 2026-12-30).
   */
  robotCheck?: true;
};

export /** Why the page after an entry press blocked its recipe revision (ADR 0031). */
type EntryBlockReason = "left-site" | "no-sign-in" | "sign-up";

export type Sender = Browser.runtime.MessageSender;

export /**
 * An account choice used by an attempt but not saved yet (ADR 0013); `connectionId` is the
 * local connection the attempt used, so only that account is saved. A login on the
 * `passkey` route fills nothing, so it saves the site default without a binding (ADR 0027).
 */
type UnsavedChoice = {
  binding: SavedLoginBinding | LoginChoiceAccount;
  connectionId: string;
  replace?: boolean;
};

export /**
 * A document's time before its login's attempt exists (ADR 0019): `AttemptTiming` without
 * a running wait or a wait for the site.
 */
type StartTiming = { since: number; serviceMs: number; networkMs: number; personMs: number };

export type LiveDocument = {
  document: LoginDocument;
  token: string;
  /**
   * The document's URL when it announced: the tab's committed URL for a same-origin top
   * document (it follows history.pushState), a frame's own on the origin the browser named
   * (`senderNow`), else `sender.url`. Provider URI rules match it.
   */
  url: string;
  /**
   * The URL's path as observations carry it (`observedPath`, ADR 0039): every comparison
   * with a recipe's, an observation's or the content script's path reads this one. A
   * username in the path is looked for in `url`'s raw path (`rawPath`).
   */
  path: string;
  /**
   * For a document in a frame inside the page: the tab's URL. The account must match it
   * as well as the frame's own URL (ADR 0017).
   */
  topUrl?: string;
  /**
   * Whether the document's tab is in an incognito window, as its sender or tab said when it
   * announced. Incognito keeps its own pauses and relogin counts (ADR 0062); absent when the
   * browser did not say, and then either window kind's pause counts.
   */
  incognito?: boolean;
  /**
   * The document's path after a same-document URL change it reported since it announced
   * (`login.document.moved`), as the tab's URL shows it (ADR 0027 amendment of 2026-10-25).
   */
  route?: string;
  state?: string;
  reason?: string;
  /** The detail of the refusal `reason` names, as the log has it, if any. */
  refusal?: string;
  /** A provider URI match for this document only, valid while its snapshot is unchanged. */
  uriMatch?: { connectionId: string; itemId: string; snapshotId: string };
  /** A single-match account choice, valid while every connection's snapshot is unchanged. */
  autoChoice?: { snapshots: string; connectionId: string; itemId: string };
  /**
   * The document's content script compared the value the page set in its account input, or
   * the address it shows beside its password (ADR 0028 amendments of 2026-10-23 and
   * 2026-12-25), which it answers only once.
   */
  siteAsked?: true;
  /** A provider URI match for `topUrl`, valid while its snapshot is unchanged. */
  topMatch?: { connectionId: string; itemId: string; snapshotId: string };
  /** Why generation last skipped this document, so each reason is logged once. */
  generationSkip?: string;
  /** The code that told more of that reason, if any, for the log only. */
  generationSkipDetail?: string;
  /** The document was asked to announce again after its items changed (`announceIfChanged`). */
  matchedAgain?: true;
  /**
   * The document reported a secret answer of `type="text"` on its current path (ADR 0035):
   * the popup's **Fill** may send the page once for its recipe (amended 2026-11-17).
   */
  textAnswer?: true;
  /** Why this document's sign-in input last did not start a login, logged once. */
  notStarted?: string;
  /**
   * A new login of this top document was refused, or waits for a repair, because its recipe
   * lacks the `passkey` route while its item holds a discoverable passkey: the page's own
   * conditional request, when it comes, waits for that repair and then has the document
   * announce again, so the login answers it (ADR 0034 amendment of 2026-10-25).
   */
  awaitsPageRequest?: true;
  /** That document's repair runs (ADR 0058 A). */
  repairing?: true;
  /**
   * For the tab's own page: the URL of the tab's previous page of the same origin, or of
   * this document before it changed its path in place, for the log of a page Pateat does
   * not fill (ADR 0035).
   */
  previousUrl?: string;
  /**
   * Since when the document is only a robot check in place of the site's page, or its frame's
   * last one was, and until when (ADR 0029 amendment of 2026-12-30): on pages of the check's
   * `origin` that time does not count toward how soon after a login's step the page came
   * (`soonAfter`).
   */
  robotCheck?: { origin: string; since: number; until?: number };
  /** The tab's top page went on to a page Pateat does not admit, so it is no previous page. */
  leftUnread?: true;
  /**
   * When this worker first saw the document. Only a page first seen after another tab's
   * login began to be watched ends that login (ADR 0027).
   */
  seenAt: number;
  /**
   * When the document first announced a sign-in on its current path: a ready first step, a
   * sign-in form offered for generation or a sign-in entry. For the local log only
   * (`beforeShownMs`, ADR 0019).
   */
  shownAt?: number;
  /**
   * The time a login this document starts takes before it starts, for the local log (ADR
   * 0019): since when it waits for one, and its service and person time so far, such as
   * its first page's generation or an account pick. Shared with the same document's later
   * announcements, so time added to an earlier one counts too, unless its time starts
   * again.
   */
  timing: StartTiming;
  /**
   * A login started in this document since its time last started, so a sign-in it shows
   * again starts the time of its next login (ADR 0019).
   */
  loginStarted?: true;
  /**
   * This path was asked whether it only says its session timed out, or its one control was
   * pressed then (`leaveTimedOut`), so its entry is not pressed as well.
   */
  timedOut?: "asked" | "pressed";
  /** Why this document's sign-in entry was not pressed, each reason logged once at info. */
  entryRefusals?: string[];
  /**
   * This path shows only controls where a recipe's first step is stored, one of which may
   * open its form, and whether one is a passkey sign-in's (ADR 0031 amendment of 2026-12-25).
   */
  opens?: { passkey?: true | undefined };
  /**
   * The page showed a sign-in input, or a list of accounts, where its entry was stored: it is
   * taken as one without an entry (ADR 0031 amendment of 2026-12-25).
   */
  entryPast?: true;
  /**
   * Why the last check of this page, the new top page of a login's move to another origin
   * (ADR 0022), did not find the sign-in complete, for the log.
   */
  moveMiss?: MoveMiss;
  /** The HTTP error status this page was answered with, as that check read it (ADR 0029). */
  errorStatus?: number | undefined;
  /**
   * With `moveMiss` `sign-in-shown`: the page showed a code input, and neither a password
   * input nor a CAPTCHA (ADR 0022 amendment of 2026-12-25).
   */
  asksCode?: boolean;
  /** Probe build only: how many observations of the page a login got back, for its status. */
  observations?: number;
  /**
   * The tab's URL left this top document's path for another of its origin while the
   * document stayed the tab's, as a single-page site's routing in place (`ssoTabLoaded`):
   * the SSO method offer this announcement waits for, or is about to make, ends, and the
   * document is asked to announce again (#1847). A later announcement is a new object,
   * without the mark.
   */
  tabMoved?: true;
};

export /**
 * A tab's page on whose path a recipe generated as `confirm` or `unclear` starts, which
 * Pateat only watches (ADR 0035), for the log entry written when the tab leaves it.
 */
type ConfirmVisit = {
  document: LoginDocument;
  path: string;
  url: string;
  recipe: Pick<LoginRecipe, "id" | "revision" | "pageKind">;
  /** The recipe's first step, for the document to report once it shows. */
  first: LoginReadiness;
  /** The person submitted the page's form themselves (a trusted `submit` event). */
  submitted: boolean;
  /**
   * Once the page was logged `confirm-unsupported` or with a confirmation fill's rows:
   * resolves after the latest entry is written, to whether the tab's next page is read for
   * E1 (neither its own E1 nor E2 showed in the latest row that read the page).
   */
  logged?: Promise<boolean>;
  /** The page's last `shown` report on this path, for an entry logged after it. */
  shown?: Shown;
  /** The `not-started` details already logged for this visit, each logged once. */
  noted?: Set<string>;
  /** The details logged `unshown`, before the page reported its first step shown. */
  unshown?: Set<string>;
};

export /** Why a page offered for generation is not sent, for the log (ADR 0019). */
type GenerationMiss = "no-vault-match" | "vault-unavailable" | "connection-disabled";

export /**
 * Why a page is not offered for generation at all, for the log only: the origin's recipes
 * could not be read (`recipes-unread`), it is a code page that the judge is asked about
 * (`code-page`), or a recipe is on its path already: a sign-in that was not chosen, as where
 * several start (`path-start`), an entry (`path-entry`) or a verification (`path-confirm`);
 * `no-offer` for anything else.
 */
type OfferMiss =
  | "recipes-unread"
  | "code-page"
  | "path-start"
  | "path-entry"
  | "path-confirm"
  | "no-offer";

export /**
 * A page offered as a list of accounts (ADR 0028): its path, and without an email listed,
 * the short texts that may name an account by a username that is not an email, and why a
 * shown email address is not a list entry, for the log only.
 */
type ListOffer = {
  path: string;
  names?: string[] | undefined;
  other?: true | undefined;
  otherMiss?: OtherMiss | undefined;
  missed?: EntryMiss | undefined;
};

export /**
 * A saved link's field, or the only candidate without one, that a login reads only after the
 * master password (ADR 0061).
 */
type DetailWait = {
  detail: SignInDetail;
  itemId: string;
  fieldId: string;
  /** The waiting field's inputs, so its fill goes to that field and no other. */
  targets: LoginFieldTarget[];
  /** No saved link names the field: only a value that gives the detail for sure is filled. */
  proposed?: true;
};

export type DetailSourceField = DetailLink["source"]["field"];

export type Execution = {
  metadata: LoginAttemptMetadata;
  /** The links this login's `detail` fills used were already removed as refused (ADR 0061). */
  detailsForgotten?: Set<number>;
  /**
   * The question field each `detail` handler this login filled a secret question's answer
   * into read from, by handler (ADR 0061), also in its later documents (`keepAnswers`).
   */
  answers?: Map<number, DetailSourceField>;
  /**
   * The `detail` handler the watched login enters next, as the vault took the master password
   * it stopped for (ADR 0061 amendment of 2027-01-01), and the fill alone for a login that may
   * not enter it. Kept only until then.
   */
  unlocked?: { handler: number; offer: DetailOffer; fill: () => Promise<void> };
  /**
   * The fields that give a birth date or phone number without a link, by the candidates and
   * the vault they were read from (ADR 0061). Never a value.
   */
  givingFields?: Map<string, DetailCandidate[]>;
  /**
   * The secret questions the judge paired with the login item's custom fields on the page
   * at `path` (ADR 0061), for the popup to propose once the login stops at their handler.
   * Unconfirmed, so nothing is ever filled from them. Kept in memory only.
   */
  paired?: { path: string; questions: PairedQuestion[] };
  /** A chooser login's recipe (ADR 0028), whose list its first step clicks on. */
  chooser?: LoginChooserRecipe;
  /** A fill-only login's accounts and why its tab asks, offered once it ends (ADR 0021 D). */
  asked?: { candidates: PendingChoice["candidates"]; ask: AskReason };
  recipe: LoginRecipe;
  live: LiveDocument;
  running: boolean;
  /** Parked only on the passive, read-only page-change wait; no work is in flight. */
  fillWaiting?: true;
  /** The result waits for the person beside the form the `sent` route's press left shown. */
  addressWaiting?: boolean;
  /**
   * A code page the document drew after the login settled as unknown there is being read
   * (`drawnLate`): only a handler that types its code is entered, and into an empty input.
   */
  lateCode?: true;
  /** The paths of pages that said this login's code was refused: no app's code follows there. */
  codeRefusedAt?: Set<string>;
  /**
   * The path of the page read as the next one in place of a handler's whose button still shows
   * (`movedInPlace`), where the handler's page may still refuse what was typed.
   */
  nextInPlace?: string;
  /** The handler whose own path seemed to refuse its code, which keeps its click held. */
  heldRefused?: number;
  /** How many failures shown this run read; the document of each is read no further. */
  failures?: number;
  operation?: LoginOperation;
  /** `operation` was sent to the page, so its effect may have started. */
  delivered?: boolean;
  /** Saved only once this attempt reaches confirmed `authenticated`. */
  choice?: UnsavedChoice;
  /**
   * The login took a popup binding repair (ADR 0023): only its fenced save may write the
   * rewritten binding, so no `choice` is kept or derived again for it.
   */
  bindingRepair?: true;
  /**
   * The step index of a held click this document performed (ADR 0027): a handler's click
   * or the `passkey` route's. Its page is not judged while the clicked button still shows,
   * unless it is the next page, in place (`movedInPlace`).
   */
  heldClick?: number;
  /**
   * The held click was left to the person under a CAPTCHA (ADR 0029, S4): its button is
   * held for `CAPTCHA_WAIT_MS` rather than `HELD_CLICK_WAIT_MS` (amendment of 2026-12-19).
   */
  heldForCaptcha?: true;
  /** The site's sign-in entry was read beside the login's form (`metadata.captcha`). */
  entryRead?: true;
  /**
   * When the page's passkey button was pressed that led to no passkey request, or was found
   * missing, and in which document, once the login went on to its password from there (ADR
   * 0034 amendments of 2026-12-25 and 2026-12-30), or to the identifier that the view it opened
   * asks for (ADR 0027 amendment of 2026-12-30). Kept in memory: a request that still comes
   * in that document stops the login.
   */
  unasked?: { since: number; documentId: string };
  /**
   * The stay-signed-in press sent to the document, and how far the document's
   * authorization of its phases went: `spent` once its click was authorized.
   */
  stayOperation?: { operationId: string; handle: string; stage: "intent" | "pointer" | "spent" };
  /**
   * The document an SSO hop's step found the tab gone from (ADR 0026, amendment of
   * 2026-11-20): its reads there stop, and the tab's next page, or this document announcing
   * its new URL, resumes the login.
   */
  leftDocument?: LiveDocument;
  /**
   * The path the login's document showed when it was last observed, which a watch that
   * begins there keeps (ADR 0027 amendment of 2026-10-25).
   */
  readPath?: { documentId: string; path: string };
  /**
   * This document replaced the one a step was filled in, as after a reload, and that fill typed
   * nothing but the account identifier (`replacedFill`): a page that shows the step again may
   * get it once more (`REFILL`, ADR 0022 amendment of 2026-12-25). In memory only.
   */
  replacedFill?: true;
  /**
   * The elements of the step after an advance on the same path, as the document measured
   * them in the same task as the advance, just before it (ADR 0013): only elements that
   * were not usable then confirm it. Kept in memory and carried to the attempt's next
   * document, never stored.
   */
  inPlace?: { operationId: string; before: TargetState[] };
  /**
   * Likewise each other layout's next step on the advance's path, by the layout's key (ADR
   * 0060): only elements not usable then confirm a switch to that layout on that path.
   */
  siblingsInPlace?: { operationId: string; siblings: { layout: string; before: TargetState[] }[] };
  /**
   * Since when the page after the final `advance` step `operationId` has shown a sign-in
   * input on `path`, so the recipe may be continued there (ADR 0018). Kept in memory only.
   */
  qualified?: { operationId: string; path: string; since: number };
  /**
   * Since when this document, loaded, has looked like a known link page on `path` and shown no
   * password input, in a login that may type one (ADR 0092 amendment of 2026-12-25), nor, in
   * one whose stop lies just past its plan, a passkey request (amendment of 2026-12-26). Kept
   * in memory only.
   */
  linkPage?: { documentId: string; path: string; since: number };
  /**
   * The final `advance` step whose continuation this document will not send or take over
   * again: its request was spent or its answer could not be used (ADR 0018). Kept apart
   * from `qualified`, so a path change or a page that stops qualifying for a moment does
   * not clear it. Kept in memory only.
   */
  continuationRefused?: string;
  /**
   * The final `advance` click, by plan step, whose page this document will not send or
   * take over again in its place: its request was spent or its answer could not be used
   * (ADR 0018 amendment of 2026-11-03). Kept in memory only.
   */
  revealRefused?: number;
  /**
   * When the `passkey` route's answer to its page's own request went back (ADR 0034), or a
   * login's answer at its stop (ADR 0036). Kept per document in memory only, so a new
   * document or a worker restart counts as long after it.
   */
  answeredAt?: number;
  /**
   * The page did the passkey step the login stood at while this run was busy (ADR 0034
   * amendment of 2026-12-26), so its result is read once the run ends.
   */
  passkeyTaken?: true;
  /**
   * The step whose press the page did before it was sent, or while a CAPTCHA held it back,
   * when and where: it counts as sent once the running steps get to it.
   */
  passkeyPress?: { stepIndex: number; documentId: string; at: number };
  /** Ends the wait for the current step's elements, once the page did the step. */
  endStepWait?: () => void;
  /**
   * The path a login's answer at a stop just past its plan's last step was given on (ADR
   * 0036): with no step at the stop, the page held after the answer is the one on this
   * path, as the stop step's path is otherwise. Kept with `answeredAt`.
   */
  answeredPath?: string;
  /**
   * Why a continuation could not take a stop just past the plan's last step over (ADR 0036,
   * `continuedStop`), as `fills-lacking`: the `challenge` at that stop names it after
   * `password-empty:`. Kept in memory only, so a later document logs the bare reason.
   */
  stopMiss?: PasswordStopMiss;
  /** The login's item could not answer its page's own request; the login never asks again. */
  passkeyFailed?: true;
  /**
   * The recipe's rejection showed when the login fell back from the passkey answer to the
   * password (ADR 0034). It does not reject the password in this document until it has gone.
   */
  staleRejection?: true;
  /**
   * The top document whose judged page described nothing (`no-candidates`), as a page
   * still loading, and which was asked to say when it shows something (ADR 0027
   * amendment of 2026-11-04), or whose page showed a modal dialog in front of the route's
   * sign-in input hidden in a closed dialog and was asked to say when that modal closes
   * (ADR 0029 amendment of 2026-12-10). Kept in memory only.
   */
  emptyJudged?: string;
  /**
   * Why the latest page was not sent to the judge (`recipe.judge` `not-sent`), so a result
   * that settles as unknown there names `sign-in-shown` as its cause also when only a
   * route's sign-in input kept hidden held the page back (#1674). In memory only.
   */
  unjudged?: string;
  /** How many times that document was asked so (`DESCRIBED_WATCHES`). In memory only. */
  emptyWatches?: { documentId: string; count: number };
  /**
   * The first handler, in entry order, on the path the latest handler reading was of
   * that this login has not run yet and that the page did not show as it needs, with why
   * (`not-shown`, #1381). It is logged only once the login leaves the page to the person,
   * or at once in a watch, so a page read while it still renders logs nothing when its
   * handler is entered after all. In memory only.
   */
  handlerMiss?: {
    documentId: string;
    path: string;
    handler: number;
    kind: string;
    steps: number;
    why: string;
  };
  /**
   * The `code-destination` handler whose page the latest handler reading found to offer no
   * single address or number (ADR 0092 amendment of 2026-12-24). In memory only.
   */
  destinationMiss?: { documentId: string; path: string; handler: number };
  /**
   * The page that has its code sent compares the address it shows, also one it draws only
   * later, with the item's username (ADR 0092 amendment of 2026-12-30).
   */
  comparesDestination?: boolean;
  /** The vault read made just before a step was sent, for its page's first question (`mayRun`). */
  deliveryCheck?: { operationId: string; since: number; until: number };
  /**
   * The document whose code input was waited for after the login pressed the button that has
   * its page send the code (`codeFieldAgain`, ADR 0092 amendment of 2026-12-25), so once each.
   * In memory only.
   */
  codeFieldWaited?: string;
  /**
   * The document, step and path last looked at for a passkey button the login did not find
   * (ADR 0036 amendment of 2026-12-25), so each is read for one once. In memory only.
   */
  passkeyLooked?: string;
  /**
   * The document and step where the login looked for a passkey button to press instead and
   * found none: its step then waits for a form that asks for no identifier it does not type
   * (ADR 0049 amendment of 2026-12-25). In memory only.
   */
  passkeyDeclined?: string;
  /** The `handlerMiss` keys already logged, so each is logged once. In memory only. */
  handlerMisses?: Set<string>;
  /**
   * That document since said it shows something: it is read once more as the tab's next
   * page, though the watch began there. Kept in memory only.
   */
  described?: string;
  /**
   * The watched top document asked to say when its code field changes (`login.code.watch`,
   * ADR 0027 amendment of 2026-11-17), and how many times it was asked (`CODE_WATCHES`).
   * Kept in memory only, so a restarted worker asks again, up to `CODE_WATCHES` times more,
   * against the digest the watch kept.
   */
  codeWatches?: { documentId: string; count: number; armed: boolean };
  /**
   * The step whose elements the login last waited for in this document (`noteStepWait`, ADR
   * 0041 amendment of 2026-12-25): `since` is when its first wait began, on any try, and
   * `pressed` that the person made a step of their own since. In memory only.
   */
  stepWait?: {
    documentId: string;
    stepIndex: number;
    since: number;
    pressed: boolean;
    /**
     * Set once the page was claimed for repair as the step's element was missing
     * (`repairMissingStep`): the layout it is of, the layouts of the recipe known by then,
     * and the inputs the login filled on the page before the step (`leftAsFilled`).
     */
    repair?: { layout: string; known: string[]; filled: LoginTarget[] };
    /** Why the login leaves that page, last found, which is logged once. */
    changed?: "person-step" | "fields-changed";
  };
  /**
   * That document since said its code field changed: its page is read once more as the
   * tab's next page, though the watch began there, and the next ask compares with the
   * digest it reported (`digest`). Kept in memory only.
   */
  codeChanged?: { documentId: string; digest: string };
};

export /**
 * A top document's own `conditional` passkey request, waiting for the login of that
 * document (ADR 0034). `settle` answers it once and says whether it still waited.
 */
type ParkedRequest = {
  tabId: number;
  origin: string;
  documentId: string;
  /** Whether its tab is incognito, as its sender or the tab says; absent when not known. */
  incognito?: boolean;
  since: number;
  /**
   * The path its tab showed when it came (`observedPath` of the tab's committed URL, which
   * follows a same-document move); absent when the tab showed another origin or could not
   * be read. It is answered only while the tab still shows that path (ADR 0034 amendment
   * of 2026-11-17).
   */
  path?: string;
  /** The login of its document was seen running, so its end decides the request. */
  during?: true;
  /**
   * Its document was asked for an account (ADR 0021 D, ADR 0062), so it waits for the
   * pick while the tab asks.
   */
  asked?: true;
  /**
   * Its document was offered a popup choice outside an ask in which an item holds a
   * discoverable passkey, so it waits for the pick while that choice is offered (ADR 0034).
   */
  picking?: true;
  /**
   * When a pick for its document started no login, or the choice it waited for went away;
   * it waits briefly for the choice again.
   */
  dropped?: number;
  /**
   * When its document last waited for a repair or was asked to announce again for it, from
   * which a login of the document may still take `REQUEST_START_WAIT_MS` to start.
   */
  restarted?: number;
  /**
   * It names its credentials and no recipe starts on its path: once no login of its tab
   * runs to answer it, it is answered by the passkey it names instead of being handed on,
   * when it follows the person's own sign-in step (ADR 0034 amendment of 2026-11-17).
   */
  named?: true;
  settle(decision: ConditionalDecision): boolean;
};

export /**
 * The person's own sign-in step in a tab's top document (ADR 0034 amendment of
 * 2026-11-17): a form with an identifier or a password input sent by a trusted submit,
 * Enter or click under transient activation, on `path` of `documentId`, at `at`. `next` is
 * the tab's next top document of the origin after it, once one announced or asked.
 */
type PersonStep = {
  documentId: string;
  path: string;
  at: number;
  next?: string;
};

export /**
 * A popup choice offered to a tab's top document outside an ask, on a recipe without a
 * passkey button (ADR 0034): whether one of its items holds a discoverable passkey, checked
 * once while a conditional request of that document waits. Kept in memory only.
 */
type ChoicePasskeys = {
  /** The choice it describes, as `choiceKey` names it. */
  key: string;
  /** The document the choice was offered to. */
  documentId: string;
  /** Unset until the check ends. */
  holds?: boolean;
  checking?: true;
  /** A site default was saved for the origin since, which ends the choice. */
  defaulted?: true;
};

export /**
 * Where one recipe starts: its start path and the first step of each of its routes and
 * variants, all on that path (ADR 0027).
 */
/**
 * Where a recipe starts: its first steps, or for a chooser recipe (ADR 0028) `list`, the
 * list's own buttons, when it shows the list of accounts, and as its steps the first step
 * of each branch a login may start on there without a click.
 */
/**
 * One layout a new login may run (ADR 0060), in the order it is tried, with the later
 * steps that show of it when the login starts at one (ADR 0049).
 */
/**
 * Where a login may start later in its recipe (ADR 0049): each variant's showing steps, in
 * order, `partial` holding `variant:index` for a step that shows only with its password
 * fields alone, and whether the start page's passkey button shows beside them.
 */
type LaterStart = { variants: Map<number, number[]>; partial: Set<string>; button: boolean };

export type LayoutChoice = {
  recipe: LoginRecipe;
  later?: LaterStart | undefined;
  /** The layout's handler a login starts at (ADR 0049, 2026-12-19, 2026-12-24). */
  handler?: number | undefined;
};

export /**
 * A keypad fill whose page told of its first key press (ADR 0067): its operation and plan
 * step, and whether it went in.
 */
interface KeypadPress {
  operationId: string;
  stepIndex: number;
  filled?: true;
}

export /** What a page without a recipe is sent with: its slots and the items that matched it. */
type GenerationScope = {
  /** The built-in slots a matching item can fill. */
  slots: SemanticSlot[];
  /** One slot per custom field a matching item allows, numbered over all of them. */
  offers: CustomFieldOffer[];
  items: {
    connection: VaultConnectionMetadata;
    item: VaultCatalog["connections"][number]["items"][number];
  }[];
  /**
   * For a frame's page: the items that match the frame's URL but not the tab's, which the
   * page is not sent for but whose usernames are hidden from it too (ADR 0086).
   */
  frameOnly?: GenerationScope["items"];
  settings: SettingsSnapshot["settings"];
  catalog: VaultCatalog;
  /** Every enabled connection answered and every item's URI rules were evaluated. */
  complete: boolean;
  /** An enabled connection did not answer, so an account it holds may match too. */
  unavailable?: true;
  /**
   * An item that matches the page (or may) was left out as one this device may not use
   * (`findLiveSiteCandidates`). A connection this device does not use is never searched.
   */
  leftOut?: true;
};

export /** The items that matched a page and the settings they were matched under. */
type VaultMatch = Pick<GenerationScope, "items" | "settings" | "catalog" | "unavailable">;

export type Choice = {
  connectionId: string;
  itemId: string;
  saved: boolean;
  /**
   * How the account was chosen: the saved site default, the only provider URI match
   * (ADR 0013) or a pick in the popup; with how many candidates there were.
   */
  source: AccountSource;
  candidates?: number;
  pick?: PickedAccount;
  /** With `site-value`: of the login that moved the tab here (ADR 0028, 2026-12-26). */
  moved?: true;
  /** While the tab asks: fill the page without any step with an effect (ADR 0021 D). */
  fillOnly?: true;
  /** With `fillOnly`: the accounts the tab offers once the fill ends. */
  asked?: PendingChoice["candidates"];
};

export /** `noUriMatch` marks a refusal because no vault item matches the page, or the saved
 * default's item no longer does, which a vault sync may change; it is logged as the
 * refusal's `no-uri-match` detail and never answered to the page. */
type Refusal = {
  reason: string;
  candidates?: PendingChoice["candidates"];
  /** The tab asks for an account, with `candidates` (ADR 0021 D, ADR 0062). */
  ask?: true;
  /** Automatic login of the site is paused; the candidates are offered (ADR 0062). */
  paused?: true;
  noUriMatch?: true;
  /** An agent named several accounts that match, or one that may not be used (ADR 0093). */
  named?: true;
  /**
   * For `vault-unavailable`, a value-free code for why, for the log (`unsearchedCode`), or
   * `site-default-account-unknown`.
   */
  detail?: string;
};

export type Authorized = {
  connection: VaultConnectionMetadata;
  binding: LoginAccountBinding;
  /** The account's allowed field IDs and the synced bindings it was authorized with. */
  fieldIds: string[];
  bindings: SavedLoginBinding[];
  /** The settings and whole catalog it was authorized with, for linked details (ADR 0061). */
  settings: LocalSettings;
  catalog: VaultCatalog;
};

export type DetailHandler = Extract<LoginHandler, { kind: "detail" }>;

export type Readiness = {
  ok: boolean;
  reason?: string;
  starts?: LoginReadiness[];
  generate?: true;
  entry?: true;
  /** A recipe generated as `confirm` or `unclear` starts here: its first step (ADR 0035). */
  confirm?: LoginReadiness;
  /** The document goes on looking for a registration's inputs (ADR 0018, 2026-12-30). */
  registration?: true;
};

export type Announced = { path: string } | undefined;

/** A sign-in input shown on `path`, as `login.document.ready` reports it. */
export type SignInShown = {
  path: string;
  identifier?: true | undefined;
  passkey?: true | undefined;
  /** The password inputs of a registration page (ADR 0018 amendment of 2026-12-30). */
  registration?: [LoginFieldTarget, LoginFieldTarget] | undefined;
};

export type Unoffered = { path: string; why: (typeof unofferedReasons)[number] } | undefined;

export /**
 * A `shown` report: a sign-in input shown without a ready first step, with what the first
 * steps missed (ADR 0041), or `amount` on a page Pateat does not fill (ADR 0035).
 */
type Shown = {
  path: string;
  amount?: boolean | undefined;
  miss?: StartMiss | undefined;
  later?: ShownLater | undefined;
  accounts?: true | undefined;
  /** The short texts that may name one, beside a control for another account. */
  names?: string[] | undefined;
  /** Only a passkey sign-in shows, with no field to fill (ADR 0049 amendment of 2026-12-25). */
  passkey?: true | undefined;
  /** Only controls show, one of which may open the form (ADR 0031 amendment of 2026-12-25). */
  opens?: { passkey?: true | undefined } | undefined;
};
