import { browser } from "wxt/browser";
import { documentKey, frameKey } from "./steps";
import { publish, saveSession } from "./attempt";
import { birthDatesChanged } from "./birth-date-signal";
import { quietly } from "./session-store";
import {
  confirmRecipeOn,
  offersGeneration,
  generationSlotsFor,
  startsFor,
} from "./generation-scope";
import { generateFor } from "./generation";
import { pageOff } from "./sign-in-fill";
import { pagePermission } from "./page-permission";
import { confirmPage } from "./markers";
import {
  cancelConfirm,
  claimConfirm,
  confirmationGenerationKey,
  hasConfirmClaim,
  confirmBusy,
  hasConfirmAuthentication,
  pressGenerationKey,
  pressPending,
  afterRefusedPress,
  releaseConfirmClaim,
  releasePressHolds,
  sourceOf,
  type ConfirmWork,
} from "./confirm-state";
import { confirmAccount, confirmCurrent } from "./confirm-scope";
import { confirmationSteps, fillConfirmation, type ConfirmFillEnd } from "./confirm-fill";
import {
  confirmEnded,
  confirmEndedBy,
  noteConfirmFill,
  noteConfirmSkipped,
  noteConfirmWaiting,
  settleConfirmFill,
} from "./not-started";
import { manualPending } from "./manual-scope";
import { shownConfirmAccount, type ShownConfirmAccount } from "./confirm-shown";
import { confirmPickFor, endConfirmPick, type ConfirmPick } from "./confirm-pick-scope";
import { explicitlyPicked } from "./page-permission";
import { recordFor, tabAttempt } from "./hold";
import { terminal } from "./attempt-state";
import {
  fillRoles,
  isCodeField,
  isSsoFieldName,
  type LoginAttemptMetadata,
  type LoginObservation,
  type LoginRecipe,
  type VaultItemMetadata,
} from "@pateat/contracts";
import type { Runtime } from "./state";
import type { AdmitContext } from "./admit-context";
import type { GenerationOutcome } from "./report";
import type { ConfirmVisit, LiveDocument, Readiness } from "./types";

const OUTCOMES = {
  filled: "confirm-filled",
  kept: "confirm-fill-kept",
  stopped: "confirm-fill-stopped",
} as const;
/** A registration page's inputs were empty just before the fill, so one kept took nothing. */
const REGISTRATION_OUTCOMES = {
  filled: "registration-filled",
  kept: "registration-fill-stopped",
  stopped: "registration-fill-stopped",
} as const;

/**
 * As the authenticated record's own `logged-in` answer, the page keeps watching the
 * origin's first steps, so a sign-in form showing in place is still read as a logout
 * (ADR 0062), and a verification page reports its first step shown for the log.
 */
export async function answer(
  rt: Runtime,
  ctx: AdmitContext,
  reason: string,
  visit?: ConfirmVisit | false,
): Promise<Readiness> {
  const starts = await startsFor(rt, ctx.document.origin);
  if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
  return { ok: false, reason, starts, ...(visit ? { confirm: visit.first } : {}) };
}

/**
 * Whether the authenticated record's `logged-in` answer offers the page for
 * classification (ADR 0035 delivery 3): the content script announces a sign-in input or a
 * secret answer only after an answer with `generate`, and that announcement is what
 * `admitConfirm` classifies once per document and path. A page with a recipe on its path,
 * a paused site, a pending manual login and a page the service would not take now are not
 * offered.
 */
export async function offersConfirmGeneration(
  rt: Runtime,
  ctx: AdmitContext,
  recorded: LoginAttemptMetadata,
): Promise<boolean> {
  if (ctx.paused) return false;
  // The proofs and claims come from the session store.
  await rt.confirmFill.loaded;
  if (!hasConfirmAuthentication(rt, recorded) || manualPending(rt, ctx.live)) return false;
  // A page whose classification on this path already ran never gets here: `admitConfirm`
  // answers it `logged-in` first, by its claim, whatever came of it.
  if ((await confirmRecipeOn(rt, ctx.document.origin, ctx.live.path)) !== undefined) return false;
  return (await offersGeneration(rt, ctx.live)) === true;
}

/**
 * Whether no SSO offer may act on this announcement, since only the offer of
 * {@link offersConfirmGeneration} brings it: the confirmed login of the tab's origin, no
 * recipe on the path, and a sign-in input or secret answer, which `admitConfirm`
 * classifies, or a list of accounts, which the login's record answers `logged-in`.
 * Classifying a page in that tab never starts another login (delivery 3).
 */
export async function confirmClassifies(rt: Runtime, ctx: AdmitContext): Promise<boolean> {
  if (ctx.manual || ctx.start || ctx.entryHello) return false;
  if (
    ctx.signIn?.path !== ctx.live.path &&
    !ctx.list &&
    !(ctx.unoffered?.path === ctx.live.path && ctx.unoffered.why === "text-answer")
  )
    return false;
  const recorded = recordFor(rt, ctx.document.tabId, ctx.document.origin);
  if (!recorded) return false;
  await rt.confirmFill.loaded;
  if (!hasConfirmAuthentication(rt, recorded)) return false;
  return (await confirmRecipeOn(rt, ctx.document.origin, ctx.live.path)) === undefined;
}

const classifiedKey = (live: LiveDocument) => `${documentKey(live.document)} ${live.path}`;

/** Whether the document's page went through {@link verificationClassifies} on its path. */
export const sentAsVerification = (rt: Runtime, live: LiveDocument) =>
  rt.ssoClassified.has(classifiedKey(live));

/**
 * Notes that the document told its password input on this path, unless it announced again
 * meanwhile: that announcement decides then. The 256 newest are kept, across a restart, as
 * the page then tells it no second time.
 */
function rememberTold(rt: Runtime, ctx: AdmitContext): void {
  if (ctx.signIn?.path !== ctx.live.path || rt.documents.get(ctx.key) !== ctx.live) return;
  rt.ssoClassified.add(classifiedKey(ctx.live));
  for (const old of rt.ssoClassified) {
    if (rt.ssoClassified.size <= 256) break;
    rt.ssoClassified.delete(old);
  }
  void quietly(rt, () => saveSession(rt));
}

/**
 * Whether a page is classified, or filled as the verification it was classified as, before
 * an SSO offer may wait on it (#2262): it asks for one password and nothing else, the item
 * holds a custom field that may answer it, and the path has a verification's recipe or may
 * be sent for one. The waiting offer also kept a login from starting on the page, so this
 * is false wherever one could: where a login's recipe has a step or handler on the path,
 * for a code's input, and in a tab with a login record of the origin without the proof of
 * a confirmed sign-in, whose page is neither classified nor filled.
 *
 * A document tells its password input once, which is what sends the page: whatever came of
 * that, its offer waits after it unless a verification's recipe is there.
 */
export async function verificationClassifies(
  rt: Runtime,
  ctx: AdmitContext,
  item: Pick<VaultItemMetadata, "fields">,
  fieldIds: readonly string[],
  observation: LoginObservation | undefined,
  /** The SSO flow whose own record of the origin is no login of the page (`ssoAsksAgain`). */
  flowId?: string,
): Promise<boolean> {
  if (ctx.manual || ctx.start || ctx.handlerStart || ctx.list || ctx.entryHello) return false;
  if (ctx.signIn?.passkey || !observation?.complete) return false;
  const asked = observation.candidates.filter((candidate) =>
    (fillRoles as readonly string[]).includes(candidate.role),
  );
  if (asked.length !== 1 || asked[0]!.role !== "password" || isCodeField(asked[0]!)) return false;
  const answers = item.fields.some(
    (field) =>
      (field.kind === "text" || field.kind === "hidden") &&
      field.name &&
      fieldIds.includes(field.id) &&
      !field.empty &&
      !field.totpSeed &&
      !isSsoFieldName(field.name),
  );
  if (!answers) return false;
  const told = sentAsVerification(rt, ctx.live);
  const classifies = await mayClassify(rt, ctx, told, flowId);
  if (!told) rememberTold(rt, ctx);
  return classifies;
}

/** Whether a login's recipe has a step or handler on the page's path, or that is not known. */
export async function loginMayStart(rt: Runtime, live: LiveDocument): Promise<boolean> {
  const starts = await rt.recipes.starts(live.document.origin).catch(() => undefined);
  return (
    !starts ||
    starts.some((start) =>
      [start, ...(start.later ?? []), ...(start.handlers ?? [])].some(
        (entry) => entry.path === live.path,
      ),
    )
  );
}

/** The part of {@link verificationClassifies} that reads the tab's login and the recipes. */
async function mayClassify(
  rt: Runtime,
  ctx: AdmitContext,
  told: boolean,
  flowId: string | undefined,
): Promise<boolean> {
  await rt.confirmFill.loaded;
  const recorded = recordFor(rt, ctx.document.tabId, ctx.document.origin);
  if (recorded && recorded.id !== flowId && !hasConfirmAuthentication(rt, recorded)) return false;
  if (await loginMayStart(rt, ctx.live)) return false;
  if (await confirmRecipeOn(rt, ctx.document.origin, ctx.live.path)) return true;
  return !told && (await offersGeneration(rt, ctx.live)) === true;
}

/**
 * A page sent without its SSO offer came back without a recipe: it announces again, so the
 * person gets the offer it would have had. One that announced meanwhile has it already.
 */
export async function offerAfterClassified(rt: Runtime, live: LiveDocument): Promise<void> {
  const here = () => rt.documents.get(frameKey(live.document)) === live;
  if (!here() || !sentAsVerification(rt, live)) return;
  // A recipe that came of it had the page announce already.
  if ((await offersGeneration(rt, live)) === undefined || !here()) return;
  await browser.tabs
    .sendMessage(
      live.document.tabId,
      { version: 1, type: "login.reconnect" },
      { frameId: live.document.frameId, documentId: live.document.documentId },
    )
    .catch(() => undefined);
}

/** Runs before the authenticated-record return, preserving that login and its account. */
export async function admitConfirm(rt: Runtime, ctx: AdmitContext): Promise<Readiness | undefined> {
  await rt.confirmFill.loaded;
  // The person's own **Fill** press for this document comes first (amended 2026-11-17).
  const pick = confirmPickFor(rt, ctx.live);
  if (pick) {
    const picked = await admitConfirmPick(rt, ctx, pick);
    if (picked) return picked;
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
  }
  const held = await pressHold(rt, ctx);
  if (held) return held;
  const parent = ctx.recorded;
  if (!parent || !hasConfirmAuthentication(rt, parent) || manualPending(rt, ctx.live)) return;
  const recipe = await confirmRecipeOn(rt, ctx.document.origin, ctx.live.path);
  if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
  const generationKey = confirmationGenerationKey(parent.id, ctx.live);
  // Classification is not a new login or logout signal. In particular, a generated
  // sign-in result must not release this authenticated record on its reconnect.
  if (!recipe && hasConfirmClaim(rt, generationKey)) {
    ctx.notStarted("logged-in");
    return answer(rt, ctx, "logged-in");
  }
  const candidate =
    (ctx.signIn?.path === ctx.live.path && !ctx.signIn.passkey) ||
    (ctx.unoffered?.path === ctx.live.path && ctx.unoffered.why === "text-answer");
  // Nothing to fill or classify: the record's own answer follows, without a settings read.
  if (!recipe && !candidate) return;
  const snapshot = await rt.settings.handle({ version: 1, type: "settings.get" });
  if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
  if (!snapshot.ok) return ctx.refuse("settings-unavailable");
  const permission = pagePermission(snapshot.snapshot.settings, ctx.live.url, "confirm");
  if (recipe && permission.permission !== "fill")
    return pageOff(rt, ctx.live, recipe, permission.source, ctx.shown?.amount);
  if (ctx.paused) {
    if (recipe) noteConfirmSkipped(rt, ctx.live, recipe, "paused");
    return;
  }
  const visit = recipe && confirmPage(rt, ctx.live, recipe);
  if (
    confirmBusy(rt, ctx.document.tabId) &&
    rt.confirmFill.work.get(ctx.document.tabId)?.live !== ctx.live
  )
    cancelConfirm(rt, ctx.document.tabId);
  if (confirmBusy(rt, ctx.document.tabId)) return answer(rt, ctx, "confirm-fill", visit);
  // The document's fill on this path already went into the page, or the person closed its
  // master password window: it is never started again while the document stays here.
  const ended = visit && confirmEnded(rt, ctx.live);
  if (visit && ended) {
    noteConfirmFill(rt, ctx.live, ctx.shown, visit);
    ctx.live.state = "watching";
    ctx.live.reason = ended;
    await publish(rt, ctx.live);
    return answer(rt, ctx, "confirm-fill", visit);
  }
  const offered = !recipe && candidate && (await offersGeneration(rt, ctx.live)) === true;
  if (!recipe && !offered) return;
  if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
  if (visit) noteConfirmFill(rt, ctx.live, ctx.shown, visit);
  runConfirmWork(
    rt,
    ctx,
    { live: ctx.live, id: parent.id, account: parent.account, parent },
    recipe,
    generationKey,
  );
  return answer(rt, ctx, recipe ? "confirm-fill" : "generating", visit);
}

/**
 * What was found of the account a document shows on a path, once per document, path and
 * recipe: being read, nothing, or the one account and how it was found, kept until the
 * document's next announcement takes it. The latest `SHOWN_LOOKS_MAX` are kept.
 */
type ShownLook = "looking" | "none" | ShownConfirmAccount;
const SHOWN_LOOKS_MAX = 256;
const shownLooks = new WeakMap<Runtime, Map<string, ShownLook>>();
function rememberLook(rt: Runtime, key: string, look: ShownLook | undefined): void {
  const looks = shownLooks.get(rt) ?? new Map<string, ShownLook>();
  shownLooks.set(rt, looks);
  looks.delete(key);
  if (look === undefined) return;
  looks.set(key, look);
  for (const oldest of looks.keys()) {
    if (looks.size <= SHOWN_LOOKS_MAX) break;
    looks.delete(oldest);
  }
}

/**
 * A verification page in a tab without Pateat's login (ADR 0035, amended 2026-11-22):
 * when the page shows the username of exactly one of its matching accounts, or, amended
 * 2026-12-10, when only one account matches it at all, that account fills the page's
 * recipe once, as a login's confirmation fill does, pressing only the button of a page that only
 * confirms the person (amendment of 2027-01-01, `identity-press.ts`) and never asking for
 * the master password. The account is read once per document, path and recipe, in the
 * background after the page first announces there, so its answer is not delayed; once
 * found, the document is asked to announce again, and that announcement starts the fill.
 * A paused site, a running login, account switch or **Fill** press, and a fill that ended
 * there leave the page to the popup's **Fill**. Undefined when it does not fill; the
 * caller's answer follows.
 */
export async function admitConfirmShown(
  rt: Runtime,
  ctx: AdmitContext,
  recipe: LoginRecipe,
  visit: ConfirmVisit,
): Promise<Readiness | undefined> {
  const { tabId, frameId, documentId } = ctx.document;
  const { path } = ctx.live;
  await rt.confirmFill.loaded;
  const work = rt.confirmFill.work.get(tabId);
  // This document's own fill is still at work: its announcement is answered as such.
  if (work?.shown && work.live.document.documentId === documentId && work.live.path === path)
    return answer(rt, ctx, "confirm-fill", visit);
  // Its fill ended on this path: the page's rows and status say so, as for a login's.
  const endedBy = confirmEndedBy(rt, ctx.live);
  const ended = confirmEnded(rt, ctx.live);
  if ((endedBy === "shown" || endedBy === "only") && ended) {
    noteConfirmFill(rt, ctx.live, ctx.shown, visit, endedBy);
    ctx.live.state = "watching";
    ctx.live.reason = ended;
    await publish(rt, ctx.live);
    return answer(rt, ctx, "confirm-fill", visit);
  }
  const running = tabAttempt(rt, tabId);
  const held = () =>
    ctx.paused ||
    ctx.manual ||
    confirmBusy(rt, tabId) ||
    (running !== undefined && !terminal(running)) ||
    recordFor(rt, tabId, ctx.document.origin) !== undefined ||
    rt.manualStarts.get(tabId)?.pick !== undefined ||
    confirmPickFor(rt, ctx.live) !== undefined ||
    manualPending(rt, ctx.live) ||
    rt.switchesRunning.has(tabId) ||
    pressPending(rt, tabId) ||
    endedBy !== undefined;
  const key = JSON.stringify([tabId, documentId, path, recipe.id]);
  // The document's latest announcement on this path, whichever object holds it.
  const here = () => {
    const page = rt.documents.get(ctx.key);
    return page?.document.documentId === documentId && page.path === path ? page : undefined;
  };
  const reconnect = () =>
    browser.tabs.sendMessage(
      tabId,
      { version: 1, type: "login.reconnect" },
      { frameId, documentId },
    );
  // An account found while the tab is held is read again once the page is free, as the
  // vault may have changed meanwhile; a press refused meanwhile has the page announce.
  const drop = () => {
    rememberLook(rt, key, undefined);
    if (pressPending(rt, tabId))
      afterRefusedPress(rt, tabId, () => {
        if (here()) reconnect().catch(() => undefined);
      });
  };
  // Nothing on this path for a fill to do: no account is read for it.
  if (held() || !confirmationSteps(recipe, path).length) {
    if (typeof shownLooks.get(rt)?.get(key) === "object") drop();
    return undefined;
  }
  const look = shownLooks.get(rt)?.get(key);
  if (typeof look === "object") {
    rememberLook(rt, key, "none");
    noteConfirmFill(rt, ctx.live, ctx.shown, visit, look.source);
    runConfirmWork(
      rt,
      ctx,
      {
        live: ctx.live,
        id: look.source,
        account: look.account,
        shown: look.source === "only" ? "only" : "username",
        ...(look.scopeKey === undefined ? {} : { onlyScope: look.scopeKey }),
        ...(look.other ? { otherShown: true } : {}),
      },
      recipe,
      confirmationGenerationKey(look.source, ctx.live),
    );
    return answer(rt, ctx, "confirm-fill", visit);
  }
  if (look !== undefined) return undefined;
  rememberLook(rt, key, "looking");
  void (async () => {
    const account = await shownConfirmAccount(rt, ctx.live, here);
    // A document that left the path is read again should it come back.
    if (!here()) return rememberLook(rt, key, undefined);
    if (!account) return rememberLook(rt, key, "none");
    // A press or login that took the tab meanwhile is not disturbed by an announcement;
    // the account is read again once the page is free.
    if (held()) return drop();
    rememberLook(rt, key, account);
    await reconnect().catch(() => rememberLook(rt, key, undefined));
    return undefined;
  })().catch(() => rememberLook(rt, key, undefined));
  return undefined;
}

/**
 * A page a **Fill** press sent for generation that did not come back as a verification
 * starts no login while its document stays on that path, also with a returned sign-in
 * recipe and across a worker restart (the press's generation claim holds it), so a press
 * never leads to a login that presses buttons. The page only watches. The person's own
 * **Log in now** or account pick for the document still logs in. Runs before SSO
 * admission, so no SSO entry is pressed there either.
 */
export async function pressHold(rt: Runtime, ctx: AdmitContext): Promise<Readiness | undefined> {
  await rt.confirmFill.loaded;
  releasePressHolds(rt, ctx.live);
  if (!hasConfirmClaim(rt, pressGenerationKey(ctx.live))) return undefined;
  if (ctx.manual || manualPending(rt, ctx.live) || explicitlyPicked(rt, ctx.document))
    return undefined;
  // While the press's own generation runs, its document's announcements are answered
  // before admission (`rt.confirmFill.work`), so they never reach this.
  const confirm = await confirmRecipeOn(rt, ctx.document.origin, ctx.live.path);
  if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
  // A verification came back: the press, or the tab's own login, fills it as usual.
  if (confirm) return undefined;
  const pick = confirmPickFor(rt, ctx.live);
  if (pick) endConfirmPick(pick, "blocked", "not-a-verification-page");
  if (ctx.live.state !== "watching" || ctx.live.reason !== undefined) {
    ctx.live.state = "watching";
    delete ctx.live.reason;
    await publish(rt, ctx.live);
  }
  return { ok: false, reason: "not-a-verification-page" };
}

/**
 * The person's **Fill** press for this document (ADR 0035, amended 2026-11-17): the
 * account they chose fills the page's recipe once, pressing nothing, or a page without one
 * that asks for a secret answer is sent once for generation. Nothing asks the AI to
 * classify a page that has a recipe. A refusal ends the press and leaves the page to its
 * ordinary admission.
 */
async function admitConfirmPick(
  rt: Runtime,
  ctx: AdmitContext,
  pick: ConfirmPick,
): Promise<Readiness | undefined> {
  const { tabId } = ctx.document;
  const refuse = (reason: string) => {
    endConfirmPick(pick, "blocked", reason);
    return undefined;
  };
  const recipe = await confirmRecipeOn(rt, ctx.document.origin, ctx.live.path);
  if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
  if (confirmPickFor(rt, ctx.live) !== pick) return undefined;
  const generationKey = pressGenerationKey(ctx.live);
  // Sent once already and answered: a page that came back as anything but a verification
  // is not one. A generation that got no answer left no claim (`releaseConfirmClaim`).
  if (!recipe && (pick.generated || hasConfirmClaim(rt, generationKey)))
    return refuse("not-a-verification-page");
  if (!recipe && !ctx.live.textAnswer) return refuse("no-recipe-on-path");
  const snapshot = await rt.settings.handle({ version: 1, type: "settings.get" });
  if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
  if (!snapshot.ok) return refuse("settings-unavailable");
  if (pagePermission(snapshot.snapshot.settings, ctx.live.url, "confirm").permission !== "fill")
    return refuse("page-off");
  const running = tabAttempt(rt, tabId);
  if (
    confirmBusy(rt, tabId) ||
    (running && !terminal(running)) ||
    rt.manualStarts.get(tabId)?.pick !== undefined
  )
    return refuse("login-running");
  if (!recipe) {
    const offer = await offersGeneration(rt, ctx.live);
    if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
    if (offer !== true) return refuse(offer ?? "not-sent");
    if (confirmPickFor(rt, ctx.live) !== pick || confirmBusy(rt, tabId))
      return refuse("login-running");
    pick.generated = true;
  }
  const visit = recipe && confirmPage(rt, ctx.live, recipe);
  if (visit) noteConfirmFill(rt, ctx.live, ctx.shown, visit, "pick");
  pick.status = { requestId: pick.status.requestId, state: recipe ? "preparing" : "generating" };
  pick.taken = true;
  runConfirmWork(
    rt,
    ctx,
    { live: ctx.live, id: pick.id, account: pick.account, pick },
    recipe,
    generationKey,
    (end) => {
      if (end === "filled" || end === "kept") endConfirmPick(pick, end);
      else if (end === "asked") {
        if (pick.active) pick.status = { requestId: pick.status.requestId, state: "asked" };
      } else if (end !== "reconnected")
        endConfirmPick(pick, "blocked", recipe ? "confirm-fill-stopped" : unsent(ctx.live, end));
    },
  );
  return answer(rt, ctx, recipe ? "confirm-fill" : "generating", visit);
}

/**
 * Why a press's page got no recipe: the service judged it no login page of any kind
 * (`abstained`), so it is no verification page either, or the service's own reason, or
 * why the page was not sent.
 */
function unsent(live: LiveDocument, end: ConfirmEnd): string {
  if (typeof end === "object")
    return end.outcome === "abstained" ? "not-a-verification-page" : end.reason;
  return live.generationSkip ?? "not-sent";
}

/** How the tab's confirmation work ended, or the service's answer that brought no recipe. */
type ConfirmEnd =
  | ConfirmFillEnd
  | "reconnected"
  | Exclude<GenerationOutcome, { outcome: "recipe" }>;

/**
 * Starts the tab's confirmation work in the background: it fills with `recipe`, or, with
 * none, sends the page for generation once under `generationKey` and has the document
 * announce again with what came back. `done` hears how it ended: `reconnected` once a
 * generated recipe is announced to the page, or the service's answer without a recipe.
 * A press's generation the service did not answer with a recipe or an abstention drops
 * its claim, so the person may press again.
 */
export function runConfirmWork(
  rt: Runtime,
  ctx: Pick<AdmitContext, "document" | "live" | "key">,
  authority: Pick<
    ConfirmWork,
    "live" | "id" | "account" | "parent" | "pick" | "shown" | "onlyScope"
  >,
  recipe: LoginRecipe | undefined,
  generationKey: string,
  done?: (end: ConfirmEnd) => void,
): void {
  const work: ConfirmWork = {
    ...authority,
    cancelled: false,
    generation: !recipe,
    topDocumentId: rt.documents.get(frameKey({ tabId: ctx.document.tabId, frameId: 0 }))?.document
      .documentId,
  };
  rt.confirmFill.work.set(ctx.document.tabId, work);
  let reconnected = false;
  let answered: GenerationOutcome | undefined;
  const finish = () => {
    const current = rt.confirmFill.work.get(ctx.document.tabId);
    if (current === work) rt.confirmFill.work.delete(ctx.document.tabId);
    // A page that asks only for the birth date waits for a tab where nothing else works.
    if (!current || current === work) birthDatesChanged(rt, ctx.document.tabId);
    if (current !== work) return;
    // A card verification form of the page waited for the tab (ADR 0035 amendment of
    // 2026-12-25).
    rt.options.cardPage?.ready(ctx.document.tabId);
  };
  void (async () => {
    let end: ConfirmFillEnd = "stopped";
    try {
      const account = await confirmAccount(rt, work);
      if (!account) {
        work.stoppedAt = "account";
        return;
      }
      work.policyRevision = account.snapshot.snapshot.revision;
      if (account.connection.snapshotId !== undefined)
        work.snapshotId = account.connection.snapshotId;
      if (account.scope !== undefined) work.scopeMark = account.scope;
      if (recipe) end = await fillConfirmation(rt, work, recipe);
      else {
        if (!(await claimConfirm(rt, work, generationKey)) || !confirmCurrent(rt, work)) return;
        const scope = await generationSlotsFor(rt, ctx.live, undefined, false, work.account);
        if (!scope || !confirmCurrent(rt, work) || !(await confirmAccount(rt, work))) return;
        ctx.live.state = "generating";
        await publish(rt, ctx.live);
        await generateFor(rt, ctx.live, scope, undefined, undefined, false, undefined, {
          current: async () => Boolean(await confirmAccount(rt, work)),
          // A press's result reaches only the pressed document, never another tab's page.
          only: work.pick !== undefined,
          // Only the tab's own authenticated login vouches for the session; a **Fill**
          // press keeps the header's hint (ADR 0035, amended 2026-11-21).
          ...(work.pick === undefined ? { signedIn: true as const } : {}),
          reconnect: () => {
            reconnected = true;
            finish();
          },
          answered: (outcome) => {
            answered = outcome;
          },
        });
      }
    } catch (error) {
      work.stoppedAt = "error";
      throw error;
    } finally {
      finish();
      // A recipe that came back holds the page even when it reached it no more.
      const unanswered =
        !recipe &&
        (answered === undefined ||
          (answered.outcome !== "recipe" && answered.outcome !== "abstained"));
      if (work.pick && unanswered) await releaseConfirmClaim(rt, generationKey);
      done?.(
        recipe
          ? end
          : reconnected
            ? "reconnected"
            : answered && answered.outcome !== "recipe"
              ? answered
              : "stopped",
      );
      // The document's latest announcement, which may have replaced this one meanwhile. A
      // newer fill of the same document, which cancelled this one, settles for itself.
      const page = rt.documents.get(ctx.key);
      const newer = rt.confirmFill.work.get(ctx.document.tabId);
      const superseded =
        newer !== undefined && newer.live.document.documentId === ctx.document.documentId;
      if (recipe && !superseded && page?.document.documentId === ctx.document.documentId) {
        if (end === "asked" || end === "claimed") {
          noteConfirmWaiting(rt, page, ctx.live.path, end, sourceOf(work));
          if (page === ctx.live) await publish(rt, ctx.live);
        } else if (end === "code-page") {
          // Nothing of the recipe ran here: the code's own wait says what goes on.
          if (page.path === ctx.live.path && page.reason === "confirm-fill") {
            delete page.reason;
            await publish(rt, page);
          }
        } else
          await settleConfirmFill(
            rt,
            page,
            ctx.live.path,
            (work.shown === "registration" ? REGISTRATION_OUTCOMES : OUTCOMES)[end],
            false,
            sourceOf(work),
            end === "stopped" ? work.stoppedAt : undefined,
          );
      }
    }
  })().catch(() => undefined);
}
