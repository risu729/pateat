import {
  onlyChoicesSince,
  nextLoginOperation,
  passkeyAnswersRequest,
  routeSteps,
  validateLoginOperation,
  type LoginAttemptMetadata,
} from "@pateat/contracts";
import { browser } from "wxt/browser";
import type { ConditionalDecision } from "../../passkeys/runtime";
import { newId } from "@pateat/contracts/ids";
import { loginMoveFits } from "@pateat/contracts/site";
import { noteSigningIn } from "./credential-sent";
import { recordFor, tabAttempt } from "./hold";
import { countSignIn } from "./relogin";
import { terminal, idle, openStop } from "./attempt-state";
import { type LiveDocument, type ParkedRequest, type Execution } from "./types";
import { asksForPasskey, frameKey, recordKey } from "./steps";
import {
  PASSKEY_SIGNED_IN,
  PASSKEY_REFUSED_MS,
  PASSKEY_SIGN_IN_MS,
  REQUEST_START_WAIT_MS,
  REQUEST_PARK_MS,
  REQUEST_WAIT_MS,
  RESULT_CORRECTION_MS,
} from "./constants";
import {
  credentialMoveFits,
  quietMove,
  stepMoveFits,
  moveUsername,
  requestMoveFits,
  frameMoveFits,
} from "./moves";
import { judgedMove, quietAfterCredential } from "./move-doubt";
import { judgeMove } from "./move-judge";
import { pauseOf } from "./pause";
import { asksEveryTime } from "./entry-press";
import { startsFor } from "./generation-scope";
import { askFor } from "./choice";
import { choiceWaits } from "./choice-save";
import { change, current } from "./attempt";
import { allowed, mayRead } from "./plan-2";
import { reconcileBounded } from "./sign-in";
import { methodRouteChanged, methodUsed } from "./methods";
import { planFor, itemMatchesUrl } from "./plan";
import { ssoAfterPasskey } from "./sso/passkey-refused";
import { observedPath } from "../../observation/path";
import type { Runtime } from "./state";
import {
  announcedWithoutStart,
  comparable,
  decideNamed,
  passkeySignedIn,
  personStepFor,
  recipeOnPath,
  tabLoginRuns,
} from "./passkey-named";

/**
 * Whether a passkey request naming its credentials in this tab is a re-verification while
 * signed in (ADR 0035): the tab's Pateat login of the origin signed in, and its first step
 * did not show again since, which forgets the record as a logout (ADR 0062). A login made
 * in another tab or before a browser restart is not known here. A request of the document
 * the login completed in, soon after, is that login's second factor instead
 * (`secondFactorAfterCompletion`). A `named` conditional request (ADR 0034 amendment of
 * 2026-11-17) is one too after a passkey answer outside a login signed another page of the
 * tab in, until a recipe's first step shows again (`passkeySignInLeft`).
 */
export async function passkeyReverification(
  rt: Runtime,
  tabId: number,
  siteOrigin: string,
  documentId?: string,
  named = false,
): Promise<boolean> {
  await rt.vars.loaded;
  const metadata = recordFor(rt, tabId, siteOrigin);
  return (
    (metadata?.state === "authenticated" &&
      !metadata.fillOnly &&
      !secondFactorAfterCompletion(rt, metadata, documentId)) ||
    (named && passkeySignedIn(rt, tabId, siteOrigin, documentId))
  );
}

/**
 * Whether a passkey request of `documentId` asks for the second factor of the tab's login
 * that completed in that same document less than `RESULT_CORRECTION_MS` ago (ADR 0029,
 * amended 2026-11-17): the login's result is read at once, so a signed-in marker or the
 * username shown on the page that asks for a security key after the password completes
 * it before the page's request comes. Such a request is answered with the login's own
 * item, as during the login (ADR 0027), not handed on as a re-verification (ADR 0035).
 * The time is the stored record's last change, which its completion was. The page a login
 * left when a tab it opened proved its sign-in asks for no second factor: that login is over
 * (ADR 0022 amendment of 2026-12-26).
 */
export function secondFactorAfterCompletion(
  rt: Runtime,
  metadata: LoginAttemptMetadata,
  documentId: string | undefined,
  now = Date.now(),
): boolean {
  if (
    documentId === undefined ||
    metadata.state !== "authenticated" ||
    metadata.fillOnly ||
    metadata.openedTab === true ||
    metadata.document.documentId !== documentId
  )
    return false;
  const stored = rt.persisted.get(recordKey(metadata.document.tabId, metadata.account.origin));
  if (stored?.id !== metadata.id || stored.changedAt === undefined) return false;
  const age = now - stored.changedAt;
  // A clock set back counts nothing.
  return age >= 0 && age < RESULT_CORRECTION_MS;
}

/** The passkey bridge saw a request of this tab's top document (ADR 0029: S5). */
export function passkeyRequested(rt: Runtime, tabId: number, siteOrigin: string): void {
  rt.passkeyRequests.set(`${tabId} ${siteOrigin}`, Date.now());
}

/**
 * The page of this tab's top document asked for a passkey, in whatever way (ADR 0034);
 * `prompts` unless it was a conditional request alone.
 */
export function passkeyAsked(
  rt: Runtime,
  tabId: number,
  siteOrigin: string,
  prompts: boolean,
  documentId?: string,
): void {
  const key = `${tabId} ${siteOrigin}`;
  const at = Date.now();
  rt.passkeyAsks.set(key, {
    ...rt.passkeyAsks.get(key),
    at,
    documentId,
    ...(prompts ? { promptAt: at } : {}),
  });
}

/**
 * The passkey bridge returned an assertion for `rpId`, signed with `item`, to a page of
 * this tab (ADR 0022).
 */
export function passkeyAnswered(
  rt: Runtime,
  tabId: number,
  siteOrigin: string,
  rpId: string,
  item?: { connectionId: string; itemId: string },
  facts?: { silent?: true; incognito: boolean; documentId?: string },
): void {
  // A sign-in Pateat answered by itself outside a login counts as a relogin, so a page
  // that asks for a passkey on load after each logout cannot loop (ADR 0062).
  if (facts?.silent)
    void rt.vars.sessionLoaded.then(() => countSignIn(rt, siteOrigin, facts.incognito));
  // A running login's answer is that login's step, which it follows itself (ADR 0034).
  const running = recordFor(rt, tabId, siteOrigin);
  const outside = !running || terminal(running) || idle(running);
  // The page that got a running login's answer is that login's own (ADR 0035, 2026-12-30).
  if (running && !outside) {
    void rt.options.pageMoney?.loginActed(tabId, running.id, true);
    void rt.options.pageReach?.loginActed(tabId);
  }
  // The login of the tab's origin signed with its own item's passkey (ADR 0055, amended
  // 2026-11-18); one that just completed takes it as its second factor.
  // A login whose tab moved to the page that asked, on another origin, is the tab's own.
  const signer = running ?? tabAttempt(rt, tabId);
  if (
    signer &&
    item &&
    signer.account.connectionId === item.connectionId &&
    signer.account.itemId === item.itemId
  )
    methodUsed(rt, signer.id, "passkey");
  // The tab's login, also an ended one, or else a sign-in of its own (ADR 0095). Its second
  // factor or a re-verification counted as another sign-in could close a stranger's notice;
  // two sign-ins counted as one only leave a notice to the person.
  noteSigningIn(rt, signer?.id ?? newId(), [siteOrigin]);
  // The page the answer went to signed in, as after a submitted password or code: the
  // tab's next page of its origin is the page after a sign-in (ADR 0028), whatever the
  // method (owner, 2026-11-08).
  if (facts?.documentId !== undefined)
    rt.signInSubmits.set(tabId, {
      origin: siteOrigin,
      documentId: facts.documentId,
      at: Date.now(),
    });
  rt.passkeyAnswers.set(`${tabId} ${siteOrigin}`, {
    at: Date.now(),
    rpId,
    ...(facts?.documentId !== undefined ? { documentId: facts.documentId } : {}),
    ...(item ? { item: { connectionId: item.connectionId, itemId: item.itemId } } : {}),
    ...(outside && facts?.documentId !== undefined ? { signedIn: facts.documentId } : {}),
    ...(outside ? {} : { attemptId: running.id }),
  });
}

/**
 * When a passkey Pateat returned to the tab's page of `live`, of the site `siteOrigin`,
 * outside a login of it, went back to that page, or undefined. The site moves on by itself,
 * so for `PASSKEY_SIGN_IN_MS` no login starts there (ADR 0034 rule 6), and until
 * `PASSKEY_REFUSED_MS` none that signs in: the site did not take the passkey, and no other
 * way follows a sign-in that failed (its amendment of 2026-12-25). A later step, as a
 * code's, is still filled then.
 */
export function passkeyAnsweredOn(
  rt: Runtime,
  live: LiveDocument,
  siteOrigin: string,
): { at: number; waits: boolean } | undefined {
  const { tabId, frameId, documentId } = live.document;
  const answer = rt.passkeyAnswers.get(`${tabId} ${siteOrigin}`);
  const top =
    frameId === 0
      ? documentId
      : rt.documents.get(frameKey({ tabId, frameId: 0 }))?.document.documentId;
  return answer?.signedIn !== undefined &&
    answer.signedIn === top &&
    Date.now() - answer.at < PASSKEY_REFUSED_MS
    ? { at: answer.at, waits: Date.now() - answer.at < PASSKEY_SIGN_IN_MS }
    : undefined;
}

/**
 * Asks a page refused as signed in by a passkey to announce again once that answer's
 * window ends, so a step the site shows by then, such as a one-time code, is filled.
 */
export function retryAfterPasskey(rt: Runtime, live: LiveDocument, answeredAt: number): void {
  setTimeout(
    () => {
      if (
        rt.documents.get(frameKey(live.document)) !== live ||
        live.state !== "denied" ||
        live.reason !== PASSKEY_SIGNED_IN
      )
        return;
      void browser.tabs
        .sendMessage(
          live.document.tabId,
          { version: 1, type: "login.reconnect" },
          { frameId: live.document.frameId, documentId: live.document.documentId },
        )
        .catch(() => undefined);
    },
    Math.max(0, answeredAt + PASSKEY_SIGN_IN_MS - Date.now()),
  );
}

/**
 * Whether a top-level attempt's tab moving to `live`, a top page of another origin, ended
 * its sign-in (ADR 0022). Shortly after the attempt's last credential step, a password it
 * submitted, a code it entered or a passkey Pateat answered, a page of any site completes
 * it once quiet (`credentialMoveFits`, `quietMove`), whatever the login's route (owner's
 * choice on 2026-11-08 at 02:58 UTC). Otherwise, shortly after a `password` attempt's
 * last effect step, as an identifier's Next, a quiet page of another origin of the site
 * completes it once it shows the account's username in its header or navigation (ADR
 * 0029: E2), or a signed-in marker learned on its origin, or is judged `signed-in` once
 * (`stepMoveFits`, `judgeMove`); a login that stops before its item's missing password
 * skips the username (ADR 0036), and one that sent nothing but its account identifier
 * before such a stop is never signed in that way, nor is its page judged (#1847). Any
 * other page soon after the last effect step is only read for a passkey request, which
 * holds the login. Pateat fills and clicks nothing there.
 */
export async function signedInByMove(
  rt: Runtime,
  record: LoginAttemptMetadata,
  live: LiveDocument,
): Promise<boolean> {
  delete live.moveMiss;
  if (live.document.frameId !== 0 || live.topUrl !== undefined) {
    live.moveMiss = "no-factor";
    return false;
  }
  const { tabId, origin } = live.document;
  const credential = credentialMoveFits(rt, record, tabId, origin);
  if (credential) return signedInAfterCredential(rt, record, live, credential.at);
  const stillLive = () => rt.documents.get(frameKey(live.document)) === live;
  // The same document announcing again while its page is judged waits for that verdict.
  const judging = judgedMove(rt, record, live);
  if (judging) return (await judging) && stillLive();
  const effect = stepMoveFits(rt, record, tabId, origin);
  if (!effect) {
    // A login moved to a page of any site soon after its last step is read as any moved
    // page is, so a passkey request there holds it (`passkeyPageFits`).
    const step = requestMoveFits(rt, record, tabId, origin);
    if (step) {
      // A quiet page did not ask for a passkey: nothing signed the login in there.
      if (await quietMove(rt, live, step.at)) live.moveMiss = "no-factor";
      return false;
    }
    live.moveMiss = "no-factor";
    return false;
  }
  return signedInOnMovedPage(rt, record, live, effect.at);
}

/**
 * Whether a login in a frame ended its sign-in on `live`, the new top-level page its tab
 * showed in place of the frame's page (ADR 0086): the move follows the login's last step
 * or comes during its watch (`frameMoveFits`), the login's item matches that page's URL as
 * it matched the frame's page (ADR 0017), and the page reads as a top-level login's move
 * does (`signedInByMove`): quiet after a credential step, else also showing the account's
 * username or judged `signed-in`. Pateat fills and clicks nothing there.
 */
export async function signedInAfterFrame(
  rt: Runtime,
  record: LoginAttemptMetadata,
  live: LiveDocument,
): Promise<boolean> {
  delete live.moveMiss;
  const fits =
    live.document.frameId === 0 && live.topUrl === undefined
      ? frameMoveFits(rt, record, live.document.tabId)
      : undefined;
  if (!fits) {
    live.moveMiss = "no-factor";
    return false;
  }
  const stillLive = () => rt.documents.get(frameKey(live.document)) === live;
  // A verdict for this document already asked for is reused only once its URL matched
  // too, as when the page changed its path in place after the judge was asked.
  const judging = judgedMove(rt, record, live);
  const snapshot = await rt.settings.handle({ version: 1, type: "settings.get" });
  if (!stillLive()) return false;
  const matched =
    snapshot.ok && onlyChoicesSince(snapshot.snapshot, record.policyRevision)
      ? await itemMatchesUrl(rt, snapshot, record.account, live.url, snapshot.catalog)
      : { reason: "settings-revision" };
  if (!stillLive()) return false;
  if ("reason" in matched) {
    live.moveMiss = "no-vault-match";
    return false;
  }
  // As for a top-level move, an HTTPS page of any site (`credentialMoveFits`).
  if (fits.credential && loginMoveFits(record.document.origin, live.document.origin, true))
    return signedInAfterCredential(rt, record, live, fits.at);
  if (judging) return (await judging) && stillLive();
  return signedInOnMovedPage(rt, record, live, fits.at);
}

/** Whether the page a tab moved to right after a credential step signed it in (ADR 0022). */
const signedInAfterCredential = (...args: Parameters<typeof signedInOnMovedPage>) =>
  quietAfterCredential(...args, () => signedInOnMovedPage(...args));

/**
 * Reads `live`, the page a login's tab moved to after the step at `since`, for
 * the login's result (ADR 0022): quiet and showing the account's username, or else judged
 * `signed-in` once (`judgeMove`). A login that stops before its item's missing password
 * skips the username (ADR 0036).
 */
async function signedInOnMovedPage(
  rt: Runtime,
  record: LoginAttemptMetadata,
  live: LiveDocument,
  since: number,
): Promise<boolean> {
  const stillLive = () => rt.documents.get(frameKey(live.document)) === live;
  const username = await moveUsername(rt, record, live);
  if (!stillLive()) return false;
  if (!username) {
    live.moveMiss = "no-username";
    return false;
  }
  // A login that stops before its item's missing password is not signed in by the
  // username in the header or navigation (ADR 0036): a quiet page is judged.
  const reading =
    openStop(rt, record, [live.document.origin, record.document.origin]) === undefined
      ? await quietMove(rt, live, since, username, true)
      : (await quietMove(rt, live, since)) && ("unproven" as const);
  if (reading !== "unproven" || !stillLive()) return reading === "signed-in";
  const verdict = judgeMove(rt, record, live, username, since);
  // Kept until the attempt ends (`storeEnd`), so no page is judged twice for it.
  rt.moveJudgements.set(record.id, { live, verdict });
  return (await verdict) && stillLive();
}

/**
 * Has a top document that `awaitsPageRequest` announce again once its own conditional
 * request waits and its repair is over, so its new login answers that request. The new
 * announcement clears the mark, so each refusal restarts at most once (ADR 0034
 * amendment of 2026-10-25).
 */
export function restartForRequest(rt: Runtime, live: LiveDocument): void {
  const { tabId, documentId } = live.document;
  const parked = parkedFor(rt, live.document);
  if (
    !parked ||
    !live.awaitsPageRequest ||
    live.state !== "denied" ||
    rt.documents.get(frameKey(live.document)) !== live ||
    rt.attempts.get(tabId)?.live.document.documentId === documentId
  )
    return;
  delete live.awaitsPageRequest;
  parked.restarted = Date.now();
  void browser.tabs
    .sendMessage(tabId, { version: 1, type: "login.reconnect" }, { frameId: 0, documentId })
    .catch(() => undefined);
}

/** Whether a refused page that waits for its own passkey request has one by now (ADR 0034). */
export const requestCame = (rt: Runtime, live: LiveDocument): boolean =>
  live.awaitsPageRequest === true && parkedFor(rt, live.document) !== undefined;

/** The top document of a request, while it `awaitsPageRequest` (ADR 0034). */
export function awaitingDocument(rt: Runtime, parked: ParkedRequest): LiveDocument | undefined {
  const live = rt.documents.get(frameKey({ tabId: parked.tabId, frameId: 0 }));
  return live?.document.documentId === parked.documentId && live.awaitsPageRequest
    ? live
    : undefined;
}

/** The newest conditional request of a top document still waiting (ADR 0034). */
export function parkedFor(
  rt: Runtime,
  document: { tabId: number; documentId: string },
): ParkedRequest | undefined {
  let found: ParkedRequest | undefined;
  for (const parked of rt.parkedRequests)
    if (parked.tabId === document.tabId && parked.documentId === document.documentId)
      found = parked;
  return found;
}

/**
 * The path a tab's top page shows, as observations carry it, while the page is on
 * `origin`: the tab's committed URL follows a same-document move (history.pushState),
 * which a sender's URL does not.
 */
function shownPath(url: string | undefined, origin: string): string | undefined {
  const parsed = url === undefined ? null : URL.parse(url);
  return parsed?.origin === origin ? observedPath(parsed.pathname) : undefined;
}

/**
 * The path a conditional request's page gave as it asked, as observations carry it, when it
 * is a path at all; the tab's committed URL can lag a move made just before the request.
 */
function askedPath(path: string | undefined): string | undefined {
  if (path === undefined || !path.startsWith("/") || path.startsWith("//")) return undefined;
  return URL.parse(path, "https://path.invalid")?.pathname === path
    ? observedPath(path)
    : undefined;
}

/** The path a waiting request's tab shows now, if it can be read on its origin. */
async function tabPath(parked: ParkedRequest): Promise<string | undefined> {
  const tab = await browser.tabs.get(parked.tabId).catch(() => undefined);
  return shownPath(tab?.url, parked.origin);
}

/**
 * Whether a waiting request came on `path`, a path its document shows; reads nothing.
 * The path stands in for the autofill field the request was made for (ADR 0034 amendment
 * of 2026-11-17).
 */
export function cameOn(parked: ParkedRequest, path: string | undefined): boolean {
  return (
    parked.path !== undefined && path !== undefined && comparable(parked.path) === comparable(path)
  );
}

/** The newest conditional request of a top document still waiting that came on `path`. */
export function parkedOn(
  rt: Runtime,
  document: { tabId: number; documentId: string },
  path: string,
): ParkedRequest | undefined {
  let found: ParkedRequest | undefined;
  for (const parked of rt.parkedRequests)
    if (
      parked.tabId === document.tabId &&
      parked.documentId === document.documentId &&
      cameOn(parked, path)
    )
      found = parked;
  return found;
}

/**
 * Hands a waiting request on unless it is still its page's own: its tab still shows the
 * path it came on. A single-page site that moves in place to another route can leave the
 * request of the page it left waiting, for an autofill field that is gone, so no browser
 * would answer it; answered, the page acts on it where it is now, as OpenAI's sign-in
 * submitted its method selection page, which has no action (#1670). Such a request is
 * handed on as `page-moved`, or as `page-unknown` when either path could not be read, and
 * never answered (ADR 0034 amendment of 2026-11-17). Returns whether it still waits there.
 */
export async function handOnIfMoved(parked: ParkedRequest): Promise<boolean> {
  const shown = await tabPath(parked);
  if (cameOn(parked, shown)) return true;
  parked.settle({
    kind: "delegate",
    reason: parked.path === undefined || shown === undefined ? "page-unknown" : "page-moved",
  });
  return false;
}

/**
 * The newest conditional request of a top document still waiting on the path its tab
 * shows (`handOnIfMoved`); a newer one that its page moved away from is handed on first.
 */
export async function requestOnItsPath(
  rt: Runtime,
  document: { tabId: number; documentId: string },
): Promise<ParkedRequest | undefined> {
  for (let parked = parkedFor(rt, document); parked; parked = parkedFor(rt, document))
    // oxlint-disable-next-line no-await-in-loop -- each hand-on changes which request is parked next
    if ((await handOnIfMoved(parked)) && rt.parkedRequests.has(parked)) return parked;
  return undefined;
}

/**
 * A top document's own `conditional` passkey request (ADR 0034). It waits for the login
 * of its document: that login's `passkey` route answers it; once the login ends, it is
 * withheld if the login signed in and handed on otherwise. While the tab asks for an
 * account (ADR 0021 D, ADR 0062), or offers its document a popup choice in which an item
 * holds a discoverable passkey, the login the pick starts answers it. A request of an origin
 * without a recipe is handed on at once, and one whose document starts no login within
 * `REQUEST_START_WAIT_MS` then. One that names its credentials on a path where no recipe
 * starts, right after the person's own sign-in step in the tab (`personStepFor`), is
 * answered by the passkey it names instead (`named`) once its page announced with no
 * sign-in, or at that bound, unless a login of the tab runs (ADR 0034 amendment of
 * 2026-11-17).
 */
export async function conditionalRequest(
  rt: Runtime,
  input: {
    tabId: number;
    origin: string;
    documentId: string;
    signal: AbortSignal;
    /** Whether the tab is incognito, as the request's sender says (ADR 0062). */
    incognito?: boolean;
    /** The page's own path as it asked, unchecked (ADR 0034 amendment of 2026-11-17). */
    path?: string;
    /** The request names its credentials (`allowCredentials`). */
    namesCredentials?: boolean;
  },
): Promise<ConditionalDecision> {
  // The path the request came on: the page's own, else its tab's, read first; a request
  // that waits again after a failed answer keeps the path it first came on (ADR 0034
  // amendment of 2026-11-17).
  const tab = await browser.tabs.get(input.tabId).catch(() => undefined);
  let first = rt.requestPaths.get(input.signal);
  if (!first) {
    const shown = askedPath(input.path) ?? shownPath(tab?.url, input.origin);
    first = shown === undefined ? {} : { path: shown };
    rt.requestPaths.set(input.signal, first);
  }
  const { path } = first;
  await rt.vars.loaded;
  await rt.vars.sessionLoaded;
  // A paused site's own request goes to the browser at once (ADR 0062).
  const incognito = input.incognito ?? tab?.incognito;
  const pausedPage = async () =>
    (await pauseOf(rt, { url: input.origin, incognito })) !== undefined;
  if (await pausedPage()) return { kind: "delegate", reason: "paused" };
  const run = rt.attempts.get(input.tabId);
  // A site that asks every time logs in only by a pick, whose own login answers the
  // request of its document; any other goes to the browser (ADR 0063).
  if (
    run?.live.document.documentId !== input.documentId &&
    (await asksEveryTime(rt, input.origin, incognito === true))
  )
    return { kind: "delegate", reason: "one-time-pick" };
  // One that names its credentials, on a path where no recipe starts, may be answered by
  // the passkey it names once no login of the tab answers it (ADR 0034 amendment of
  // 2026-11-17). On an origin without a recipe, only one that follows the person's own
  // sign-in step can; any other is handed on as before.
  const named =
    input.namesCredentials === true &&
    run?.live.document.documentId !== input.documentId &&
    !(await recipeOnPath(rt, input.origin, path));
  if (run?.live.document.documentId !== input.documentId) {
    const starts = await startsFor(rt, input.origin).catch(() => []);
    const stepped =
      named &&
      personStepFor(rt, { ...input, ...(path === undefined ? {} : { path }), since: Date.now() });
    if (!starts.length && !stepped)
      return { kind: "delegate", reason: "no-recipe", ...(named ? { named: true } : {}) };
  }
  if (input.signal.aborted) return { kind: "delegate", reason: "cancelled" };
  return new Promise<ConditionalDecision>((resolve) => {
    const onAbort = () => parked.settle({ kind: "delegate", reason: "cancelled" });
    const parked: ParkedRequest = {
      tabId: input.tabId,
      origin: input.origin,
      documentId: input.documentId,
      ...(incognito === undefined ? {} : { incognito }),
      since: Date.now(),
      ...(path === undefined ? {} : { path }),
      ...(named ? { named } : {}),
      settle(decision) {
        if (!rt.parkedRequests.delete(parked)) return false;
        input.signal.removeEventListener("abort", onAbort);
        // An answer is checked once more right before its assertion leaves. A named one a
        // pause hands on while it waits is flagged as one this path decided.
        resolve(
          decision.kind === "answer" || decision.kind === "named"
            ? { ...decision, stillOnPath: async () => cameOn(parked, await tabPath(parked)) }
            : decision.kind === "delegate" && decision.reason === "paused" && named
              ? { ...decision, named: true }
              : decision,
        );
        return true;
      },
    };
    rt.parkedRequests.add(parked);
    input.signal.addEventListener("abort", onAbort, { once: true });
    reviewRequests(rt);
    // A document refused for want of the passkey route starts its login again for it.
    const awaiting = awaitingDocument(rt, parked);
    if (awaiting) restartForRequest(rt, awaiting);
    // A pause that started while the request was looked at hands it on as well.
    void pausedPage().then((now) => {
      if (now) parked.settle({ kind: "delegate", reason: "paused" });
      return undefined;
    });
  });
}

/**
 * Whether the tab asks the request's document for an account (ADR 0021 D, ADR 0062): its
 * choice waits in the popup, or the pick of a document asked so has not started a login
 * yet.
 */
export function askedFor(rt: Runtime, parked: ParkedRequest): boolean {
  const waiting = rt.pending.get(parked.tabId);
  const pick = rt.picked.get(parked.tabId);
  return (
    (waiting?.ask !== undefined &&
      waiting.document.frameId === 0 &&
      waiting.document.documentId === parked.documentId) ||
    (parked.asked === true &&
      pick !== undefined &&
      pick.attemptId === undefined &&
      pick.origin === parked.origin &&
      pick.documentId === parked.documentId)
  );
}

/**
 * Whether a tab still asks for an account of the origin after a rejection or a stopped
 * login (ADR 0021 D).
 */
export function stillAsks(rt: Runtime, tabId: number, siteOrigin: string): boolean {
  return !recordFor(rt, tabId, siteOrigin) && askFor(rt, tabId, siteOrigin) !== undefined;
}

/**
 * Decides every waiting conditional request whose login ended or never started, and
 * checks again each second while one waits (ADR 0034). The `passkey` route answers its
 * own page's request itself. A request whose document the tab asks for an account (ADR
 * 0021 D, ADR 0062), or fills only, waits for the login the pick starts; so does one whose
 * document is offered a popup choice in which an item holds a passkey, for up to four
 * minutes.
 */
export function reviewRequests(rt: Runtime): void {
  const now = Date.now();
  for (const parked of [...rt.parkedRequests]) {
    const run = rt.attempts.get(parked.tabId);
    const own =
      run &&
      run.live.document.frameId === 0 &&
      run.live.document.documentId === parked.documentId &&
      run.metadata.account.origin === parked.origin
        ? run.metadata
        : undefined;
    const ended = own && (terminal(own) || idle(own));
    const running = own !== undefined && !ended;
    if (running) parked.during = true;
    const offered = !running && askedFor(rt, parked);
    if (offered) delete parked.dropped;
    if (running ? own.fillOnly : offered) parked.asked = true;
    // A choice still offered decides alone: another tab's login can end the rejection this
    // tab asks for, while its choice stays. A dropped pick leaves it a moment to be
    // offered again. A login that only fills while the tab asks waits as the ask does.
    const asks = running
      ? own.fillOnly === true
      : offered ||
        (parked.asked === true &&
          stillAsks(rt, parked.tabId, parked.origin) &&
          (parked.dropped === undefined || now - parked.dropped < REQUEST_START_WAIT_MS));
    // A popup choice outside an ask keeps the request while it offers an item with a
    // passkey, or while that is being checked. Once the choice goes, the request waits a
    // moment for it to be offered again. A login of its document, once seen, decides.
    const free = !parked.during && !asks;
    const choice = free ? choiceWaits(rt, parked) : "none";
    if (choice === "waits") {
      parked.picking = true;
      delete parked.dropped;
    } else if (free && parked.picking && parked.dropped === undefined) parked.dropped = now;
    const choosing =
      free &&
      (choice !== "none" ||
        (parked.picking === true &&
          parked.dropped !== undefined &&
          now - parked.dropped < REQUEST_START_WAIT_MS));
    if (asks) {
      if (now - parked.since >= REQUEST_PARK_MS) parked.settle({ kind: "withhold" });
    } else if (choosing) {
      // Handed on, not withheld: the browser ends the message that carries it after five
      // minutes, so there is time to.
      if (now - parked.since >= REQUEST_PARK_MS)
        parked.settle({ kind: "delegate", reason: "no-pick" });
    } else if (!own || (ended && !parked.during)) {
      // A login of another document, or one that ended before the request came, does
      // not decide it. A document repaired for want of the passkey route keeps it until
      // the repair is over (ADR 0034 amendment of 2026-10-25).
      const repairing = !own && awaitingDocument(rt, parked)?.repairing === true;
      if (repairing) parked.restarted = now;
      const due = repairing
        ? now - parked.since >= REQUEST_PARK_MS
        : now - Math.max(parked.since, parked.restarted ?? 0) >= REQUEST_START_WAIT_MS;
      // One that names its credentials on a path without a recipe, which no login of its
      // document ever took and no login of its tab may still take, is decided as soon as
      // its page announced with no sign-in, the wait being only the bound: answered by the
      // passkey it names when it follows the person's own sign-in step (ADR 0034
      // amendment of 2026-11-17). Nothing is read for it, so the bound holds.
      const untaken =
        parked.named === true && !own && !parked.during && !tabLoginRuns(rt, parked.tabId);
      if (untaken && (due || announcedWithoutStart(rt, parked))) decideNamed(rt, parked);
      else if (due)
        parked.settle({
          kind: "delegate",
          reason: own ? "login-ended" : "no-login",
          // Handed on although it named its credentials, as a login of the tab runs.
          ...(parked.named && !own ? { named: true as const } : {}),
        });
    } else if (own.state === "authenticated") parked.settle({ kind: "withhold" });
    else if (ended) parked.settle({ kind: "delegate", reason: "login-ended" });
    else if (now - parked.since >= REQUEST_PARK_MS) parked.settle({ kind: "withhold" });
  }
  if (rt.parkedRequests.size && rt.vars.reviewTimer === undefined)
    rt.vars.reviewTimer = setInterval(() => reviewRequests(rt), 1000);
  else if (!rt.parkedRequests.size && rt.vars.reviewTimer !== undefined) {
    clearInterval(rt.vars.reviewTimer);
    rt.vars.reviewTimer = undefined;
  }
}

/**
 * Whether a login takes the `passkey` route because its page asked for a passkey by
 * itself (ADR 0034): only before anything was submitted, so a chooser login only before
 * its click on the list, on a recipe without a passkey
 * button, for an item that held a discoverable passkey when the login started, and once:
 * a login that went back to the password route keeps it. Fields already filled stay as
 * they are.
 */
export async function switchToPasskey(rt: Runtime, run: Execution): Promise<boolean> {
  const fits = () => {
    const { metadata } = run;
    return !(
      metadata.route !== "password" ||
      !passkeyAnswersRequest(run.recipe) ||
      run.passkeyFailed ||
      // Back on the password route, a login never takes the passkey route again.
      metadata.passkeyLeft ||
      metadata.fillOnly ||
      // A hand-off stays on its identifier's route (#1847).
      metadata.ssoHandoff ||
      !metadata.facts.discoverablePasskey ||
      metadata.submissions > 0 ||
      metadata.handlers.length > 0 ||
      metadata.operationId !== undefined
    );
  };
  if (!fits() || !parkedFor(rt, run.live.document)) return false;
  // A request its page moved away from in place is handed on instead.
  if (!(await requestOnItsPath(rt, run.live.document)) || !current(rt, run) || !fits())
    return false;
  await change(
    rt,
    run,
    {
      type: "ROUTE",
      route: "passkey",
      steps: routeSteps(run.recipe, { route: "passkey" }).length,
    },
    undefined,
    undefined,
    "page-request",
  );
  return current(rt, run) && run.metadata.route === "passkey";
}

/**
 * The `passkey` route's one step on a recipe without a passkey button (ADR 0034): the
 * page's own conditional request is answered with the login's item. The answer counts as
 * a submission, recorded before it goes out. Without a request, or when the item cannot
 * answer it, the login falls back to its password variant.
 */
export async function answerRequest(rt: Runtime, run: Execution): Promise<void> {
  const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
  const ready = () => current(rt, run) && run.metadata.state === "ready";
  let parked = await requestOnItsPath(rt, run.live.document);
  // A page may cancel its request and ask again, as when its form renders once more.
  for (const until = Date.now() + REQUEST_WAIT_MS; !parked && Date.now() < until;) {
    // eslint-disable-next-line no-await-in-loop
    await sleep(100);
    if (!ready()) return;
    // eslint-disable-next-line no-await-in-loop
    parked = await requestOnItsPath(rt, run.live.document);
  }
  if (!ready()) return;
  if (!parked) {
    await fallBack(rt, run, "request-missing");
    return;
  }
  if (!(await mayRead(rt, run))) return;
  const operation = nextLoginOperation(run.metadata, run.recipe, run.live.document, newId());
  if (!operation) {
    await change(
      rt,
      run,
      { type: "FAILED", reason: "structural-mismatch" },
      undefined,
      "no-operation",
    );
    return;
  }
  run.operation = operation;
  run.delivered = false;
  await change(rt, run, {
    type: "PREPARE",
    operationId: operation.operationId,
    kind: "click",
    effect: "submit",
  });
  await change(rt, run, { type: "SUBMIT_INTENT", operationId: operation.operationId });
  if (!current(rt, run) || run.metadata.state !== "submit-intent") return;
  const authorized = await allowed(rt, run);
  if (!authorized) return;
  if (
    !validateLoginOperation(operation, run.metadata, run.live.document, run.metadata.policyRevision)
  ) {
    await change(rt, run, { type: "FAILED", reason: "timeout" }, undefined, "operation-invalid");
    return;
  }
  const { tabId } = run.live.document;
  run.delivered = true;
  const deliveredAt = Date.now();
  rt.effects.set(tabId, {
    attemptId: run.metadata.id,
    at: deliveredAt,
    document: run.live.document,
    submits: false,
    passkey: true,
    request: true,
    requestAt: deliveredAt,
  });
  const item = {
    connectionId: run.metadata.account.connectionId,
    itemId: run.metadata.account.itemId,
  };
  const target = parked;
  // The bridge says whether the assertion went back; a request that went away meanwhile,
  // or whose page moved in place since it was found, was never answered.
  let gone = !(await handOnIfMoved(target));
  const signed =
    !gone &&
    (await new Promise<boolean>((resolve) => {
      gone = !target.settle({ kind: "answer", item, answered: resolve });
      if (gone) resolve(false);
    }));
  delete run.operation;
  if (!current(rt, run) || run.metadata.state !== "submit-intent") return;
  if (signed) {
    run.answeredAt = Date.now();
    await change(rt, run, { type: "SUBMITTED", operationId: operation.operationId });
    // A WebAuthn exchange is observed with the usual budget, held while the form shows.
    await reconcileBounded(rt, run);
    return;
  }
  run.passkeyFailed = true;
  await change(
    rt,
    run,
    {
      type: "FAILED",
      reason: "timeout",
      mutation: "none",
      operationId: operation.operationId,
      document: run.live.document,
    },
    undefined,
    gone ? undefined : "answer-failed",
  );
  // A request that went away before the answer was never answered.
  await fallBack(rt, run, gone ? "request-missing" : "answer-failed");
}

/**
 * When the passkey bridge last returned an assertion to the login's page since its last
 * effect step (ADR 0027), if it did: a request that showed a prompt, answered with the
 * login's item.
 */
export function bridgeAnswer(rt: Runtime, run: Execution): number | undefined {
  const { tabId, origin: pageOrigin } = run.live.document;
  const answer = rt.passkeyAnswers.get(`${tabId} ${pageOrigin}`);
  const effect = rt.effects.get(tabId);
  return answer && effect?.attemptId === run.metadata.id && answer.at >= effect.at
    ? answer.at
    : undefined;
}

/**
 * What a result of a login that still shows its pressed passkey button keeps once Pateat
 * answered that press: it never starts again by itself (ADR 0036 amendment of 2027-01-02).
 */
export function answeredPress(rt: Runtime, run: Execution): { passkeyRefused?: true } {
  const { recipe, metadata } = run;
  return asksForPasskey(recipe, metadata, metadata.stepIndex) && bridgeAnswer(rt, run) !== undefined
    ? { passkeyRefused: true }
    : {};
}

/**
 * The `passkey` route that answers its page's own request, or whose button led to none
 * (`wentOnUnasked`) or is not on the page (`wentOnWithoutButton`), goes back to the
 * password variant the login recorded (ADR 0034), or ends `challenge` without one or with a
 * stop before the item's missing password (ADR 0036). It never answers again. A passkey the
 * SSO method chooser picked goes back to that chooser instead (ADR 0085). Only for a
 * request nothing was sent back to; after an answer, `refusedAnswer` ends the login.
 */
export async function fallBack(
  rt: Runtime,
  run: Execution,
  cause: "request-missing" | "answer-failed" | "button-missing",
): Promise<void> {
  if (!current(rt, run) || terminal(run.metadata)) return;
  run.passkeyFailed = true;
  // A login the chooser takes over ends here; the next one names the refusal.
  if (await ssoAfterPasskey(rt, run)) return;
  methodRouteChanged(rt, run.metadata.id, cause);
  const { variant } = run.metadata;
  const steps =
    variant === undefined ? 0 : routeSteps(run.recipe, { route: "password", variant }).length;
  // A login whose item lacks a password never goes back to its variant's stop (ADR 0036).
  if (variant === undefined || !steps || run.metadata.stopAt !== undefined) {
    await change(rt, run, { type: "OBSERVED", result: "challenge", document: run.live.document });
    return;
  }
  await change(rt, run, { type: "ROUTE", route: "password", steps }, undefined, undefined, cause);
  if (!current(rt, run) || run.metadata.route !== "password") return;
  // The pressed passkey button is no step of the password's.
  delete run.heldClick;
  // The account choice saved after the sign-in names the password variant's binding, also
  // when only that binding is unsaved or widened (ADR 0027, amended 2026-10-19), as for a
  // saved default whose passkey plan saved nothing. A pick for this login only stays
  // unsaved, since the plan still sees the pick.
  const snapshot = await rt.settings.handle({ version: 1, type: "settings.get" });
  if (!current(rt, run) || !snapshot.ok) return;
  const plan = await planFor(rt, snapshot, run.live, run.recipe, {
    route: { route: "password", variant },
  });
  if (
    current(rt, run) &&
    !run.bindingRepair &&
    plan.ok &&
    plan.choice &&
    plan.account.connectionId === run.metadata.account.connectionId &&
    plan.account.itemId === run.metadata.account.itemId
  )
    run.choice = plan.choice;
}

/**
 * The site did not take the passkey Pateat answered its page's request with: its rejection
 * shows, or its sign-in form still does. A sign-in that failed leads to no other method
 * (ADR 0034, amended 2026-12-25): it is a failure shown (ADR 0029), so the login is only
 * watched, and the person chooses how to go on.
 */
export async function refusedAnswer(
  rt: Runtime,
  run: Execution,
  cause: "sign-in-rejected" | "sign-in-shown",
): Promise<void> {
  if (!current(rt, run) || terminal(run.metadata)) return;
  run.passkeyFailed = true;
  await change(
    rt,
    run,
    { type: "OBSERVED", result: "failure", document: run.live.document },
    undefined,
    undefined,
    undefined,
    cause,
  );
}
