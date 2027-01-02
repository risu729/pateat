import {
  type AttemptTimes,
  type LoginAttemptMetadata,
  type LoginHandler,
  type ChooserClick,
  type PageKind,
  type LoginRoute,
  type LogoutPurpose,
  type LoginDetail,
  type SignInDetail,
} from "@pateat/contracts";
import type { AttemptSpans } from "./spans";
import type { AttemptMethods } from "./methods";
import type { ConfirmStop, NoAccount } from "./confirm-state";
import type { ServiceTiming } from "../../service/transport";
import { type ListMissReport as ListMiss, type LaterMiss } from "../wire";
import { type AskReason } from "../choice-wire";
import { type PauseLength } from "../pause";
import { decideSignInState, type ReshownMiss, type SignInSigns } from "../sign-in-state";
import type { AlertMiss } from "../../page/sign-in-state";
import { type LogoutSource } from "../switch";
import type { LeftOutCards } from "../detail-wire";
import type {
  AccountSource,
  AdvanceMiss,
  MoveMiss,
  PolicyChangeCause,
  RouteChange,
  StopCause,
} from "./report-causes";
import type {
  GenerationOutcome,
  PageSampleOutcome,
  RecipeRepairClaim,
  UsernameTooLong,
} from "./report-outcomes";

export type {
  AccountSource,
  AdvanceMiss,
  GenerationHold,
  MoveMiss,
  PolicyChange,
  PolicyChangeCause,
  RouteChange,
  StopCause,
} from "./report-causes";
export type {
  EntryGenerationOutcome,
  GenerationOutcome,
  PageSampleOutcome,
  RecipeRepairClaim,
  ServiceTimed,
  UsernameTooLong,
} from "./report-outcomes";

/**
 * A value-free account of what the runtime decided, for the local log (ADR 0019). The
 * origin and recipe ID are reduced there; no account ID is included, and the only item ID,
 * a `start`'s, is logged as a pseudonym.
 */
export type LoginReport = (
  | {
      type: "attempt";
      tabId: number;
      origin: string;
      recipeId: string;
      /** The recipe revision the login runs. */
      recipeRevision: number;
      /**
       * The layout the login runs (ADR 0060), and for a chooser login (ADR 0028) the branch
       * whose route it runs, as `recipeBranch` names them.
       */
      branch?: string;
      /** The route and password variant the login took when it started (ADR 0027). */
      route: LoginRoute;
      variant?: number;
      state: LoginAttemptMetadata["state"];
      stepIndex: number;
      stepCount: number;
      /** The current step's kind and effect, and the entered handler it belongs to. */
      operation?: string;
      effect?: string;
      handler?: number;
      outcome?: string;
      /** An undecided page ended the login without a confirmed sign-in (ADR 0029). */
      unconfirmed?: true;
      /**
       * The login had completed, and the document it completed in showed the sign-in form
       * again soon after: its result is corrected to this one (ADR 0029, amended
       * 2026-11-03). Its times were logged, and sent, with the completion.
       */
      corrected?: true;
      /**
       * For a `policy-changed` outcome: its cause, and a refused plan's reason. For a login
       * that failed or was cancelled: why, as the worker or the page saw it (ADR 0019).
       */
      cause?: PolicyChangeCause | StopCause;
      /** Zero-based fill-step field index; codes and counts only (ADR 0010). */
      fieldIndex?: number;
      reason?: string;
      /** The result of the current effect step just settled as unknown (`unknown-submit`). */
      settled?: true;
      /** The login is watched for its result (ADR 0027): its watch has not ended. */
      watched?: true;
      /** A new document of the tab resumed the attempt without changing its state or outcome. */
      repeat?: true;
      /**
       * A repeat its document already logged with the same state and outcome, as when a
       * restarted worker admits the page again: the local log leaves it out (ADR 0019,
       * amended 2026-12-10).
       */
      logged?: true;
      /**
       * Nothing was submitted yet, and the login is still in the document it began in, so
       * the page is the one it started on or the same document after a fill (ADR 0066).
       */
      unsubmitted?: true;
      /**
       * A fill-only login of a tab that asks (ADR 0062 B), whose log lines stay on the device
       * (ADR 0066). Its `reason` is `fill-only` too, unless a stop names another.
       */
      fillOnly?: true;
      fillMode?: "sign-in-fill";
      fillExpired?: true;
      /** A sign-in fill filled its last safe field; the person goes on (ADR 0035). */
      fillDone?: true;
      permissionSource?: "site" | "default";
      /** Why the login just changed route (ADR 0034). */
      routeChange?: RouteChange;
      /**
       * The layout the login ran until it just switched to `branch`'s, where the layouts of
       * its recipe part (ADR 0060).
       */
      layoutFrom?: string;
      /**
       * The login stops before the password its item lacks (`password`, ADR 0036), or just
       * past the steps of the layout its passkey button led to (`passkey-button`, ADR 0060
       * amendment of 2026-11-18), where its page's passkey request is answered.
       */
      stop?: "password" | "passkey-button";
      /** For a login that just ended, signed in or blocked: how long it took (ADR 0019). */
      times?: AttemptTimes;
      /**
       * With `times`: where the login's own time went, for the local log and the login record
       * (ADR 0019, ADR 0055).
       */
      spans?: AttemptSpans;
      /**
       * With `times`: which sign-in method the login used beside those its item holds, for
       * the login record (ADR 0055, amendment of 2026-11-18).
       */
      methods?: AttemptMethods;
      /**
       * The IdP's own login inside an SSO flow (ADR 0026, amendment of 2026-11-18): logged on
       * the device only. It sends no record or result and shows nothing on the badge; its
       * parent stands for the login.
       */
      ssoChild?: true;
    }
  | {
      /**
       * A login that did not use a passkey or SSO method its item holds, for a reason that
       * may be a bug (ADR 0066, amendment of 2026-11-18): codes only.
       */
      type: "route";
      tabId: number;
      origin: string;
      recipeId: string;
      recipeRevision: number;
      layout?: string;
      route: string;
      /** `loginMethodList` of what the login used and of what its item holds. */
      used: string;
      held: string;
      why: string;
      outcome?: string;
    }
  | {
      type: "refused";
      tabId: number;
      origin: string;
      reason: string;
      /** The refused document is a frame, not the tab's page. */
      frame?: true;
      /**
       * For `no-route` on a recipe with several password variants: why its first variant
       * did not fit, such as `binding-not-found` (ADR 0027). For `account-asked`, why the
       * tab asks ({@link AskReason}); for `not-started`, why a shown sign-in input did not
       * start a login.
       */
      detail?: string;
      /**
       * For `account-ambiguous`, `account-asked` and `relogin-limit`: how many accounts the
       * tab may ask with.
       */
      candidates?: number;
      /**
       * For `not-started` with `confirm-unsupported`: the recipe generated as `confirm` or
       * `unclear` that starts on the page, and its kind (ADR 0035); with
       * `first-step-missing`, the recipe whose first step missed.
       */
      recipeId?: string;
      recipeRevision?: number;
      pageKind?: PageKind;
      permissionSource?: "site" | "default";
      /**
       * For `confirm-fill` and how its fill ended (`confirm-filled`, `confirm-fill-kept`,
       * `confirm-fill-stopped`): whose account fills, the tab's
       * confirmed login's, the person's **Fill** pick's (ADR 0035, amended 2026-11-17),
       * the one account the page shows (amended 2026-11-22) or the page's only matching
       * account (amended 2026-12-10), or `reset` on a page that resets a password (amended
       * 2027-01-02).
       */
      accountSource?: "login" | "pick" | "shown" | "only" | "registration" | "reset";
      /**
       * For `confirm-fill-stopped` and `registration-fill-stopped`: where the fill stopped
       * (ADR 0035, #1761); on a page that resets a password also the reason that no account
       * of it is known, as a login's refusal has it.
       */
      stoppedAt?: ConfirmStop | NoAccount;
      /**
       * How the fill of a registration page ended (`registration-filled` or
       * `registration-fill-stopped`, ADR 0018 amendment of 2026-12-30); logged on the device
       * only.
       */
      registrationFill?: true;
      /**
       * For a confirmation fill's rows logged at its end because the page never reported
       * its first step shown: they carry none of the page's fields.
       */
      unshown?: true;
      /**
       * Also for `confirm-unsupported`, what the page showed for the evaluation of page
       * kinds, never a value or page text (ADR 0035): whether an amount shows in the form of
       * its first step (absent when that step is in no form), whether a signed-in marker of
       * the origin's recipes shows (ADR 0029's E1), whether a matching item's username shows
       * in the header or navigation (E2, absent when the usernames could not be read), and
       * the URL of the tab's previous page of the origin.
       */
      amount?: boolean;
      e1?: boolean;
      e2?: boolean;
      previousUrl?: string;
      /**
       * For `not-started`: the later steps watched on the page's path (ADR 0049), how many,
       * how many with their password alone, and the furthest check they reached
       * (`LaterMiss`).
       */
      laterSteps?: number;
      laterPartial?: number;
      laterMiss?: LaterMiss;
      /**
       * For `first-step-missing`: a first step that types a password and no identifier
       * showed on a form that also asks for one (`StartMiss.identifier`, ADR 0049).
       */
      startMiss?: "identifier";
      /**
       * For `not-started` with `no-recipe-on-path`: why the page was not sent for generation,
       * the reason and detail of its skipped `recipe.generate` or an {@link OfferMiss}.
       */
      unsent?: string;
      /** The same reason was already logged for this page (ADR 0019). */
      repeat?: true;
      /**
       * The page is not login-related: its origin has no recipe and no login runs in the
       * tab, or the tab no longer shows it, so the refusal is ordinary browsing (ADR 0019).
       */
      unrelated?: true;
    }
  | {
      /** A new login started (ADR 0019). */
      type: "start";
      tabId: number;
      origin: string;
      recipeId: string;
      /** The recipe revision the login runs. */
      recipeRevision: number;
      /** The layout of the recipe the login runs (ADR 0060); absent for one without layouts. */
      layout?: string;
      /** How many layouts of the recipe it chose among, when more than one (ADR 0060). */
      layouts?: number;
      route: LoginRoute;
      variant?: number;
      /** How the account was chosen; absent in the probe build. */
      account?: AccountSource;
      /** For an account found by URI match: the candidate count. */
      candidates?: number;
      /** For an account found by URI match: the item, logged only as a pseudonym. */
      itemId?: string;
      /** Why a password went before the item's SSO method (`SsoNativeChoice.ssoMiss`). */
      ssoMiss?: string;
      /**
       * The login fills the page without pressing anything while its tab asks for an
       * account (ADR 0021 D).
       */
      fillOnly?: true;
      fillMode?: "sign-in-fill";
      fillExpired?: true;
      permissionSource?: "site" | "default";
      /** The later step of its variant the login started at (ADR 0049). */
      startStep?: number;
      /** It started at that step with the step's password fields alone (ADR 0049). */
      startPartial?: true;
      /**
       * The recipe's `passkey` handler the login started at, because the page showed it
       * alone (ADR 0049 amendment of 2026-12-19); `startStep` is then the handler's step.
       */
      startHandler?: number;
      /**
       * For a login on a chooser's list (ADR 0028): what it clicks there, or `none` when
       * it ends `account-not-listed`; `other-shown` or `account-shown` when its path
       * showed that branch's form instead, so it clicked nothing there.
       */
      click?: ChooserClick | "none";
      /** With `none`: what the list showed, without any name or address. */
      listMiss?: ListMiss;
    }
  | {
      /**
       * The tab closed while its login of the origin had not ended (ADR 0019, amended
       * 2026-11-04): the login ends there, and its record no longer holds the site in other
       * tabs (ADR 0022). What it had reached is named as its last `attempt` line did.
       */
      type: "attempt-closed";
      tabId: number;
      origin: string;
      recipeId: string;
      recipeRevision: number;
      route: LoginRoute;
      state: LoginAttemptMetadata["state"];
      stepIndex: number;
      stepCount: number;
      outcome?: string;
      /** The result had settled as unknown (`unknown-submit`). */
      settled?: true;
      /** The login's result was still watched when its tab closed. */
      watched?: true;
      /** Nothing had been submitted yet (ADR 0066). */
      unsubmitted?: true;
      /** A fill-only login of a tab that asks (ADR 0062 B). */
      fillOnly?: true;
      fillMode?: "sign-in-fill";
      fillExpired?: true;
      permissionSource?: "site" | "default";
      cause: "tab-closed";
    }
  | {
      /**
       * The tab stopped asking for an account of the origin after a rejection or a stopped
       * login (ADR 0021 D), because it closed. After a rejection, the origin's other tabs
       * stop asking with it unless `elsewhere`; a stopped login asked in its own tab only.
       */
      type: "ask-ended";
      tabId: number;
      origin: string;
      ask: "rejected" | "stopped-login";
      cause: "tab-closed";
      /** Another tab still asks after the site rejected its own login of the origin. */
      elsewhere?: true;
    }
  | {
      /**
       * Automatic login of a registrable site was paused or resumed from the popup, or its
       * pause ended because a login picked in the popup authenticated (ADR 0062). `origin`
       * is the page's the pause was set from or the picked login's.
       */
      type: "pause";
      tabId: number;
      origin: string;
      action: "paused" | "resumed" | "picked";
      /** For `paused`: the length the person chose. */
      length?: PauseLength;
      /** The pause is the incognito windows'. */
      incognito?: true;
    }
  | {
      /**
       * The tab left a page logged `not-started` with `confirm-unsupported`, for its next
       * page or by closing (ADR 0035). `url` is that page's.
       */
      type: "confirm-left";
      tabId: number;
      origin: string;
      recipeId: string;
      recipeRevision: number;
      pageKind: PageKind;
      /** The person submitted the page's form themselves: a trusted `submit` event. */
      personSubmitted: boolean;
      /**
       * For a page that showed neither E1 nor E2 (E2 also when unread), read as the
       * `signedIn` false its generation request carried: whether the tab's next page shows a
       * signed-in marker of the origin's recipes (E1). Absent when the tab closed or its next
       * page was not read.
       */
      nextE1?: boolean;
    }
  | {
      /**
       * Whether an automatic or picked account choice was saved after the login
       * authenticated (ADR 0013), and why not.
       */
      type: "choice";
      tabId: number;
      origin: string;
      outcome:
        | "saved"
        | "already-saved"
        // The origin has another account saved, which only a pick in the popup replaces.
        | "default-kept"
        | "account-changed"
        | "login-in-progress"
        | "settings-unavailable"
        | "write-failed";
    }
  | {
      /**
       * What the toolbar popup was told about a tab's account choice (ADR 0021), logged when
       * it changes for the tab: offered with how many accounts, or none, with the tab's
       * login record and the page's last answer that explain why.
       */
      type: "popup";
      tabId: number;
      origin: string;
      choice: "offered" | "none";
      candidates?: number;
      /** Why the tab asks for an account (ADR 0021 D, ADR 0062). */
      ask?: AskReason;
      /** Automatic login of the site is paused (ADR 0062). */
      paused?: true;
      held?: true;
      /** The site rejected another tab's login, so the popup chooses no account. */
      rejectedElsewhere?: true;
      /** The choice waits in a frame of the tab's page, for the frame's origin (ADR 0086). */
      frame?: true;
      recordState?: string;
      recordOutcome?: string;
      pageReason?: string;
    }
  | {
      /**
       * The popup's list for a card detail a `detail` handler asks for, logged when it
       * changes for the tab (ADR 0061 amendment of 2026-12-24): how many cards it lists and
       * how many it leaves out, by why, counted from the device's catalog. Kept local.
       */
      type: "detail-offer";
      tabId: number;
      origin: string;
      detail: LoginDetail;
      listed: number;
      left: LeftOutCards;
    }
  | {
      /** An exception stopped a login; only its class name and message are passed on. */
      type: "exception";
      tabId: number;
      origin: string;
      recipeId: string;
      /** The recipe revision the login runs. */
      recipeRevision: number;
      route: LoginRoute;
      /** The state the login was left in, and the step it stopped at. */
      state: LoginAttemptMetadata["state"];
      stepIndex: number;
      /** As for `attempt`: nothing was submitted yet, in the document the login began in. */
      unsubmitted?: true;
      /** As for `attempt`: a fill-only login of a tab that asks (ADR 0062 B, ADR 0066). */
      fillOnly?: true;
      fillMode?: "sign-in-fill";
      fillExpired?: true;
      permissionSource?: "site" | "default";
      name: string;
      /** Logged only when it is one of Pateat's own error codes. */
      message?: string;
      /** Logged as the extension's own file positions only (ADR 0019). */
      stack?: string;
    }
  | {
      type: "generation";
      tabId: number;
      origin: string;
      /** `sent` when the page went out; the outcome follows unless no answer came (ADR 0019). */
      outcome: GenerationOutcome["outcome"] | "sent";
      /** Unless a recipe came back: the refusal or failure code, or why nothing was sent. */
      reason?: string;
      /** For refused model output: which check refused it, and why. */
      check?: "json" | "schema" | "plan";
      detail?: string;
      path?: string;
      /**
       * For the page after a recipe's final `advance` step (ADR 0018): the recipe and the
       * revision it continues, and for a returned recipe whether this login took it over.
       */
      recipeId?: string;
      baseRevision?: number;
      takenOver?: boolean;
      /**
       * For a returned recipe this login did not take over: a value-free code for why, such
       * as the plan's refusal (`binding-slots-mismatch`, `field-missing`) or
       * `settings-revision` (ADR 0019).
       */
      notTakenOver?: string;
      /**
       * `accounts` for a page that lists accounts (ADR 0028), `entry` for a page sent as a
       * site's sign-in entry (ADR 0031), `other` for a form shown on a chooser's path sent
       * as its `other` branch's first page (ADR 0028), `repair` for a stale recipe's start
       * page sent to add a layout, with the recipe and the revision it repairs (ADR 0041).
       */
      page?: "accounts" | "entry" | "other" | "repair";
      /** A returned route recipe's page kind (ADR 0035). */
      pageKind?: PageKind;
      /** The `signedIn` hint the request carried (ADR 0035). */
      signedIn?: boolean;
      /**
       * For a page the model abstained on for want of evidence, or a repair not sent for it
       * (`username-too-long`): the saved username is too long for its account fields. For the
       * popup only; the log leaves it out.
       */
      usernameTooLong?: UsernameTooLong;
      /**
       * The model made no recipe (`invalid-output` or `no-login-form`) of a first page that
       * registers an account (ADR 0018 amendment of 2026-12-30).
       */
      registrationPage?: true;
      /** How long the request took, once it was answered or failed (ADR 0019). */
      timing?: ServiceTiming;
    }
  | {
      /**
       * A login's tab moved to a page of another origin that did not complete it (ADR
       * 0022), and why; `origin` is that page's. Logged when the move ends the login, or,
       * with `kept`, when the page went away before it was read and the tab's next page is
       * checked instead. A move the judge decided is logged as `judge` instead.
       */
      type: "move";
      tabId: number;
      origin: string;
      recipeId: string;
      recipeRevision: number;
      route: LoginRoute;
      reason: MoveMiss;
      /** A frame of the new page announced first; only the top page reads the sign-in. */
      frame?: true;
      kept?: true;
    }
  | {
      /**
       * The authenticator app's code on a page of another origin of the login's site (ADR
       * 0022 amendment of 2026-12-25); `origin` is that page's. `held` when the page holds
       * the login; `typed` once the code went in, with where its input came from, `kept` in
       * the recipe or `learned` from the judge; `sent`, `pressed` with its button or by the
       * `page` itself; `signed-in` when the page itself turned quiet; `refused`, with why,
       * when nothing was typed; and `unanswered` when the page took the code and the login
       * then ended there. Never a code, a value or an element.
       */
      type: "moved-code";
      tabId: number;
      origin: string;
      recipeId: string;
      recipeRevision: number;
      outcome: "held" | "typed" | "sent" | "signed-in" | "refused" | "unanswered";
      reason?: string;
    }
  | {
      type: "judge";
      tabId: number;
      origin: string;
      recipeId: string;
      recipeRevision: number;
      route: LoginRoute;
      /**
       * `sent` when the page goes out; the service's verdict when it answers; `not-sent`,
       * with the reason, when the page is not sent or could not be described for it.
       */
      verdict:
        | "sent"
        | "not-sent"
        | "signed-in"
        | "rejected"
        | "challenge"
        | "optional"
        | "unclear"
        | "retry";
      reason?: string;
      /** For a returned revision: whether this login took it over. */
      takenOver?: boolean;
      /** A page of a watched login, judged from the watch's own pages (ADR 0027). */
      watched?: true;
      /** A code page no login runs on, judged so that one may start (ADR 0049, 2026-12-25). */
      codePage?: true;
      /**
       * The page went with `rejudge`: a page with no sign whose route input is hidden in a
       * closed dialog, watched or not (ADR 0029 amendment of 2026-12-10).
       */
      rejudge?: true;
      /**
       * The page is the document of the `sent` route's press, with its form hidden: only the
       * address was submitted there (ADR 0029 amendment of 2026-12-24).
       */
      addressOnly?: true;
      /**
       * The judge could not decide a page with no sign and no evidence, or found it an
       * optional page after the sign-in, so the login completed on it (ADR 0029, ADR 0065);
       * with `not-sent` `no-candidates`, a page of click layers only completed it
       * unconfirmed without a request (ADR 0029 amendment of 2026-11-28).
       */
      completed?: true;
      /**
       * The page's description left out a disabled field that may not be a sign-in field,
       * so only `signed-in` completes the login on it (ADR 0029).
       */
      disabledLeftOut?: true;
      /**
       * Why an answer that would have completed the login, undecided or optional, did not:
       * the page's description left out a disabled field (ADR 0029), a route's sign-in
       * input is kept hidden on it (`hidden-field`: in a new document after the login's own
       * step, on a code page, or in a closed dialog on a page with no sign; ADR 0029
       * amendments of 2026-11-21, 2026-11-22 and 2026-12-10; also for `signed-in` where the
       * `sent` route's press hid it, amendment of 2026-12-24), or the login stopped before
       * the password its item lacks, which an undecided answer never completes (ADR 0036).
       */
      notCompleted?: "disabled-left-out" | "hidden-field" | "password-empty";
      /**
       * For `not-sent` `no-candidates`: the first condition that kept the page from
       * completing the login unconfirmed (ADR 0029 amendment of 2026-11-28), as `layers`
       * when it shows no click layer only, or `again` when the fresh reading did not hold.
       */
      emptyMiss?: string;
      /**
       * The page is on another origin, which a login's tab moved to right after one of its
       * steps, on any route (ADR 0022); `origin` is that page's.
       */
      moved?: true;
      /**
       * The page of a login's stop before its item's missing password, judged for a passkey
       * button beside the password field (ADR 0036, owner 2026-10-13 05:39 UTC).
       */
      stop?: "password";
      /**
       * The page still shows the route's sign-in form beside another form, judged for a
       * `detail` handler only (ADR 0061).
       */
      beside?: true;
      /** How long the request took, once it was answered or failed (ADR 0019). */
      timing?: ServiceTiming;
    }
  | {
      /**
       * A repeat login's signed-in page sample (ADR 0029): `sent` just before it leaves the
       * device, then the answer, or `not-sent` with why when one was due.
       */
      type: "sample";
      tabId: number;
      origin: string;
      recipeId: string;
      recipeRevision: number;
      route: LoginRoute;
      outcome: "sent" | Exclude<PageSampleOutcome["outcome"], "not-due">;
      reason?: string;
    }
  | ({
      type: "state";
      tabId: number;
      origin: string;
      recipeId: string;
      /** The recipe revision the login runs. */
      recipeRevision: number;
      route: LoginRoute;
      /** What ADR 0029 would do with the page; logged only (delivery 1). */
      decision: ReturnType<typeof decideSignInState>;
      /** The HTTP status of an error page the site answered the submission with. */
      errorStatus?: number;
      /** A later page of an attempt whose result already settled as unknown. */
      settled?: true;
      /** Why S1 was not read as the sign-in form shown again, when it holds without it. */
      reshownMiss?: ReshownMiss;
      /** Why F2 does not hold on the sign-in form shown again. */
      alertMiss?: AlertMiss;
    } & SignInSigns &
      Partial<AdvanceMiss>)
  | {
      /**
       * A site's sign-in entry (ADR 0031): `pressed`; `refused` with the check before the
       * press that failed, or `unconfirmed` for a press the page never answered; `blocked`
       * with why the page after the press blocked the recipe revision (`left-site`,
       * `no-sign-in`, `sign-up`), and `detail` `storage-unavailable` when the block could
       * not be stored on the device.
       */
      type: "entry";
      tabId: number;
      origin: string;
      recipeId: string;
      recipeRevision: number;
      outcome: "pressed" | "refused" | "blocked";
      reason?: string;
      detail?: string;
      /** A refusal the document already logged for the same reason. */
      repeat?: true;
    }
  | {
      /**
       * A generated recipe's start page showed a sign-in input for the step wait without a
       * ready first step, or a login of it missed a later step's element (ADR 0041): `due`
       * when the page is sent for repair, or
       * why not (`skipped`, with the `StartMissVerdict`, the `RepairNote` or why the page
       * cannot be sent as `reason`).
       */
      type: "repair";
      tabId: number;
      origin: string;
      recipeId: string;
      recipeRevision: number;
      outcome: "due" | "skipped";
      reason?: string;
    }
  | {
      /**
       * A new login's recipe the chosen item cannot run, whose start page is sent for repair
       * (ADR 0058 A, amended by ADR 0041): `route` is the route the item would take that the
       * recipe lacks, `detail` the plan's refusal, and the outcome the claim's
       * ({@link RecipeRepairClaim}).
       */
      type: "unfit";
      tabId: number;
      origin: string;
      recipeId: string;
      recipeRevision: number;
      route: LoginRoute;
      /** `newer` when a newer revision was pulled, which the page tries first. */
      outcome: RecipeRepairClaim["outcome"] | "newer";
      reason?: string;
      detail?: string;
    }
  | {
      /**
       * An account switch from the popup (ADR 0063): `start` once it began, `click` for each
       * logout click with its `purpose` and whether the model gave it in this switch
       * (`learned`), and `end` with `outcome` `signed-out` or `failed`, why (`reason`) and the
       * model's or page's code (`detail`).
       */
      type: "switch";
      tabId: number;
      origin: string;
      stage: "start" | "click" | "end";
      outcome?: "signed-out" | "failed";
      reason?: string;
      detail?: string;
      purpose?: LogoutPurpose;
      /** Where a click came from: the stored recipe, the model or the control's words. */
      source?: LogoutSource;
      learned?: true;
      clicks?: number;
      recipeId?: string;
      recipeRevision?: number;
      makeDefault?: true;
    }
  | {
      /**
       * A login's wait for a code sent to the person (ADR 0092). `registered`, or
       * `unavailable` and `failed` with `reason`, when it is registered; `arrived` when
       * the code came, with `via`; `typed` when the person typed into the code's inputs,
       * or the document refused the code because they had, `recipient-differs` when the
       * code was sent to another address, and `ended` with the wait's status as `reason`
       * (`expired`, `ambiguous`, `spoiled`, `gone`, `lost` or a request's failure) when it
       * brought no code, `delivered` for a fill retried after the code went in, or
       * `not-sent`, `unwatched` or `letters` when the document refused the code (ADR 0092);
       * `learned` or `not-learned` with `reason` for the sender and keywords a code taught,
       * and `keywords`, how many keywords it learned. `waitedMs` is how long the code took.
       * The wait of a page after a login (ADR 0035 amendment of 2026-12-25) says as `reason`
       * what started it (`confirm-press`, `confirm-known`, `confirm-field`), and `ended` with
       * `filled` once typed.
       * Never a code, a sender, a keyword, a recipient or a title.
       */
      type: "code-wait";
      tabId: number;
      origin: string;
      /** None for the wait of a page after a login (ADR 0035 amendment of 2026-12-25). */
      recipeId?: string;
      recipeRevision?: number;
      /**
       * Besides a code's: `link` when the login waits on a page that says a sign-in link
       * was sent, and `opened` once the link opened in its tab (ADR 0092, delivery 8). For a
       * link from another domain (amendment of 2026-12-24), `offered` when the person is
       * asked, `not-offered` or `withdrawn` with `reason`, and `sender-saved` or
       * `sender-not-saved` for an always press.
       */
      outcome:
        | "registered"
        | "unavailable"
        | "failed"
        | "link"
        | "opened"
        | "offered"
        | "not-offered"
        | "withdrawn"
        | "sender-saved"
        | "sender-not-saved"
        | "arrived"
        | "typed"
        | "recipient-differs"
        | "ended"
        | "learned"
        | "not-learned";
      channel?: "email" | "sms" | "any";
      via?: "site" | "learned" | "model";
      reason?: string;
      waitedMs?: number;
      keywords?: number;
    }
  | {
      /**
       * The site's windows during one press (ADR 0009 amendment of 2026-12-26): `allowed` just
       * before it, `restored` with why it needs none anymore, `kept` where no rule was set or
       * taken back, as `site-allowed`, `site-blocked` by the person or `other-login`, and
       * `failed` when Chrome refused to allow (`allow`) or to take back, with why it was due.
       */
      type: "windows";
      tabId: number;
      origin: string;
      outcome: "allowed" | "restored" | "kept" | "failed";
      reason?: string;
    }
  | {
      /**
       * Why the page of a tab that a login's tab opened did not complete the login (ADR 0022
       * amendment of 2026-12-26), unless that is what the judge answered, which has its line.
       */
      type: "opened-tab";
      tabId: number;
      origin: string;
      reason: string;
    }
  | {
      /**
       * A page that only said its session timed out (ADR 0031 amendment of 2026-12-28):
       * `pressed`, or `refused` with why its one control was left alone.
       */
      type: "timed-out";
      tabId: number;
      origin: string;
      outcome: "pressed" | "refused";
      reason?: string;
    }
  | {
      /**
       * A page after the login that asks only for the birth date (ADR 0035 amendment of
       * 2026-12-31): `submitted`; `stopped` with why it was not; `unlinked` when no vault field
       * gives one Pateat may use; `shown-again` when the page showed again or an error after
       * it was submitted, or, with `signed-out`, the site's sign-in page did. Never anything of the date.
       */
      type: "birth-date";
      tabId: number;
      origin: string;
      outcome: "submitted" | "stopped" | "unlinked" | "shown-again";
      reason?: string;
    }
  | {
      /**
       * A verification page after the login, asked whether it only confirms the person (ADR 0035
       * amendment of 2026-12-31): `submitted`; `fill-only` with why its button was not pressed;
       * `shown-again` when it showed again or an error after it was submitted, or, with
       * `signed-out`, the site's sign-in page did. Of a page that confirms them by their passkey:
       * `press` when its button may be pressed, or `no-press` with why not. Never the value or a
       * text of the page.
       */
      type: "identity-page";
      tabId: number;
      origin: string;
      outcome: "submitted" | "fill-only" | "shown-again" | "press" | "no-press";
      reason?: string;
    }
  | {
      /**
       * Pictures or checkboxes that a mail named were chosen (ADR 0092, third amendment of
       * 2026-12-31): `submitted`, by the page itself with `by-itself`, `left` with why their button was
       * not pressed, or `shown-again` once the site refused the ones that Pateat sent. Never a name of them or a text of the page.
       */
      type: "choice-press";
      tabId: number;
      origin: string;
      outcome: "submitted" | "left" | "shown-again";
      reason?: string;
    }
  | {
      type: "handler";
      tabId: number;
      origin: string;
      recipeId: string;
      /** The recipe revision the login runs. */
      recipeRevision: number;
      handler: number;
      kind: string;
      /**
       * `entered`; `shown-again` after this login already ran it; `missing-fact` when the
       * item lacks what the handler needs, including a `totp` handler's code field;
       * `code-used` when the login already types a TOTP code; `no-code-wait` when a
       * `sent-code` handler's login has no wait for the code (ADR 0092), as with no paired
       * service or after the worker restarted; `link-wait` when a `link` handler's page is
       * left to the person, watched, while its wait brings the sign-in link the login opens
       * (ADR 0092, delivery 8); `no-room` when the attempt's
       * budget is spent, or the login is at its stop before a missing password (ADR 0036);
       * for a `detail` handler (ADR 0061), `detail-manual` when its inputs ask only for
       * details Pateat never fills, `detail-unlinked` when no usable vault field is linked
       * for a shown input, `detail-reprompt` when the only linked value is in an item that
       * waits for the master password, which the chooser window asks for before the fill,
       * `detail-unreadable` when the linked value is no date or has too
       * few digits, or a value without a link does not give the detail for sure, `detail-unavailable` when the vault could not give it, `detail-unfit`
       * when a value split over several inputs fits none of them, as when no option of a
       * select matches its part or a card's digits do not fit its boxes, and, about the
       * popup's **Fill**, `detail-pressed` when it pressed the page's button too and
       * `detail-not-pressed` when it left it to the person, with `why`, and, about the
       * site's links, `detail-saved` when the popup's fill was saved after the login was
       * confirmed, `detail-forgotten` when a refused value's link was removed, and
       * `detail-kept` when it could not be removed now, or may not, as in a private window.
       * `not-shown` when a handler this login has not run yet is on the page's path but its elements did not show as it
       * needs when the login left the page to the person, with `why` (#1381).
       */
      outcome:
        | "entered"
        | "not-shown"
        | "shown-again"
        | "missing-fact"
        | "code-used"
        | "no-code-wait"
        | "link-wait"
        | "no-room"
        | "detail-manual"
        | "detail-unlinked"
        | "detail-reprompt"
        | "detail-unreadable"
        | "detail-unavailable"
        | "detail-unfit"
        | "detail-pressed"
        | "detail-not-pressed"
        | "detail-saved"
        | "detail-forgotten"
        | "detail-kept"
        | "detail-not-saved";
      steps: number;
      /**
       * With `not-shown`: `moved` when the page left the handler's path before it was
       * read, else the check that decided each of the handler's own targets in order
       * (a `totp` handler's code field, then its button), joined with dots, as
       * `ok.missing` or `code-sent.ok` (a code field whose page said its code was
       * sent, ADR 0027 amendment of 2026-11-17), then `sign-in-shown` when a route field
       * still showed beside it. With `detail-not-pressed`, why (`detailFilledSchema`).
       * Codes only, never page text.
       */
      why?: string;
      /**
       * With `detail-unlinked`, `detail-unfit` or a `detail` handler's `shown-again`: the kinds
       * of detail the page asks for, each of them enough for it, which the agent of a managed browser is told (ADR 0093).
       */
      details?: SignInDetail[];
    }
) & {
  /**
   * The tab's page URL when the report is made, for a report on the page's own origin and
   * not about a frame (ADR 0019). The log keeps its path and its parameters' names, never
   * their values, only for a site it names in full.
   */
  url?: string | undefined;
};

/**
 * Whether a report goes beyond the local log: to the badge, the first-login result, the
 * login records and the recipe use. The IdP's own login inside an SSO flow is only logged
 * (ADR 0026, amendment of 2026-11-18); its parent stands for the login there.
 */
export const reportLeavesLog = (report: LoginReport): boolean =>
  !(report.type === "attempt" && report.ssoChild === true);

/** Handler outcomes that leave a detail the page asks for to the person. */
const UNFILLED = new Set(["detail-unlinked", "detail-unfit", "shown-again"]);

/**
 * The kinds of detail a page asks for that Pateat cannot fill, for a handler's report: no field
 * gives one, no input takes it, or the page asked again after it.
 */
export const unfilledDetails = (handler: LoginHandler, outcome: string) =>
  handler.kind === "detail" && UNFILLED.has(outcome)
    ? { details: handler.fields.map(({ detail }) => detail) }
    : {};
