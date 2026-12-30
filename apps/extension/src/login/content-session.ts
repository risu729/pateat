import * as v from "valibot";
import { createSsoBridge } from "./content-sso-bridge";
import type { LoginTarget } from "@pateat/contracts";
import { autocompleteTokens } from "../page/targets";
import { inputsOf, readingPage, shadowRoots } from "../page/shadow";
import { answerInput, identifierInput } from "../page/identifier-field";
import { askDefinitions, ELEMENT_DEFINED } from "../page/element-definitions";
import { nextFrame } from "../page/frames";
import { watchFrameShown } from "../page/frame-shown";
import { breaksQuiet, pageWatch } from "../page/quiet";
import {
  listedAccounts,
  listsAccounts,
  namedAccountsHere,
  logOnly,
  noInputOffer,
  passkeyPageHere,
  type ListedAccounts,
} from "./no-input-offer";
import type { SubmittedPage } from "../page/sign-in-state";
import { sendMessage } from "../messaging/protocol";
import { LOGIN_STEP_WAIT_MS, readySchema, START_TRIES, type LoginReadiness } from "./wire";
import { newId } from "@pateat/contracts/ids";
import { typesText } from "../page/target-state";
import { laterReport, startMiss } from "./start-report";
import type { LoginContentOptions } from "./content";
import type { PressResponses } from "./content-responses";
import { createConfirmPage } from "./content-confirm-page";
import { createPageWatches } from "./content-page-watches";
import { createRegistration, unsettledAnswers } from "./content-registration";
import { createOpensWatch } from "./content-opens";
import { createValueWatch } from "./content-value-watch";
import {
  frameUrl,
  pagePath,
  type Control,
  pageUrl,
  offerQuietMs,
  offerWaitMs,
  checkGapMs,
  showsSignIn,
  shownStart,
  ready,
  lookOnChange,
} from "./content-dom";

/** One installed document's login state and the watches that keep it, shared with its command handlers. */
export function createContentSession({ probeStatus = false, top }: LoginContentOptions = {}) {
  const token = newId();
  let cancelled = false;
  const sso = createSsoBridge(
    document,
    token,
    () => cancelled,
    (attemptId) => {
      if (pendingSwitch?.attemptId === attemptId) pendingSwitch = undefined;
      if (filledAttempt === attemptId) forgetAttempt();
    },
  );
  // Ends every wait for a change of the page once `cancelled` is set.
  const waits = new AbortController();
  // Ends the running `login.extract.watch`, once another replaces it or the login cancels.
  let describedWatch: AbortController | undefined;
  // Ends the running `login.code.watch`, once another replaces it or the login ends.
  let codeWatch: AbortController | undefined;
  // Whether the background asked for the value the page set in an account input.
  let siteAccountAsked = false;
  // Set once this document's login has ended; it then watches for its first step to show
  // again, as after a logout, when the page logs in again (ADR 0062).
  let ended = false;
  // This document carries a login that has not ended, and the path its page last showed:
  // a same-document URL change to another path is reported, so a login watched after its
  // submission reads a single-page site's next route as the tab's next page (ADR 0027).
  let carrying = false;
  let routePath = pagePath();
  const used = new Set<string>();
  // What the page's own requests came back with since the passkey button was pressed.
  let responses: PressResponses | undefined;
  // What this document showed when its last effect step ran (ADR 0029: F1, F2).
  let submitted: SubmittedPage | undefined;
  /**
   * Inputs this document's fills wrote to since the last click of the same attempt, and
   * the password inputs that were writable when the first of those fills began, for the
   * check before a click.
   */
  let filled = new WeakSet<HTMLInputElement>();
  /**
   * The selects a split date's parts were chosen in since the last click, each with its
   * option (ADR 0061): the click goes on only while each still shows it.
   */
  let chosen: [HTMLSelectElement, HTMLOptionElement][] = [];
  let shownBefore: WeakSet<HTMLInputElement> | undefined;
  const forgetFills = () => {
    filled = new WeakSet();
    chosen = [];
    shownBefore = undefined;
  };
  // The submit buttons this document rendered when a fill began, each with whether the
  // loaded page showed it then (`shownSubmit`), for Enter (`pressEnter`, ADR 0064). A fill
  // whose fields already hold values adds none once one fill has, so a button such a page
  // shows only for a value is not taken as one the model saw.
  const submitsBefore = new WeakMap<Element, boolean>();
  let submitsTaken = false;
  let filledAttempt: string | undefined;
  /**
   * A fill's check of the account the page shows, left to the next click or Enter of the
   * same attempt because the page showed no identifier when it filled (ADR 0049 amendment
   * of 2026-11-03): the item's username, the form, the inputs it filled and the switch the
   * fill was sent. It never leaves this content script.
   */
  let deferredAccount:
    | {
        username: string;
        masked: boolean;
        form: HTMLFormElement | null;
        inputs: Control[];
        accountSwitch?: LoginTarget;
        otherSwitch?: true;
      }
    | undefined;
  const forgetAttempt = () => {
    forgetFills();
    if (deferredAccount) deferredAccount.username = "";
    deferredAccount = undefined;
  };
  // The account switch a `wrong-account` result reported, clicked only by `login.switch`.
  let pendingSwitch:
    | {
        operationId: string;
        attemptId: string;
        element: HTMLElement;
        /** Finds the switch again: the recipe's target, or the page's own controls. */
        find: () => Element[];
        path: string;
        expiresAt: number;
      }
    | undefined;
  // First steps of the origin's recipes. A new attempt starts only once one is ready on
  // the current path, including after a same-document URL change or a dialog opening.
  let starts: LoginReadiness[] = [];
  let announced = false;
  // The path the last announcement was made on.
  let announcedPath: string | undefined;
  // It was made for a code handler alone, with no step shown (ADR 0049, 2026-12-24).
  let announcedCode = false;
  // The background may generate a recipe for this page if it shows a sign-in input within
  // the step wait after it may be sent (ADR 0016); a form shown only later, for example
  // after a click, is not sent, unless the document's URL changed first.
  let generate = false;
  let offered = false;
  // The background answered that this document may be sent (ADR 0016) and no login took
  // it over since, and the URL, without its fragment, its window last opened at: a
  // same-document URL change, as a single-page app's route to its sign-in form, opens a
  // window for a sign-in input once more (`urlChanged`).
  let mayOffer = false;
  let offerUrl = pageUrl();
  // The path where this document last submitted a sign-in form (ADR 0028, amended 2026-11-08), and the
  // next path it showed after it: that page is never offered as a list of accounts or as a
  // sign-in entry.
  let submitPath: string | undefined;
  let afterSubmit: string | undefined;
  // The page's URL names a page of its site to return to: once the offer wait passes without a
  // sign-in input, it is offered as a site's sign-in entry, once (ADR 0031).
  let entryWanted = false;
  let entryOffered = false;
  // Paths where a sign-in input stayed shown without a ready first step, reported once
  // each so the background can log a login that did not start; and the paths of a page
  // Pateat does not fill whose first step was reported (`content-confirm-page.ts`).
  const shown = new Set<string>();
  /** Paths reported as showing only a passkey sign-in; a form there is reported beside it. */
  const passkeyShown = new Set<string>();
  /** Whether the running step wait is for such a page. */
  let passkeyTimed = false;
  // Of those, where a remembered account's card was reported since a login ended in this
  // document (`ended`): no element there is what that login left showing.
  const signedOut = new Set<string>();
  let shownTimer: ReturnType<typeof setTimeout> | undefined;
  // Whether this document shows in the tab's page: a frame's page is offered for
  // generation only once it does (ADR 0086), and the looks waiting for it look again then.
  const frameLooks = new Set<() => void>();
  const inTab = watchFrameShown(window, () => {
    if (cancelled || !inTab.shown()) return;
    // A decision already taken in the offer's window is taken again, after the page's quiet.
    if (offerWindow !== undefined && !offered) {
      clearDecision();
      offerQuiet = setTimeout(decideOffer, offerQuietMs);
      offerCap = setTimeout(decideOffer, offerWaitMs);
    }
    if (observer) schedule();
    for (const look of frameLooks) look();
  });
  // The pending offer's timers: its decision once the DOM is quiet (`offerQuiet`) or at the
  // latest (`offerCap`, ADR 0057), and the end of its window for a sign-in input
  // (`offerWindow`, ADR 0016). The decision is pending while `offerCap` is set.
  let offerQuiet: ReturnType<typeof setTimeout> | undefined;
  let offerCap: ReturnType<typeof setTimeout> | undefined;
  let offerWindow: ReturnType<typeof setTimeout> | undefined;
  let observer: MutationObserver | undefined;
  // The shadow trees `observer` watches, and those whose form submissions `onSubmit` hears:
  // neither a document's observer nor its listener for an event that does not cross a
  // shadow boundary, as `submit`, sees inside one (ADR 0070).
  let observedRoots = new WeakSet<ShadowRoot>();
  const submitRoots = new WeakSet<ShadowRoot>();
  const submitListeners = new AbortController();
  // A start's retry (`retry`), whether a check is pending, and when the last one ran.
  let timer: ReturnType<typeof setTimeout> | undefined;
  let checking = false;
  let checkedAt = Number.NEGATIVE_INFINITY;
  const navigation = (globalThis as unknown as { navigation?: EventTarget }).navigation;
  const confirmPage = createConfirmPage({
    token,
    cancelled: () => cancelled,
    navigation,
    shown,
    announce: () => announce(false),
  });
  // What a page after the login is watched for (ADR 0035, 2026-12-25 and 2026-12-30).
  const pageWatches = createPageWatches(
    {
      token,
      get cancelled() {
        return cancelled;
      },
    },
    { top },
  );
  // A page that registers an account (ADR 0018 amendment of 2026-12-30).
  const registration = createRegistration(
    {
      cancelled: () => cancelled,
      submitted: () => submitPath !== undefined,
      free: () => offerWindow === undefined && !urlWatch,
      announce() {
        offeredPaths.add(pagePath());
        void announce(false, true, undefined, false, false, true).catch(() => undefined);
      },
    },
    { top },
  );
  // Checks at the page's next frame after a change, however many changes come before it
  // (ADR 0082), and at most once per `checkGapMs`, so a page that changes every frame, as
  // a spinner does, is not checked every frame while it is watched. A pending retry
  // checks then instead.
  const schedule = () => {
    if (checking || timer !== undefined) return;
    checking = true;
    const run = () => {
      checking = false;
      if (timer === undefined) check();
    };
    const gap = checkedAt + checkGapMs - Date.now();
    if (gap <= 0) void nextFrame().then(run);
    else setTimeout(() => void nextFrame().then(run), gap);
  };
  // A step that types no identifier starts once its form holds the account (`identifierAsked`),
  // which a script or the browser may fill in at any time without changing an element.
  const values = createValueWatch(schedule);
  function clearDecision(): void {
    clearTimeout(offerQuiet);
    offerQuiet = undefined;
    clearTimeout(offerCap);
    offerCap = undefined;
  }
  function clearOffer(): void {
    clearDecision();
    clearTimeout(offerWindow);
    offerWindow = undefined;
  }
  // A DOM change or a same-document URL change: check the starts, and wait again for quiet
  // while the decision is pending.
  const pageChanged = () => {
    schedule();
    if (offerCap === undefined) return;
    clearTimeout(offerQuiet);
    offerQuiet = setTimeout(decideOffer, offerQuietMs);
  };
  // Every DOM change checks the starts; only some restart a pending decision's quiet wait
  // (`breaksQuiet`).
  const domChanged = (records: MutationRecord[]) => {
    const quiet = offerCap !== undefined || opens.waiting();
    const broken = quiet && records.some(breaksQuiet);
    if (broken) opens.changed();
    if (broken && offerCap !== undefined) pageChanged();
    else schedule();
  };
  function unwatch(): void {
    clearOffer();
    clearTimeout(shownTimer);
    shownTimer = undefined;
    opens.stop();
    observer?.disconnect();
    observer = undefined;
    values.set(false);
    clearTimeout(timer);
    timer = undefined;
    noteStarts();
    removeEventListener(ELEMENT_DEFINED, schedule);
    removeEventListener("popstate", pageChanged);
    navigation?.removeEventListener("currententrychange", pageChanged);
  }
  // Starts the background is being asked for, and what waits until none is asked or retried.
  let asking = 0;
  const startWaits: (() => void)[] = [];
  function noteStarts(): void {
    if (asking || timer !== undefined) return;
    for (const settled of startWaits.splice(0)) settled();
  }
  /**
   * Resolves once no start is asked for or about to be asked for again (`retry`), at once when
   * none is: a login then runs, or this document started none.
   */
  const startsSettled = () =>
    new Promise<void>((resolve) => {
      startWaits.push(resolve);
      noteStarts();
    });
  /** Asks the background for a start, and again when it cannot say. */
  function askStart(): void {
    asking += 1;
    void announce(true)
      .catch(retry)
      .finally(() => {
        asking -= 1;
        noteStarts();
      });
  }
  /**
   * Decides what a page offered for generation that showed no sign-in input is. When it is
   * nothing to send, a sign-in input may still be offered until the window ends.
   */
  function decideOffer(): void {
    readingPage(decideOfferNow);
  }
  function decideOfferNow(): void {
    clearDecision();
    // A shadow root attached since the last check is no change the page watch sees, so a
    // sign-in input it holds is checked for now (ADR 0070).
    if (!cancelled && showsSignIn()) check();
    // A page that shows no sign-in input by now may list accounts (ADR 0028) or, when
    // its URL names a page of its site to return to, hold the site's sign-in entry (ADR
    // 0031), ask for an account identifier alone (ADR 0016) or show a passkey button (ADR
    // 0053). The page right after a submitted sign-in form offers none of them.
    // A frame that does not show yet offers nothing (ADR 0086).
    const bare =
      !cancelled && !startReady() && !showsSignIn() && !afterSubmitted() && inTab.shown();
    // A page asking a secret answer is a verification, never a site's sign-in entry, even
    // when its URL names the page it guards (ADR 0035, #1376): it waits for the window,
    // which counts it.
    const answer = bare && answerInput(document);
    const noInput = bare
      ? noInputOffer(document, entryWanted && !entryOffered && !answer)
      : undefined;
    // Nothing to send yet, or a list announced only for the log, which waits for the window.
    // Short texts beside the button of a page asking a secret answer name no account: the
    // page waits for the window too, which counts it (ADR 0035).
    if (
      !noInput ||
      (noInput.kind === "list" &&
        !noInput.entry &&
        noInput.accounts &&
        (logOnly(noInput.accounts) || (noInput.accounts.names && answer)))
    )
      return;
    if (noInput.kind !== "identifier" && noInput.entry) entryOffered = true;
    offered = true;
    watch(starts);
    // A passkey page also carries its list and entry, which the runtime uses when no
    // matching item holds a passkey (ADR 0053).
    if (noInput.kind === "identifier") void announce(false, "identifier").catch(() => undefined);
    else
      void announce(
        false,
        noInput.kind === "passkey" ? "passkey" : false,
        noInput.accounts,
        noInput.entry,
      ).catch(() => undefined);
  }
  /** Ends the window in which a page that showed nothing else is offered a sign-in input. */
  function endOffer(): void {
    readingPage(endOfferNow);
  }
  function endOfferNow(): void {
    offered = true;
    watch(starts);
    watchLate();
    const bare = !cancelled && !startReady() && !showsSignIn() && !afterSubmitted();
    const accounts = bare && !answerInput(document) ? listedAccounts(document) : undefined;
    if (accounts && logOnly(accounts)) void announce(false, false, accounts).catch(() => undefined);
    // Nothing was sent: the log says why (ADR 0019). A secret answer of `type="text"` looks
    // like a verification that is never sent, so it is counted (ADR 0035) when no sign-in
    // reason holds, also on a page with a list of accounts.
    else if (!cancelled && !startReady())
      void sendMessage("login", {
        version: 1,
        type: "login.document.ready",
        token,
        ...frameUrl(),
        unoffered: {
          path: pagePath(),
          why: afterSubmitted()
            ? "after-sign-in"
            : showsSignIn()
              ? "sign-in-shown"
              : answerInput(document)
                ? "text-answer"
                : "no-list",
        },
      }).catch(() => undefined);
  }
  function watch(list: LoginReadiness[], offer = false, entryPage = false): void {
    starts = list;
    generate = offer && !offered;
    entryWanted = generate && entryPage;
    if (!generate) clearOffer();
    else if (offerWindow === undefined) {
      offerUrl = pageUrl();
      offerQuiet = setTimeout(decideOffer, offerQuietMs);
      offerCap = setTimeout(decideOffer, offerWaitMs);
      offerWindow = setTimeout(endOffer, LOGIN_STEP_WAIT_MS);
    }
    // A page Pateat does not fill keeps watching until its first step is reported (ADR 0035).
    if ((!starts.length && !generate && !confirmPage.waiting()) || cancelled) {
      unwatch();
      return;
    }
    values.set(starts.some((start) => start.alone));
    if (!observer) {
      observer = new MutationObserver(domChanged);
      observer.observe(document, pageWatch);
      observedRoots = new WeakSet();
      watchShadowRoots();
      addEventListener(ELEMENT_DEFINED, schedule);
      addEventListener("popstate", pageChanged);
      navigation?.addEventListener("currententrychange", pageChanged);
    }
  }
  /**
   * Checks again shortly when a start could not be confirmed for a passing reason. Each
   * appearance of the form gets a few retries; after that it waits until the form goes.
   */
  let retries = 0;
  function retry(): void {
    if (!observer) return;
    retries += 1;
    if (retries >= START_TRIES) return;
    announced = false;
    clearTimeout(timer);
    timer = setTimeout(check, 500);
  }
  /**
   * Watches the shadow trees found since the last check as the document is watched, and
   * asks to hear when the page defines an element it has not defined yet: the element may
   * attach a shadow root and render into it then, which no observer reports (ADR 0070,
   * ADR 0082).
   */
  function watchShadowRoots(): void {
    const roots = shadowRoots(document);
    // After the read: the ask runs the page's listeners, which a read must not.
    queueMicrotask(() => askDefinitions(document, roots));
    for (const root of roots) {
      if (observer && !observedRoots.has(root)) {
        observer.observe(root, pageWatch);
        observedRoots.add(root);
      }
      values.root(root);
      if (!submitRoots.has(root)) {
        submitRoots.add(root);
        root.addEventListener("submit", onSubmit, {
          capture: true,
          signal: submitListeners.signal,
        });
      }
    }
  }
  // Announce once per appearance; a form that disappears and reappears announces again.
  function check(): void {
    readingPage(checkNow);
  }
  function checkNow(): void {
    clearTimeout(timer);
    timer = undefined;
    checkedAt = Date.now();
    if (!observer) return;
    watchShadowRoots();
    // Nothing else to watch: only the path is followed, for a return to the page.
    if (confirmPage.noteConfirm() && !starts.length && !generate) unwatch();
    const startable = starts.some(ready);
    // A step that shows on another path of the same document is a new appearance too, as
    // the password step a single-page app renders in place of its email step (ADR 0049), and
    // so is a step in place of the code page it announced.
    if (
      startable &&
      announced &&
      (announcedPath !== pagePath() || (announcedCode && shownStart(starts) === "step"))
    ) {
      announced = false;
      retries = 0;
    }
    if (startable && !announced) askStart();
    else if (!startable) {
      announced = false;
      retries = 0;
      // Offered once per page; the background keeps its own daily limit as well.
      if (generate && !offered && showsSignIn() && inTab.shown()) {
        offered = true;
        offeredPaths.add(pagePath());
        // The page's one offer: the window's end would only report it for the log, and
        // could overtake this announcement in the worker.
        clearOffer();
        void announce(false, true).catch(() => undefined);
      }
      noteShown();
      opens.look();
    }
    noteStarts();
  }
  /** Whether a start other than a `passkey` handler's (ADR 0049, 2026-12-19) is ready. */
  function startReady(): boolean {
    return ![undefined, "passkey"].includes(shownStart(starts));
  }
  /** The first steps watched on this path, other than a chooser's list or a later step. */
  function watchedHere(): LoginReadiness[] {
    const path = pagePath();
    return starts.filter(
      (start) => start.path === path && !start.accounts && !start.later && !start.handler,
    );
  }
  /**
   * Whether the page asks for a sign-in: a password, username or one-time-code input, or,
   * where a first step is watched on this path, an identifier alone (ADR 0016), as a
   * recipe's identifier-first start page does (ADR 0041).
   */
  function asksSignIn(): boolean {
    return showsSignIn() || (watchedHere().length > 0 && identifierInput(document) === "sole");
  }
  /**
   * What a path where a first step is watched shows of accounts instead of asking for a
   * sign-in, as a start page that became a list of accounts (ADR 0028, ADR 0041): one by
   * email, or `names` beside a control for another account, as a remembered account's card
   * shows (ADR 0028 amendment of 2026-12-24), never right after a submitted sign-in form.
   */
  function listsHere(): { accounts: true; names?: string[] } | undefined {
    if (!watchedHere().length || showsSignIn()) return undefined;
    if (listsAccounts(document)) return { accounts: true };
    const names = afterSubmitted() ? undefined : namedAccountsHere(document);
    return names && { accounts: true, names };
  }
  /**
   * What a page reports that shows no ready first step: that it asks for a sign-in, lists
   * accounts (`listsHere`), or shows only a passkey sign-in on a path where a first step is
   * watched, as JAL's passkey page with the member number already set (ADR 0049 amendment
   * of 2026-12-25): never beside a field to type in, nor on the path of a sign-in form
   * submitted in this document or the next one, whose page may only offer a passkey.
   */
  function reportsHere(): { accounts?: true; names?: string[]; passkey?: true } | undefined {
    if (asksSignIn()) return {};
    const list = listsHere();
    if (list) return list;
    return watchedHere().length &&
      submitPath !== pagePath() &&
      !afterSubmitted() &&
      !typesText() &&
      passkeyPageHere(document)
      ? { passkey: true }
      : undefined;
  }
  /**
   * A page of the tab with only controls where a first step is watched, as a sign-in page
   * whose button opens the form (ADR 0031 amendment of 2026-12-25): never one a login of this
   * document ended on, nor the page of a submitted sign-in form or the next one.
   */
  const opens = createOpensWatch({
    waits: () =>
      observer !== undefined &&
      !cancelled &&
      !ended &&
      watchedHere().length > 0 &&
      submitPath !== pagePath() &&
      !afterSubmitted() &&
      !startReady(),
    lists: () => listsHere() !== undefined,
    report: (path) => {
      void sendMessage("login", {
        version: 1,
        type: "login.document.ready",
        token,
        ...frameUrl(),
        shown: {
          path,
          opens: readingPage(() => passkeyPageHere(document)) ? { passkey: true } : {},
        },
      }).catch(() => undefined);
    },
  });
  /** Lets every path be reported again, as after `login.reconnect` `fresh`; `startOver` too. */
  function forgetShown(startOver = false): void {
    if (startOver) submitPath = afterSubmit = undefined;
    opens.forget();
    clearTimeout(shownTimer);
    shownTimer = undefined;
    shown.clear();
    passkeyShown.clear();
  }
  /**
   * Reports a sign-in input, or a list of accounts or a passkey sign-in where a first step is watched, that
   * still shows without a ready first step after the step wait, once per path: for the log,
   * and with what the first steps missed, for a stale recipe's repair (ADR 0041). A page
   * that renders its form in parts starts its login before then and is not reported. The reply changes nothing here: the page keeps
   * watching until the background reconnects it, as after a repaired recipe.
   */
  function noteShown(): void {
    const path = pagePath();
    // A frame that does not show in the tab's page reports nothing yet (ADR 0086), so a
    // hidden frame is never repaired as a stale page.
    if (shown.has(path) || (shownTimer && !passkeyTimed)) return;
    const first = reportsHere();
    // A form or list that takes a passkey sign-in's place starts its own wait.
    if (shownTimer && first && !first.passkey) {
      clearTimeout(shownTimer);
      shownTimer = undefined;
    }
    if (shownTimer || !first || (first.passkey && passkeyShown.has(path)) || !inTab.shown()) return;
    passkeyTimed = first.passkey === true;
    shownTimer = setTimeout(() => {
      shownTimer = undefined;
      if (!observer || cancelled || pagePath() !== path || shown.has(path)) return;
      // A step may be ready with no change of the page's elements and no event, as once a
      // script sets the account's value alone (`identifierAsked`): it is announced now.
      if (readingPage(() => starts.some(ready))) return check();
      const seen = readingPage(reportsHere);
      if (!seen || !inTab.shown()) return;
      // A passkey sign-in that took a form's place gets its own wait.
      if (seen.passkey !== first.passkey) return noteShown();
      // A form that takes the passkey page's place in this document is still reported.
      (seen.passkey ? passkeyShown : shown).add(path);
      if (ended && seen.names) signedOut.add(path);
      const miss = startMiss(starts, seen.passkey);
      const later = laterReport(starts);
      void sendMessage("login", {
        version: 1,
        type: "login.document.ready",
        token,
        ...frameUrl(),
        shown: {
          ...confirmPage.shownReport(path),
          ...(miss ? { miss } : {}),
          ...(later ? { later } : {}),
          ...seen,
        },
      }).catch(() => undefined);
    }, LOGIN_STEP_WAIT_MS);
  }
  /** Whether this path is the one this document showed next after a submitted sign-in form. */
  function afterSubmitted(): boolean {
    const path = pagePath();
    if (submitPath !== undefined && path !== submitPath) afterSubmit ??= path;
    return path === afterSubmit;
  }
  async function announce(
    start: boolean,
    /** `identifier` for a page that asks for an account identifier alone (ADR 0016). */
    signIn: boolean | "identifier" | "passkey" = false,
    list?: ListedAccounts,
    entryPage = false,
    /** The document changed in place after an account switch (ADR 0078). */
    switched = false,
    /**
     * Announced again after a same-document URL change, or as a new page after a default
     * was chosen, to be offered once more.
     */
    again = false,
  ): Promise<unknown> {
    announced = start;
    announcedPath = pagePath();
    const shows = start ? shownStart(starts) : undefined;
    announcedCode = shows === "sent-code" || shows === "totp";
    const result: unknown = await sendMessage("login", {
      version: 1,
      type: "login.document.ready",
      token,
      ...frameUrl(),
      // Only a handler a login may start at is ready (ADR 0049): the worker checks it again.
      ...(start
        ? {
            start: {
              path: pagePath(),
              ...(shows === "step" ? {} : { handler: shows ?? "passkey" }),
            },
          }
        : {}),
      ...registration.signIn(signIn),
      ...(list ? { list } : {}),
      ...(entryPage ? { entry: { path: pagePath() } } : {}),
      ...(switched ? { switched: true as const } : {}),
    });
    const parsed = v.safeParse(readySchema, result);
    if (parsed.success && parsed.output.generate === true) mayOffer = true;
    else if (!parsed.success || parsed.output.ok || parsed.output.reason === "generating")
      mayOffer = false;
    if (mayOffer && offerWindow === undefined) watchLate();
    if (parsed.success) confirmPage.answered(parsed.output.confirm, announcedPath);
    if (parsed.success) registration.answered(parsed.output, announcedPath);
    // One that names no final answer is asked again, and a press meanwhile still counts.
    if (parsed.success && !unsettledAnswers.has(parsed.output.reason ?? ""))
      pageWatches.answered(parsed.output, announcedPath);
    if (parsed.success && parsed.output.ok && parsed.output.starts) {
      // A page of a watched login: its recipe's first step showing releases the login
      // (ADR 0027).
      watch(parsed.output.starts);
      check();
    } else if (!parsed.success || parsed.output.ok) {
      unwatch();
    } else if (parsed.output.starts) {
      watch(parsed.output.starts, parsed.output.generate === true, parsed.output.entry === true);
      // In the document that logged in, a form still showing does not log in again; only its
      // next appearance does (ADR 0021 D, ADR 0062). After a sign-out in place, whose card was reported since the login ended,
      // the list stored for that card is no form the login ran on.
      if (ended && !start) announced = !signedOut.has(pagePath()) && starts.some(ready);
      // A refused start means the background did not see the form on this path yet, for
      // example while the tab still shows the previous URL.
      if (start) retry();
      else check();
    } else if (parsed.output.reason === "generating") {
      // The background announces a generated recipe with `login.reconnect`.
      unwatch();
    } else if (unsettledAnswers.has(parsed.output.reason ?? "")) {
      retry();
    } else if (!(again && parsed.output.reason === "duplicate-document")) {
      // A policy refusal (no account, another tab owns the site, ...) holds until the page
      // is loaded again; re-announcing on every re-render would only repeat it. A document
      // announced again that already carries a login keeps watching for it.
      unwatch();
    }
    return result;
  }
  /**
   * A form with a password input, or a code input marked `autocomplete="one-time-code"`,
   * submitted in this document, whatever the sign-in method (owner, 2026-11-08): its next path here, and the tab's next document if it is
   * of the same origin, are not offered as a list of accounts (ADR 0028), as a sign-in
   * entry (ADR 0031) or as a page asking for an identifier alone (ADR 0016). The
   * background counts a passkey Pateat answered for the tab's next document the same way.
   * Nothing about the form or its values is sent. Pateat's own submissions count too;
   * their pages belong to a login anyway.
   */
  const onSubmit = (event: Event) => {
    const form = event.target;
    if (!(form instanceof HTMLFormElement)) return;
    confirmPage.noteSubmit(event, form);
    // A code counts only when the page marks its field so: a short numeric field alone may
    // be a postcode or a quantity.
    if (
      !inputsOf(form, document).some(
        (input) => input.type === "password" || autocompleteTokens(input).includes("one-time-code"),
      )
    )
      return;
    submitPath = pagePath();
    afterSubmit = undefined;
    void sendMessage("login", { version: 1, type: "login.document.submitted", token }).catch(
      () => undefined,
    );
  };
  /**
   * A same-document URL change after the page's window to be sent closed, as Duolingo's
   * "I already have an account" routing to its sign-in form in place (2026-10-24), opens a
   * new window of the step wait for a sign-in input alone: one that shows within it is
   * announced, once, and the background decides as for a new page. Nothing is sent for a
   * route without one, and a list of accounts, an identifier alone or an entry is still
   * offered only after a load. Only once the background answered that the page may be
   * sent and no login took it over since, so a login under way is never announced over.
   */
  let urlWatch: (() => void) | undefined;
  /**
   * Paths of this document whose sign-in input was announced to be sent, and the watch
   * that, once the page's window to be sent closed, announces a sign-in input shown in
   * place later, as Discord's form after "Add an account" (2026-11-04), once per path
   * (ADR 0016, amended 2026-11-04). Only while the background answered that the page may
   * be sent and no login took it over since; the background decides as for a new page.
   */
  const offeredPaths = new Set<string>();
  let lateWatch: (() => void) | undefined;
  function watchLate(): void {
    if (lateWatch || cancelled || !mayOffer || !offered || submitPath !== undefined) return;
    const { later, stop: unlook } = lookOnChange(document, () => {
      // A submitted sign-in form signed the page in: its later forms, as a re-entry of
      // the password on a settings page, are not sent.
      if (cancelled || !mayOffer || !offered || submitPath !== undefined) return stop();
      // An open window, after a load or a URL change, offers the input itself.
      if (offerWindow !== undefined || urlWatch) return;
      const path = pagePath();
      if (
        offeredPaths.has(path) ||
        !showsSignIn() ||
        !inTab.shown() ||
        startReady() ||
        afterSubmitted()
      )
        return;
      offeredPaths.add(path);
      void announce(false, true, undefined, false, false, true).catch(() => undefined);
    });
    frameLooks.add(later);
    function stop(): void {
      unlook();
      frameLooks.delete(later);
      if (lateWatch === stop) lateWatch = undefined;
    }
    lateWatch = stop;
    later();
  }
  const urlChanged = () => {
    if (!cancelled && pagePath() !== routePath) {
      routePath = pagePath();
      if (carrying || sso.carrying())
        void sendMessage("login", { version: 1, type: "login.document.moved", token }).catch(
          () => undefined,
        );
    }
    if (cancelled || pageUrl() === offerUrl) return;
    offerUrl = pageUrl();
    if (!mayOffer || !offered || offerWindow !== undefined) return;
    urlWatch?.();
    const { later, stop: unlook } = lookOnChange(document, () => {
      if (cancelled || !mayOffer) return stop();
      if (!showsSignIn() || !inTab.shown() || startReady() || afterSubmitted()) return;
      stop();
      offeredPaths.add(pagePath());
      void announce(false, true, undefined, false, false, true).catch(() => undefined);
    });
    frameLooks.add(later);
    const end = setTimeout(stop, LOGIN_STEP_WAIT_MS);
    function stop(): void {
      unlook();
      frameLooks.delete(later);
      clearTimeout(end);
      if (urlWatch === stop) urlWatch = undefined;
      watchLate();
    }
    urlWatch = stop;
    later();
  };
  // Accessors read and update the bindings above from the modules that use them.
  return {
    probeStatus,
    token,
    /**
     * The person pressed the button that has this document's page send its code
     * (`watchSendPresses`), since the login's last other step here: Pateat does not press it.
     */
    codeAsked: false,
    get cancelled() {
      return cancelled;
    },
    set cancelled(value: typeof cancelled) {
      cancelled = value;
    },
    sso,
    waits,
    get describedWatch() {
      return describedWatch;
    },
    set describedWatch(value: typeof describedWatch) {
      describedWatch = value;
    },
    get codeWatch() {
      return codeWatch;
    },
    set codeWatch(value: typeof codeWatch) {
      codeWatch = value;
    },
    get siteAccountAsked() {
      return siteAccountAsked;
    },
    set siteAccountAsked(value: typeof siteAccountAsked) {
      siteAccountAsked = value;
    },
    get ended() {
      return ended;
    },
    set ended(value: typeof ended) {
      ended = value;
      signedOut.clear();
    },
    get carrying() {
      return carrying;
    },
    set carrying(value: typeof carrying) {
      carrying = value;
    },
    used,
    get responses() {
      return responses;
    },
    set responses(value: typeof responses) {
      responses = value;
    },
    get submitted() {
      return submitted;
    },
    set submitted(value: typeof submitted) {
      submitted = value;
    },
    get filled() {
      return filled;
    },
    set filled(value: typeof filled) {
      filled = value;
    },
    get chosen() {
      return chosen;
    },
    get shownBefore() {
      return shownBefore;
    },
    set shownBefore(value: typeof shownBefore) {
      shownBefore = value;
    },
    forgetFills,
    submitsBefore,
    get submitsTaken() {
      return submitsTaken;
    },
    set submitsTaken(value: typeof submitsTaken) {
      submitsTaken = value;
    },
    get filledAttempt() {
      return filledAttempt;
    },
    set filledAttempt(value: typeof filledAttempt) {
      filledAttempt = value;
    },
    get deferredAccount() {
      return deferredAccount;
    },
    set deferredAccount(value: typeof deferredAccount) {
      deferredAccount = value;
    },
    forgetAttempt,
    get pendingSwitch() {
      return pendingSwitch;
    },
    set pendingSwitch(value: typeof pendingSwitch) {
      pendingSwitch = value;
    },
    get starts() {
      return starts;
    },
    get announced() {
      return announced;
    },
    set announced(value: typeof announced) {
      announced = value;
    },
    get generate() {
      return generate;
    },
    set generate(value: typeof generate) {
      generate = value;
    },
    get offered() {
      return offered;
    },
    set offered(value: typeof offered) {
      offered = value;
    },
    get entryOffered() {
      return entryOffered;
    },
    set entryOffered(value: typeof entryOffered) {
      entryOffered = value;
    },
    inTab,
    submitListeners,
    navigation,
    clearOffer,
    forgetShown,
    unwatch,
    get retries() {
      return retries;
    },
    set retries(value: typeof retries) {
      retries = value;
    },
    followConfirmPath: confirmPage.followConfirmPath,
    pageWatches,
    registration,
    announce,
    startsSettled,
    onSubmit,
    get urlWatch() {
      return urlWatch;
    },
    offeredPaths,
    get lateWatch() {
      return lateWatch;
    },
    urlChanged,
  };
}
export type ContentSession = ReturnType<typeof createContentSession>;
