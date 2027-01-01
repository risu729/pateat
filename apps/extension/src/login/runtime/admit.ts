import { agentPageShown } from "./agent-account";
import { ssoRefresh } from "./sso/moved";
import { ssoAdmit } from "./sso/flow";
import { offerSso } from "./sso/entry";
import { sameLoginDocument, type StartHandlerKind } from "@pateat/contracts";
import { browser } from "wxt/browser";
import { observedPath } from "../../observation/path";
import { frameKey, documentKey } from "./steps";
import { checkAfterPress } from "./entry-press";
import { AFTER_SIGN_IN_MS, SITE_MOVE_MS } from "./constants";
import { pauseOf } from "./pause";
import { identify } from "./messages";
import { send } from "./attempt";
import { clearChoice } from "./choice";
import type {
  Sender,
  Shown,
  SignInShown,
  ListOffer,
  Announced,
  Unoffered,
  Readiness,
  ConfirmVisit,
} from "./types";
import { leaveConfirm } from "./markers";
import { noteNotStarted } from "./not-started";
import { noteUnadmitted, note, loginRelated } from "./generation";
import { tabAttempt, tabLogins, recordFor } from "./hold";
import { terminal } from "./attempt-state";
import { dropReprompt } from "./master-password";
import { noteSeenMarkers } from "./seen-markers";
import type { Runtime } from "./state";
import { enterConfirmPath, hasConfirmAuthentication, leaveConfirmDocuments } from "./confirm-state";
import { confirmPickFor, confirmPickWaits } from "./confirm-pick-scope";
import { admitConfirm, pressHold } from "./confirm-admit";
import { admitRecord } from "./admit-record";
import type { AdmitContext } from "./admit-context";
import { manualAuthorizationCurrent } from "./manual-scope";
import { passkeySignInLeft, personStepNext } from "./passkey-named";

import { answerConfirming } from "./admit-confirming";
import { linkOfferMoved } from "./link-offer";
import { reviewWindows } from "./login-windows";
import { birthDateMoved } from "./birth-date-watch";
import { identityMoved } from "./identity-press";
import { choicePressMoved } from "./choice-refused";
import { showsSignIn, signInShown } from "./signed-in-by-hand";
import { confirmCodeMoved } from "./confirm-code";
import { noteNextDocument } from "./lapsed-watch";
import { settleFrames } from "./admit-frames";
import { endOpenersLogin, noteOpenedTab } from "./opened-tab";
import { nextLive } from "./admit-live";
import { endLeftLogin, endMovedLogin } from "./admit-move";
import { heldByOtherFrame, leftSite, repeatsAnnouncement } from "./admit-policy";
import { refuseDocument } from "./admit-refuse";
import { leaveTimedOut } from "./timed-out";

export async function admit(
  rt: Runtime,
  sender: Sender,
  token: string,
  helloKey: string,
  sequence: number,
  start?: { path: string; handler?: StartHandlerKind | undefined },
  signIn?: SignInShown,
  shown?: Shown,
  list?: ListOffer,
  entryHello?: Announced,
  unoffered?: Unoffered,
  switchedInPlace?: true,
): Promise<Readiness> {
  const receivedAt = Date.now();
  /** Whether this announcement is still the document's latest. */
  const current = () => rt.hellos.get(helloKey) === sequence;
  // Kept before any wait: a page Pateat does not fill reports its first step shown only once
  // per path, and its next announcement can end this one before the visit's rows take it.
  const visited = sender.tab?.id === undefined ? undefined : rt.confirmVisits.get(sender.tab.id);
  if (
    shown &&
    !shown.opens &&
    visited?.path === shown.path &&
    visited.document.documentId === sender.documentId
  )
    visited.shown = shown;
  const requestedManual =
    sender.tab?.id === undefined ? undefined : rt.manualStarts.get(sender.tab.id);
  const manual =
    requestedManual?.pick &&
    requestedManual.document.frameId === sender.frameId &&
    requestedManual.document.documentId === sender.documentId
      ? { request: requestedManual, pick: requestedManual.pick }
      : undefined;

  await rt.vars.loaded;

  await rt.vars.sessionLoaded;

  await rt.confirmFill.loaded;

  const document = await identify(rt, sender);

  if (!document || !sender.url) {
    if (sender.frameId === 0 && sender.tab?.id !== undefined) {
      // A page Pateat does not fill was left for a page it does not read, which is also
      // the tab's previous page for the next one it reads (ADR 0035).
      const visit = rt.confirmVisits.get(sender.tab.id);
      if (visit && visit.document.documentId !== sender.documentId) leaveConfirm(rt, visit);
      const top = rt.documents.get(frameKey({ tabId: sender.tab.id, frameId: 0 }));
      if (top && top.document.documentId !== sender.documentId) top.leftUnread = true;
      if (sender.documentId) noteNextDocument(rt, sender.tab.id, sender.documentId);
    }
    await noteUnadmitted(rt, sender);
    return { ok: false, reason: "unauthorized-document" };
  }

  if (!current()) return { ok: false, reason: "stale-document" };

  const key = frameKey(document);

  // The tab's next page of the origin after a submitted sign-in form (ADR 0028).
  const submitted = rt.signInSubmits.get(document.tabId);

  if (submitted && document.frameId === 0 && submitted.documentId !== document.documentId) {
    // Only the tab's next page counts: one of another origin ends the skip.
    rt.signInSubmits.delete(document.tabId);
    // A clock that went back keeps the skip: sending the page is the less safe outcome.
    if (submitted.origin === document.origin && Date.now() - submitted.at < AFTER_SIGN_IN_MS)
      rt.afterSignIn.set(document.tabId, document.documentId);
  }

  // A recipe's first step shows again, as after a logout: a passkey's sign-in of another
  // page of the tab no longer makes its named requests re-verifications (ADR 0034
  // amendment of 2026-11-17).
  if (start) passkeySignInLeft(rt, document);

  // The tab's next top document of the origin after the person's own sign-in step.
  personStepNext(rt, document);

  // A new page in the tab replaces the document that waited for a choice.
  const waiting = rt.pending.get(document.tabId);

  if (
    waiting?.document.frameId === 0 &&
    document.frameId === 0 &&
    waiting.document.documentId !== document.documentId
  )
    clearChoice(rt, document.tabId);

  // `sender.url` keeps the URL the document loaded with; a same-document URL change
  // (history.pushState) of the tab's page shows only in the tab's committed URL. A frame
  // inside the page says its own (`senderNow`) and records the tab's URL to match as well.
  let url = sender.url;

  let topUrl: string | undefined;

  // The sender's tab says whether its window is incognito; `tabs.get` is asked otherwise.
  let incognito = sender.tab?.incognito;

  let openerTabId: number | undefined;

  try {
    const tab = await browser.tabs.get(document.tabId);
    incognito ??= tab.incognito;
    ({ openerTabId } = tab);
    if (document.frameId !== 0) {
      // A frame's page is a web page; any other URL means the tab moved on.
      if (!tab.url || !/^https?:$/.test(new URL(tab.url).protocol))
        return { ok: false, reason: "stale-document" };
      topUrl = tab.url;
    } else if (tab.url && new URL(tab.url).origin === document.origin) url = tab.url;
  } catch {
    return { ok: false, reason: "closed-tab" };
  }

  if (!current()) return { ok: false, reason: "stale-document" };

  // Re-announcing the same document must not replace a confirmation's identity while
  // extraction, a vault read or a delivery is in flight. Other frames gain no authority.
  const confirming = rt.confirmFill.work.get(document.tabId);
  if (confirming) {
    const announced = { document, token, url, topUrl, shown };
    const answer = await answerConfirming(rt, confirming, announced, current);
    if (answer) return answer;
    if (!current()) return { ok: false, reason: "stale-document" };
  }

  // A tab runs one attempt. Another frame of the tab, such as an embedded widget or the
  // page around a framed login, never takes it over or disturbs it. Only a new page in
  // the tab (another top document) ends an attempt held by a frame of the old page.
  const page = rt.documents.get(frameKey({ tabId: document.tabId, frameId: 0 }));

  const settled = await settleFrames(
    rt,
    document,
    document.frameId === 0 &&
      page !== undefined &&
      page.document.documentId !== document.documentId,
    current,
  );
  if ("answer" in settled) return settled.answer;
  if (!current()) return { ok: false, reason: "stale-document" };
  const { newPage, owner, frameMoved } = settled;
  const loginsBefore = tabLogins(rt, document.tabId);

  // The site the tab shows now. A login on another site's page, in the page or in one of
  // its frames, never holds a document of this site, and a top-level one still running ends
  // below.
  const siteOrigin = topUrl ? new URL(topUrl).origin : document.origin;

  // A busy document is still recorded, so a later new page in the tab is recognized.
  const busy = heldByOtherFrame(owner, {
    frameId: document.frameId,
    siteOrigin,
    newPage,
    frameMoved: frameMoved !== undefined,
  });

  const oldLive = rt.documents.get(key);

  const sameDocument = oldLive !== undefined && sameLoginDocument(oldLive.document, document);

  const carried = rt.attempts.get(document.tabId);

  // Only confirmation handling may revisit an authenticated frame's own document
  // or another frame of that tab. A valid current top page remains mandatory.
  const frameConfirmation =
    !manual &&
    owner !== undefined &&
    (document.frameId !== 0 || owner.document.frameId !== 0) &&
    owner.account.origin === document.origin &&
    hasConfirmAuthentication(rt, owner) &&
    recordFor(rt, document.tabId, document.origin)?.id === owner.id &&
    !rt.manualStarts.get(document.tabId)?.pick &&
    (document.frameId === 0 ||
      (page !== undefined &&
        rt.documents.get(frameKey(page.document)) === page &&
        page.url === topUrl &&
        !page.leftUnread));
  // So may the person's **Fill** press for exactly this document, once no login of the
  // tab runs (ADR 0035, amended 2026-11-17).
  const pickedConfirmation =
    !manual &&
    confirmPickWaits(rt, document) &&
    (owner === undefined || terminal(owner)) &&
    (document.frameId === 0 ||
      (page !== undefined &&
        rt.documents.get(frameKey(page.document)) === page &&
        page.url === topUrl &&
        !page.leftUnread));
  // The flow forgets the announcement it asked for once this reads it.
  const refreshingSso = ssoRefresh(rt, oldLive, document, token, url);
  const duplicate =
    sameDocument &&
    repeatsAnnouncement(
      {
        documentId: document.documentId,
        top: document.frameId === 0,
        otherToken: oldLive.token !== token,
        refreshingSso,
        switchedInPlace: switchedInPlace === true,
        showsStart: start?.path === observedPath(new URL(url).pathname) && !start.handler,
      },
      carried?.live === oldLive ? carried.metadata : undefined,
    );
  if (duplicate && (!(frameConfirmation || pickedConfirmation) || oldLive.token !== token)) {
    note(rt, document, url, "duplicate-document");
    return { ok: false, reason: "duplicate-document" };
  }

  if (oldLive && !sameDocument)
    await send(rt, oldLive, { type: "login.cancel" }).catch(() => undefined);

  const live = nextLive(
    rt,
    oldLive,
    { document, token, url, topUrl, incognito },
    { start, signIn, shown, list, entryHello, unoffered },
    receivedAt,
  );
  const { path } = live;

  if (oldLive && !sameDocument)
    dropReprompt(rt, oldLive.document.tabId, oldLive.document.documentId);

  if (oldLive && (!sameDocument || oldLive.path !== path))
    rt.ssoChoices?.documentChanged(document, "page-changed");
  rt.documents.set(key, live);
  // The pop-ups allowed for a press go with the page it was made on (ADR 0009).
  reviewWindows(rt);
  // A link the person is asked about goes with the page it was asked on (ADR 0092).
  if (document.frameId === 0)
    linkOfferMoved(rt, document.tabId, { documentId: document.documentId, url });
  // So does a code's wait of a page after a login (ADR 0035, 2026-12-25).
  if (document.frameId === 0) confirmCodeMoved(rt, live);
  if (document.frameId === 0) birthDateMoved(rt, live);
  if (document.frameId === 0) identityMoved(rt, live, showsSignIn(start, signIn));
  if (showsSignIn(start, signIn)) signInShown(rt, live);
  if (document.frameId === 0)
    choicePressMoved(rt, live, signIn !== undefined || (start !== undefined && !start.handler));
  agentPageShown(rt, live);
  // The tab that opened this one, and its login that had submitted by now (ADR 0022).
  if (document.frameId === 0) noteOpenedTab(rt, live, openerTabId);
  // Only a recorded page can be asked whose session it shows: a card verification form of a
  // tab without a login may have waited for that (ADR 0035 amendment of 2026-12-26).
  if (document.frameId === 0 && !recordFor(rt, document.tabId, document.origin))
    rt.options.cardPage?.ready(document.tabId);

  // The tab's documents of a page it left need no confirmation claim any more, and this
  // announcement takes its document's master password grant, if any (ADR 0035).
  if (document.frameId === 0) {
    leaveConfirmDocuments(rt, document.tabId, document.documentId);
    noteNextDocument(rt, document.tabId, document.documentId);
  }
  enterConfirmPath(rt, live);

  // The tab's next page after a page Pateat does not fill (ADR 0035).
  const earlier = rt.confirmVisits.get(document.tabId);

  if (
    earlier &&
    document.frameId === 0 &&
    (earlier.document.documentId !== document.documentId || earlier.path !== path)
  )
    leaveConfirm(rt, earlier, live);

  // Automatic login of the page's site is paused (ADR 0062): its own site's or, for a
  // frame, also its tab's. The tab's page shows the pause on the badge.
  const pauseState = await pauseOf(rt, live);

  const paused = pauseState !== undefined;

  if (document.frameId === 0) rt.badge.paused?.(document.tabId, pauseState);

  if (rt.documents.get(key) !== live) return { ok: false, reason: "stale-document" };

  // The first other document in the step's frame after an effect step (the tab's top
  // document for a top-level step, ADR 0086), when it comes soon enough to be the site's
  // answer to it (ADR 0029). One announced later, as after the person's own retry in a page
  // the login settled on, is never read as that answer. A page that was only a robot check is
  // no answer either: the document after it at its own address, which the check loads again once
  // it passed, takes its place (ADR 0029 amendment of 2026-12-30).
  const effect = rt.effects.get(document.tabId);
  const checked =
    !sameDocument &&
    oldLive?.robotCheck !== undefined &&
    oldLive.robotCheck.until === undefined &&
    oldLive.document.origin === document.origin &&
    oldLive.path === path &&
    effect?.next === oldLive.document.documentId;

  if (
    effect &&
    (checked ||
      (effect.next === undefined &&
        document.frameId === effect.document.frameId &&
        !sameLoginDocument(effect.document, document) &&
        Date.now() - effect.at <= SITE_MOVE_MS))
  )
    effect.next = document.documentId;

  const ctx: AdmitContext = {
    document: document,
    received: { at: receivedAt, spentMs: live.timing.serviceMs + live.timing.personMs },
    key: key,
    incognito: incognito,
    siteOrigin: siteOrigin,
    live: live,
    paused: paused && !(manual && manualAuthorizationCurrent(rt, live, manual)),
    ...(manual ? { manual } : {}),
    refuse: undefined!,
    notStarted: undefined!,
    recorded: undefined!,
    askKey: undefined!,
    ask: undefined!,
    switched: undefined!,
    previous: undefined!,
    recipe: undefined!,
    layoutChoices: undefined!,
    layoutCount: undefined!,
    chooser: undefined!,
    shownBranch: undefined,
    later: undefined!,
    revised: undefined!,
    // A handler shown alone is no first step: it may start a login only where no login
    // record of the tab is left (ADR 0049 amendments of 2026-12-19 and 2026-12-24).
    start: start?.handler ? undefined : start,
    ...(start?.handler ? { handlerStart: { path: start.path, kind: start.handler } } : {}),
    signIn: signIn,
    shown: shown,
    list: list,
    entryHello: entryHello,
    unoffered: unoffered,
  };

  ctx.refuse = (...refusal) => refuseDocument(rt, ctx, ...refusal);

  if (manual && !manualAuthorizationCurrent(rt, live, manual))
    return ctx.refuse("manual-request-ended");

  // A sign-in input shows on this path, but the page only watches: logged once per
  // document and path, so a login that silently does not start can be told apart.
  // One that shows only controls (`opens`) shows none.
  ctx.notStarted = (detail: string, visit?: ConfirmVisit, unsent?: string) => {
    const reported = ctx.shown ?? visit?.shown;
    if (!reported?.opens)
      noteNotStarted(rt, ctx.live, reported, detail, ctx.recipe, visit, undefined, { unsent });
  };

  // The page after a sign-in entry press is checked before anything else runs on it, and
  // one that blocked the entry is neither sent for generation nor logged in to (ADR 0031).
  const refusedKey = documentKey(ctx.document);

  if (!rt.entryRefused.has(refusedKey)) {
    await checkAfterPress(rt, ctx.live);
    if (!current()) return { ok: false, reason: "stale-document" };
  }

  if (rt.entryRefused.has(refusedKey)) return ctx.refuse("entry-blocked");

  // A report sent only for the log does not log the tab's hold again. A passkey page
  // (ADR 0053) is answered as the announcement it would be without its button: its list,
  // its entry, or, with neither, the log-only report of a page that offered nothing.
  const quiet = ctx.signIn?.passkey
    ? ctx.list || !ctx.entryHello
    : ctx.shown || ctx.list || ctx.unoffered;

  // Try only confirmation handling before a deferred duplicate/frame-owner refusal.
  // A refusal to classify/fill must not turn this exception into ordinary login.
  const currentTop = rt.documents.get(frameKey({ tabId: ctx.document.tabId, frameId: 0 }));
  const ownerConfirms =
    frameConfirmation &&
    owner !== undefined &&
    hasConfirmAuthentication(rt, owner) &&
    recordFor(rt, ctx.document.tabId, ctx.document.origin)?.id === owner.id &&
    !rt.manualStarts.get(ctx.document.tabId)?.pick;
  if (
    (busy || duplicate) &&
    (ownerConfirms || pickedConfirmation) &&
    rt.vars.storageHealthy &&
    (ctx.document.frameId === 0
      ? currentTop === ctx.live
      : currentTop === page &&
        page !== undefined &&
        page.url === ctx.live.topUrl &&
        !page.leftUnread)
  ) {
    // Only the confirmed login's own record lends its account; a press brings its own.
    ctx.recorded = ownerConfirms ? owner : undefined;
    const confirmation = await admitConfirm(rt, ctx);
    if (confirmation) return confirmation;
    ctx.recorded = undefined;
  }
  if (duplicate) {
    // The document that carries its login stays the one recorded, so its next
    // announcement is a duplicate again rather than a new admission.
    if (rt.documents.get(key) === live && oldLive) rt.documents.set(key, oldLive);
    note(rt, document, url, "duplicate-document");
    return { ok: false, reason: "duplicate-document" };
  }

  const refuseBusy = (): Readiness | Promise<Readiness> =>
    quiet && !ctx.start && (!ctx.signIn || ctx.signIn.passkey)
      ? { ok: false, reason: "tab-busy" }
      : ctx.refuse("tab-busy");
  if (busy) return refuseBusy();

  if (!rt.vars.storageHealthy)
    return ctx.refuse(
      "storage-unavailable",
      undefined,
      !(await loginRelated(rt, ctx.document.tabId, ctx.document.frameId, ctx.document.origin)),
    );

  // A page a **Fill** press sent for generation starts no login, SSO included (ADR 0035).
  // A login the tab's move ends below still ends first, so the hold answers after it.
  const pressed = await pressHold(rt, ctx);
  // Nor does SSO admission take the announcement a press asked for: the press is admitted
  // with the tab's record (`admitConfirm`), also after a move ended a login.
  if (!pressed && !confirmPickFor(rt, ctx.live)) {
    // A top page of another origin first ends the login the tab left, so that login does
    // not hold the page's own SSO offer, as a broker page's provider entry (ADR 0022,
    // amended 2026-11-28). An SSO flow reads its own pages first (`ssoAdmit`).
    await rt.sso.loaded;
    const left = tabAttempt(rt, ctx.document.tabId);
    if (
      ctx.document.frameId === 0 &&
      !rt.sso.flows.has(ctx.document.tabId) &&
      left &&
      !terminal(left) &&
      left.document.frameId === 0 &&
      leftSite(left, siteOrigin)
    ) {
      const ended = await endLeftLogin(rt, ctx, left, current);
      if (ended) return ended;
    }
    // A page of a tab the login's tab opened may prove that login's sign-in (ADR 0022,
    // amended 2026-12-26); this page then goes on as on any visit.
    const refused = await endOpenersLogin(rt, ctx, current);
    if (refused) return refused;
    const sso = await ssoAdmit(rt, ctx);
    if (sso) return sso;
    // Not awaited: the page goes on to its admission, which finds nothing on such a page.
    if (!ctx.manual && !ctx.paused && !ctx.start && !ctx.signIn && !ctx.list)
      void leaveTimedOut(rt, ctx.live).catch(() => undefined);
    const offeredSso = ctx.ssoAsksAgain ? undefined : await offerSso(rt, ctx);
    if (offeredSso) return offeredSso;
    // Nor did an SSO sign-in of the page begin meanwhile, which a frame has no part in.
    if (document.frameId !== 0 && rt.sso.flows.has(document.tabId)) return refuseBusy();
  }
  const moved = await endMovedLogin(rt, ctx, frameMoved, current);
  if (moved) return moved;
  if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };

  if (pressed) return pressed;
  // Another frame of the tab may have begun a login since `busy` was read, as a read of a
  // managed browser's vault takes seconds. This document is of the same page, so it would
  // only take that login over and end it (ADR 0022, amended 2026-12-30).
  const begun = tabAttempt(rt, document.tabId);
  if (
    begun &&
    !loginsBefore.has(begun.id) &&
    heldByOtherFrame(begun, {
      frameId: document.frameId,
      siteOrigin,
      newPage: false,
      frameMoved: false,
    })
  )
    return refuseBusy();
  const answer = await admitRecord(rt, ctx);
  // A page that starts no login may show the site's signed-in marker to anyone (ADR 0029
  // amendment of 2026-12-30). Not awaited: the page's answer does not depend on it.
  if (!answer.ok && rt.documents.get(ctx.key) === ctx.live)
    void noteSeenMarkers(rt, ctx.live).catch(() => undefined);
  return answer;
}
