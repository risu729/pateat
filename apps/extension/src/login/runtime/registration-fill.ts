// A page that registers an account (ADR 0018 amendment of 2026-12-30): the saved password goes
// into both of its password inputs, by the same path and the same checks as a verification
// page's fill (ADR 0035). No other field is filled and nothing is pressed.
import {
  getItemEligibility,
  itemAsksForMasterPassword,
  loginFieldFacts,
  type LoginRecipe,
} from "@pateat/contracts";
import type { Runtime } from "./state";
import type { AdmitContext } from "./admit-context";
import type { Readiness, SignInShown } from "./types";
import { publish } from "./attempt";
import { terminal } from "./attempt-state";
import { choose, siteCandidates } from "./choice-save";
import { answer, loginMayStart, runConfirmWork } from "./confirm-admit";
import { registrationClaim } from "./confirm-fill";
import { confirmPickFor } from "./confirm-pick-scope";
import { PASSWORD_FIELD } from "./confirm-scope";
import { confirmBusy, confirmScopeKey, hasConfirmClaim, pressPending } from "./confirm-state";
import { recordFor, signedInElsewhere, tabAttempt } from "./hold";
import { endManual, manualPending } from "./manual-scope";
import { registrationEnded } from "./not-started";
import { pagePermission } from "./page-permission";
import { siteOf } from "./steps";

/** The page as a recipe with one step, which is made for its one fill and never stored. */
const registrationRecipe = (
  ctx: AdmitContext,
  [password, repeated]: NonNullable<SignInShown["registration"]>,
): LoginRecipe => ({
  version: 1,
  id: "registration-page",
  revision: 1,
  origin: ctx.document.origin,
  pageKind: "confirm",
  slots: ["password", "password-repeated"],
  maxSubmissions: 1,
  steps: [
    {
      kind: "fill",
      path: ctx.live.path,
      effect: "prepare",
      fields: [
        { slot: "password", target: password },
        { slot: "password-repeated", target: repeated },
      ],
    },
  ],
});

/** Whether something else of the tab or its site goes before the fill. */
function held(rt: Runtime, ctx: AdmitContext): boolean {
  const { tabId, documentId, origin } = ctx.document;
  const running = tabAttempt(rt, tabId);
  const flow = rt.sso.flows.get(tabId);
  return (
    ctx.paused ||
    ctx.manual !== undefined ||
    ctx.ask !== undefined ||
    (running !== undefined && !terminal(running)) ||
    (flow !== undefined && flow.ended !== true) ||
    recordFor(rt, tabId, origin) !== undefined ||
    rt.manualStarts.get(tabId)?.pick !== undefined ||
    manualPending(rt, ctx.live) !== undefined ||
    confirmPickFor(rt, ctx.live) !== undefined ||
    rt.switchesRunning.has(tabId) ||
    rt.accountPicks.switchingHere(tabId, siteOf(origin), ctx.live.incognito) ||
    pressPending(rt, tabId) ||
    confirmBusy(rt, tabId) ||
    // A page of an account that exists: a password change there may look the same.
    rt.afterSignIn.get(tabId) === documentId ||
    signedInElsewhere(rt, tabId, origin)
  );
}

/**
 * Whether the document goes on looking for the inputs of a registration that shows later: a
 * vault item matches the page, on whose path no recipe starts, and no registration of the
 * document was filled. The vault is searched only for a page that showed a sign-in input or was
 * sent just before (`sent`), never for ordinary browsing: a page that may be sent is watched
 * for its first sign-in input anyway.
 */
export async function watchesRegistration(
  rt: Runtime,
  ctx: AdmitContext,
  sent: boolean,
): Promise<boolean> {
  const { live, document } = ctx;
  if (
    document.frameId !== 0 ||
    live.topUrl ||
    ctx.recipe ||
    ctx.paused ||
    !(sent || ctx.signIn) ||
    !rt.uris ||
    hasConfirmClaim(rt, registrationClaim(live)) ||
    (await loginMayStart(rt, live))
  )
    return false;
  const snapshot = await rt.settings.handle({ version: 1, type: "settings.get" });
  if (!snapshot.ok) return false;
  const found = await siteCandidates(rt, snapshot, live).catch(() => undefined);
  return found !== undefined && !("reason" in found) && found.candidates.length > 0;
}

/**
 * Fills the page's two password inputs once per document, with the password of the account a
 * login there would use. Undefined when it does not, so the page goes on as any other: with a
 * recipe on its path, several accounts and none chosen, no password in the item, an item that
 * asks for the master password, or a vault that is locked, which opens no window.
 */
export async function admitRegistration(
  rt: Runtime,
  ctx: AdmitContext,
): Promise<Readiness | undefined> {
  const { live, document } = ctx;
  if (document.frameId !== 0 || live.topUrl || ctx.recipe || ctx.chooser) return undefined;
  const ended = registrationEnded(rt, live);
  if (ended) {
    if (manualPending(rt, live)) {
      // The model is not asked for a page that took the password; any other goes on.
      if (ended !== "registration-filled") return undefined;
      endManual(rt, document.tabId, ended);
    }
    live.state = "watching";
    live.reason = ended;
    await publish(rt, live);
    return answer(rt, ctx, "confirm-fill");
  }
  const targets = ctx.signIn?.path === live.path ? ctx.signIn.registration : undefined;
  const here = () => rt.documents.get(ctx.key) === live;
  if (!targets || held(rt, ctx) || hasConfirmClaim(rt, registrationClaim(live))) return undefined;
  if (await loginMayStart(rt, live)) return undefined;
  const snapshot = await rt.settings.handle({ version: 1, type: "settings.get" });
  if (!snapshot.ok || !here()) return undefined;
  const { settings } = snapshot.snapshot;
  if (pagePermission(settings, live.url, "confirm").permission !== "fill") return undefined;
  const chosen = await choose(rt, snapshot, live);
  if ("reason" in chosen || !here() || held(rt, ctx)) return undefined;
  const { connectionId, itemId } = chosen;
  const item = snapshot.catalog.connections
    .find((entry) => entry.id === connectionId)
    ?.items.find((entry) => entry.id === itemId);
  const eligible = getItemEligibility(settings, snapshot.catalog, connectionId, itemId);
  if (
    !item ||
    !eligible.eligible ||
    !eligible.fieldIds.includes(PASSWORD_FIELD) ||
    !loginFieldFacts(item, eligible.fieldIds).password ||
    itemAsksForMasterPassword(settings, item, live.url)
  )
    return undefined;
  live.state = "watching";
  live.reason = "registration-fill";
  runConfirmWork(
    rt,
    ctx,
    {
      live,
      id: "registration",
      account: { origin: document.origin, connectionId, itemId },
      shown: "registration",
      onlyScope: confirmScopeKey(snapshot),
    },
    registrationRecipe(ctx, targets),
    registrationClaim(live),
  );
  return answer(rt, ctx, "confirm-fill");
}
