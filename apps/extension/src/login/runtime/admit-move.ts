import {
  recoverLoginAttempt,
  transitionLoginAttempt,
  type LoginAttemptMetadata,
  type LoginDocument,
} from "@pateat/contracts";
import { browser } from "wxt/browser";
import { keep } from "./session-store";
import { WATCH_MS } from "./constants";
import { endPickedPause } from "./pause";
import { reportAttempt, report, noteSignedIn } from "./attempt";
import type { Readiness, Execution } from "./types";
import { tabAttempt } from "./hold";
import { terminal, siteWaitOver, watchOver } from "./attempt-state";
import type { MoveMiss } from "./report";
import { countRelogin, signedInNow } from "./relogin";
import { remember } from "./choice-save";
import {
  answeredOutside,
  credentialMoveFits,
  stepMoveFits,
  passkeyPageFits,
  stillAsking,
  holdForPasskey,
  requestMoveFits,
} from "./moves";
import { signedInAfterFrame, signedInByMove } from "./passkey";
import type { Runtime } from "./state";
import type { AdmitContext } from "./admit-context";
import { leftSite } from "./admit-policy";

/** Logs why a move of `record` did not complete it, or that it was kept (ADR 0022). */
const reportMove = (
  rt: Runtime,
  ctx: AdmitContext,
  record: LoginAttemptMetadata,
  reason: MoveMiss,
  kept?: true,
) =>
  report(rt, ctx.document, {
    type: "move",
    tabId: ctx.document.tabId,
    origin: ctx.siteOrigin,
    recipeId: record.recipeId,
    recipeRevision: record.recipeRevision,
    route: record.route,
    reason,
    ...(ctx.document.frameId === 0 ? {} : { frame: true as const }),
    ...(kept ? { kept } : {}),
  });

/**
 * Ends the tab's top-level attempt `latest`, run by `run` if it still runs, on its
 * tab's move to the page of `moved`, completed when `signedIn` (ADR 0022). Returns a
 * refusal when the record could not be stored.
 */
async function endMove(
  rt: Runtime,
  ctx: AdmitContext,
  run: Execution | undefined,
  latest: LoginAttemptMetadata,
  moved: LoginDocument,
  signedIn: boolean,
  // A passkey answered for the login that its steps may not show (#1847).
  answered = answeredOutside(rt, ctx.document.tabId, latest),
): Promise<Readiness | undefined> {
  const before = run?.metadata ?? recoverLoginAttempt(latest);
  // A login that did not sign in here ended when its wait for the site or its watch ran
  // out, if one did before this page showed; the time between counts for nothing (ADR
  // 0019, ADR 0022 amended 2026-11-03).
  const now = Date.now();
  const endedAt = signedIn
    ? now
    : (siteWaitOver(before, now) ??
      (watchOver(before, now) ? Math.min(now, before.watch!.since + WATCH_MS) : now));
  const ended = transitionLoginAttempt(
    before,
    {
      type: "NAVIGATED",
      document: moved,
      ...(signedIn ? { signedIn } : {}),
      ...(answered ? { answered } : {}),
    },
    endedAt,
  );
  noteSignedIn(rt, before, ended, moved.origin);
  countRelogin(rt, before, ended, ctx.incognito === true);
  if (signedInNow(rt, before, ended)) void endPickedPause(rt, ended, run?.live);
  if (run) run.metadata = ended;
  reportAttempt(rt, ended, run?.recipe, undefined, { endedAt });
  try {
    await keep(rt, ended);
  } catch {
    return ctx.refuse("storage-unavailable");
  }
  if (ended.state === "authenticated" && run?.choice) await remember(rt, run);
  return undefined;
}

/**
 * Ends `holder`, a top-level attempt on a site the tab left, on this page or a frame of
 * it, unless the move completes it or a page that asks for a passkey holds it (ADR
 * 0022). Returns the answer that ends this admission, if any.
 */
export async function endLeftLogin(
  rt: Runtime,
  ctx: AdmitContext,
  holder: LoginAttemptMetadata,
  /** Whether this announcement is still the document's latest. */
  current: () => boolean,
): Promise<Readiness | undefined> {
  // The tab's page moved to another origin: the attempt there ends without
  // resubmitting and keeps its record, and this page or its frame may start its own.
  // A frame stands for the tab's page, which left the attempt's origin. A move to a
  // quiet page of any site right after a credential step, or to another origin of the
  // site right after a login's other step, to a page that shows the account's
  // username, completes the attempt instead (`signedInByMove`), which only the top page
  // can tell: a frame of the new page waits for that check, or leaves the move to the
  // top page when one may follow.
  let ending = true;
  let signedIn = false;
  if (ctx.document.frameId !== 0) {
    // The top page announcing again during a check starts another, which is waited for
    // too; each check's own hello drops it once it settles.
    for (
      let check = rt.siteMoves.get(ctx.document.tabId), last: Promise<boolean> | undefined;
      check && check !== last;
      last = check, check = rt.siteMoves.get(ctx.document.tabId)
    )
      // eslint-disable-next-line no-await-in-loop
      await check;
    // A check that went stale, as when the top page announced again, ended nothing.
    // A login held by a page that asked for a passkey is left to the tab's top pages.
    if (
      credentialMoveFits(rt, holder, ctx.document.tabId, ctx.siteOrigin) ||
      stepMoveFits(rt, holder, ctx.document.tabId, ctx.siteOrigin) ||
      // A page of any site that asks for a passkey may still hold it.
      requestMoveFits(rt, holder, ctx.document.tabId, ctx.siteOrigin) ||
      rt.passkeyPages.get(ctx.document.tabId)?.attemptId === holder.id
    ) {
      ending = false;
      // The frame announces again once the top page ended the attempt, as a sign-in form
      // of the new site in a frame then starts its own login.
      const refused = rt.movedFrames.get(ctx.document.tabId);
      const frames =
        refused?.attemptId === holder.id
          ? refused.frames.filter((frame) => frame.documentId !== ctx.document.documentId)
          : [];
      rt.movedFrames.set(ctx.document.tabId, {
        attemptId: holder.id,
        frames: [...frames, ctx.document],
      });
    }
  } else {
    const check = signedInByMove(rt, holder, ctx.live);
    rt.siteMoves.set(ctx.document.tabId, check);
    try {
      signedIn = await check;
    } finally {
      if (rt.siteMoves.get(ctx.document.tabId) === check) rt.siteMoves.delete(ctx.document.tabId);
    }
  }
  if (!current() || rt.documents.get(ctx.key) !== ctx.live)
    return { ok: false, reason: "stale-document" };
  const miss: MoveMiss | undefined =
    ctx.document.frameId !== 0 ? (ending ? "no-factor" : undefined) : ctx.live.moveMiss;
  // Another page of the tab may have ended the attempt meanwhile.
  const running = () => {
    const latest =
      rt.attempts.get(ctx.document.tabId)?.metadata ?? tabAttempt(rt, ctx.document.tabId);
    return latest?.id === holder.id && !terminal(latest);
  };
  // A page that went away before it could be read, as a redirect through another
  // page does, is not where the move ended: the tab's next page is checked instead.
  if (miss === "page-gone" && running()) {
    reportMove(rt, ctx, holder, miss, true);
    return { ok: false, reason: "stale-document" };
  }
  // Nor is a page of another origin, of any site, that asks for a passkey soon after the
  // attempt's last step: the attempt waits for the tab's next page, which a passkey
  // answered there with the attempt's own item lets complete it (`credentialMoveFits`).
  // This page starts no login of its own meanwhile.
  const asked = async () =>
    passkeyPageFits(rt, holder, ctx.document, ctx.siteOrigin) &&
    (rt.passkeyPages.get(ctx.document.tabId)?.document.documentId !== ctx.document.documentId ||
      (await stillAsking(rt, ctx.live)));
  const held =
    ctx.document.frameId === 0 && !signedIn && miss !== undefined && running() && (await asked());
  if (!current() || rt.documents.get(ctx.key) !== ctx.live)
    return { ok: false, reason: "stale-document" };
  if (held && running()) {
    rt.passkeyPages.set(ctx.document.tabId, {
      attemptId: holder.id,
      document: { ...ctx.document, frameId: 0, origin: ctx.siteOrigin },
      requestedAt: Math.max(
        rt.passkeyRequests.get(`${ctx.document.tabId} ${ctx.siteOrigin}`) ?? 0,
        rt.passkeyPages.get(ctx.document.tabId)?.attemptId === holder.id
          ? rt.passkeyPages.get(ctx.document.tabId)!.requestedAt
          : 0,
      ),
    });
    holdForPasskey(rt, ctx.document.tabId);
    reportMove(rt, ctx, holder, "passkey-request", true);
    return { ok: false, reason: "stale-document" };
  }
  const run = rt.attempts.get(ctx.document.tabId);
  const latest = run?.metadata ?? tabAttempt(rt, ctx.document.tabId);
  if (ending && latest?.id === holder.id && !terminal(latest)) {
    if (!signedIn && miss) reportMove(rt, ctx, holder, miss);
    const refusal = await endMove(
      rt,
      ctx,
      run,
      latest,
      { ...ctx.document, frameId: 0, origin: ctx.siteOrigin },
      signedIn,
    );
    const refused = rt.movedFrames.get(ctx.document.tabId);
    if (ctx.document.frameId === 0 && refused?.attemptId === holder.id) {
      rt.movedFrames.delete(ctx.document.tabId);
      for (const frame of refused.frames)
        void browser.tabs
          .sendMessage(
            ctx.document.tabId,
            { version: 1, type: "login.reconnect" },
            { frameId: frame.frameId, documentId: frame.documentId },
          )
          .catch(() => undefined);
    }
    if (refusal) return refusal;
  }
  if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
  return undefined;
}

/**
 * Ends the tab's login that the tab moved on from, on this page: a frame's login whose page
 * was replaced, one on a site the tab left, or one that came back from a page that asked for
 * a passkey. Returns the answer that ends this admission, if any.
 */
export async function endMovedLogin(
  rt: Runtime,
  ctx: AdmitContext,
  /** The frame's login this page is read for (`settleFrames`). */
  frameMoved: LoginAttemptMetadata | undefined,
  /** Whether this announcement is still the document's latest. */
  current: () => boolean,
): Promise<Readiness | undefined> {
  const holder = tabAttempt(rt, ctx.document.tabId);

  if (
    frameMoved &&
    holder?.id === frameMoved.id &&
    !terminal(holder) &&
    holder.document.frameId !== 0 &&
    ctx.document.frameId === 0
  ) {
    // The page around a frame's login was replaced right after its step or during its
    // watch, as by a sign-in in a frame that hands its result to its page (ADR 0086): the
    // new page completes the login when its URL matches the login's item and it reads as
    // signed in, as a top-level login's move to another origin of the site does (ADR
    // 0022). Otherwise the login ends without resubmitting, as before (ADR 0017).
    const check = signedInAfterFrame(rt, holder, ctx.live);
    rt.siteMoves.set(ctx.document.tabId, check);
    let signedIn: boolean;
    try {
      signedIn = await check;
    } finally {
      if (rt.siteMoves.get(ctx.document.tabId) === check) rt.siteMoves.delete(ctx.document.tabId);
    }
    if (!current() || rt.documents.get(ctx.key) !== ctx.live)
      return { ok: false, reason: "stale-document" };
    const run = rt.attempts.get(ctx.document.tabId);
    const latest = run?.metadata ?? tabAttempt(rt, ctx.document.tabId);
    if (latest?.id === holder.id && !terminal(latest)) {
      // A page that went away before it could be read leaves the login to the tab's next
      // page, which must still come within the same bounds.
      if (ctx.live.moveMiss === "page-gone") {
        reportMove(rt, ctx, holder, ctx.live.moveMiss, true);
        return { ok: false, reason: "stale-document" };
      }
      if (!signedIn && ctx.live.moveMiss) reportMove(rt, ctx, holder, ctx.live.moveMiss);
      if (rt.leftFrames.get(ctx.document.tabId) === holder.id)
        rt.leftFrames.delete(ctx.document.tabId);
      const refusal = await endMove(rt, ctx, run, latest, ctx.document, signedIn);
      if (refusal) return refusal;
    }
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
  } else if (
    holder &&
    !terminal(holder) &&
    holder.document.frameId === 0 &&
    leftSite(holder, ctx.siteOrigin)
  ) {
    const ended = await endLeftLogin(rt, ctx, holder, current);
    if (ended) return ended;
  } else if (
    holder &&
    !terminal(holder) &&
    ctx.document.frameId === 0 &&
    rt.passkeyPages.get(ctx.document.tabId)?.attemptId === holder.id
  ) {
    // The tab came back to the attempt's origin from a page of another origin
    // that asked for a passkey (ADR 0022). A passkey answered there with the attempt's
    // own item, and this page quiet, complete the attempt; otherwise it ends as that move
    // would have, without resubmitting. A page that goes away before it is read leaves
    // the decision to the tab's next page.
    const asking = rt.passkeyPages.get(ctx.document.tabId)!;
    const check = signedInByMove(rt, holder, ctx.live);
    rt.siteMoves.set(ctx.document.tabId, check);
    let signedIn: boolean;
    try {
      signedIn = await check;
    } finally {
      if (rt.siteMoves.get(ctx.document.tabId) === check) rt.siteMoves.delete(ctx.document.tabId);
    }
    if (
      !current() ||
      rt.documents.get(ctx.key) !== ctx.live ||
      rt.passkeyPages.get(ctx.document.tabId) !== asking
    )
      return { ok: false, reason: "stale-document" };
    const run = rt.attempts.get(ctx.document.tabId);
    const latest = run?.metadata ?? tabAttempt(rt, ctx.document.tabId);
    if (latest?.id === holder.id && !terminal(latest)) {
      if (ctx.live.moveMiss === "page-gone") {
        reportMove(rt, ctx, holder, ctx.live.moveMiss, true);
        return { ok: false, reason: "stale-document" };
      }
      const answered = answeredOutside(rt, ctx.document.tabId, latest);
      rt.passkeyPages.delete(ctx.document.tabId);
      if (!signedIn && ctx.live.moveMiss) reportMove(rt, ctx, holder, ctx.live.moveMiss);
      const refusal = await endMove(rt, ctx, run, latest, asking.document, signedIn, answered);
      if (refusal) return refusal;
    }
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
  }

  return undefined;
}
