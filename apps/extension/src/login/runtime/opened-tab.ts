import * as v from "valibot";
import {
  mayEndInOpenedTab,
  pagesLeft,
  recoverLoginAttempt,
  routeSignInPaths,
  routeSignInTargets,
  sameLoginTarget,
  transitionLoginAttempt,
  type LoginAttemptEvent,
  type LoginAttemptMetadata,
  type LoginRecipe,
} from "@pateat/contracts";
import { browser } from "wxt/browser";
import { decideSignInState, type SignInDecision } from "../sign-in-state";
import { observationSchema, stateResultSchema } from "../wire";
import type { AdmitContext } from "./admit-context";
import { change, current, report, saveSession, send } from "./attempt";
import { openStop, terminal, watchOver } from "./attempt-state";
import { SIGN_IN_LOAD_WAIT_MS, SITE_MOVE_MS, WATCH_POLL_MS, WATCH_SETTLE_MS } from "./constants";
import { recordFor, sharesCookies, tabAttempt } from "./hold";
import { storeEnd } from "./move-end";
import { askMoveJudge } from "./move-judge";
import { attemptRecipe, moveUsername } from "./moves";
import { personPick } from "./page-permission";
import { keep, noteOpenedJudged, quietly } from "./session-store";
import { markersSay } from "./seen-markers";
import type { Runtime } from "./state";
import { markerProof } from "./steps";
import type { LiveDocument, Readiness } from "./types";

// A login that ends in a tab its own tab opened, as when a site posts its sign-in form to a
// named window and leaves the form shown (ADR 0022 amendment of 2026-12-26). The opener only
// says which login a page may end; the page itself has to prove the sign-in. Nothing here
// fills or clicks.

/**
 * How many of an opened tab's latest documents are known: more than Chrome keeps of one tab
 * in its back/forward cache, from where alone an earlier document shows again.
 */
const PAGES_KEPT = 8;

const AUTHENTICATED = { type: "OBSERVED", result: "authenticated", openedTab: true } as const;

/** The login of `openerTabId` that a page of `origin` in a tab it opened may still end. */
function openersLogin(
  rt: Runtime,
  openerTabId: number,
  origin: string,
): LoginAttemptMetadata | undefined {
  const login = recordFor(rt, openerTabId, origin);
  return login &&
    login.document.origin === origin &&
    mayEndInOpenedTab(login) &&
    !watchOver(login, Date.now())
    ? login
    : undefined;
}

/**
 * The tab of the login that a page of `origin` in `tabId` may end though Chrome does not name
 * it as the opener: for a window that a background tab opens, Chrome names the tab in front
 * instead (#2210). The tab was created at most `SITE_MOVE_MS` after that login's last step, or
 * after the passkey answer that step asked for, and no other login of the origin fits.
 */
function unnamedOpener(rt: Runtime, tabId: number, origin: string): number | undefined {
  const created = rt.createdTabs.get(tabId);
  if (created === undefined) return undefined;
  const fits = [...rt.effects].filter(([opener, effect]) => {
    if (
      opener === tabId ||
      !sharesCookies(rt, opener, tabId) ||
      openersLogin(rt, opener, origin)?.id !== effect.attemptId
    )
      return false;
    const answer = rt.passkeyAnswers.get(`${opener} ${origin}`);
    const answered = answer?.attemptId === effect.attemptId && answer.at >= effect.at;
    return [effect.at, ...(answered ? [answer.at] : [])].some(
      (at) => created >= at && created <= at + SITE_MOVE_MS,
    );
  });
  return fits.length === 1 ? fits[0]![0] : undefined;
}

/**
 * A tab, or a new page in one, that the tab `openerTabId` opened after its login's last step:
 * Chrome blocked no window of that step (`mayBeBlocked`).
 */
export function openedSinceStep(rt: Runtime, openerTabId: number): void {
  const effect = rt.effects.get(openerTabId);
  if (effect) effect.openedTab = true;
}

/**
 * Keeps which tab opened the tab of `live`, its new top page, and the login of that tab that
 * had submitted when the page first announced itself. A window the site names keeps its
 * opener while its page changes, and Chrome drops the opener of a tab moved to another
 * window, so the last known one stays. An opener without such a login gives way to one Chrome
 * did not name (`unnamedOpener`). The latest pages of such a tab are kept, whatever its
 * opener showed then, so one that was open before the login submitted is known as such, also
 * when the person goes back to it later.
 */
export function noteOpenedTab(rt: Runtime, live: LiveDocument, opener: number | undefined): void {
  const { tabId, documentId, origin } = live.document;
  const kept = rt.openedTabs.get(tabId);
  const openerTabId =
    [opener, kept?.openerTabId, unnamedOpener(rt, tabId, origin)].find(
      (id) => id !== undefined && openersLogin(rt, id, origin),
    ) ??
    opener ??
    kept?.openerTabId;
  const pages = kept?.pages ?? [];
  if (openerTabId === undefined || openerTabId === tabId || pages[0]?.documentId === documentId)
    return;
  const known = pages.find((page) => page.documentId === documentId);
  const login = known ? undefined : openersLogin(rt, openerTabId, origin);
  const page = known ?? { documentId, ...(login ? { attemptId: login.id } : {}) };
  if (!known) openedSinceStep(rt, openerTabId);
  rt.openedTabs.set(tabId, {
    tabId,
    openerTabId,
    pages: [page, ...pages.filter((other) => other !== known)].slice(0, PAGES_KEPT),
  });
  void quietly(rt, () => saveSession(rt));
}

/** Follows a tab Chrome replaced, as the opened tab and as an opener. Returns whether it did. */
export function moveOpenedTab(rt: Runtime, removed: number, added: number): boolean {
  let moved = false;
  for (const [tabId, entry] of [...rt.openedTabs]) {
    if (tabId !== removed && entry.openerTabId !== removed) continue;
    const next = (id: number) => (id === removed ? added : id);
    rt.openedTabs.delete(tabId);
    rt.openedTabs.set(next(tabId), {
      ...entry,
      tabId: next(tabId),
      openerTabId: next(entry.openerTabId),
    });
    moved = true;
  }
  return moved;
}

/**
 * Before a top page is admitted: when its tab was opened by the tab of a login that had
 * submitted by then, on the same origin and in the same incognito state, reads whether the
 * page proves that login's sign-in, and completes it then. The page starts nothing
 * meanwhile. A page that shows a sign-in step, or that the person chose an account for,
 * proves nothing and is not read. Returns the answer that ends this admission, if any.
 */
export async function endOpenersLogin(
  rt: Runtime,
  ctx: AdmitContext,
  /** Whether this announcement is still the document's latest. */
  latest: () => boolean,
): Promise<Readiness | undefined> {
  const { tabId, documentId, frameId, origin } = ctx.document;
  const opened = frameId === 0 ? rt.openedTabs.get(tabId) : undefined;
  const shown = opened?.pages[0];
  if (
    !opened ||
    shown?.documentId !== documentId ||
    shown.attemptId === undefined ||
    openersLogin(rt, opened.openerTabId, origin)?.id !== shown.attemptId ||
    ctx.start !== undefined ||
    ctx.handlerStart !== undefined ||
    ctx.manual !== undefined ||
    rt.sso.flows.has(tabId)
  )
    return undefined;
  const own = tabAttempt(rt, tabId);
  const pick = personPick(rt, tabId);
  if ((own && !terminal(own)) || (pick && pick.attemptId === undefined)) return undefined;
  const key = `${tabId} ${documentId} ${ctx.live.path}`;
  let reading = rt.openedReadings.get(key);
  if (!reading) {
    reading = readOpenedTab(rt, ctx, opened.openerTabId, shown.attemptId);
    rt.openedReadings.set(key, reading);
  }
  try {
    await reading;
  } catch {
    // The record could not be stored, so nothing starts on it (ADR 0022).
    return ctx.refuse("storage-unavailable");
  } finally {
    if (rt.openedReadings.get(key) === reading) rt.openedReadings.delete(key);
  }
  return latest() && rt.documents.get(ctx.key) === ctx.live
    ? undefined
    : { ok: false, reason: "stale-document" };
}

/**
 * Why a page of an opened tab did not complete the login, for the log: the page shows a
 * sign-in step or a marker that proves nothing (`not-signed-in`), did not load in time
 * (`not-loaded`), or went away, as the login may have (`page-left`), or it has no evidence
 * and was not judged, as the login's recipe (`no-recipe`) or username (`no-username`) is not
 * at hand, the site is paused (`paused`), the login may send no page any more or there is no
 * service (`not-judged`), or the click is still being delivered (`undelivered`). An answer of
 * the judge that completes nothing is its own line alone.
 */
type OpenedTabMiss =
  | "not-signed-in"
  | "not-loaded"
  | "page-left"
  | "no-recipe"
  | "no-username"
  | "paused"
  | "not-judged"
  | "undelivered";

/** Reads the page (`openedTabMiss`), and logs why it left the login as it was. */
async function readOpenedTab(
  rt: Runtime,
  ctx: AdmitContext,
  openerTabId: number,
  attemptId: string,
): Promise<void> {
  const reason = await openedTabMiss(rt, ctx, openerTabId, attemptId);
  const { tabId, origin } = ctx.document;
  // The URL is that of the page read, which the tab may have left by now.
  if (reason)
    report(rt, ctx.document, { type: "opened-tab", tabId, origin, url: ctx.live.url, reason });
}

/**
 * Reads the page as a watched login's new page is read (`watchPage`): a signed-in marker or
 * the account's username on the loaded page completes the login as soon as it shows, and a
 * page with no sign of a sign-in by `WATCH_SETTLE_MS` may be judged. Anything else leaves
 * the login as it was, and the answer says why, unless that is what the judge answered.
 */
async function openedTabMiss(
  rt: Runtime,
  ctx: AdmitContext,
  openerTabId: number,
  attemptId: string,
): Promise<OpenedTabMiss | undefined> {
  const { document } = ctx;
  const { path } = ctx.live;
  const opener = await browser.tabs.get(openerTabId).catch(() => undefined);
  if (!opener || opener.incognito !== (ctx.incognito === true)) return undefined;
  /** The opener's login while this page may still end it. */
  const login = () => {
    const found = openersLogin(rt, openerTabId, document.origin);
    return found?.id === attemptId ? found : undefined;
  };
  /** The page, also once it announced itself again. */
  const page = () => {
    const shown = rt.documents.get(ctx.key);
    return shown?.document.documentId === document.documentId && shown.path === path
      ? shown
      : undefined;
  };
  const first = login();
  const recipe = first && (await attemptRecipe(rt, first).catch(() => undefined));
  if (!recipe) return first ? "no-recipe" : "page-left";
  const proofs = await recipeProofs(rt, recipe);
  const live = page();
  const username = live && (await moveUsername(rt, first, live));
  const read = async (loadWithinMs?: number) => {
    const [record, shown] = [login(), page()];
    if (!record || !shown) return undefined;
    const reading = await readPage(rt, record, shown, recipe, proofs, username, loadWithinMs);
    return login() && page() ? reading : undefined;
  };
  /** A click still being delivered has no result yet: the page is read again until it has. */
  const settle = async () => {
    const record = login();
    if (!record || !observable(rt, record)) return false;
    await advance(rt, record, AUTHENTICATED, ctx.incognito === true);
    return true;
  };
  const until = Date.now() + WATCH_SETTLE_MS;
  let reading: PageReading | undefined;
  // Each reading waits for the one before.
  /* eslint-disable no-await-in-loop */
  for (;;) {
    reading = await read();
    if (!reading) return "page-left";
    if (reading.decision === "signed-in" && reading.loaded && (await settle())) return undefined;
    if (Date.now() >= until) break;
    await new Promise<void>((resolve) => setTimeout(resolve, WATCH_POLL_MS));
  }
  /* eslint-enable no-await-in-loop */
  if (!reading.loaded) {
    // Read afresh once the document loaded, so no sign was read before (ADR 0029).
    reading = await read(SIGN_IN_LOAD_WAIT_MS);
    if (reading?.loaded) reading = await read();
    if (!reading) return "page-left";
    if (!reading.loaded) return "not-loaded";
  }
  if (reading.decision === "signed-in") return (await settle()) ? undefined : "undelivered";
  if (reading.decision !== "judge" || reading.marked) return "not-signed-in";
  if (ctx.paused) return "paused";
  if (!username) return "no-username";
  const judged = await judgePage(rt, ctx, recipe, username, login, page);
  if (!judged || judged === "not-judged") return judged;
  // The answer can take a while: the page must still be there and show no sign-in step.
  reading = await read();
  if (reading?.path !== judged.path || !reading.loaded) return "page-left";
  if (reading.decision !== "judge" && reading.decision !== "signed-in") return "not-signed-in";
  return (await settle()) ? undefined : "undelivered";
}

/** The recipe's signed-in markers, of every layout (ADR 0060), within the wire's 24 targets. */
async function recipeProofs(rt: Runtime, recipe: LoginRecipe) {
  const layouts = await Promise.resolve(rt.recipes.layoutsOf?.(recipe.origin, recipe.id)).catch(
    () => undefined,
  );
  let bound = 24;
  return [recipe, ...(layouts ?? []).filter((other) => other.layout !== recipe.layout)]
    .map((layout) => markerProof(layout))
    .filter(({ targets }) => {
      if (!targets.length || targets.length > bound) return false;
      bound -= targets.length;
      return true;
    });
}

type PageReading = {
  decision: SignInDecision;
  loaded: boolean;
  /** A marker shows, though it may not prove the sign-in: such a page is never judged. */
  marked: boolean;
  path: string;
};

/**
 * The sign-in state of ADR 0029 for `live`, a page of an opened tab, with the recipe's
 * markers (E1) and the account's username in the header or navigation (E2) as its evidence.
 * Where the login's own page named a page to return to (E3) says nothing of another tab.
 */
async function readPage(
  rt: Runtime,
  record: LoginAttemptMetadata,
  live: LiveDocument,
  recipe: LoginRecipe,
  proofs: readonly ReturnType<typeof markerProof>[],
  username: string | undefined,
  loadWithinMs: number | undefined,
): Promise<PageReading | undefined> {
  const { tabId, origin } = live.document;
  const observe = async (message: Record<string, unknown>) => {
    const answer = v.safeParse(
      observationSchema,
      await send(rt, live, { type: "login.observe", path: live.path, ...message }),
    );
    return answer.success ? answer.output : undefined;
  };
  try {
    const button = record.route === "passkey" ? recipe.passkey?.target : undefined;
    const fills = routeSignInTargets(recipe, record.route).slice(0, 24);
    const form = await observe({
      targets: fills,
      require: fills.map((target) =>
        button && sameLoginTarget(target, button) ? "shown" : "shown-input",
      ),
    });
    const links = proofs.flatMap((proof) => proof.links);
    const markers = proofs.length
      ? await observe({
          targets: proofs.flatMap((proof) => proof.targets),
          require: proofs.flatMap((proof) => proof.shown),
          links,
          hidden: proofs.flatMap((proof) => proof.hidden),
        })
      : undefined;
    if (!form || (proofs.length > 0 && !markers)) return undefined;
    // As on the login's own pages (`readSignInState`): no username proves a login stopped
    // before its missing password, nor a mailed link's address on a sign-in path.
    const named =
      username !== undefined &&
      openStop(rt, record, [origin]) === undefined &&
      !(record.route === "sent" && routeSignInPaths(recipe, record.route).includes(form.path));
    const state = v.safeParse(
      stateResultSchema,
      await send(rt, live, {
        type: "login.state",
        ...(named ? { account: { username } } : {}),
        ...(loadWithinMs === undefined ? {} : { loadWithinMs }),
      }),
    );
    if (!state.success || !state.output.ok) return undefined;
    const { signs, loaded } = state.output;
    const states = markers?.targets ?? [];
    let offset = 0;
    const says = proofs.map((proof) => {
      const shown = { path: form.path, targets: states.slice(offset) };
      offset += proof.targets.length;
      return markersSay(rt, { metadata: record, live }, proof, shown);
    });
    const effect = rt.effects.get(record.document.tabId);
    const since = effect?.attemptId === record.id ? effect.at : 0;
    const requested = rt.passkeyRequests.get(`${tabId} ${origin}`);
    return {
      decision: decideSignInState({
        s1: form.targets.includes("unique"),
        s2: signs.password,
        s3: signs.code,
        s4: signs.captcha,
        s5: requested !== undefined && requested >= since,
        f1: signs.invalid,
        f2: signs.alert,
        e1: says.includes("proved"),
        ...(says.includes("seen") ? { e1Seen: true as const } : {}),
        e2: named && signs.username === true,
        e3: false,
      }),
      loaded,
      marked: states.some(
        (found, index) => links[index] && (found === "unique" || found === "ambiguous"),
      ),
      path: form.path,
    };
  } catch {
    // The page went away.
    return undefined;
  }
}

/**
 * Asks the judge of ADR 0029 about the page, as about any page after the login's step: the
 * page counts against that step's pages, of which the login's own tab keeps one, and a login
 * sends one page of an opened tab. Returns the path judged `signed-in`, or `not-judged` when
 * the judge was not asked.
 */
async function judgePage(
  rt: Runtime,
  ctx: AdmitContext,
  recipe: LoginRecipe,
  username: string,
  login: () => LoginAttemptMetadata | undefined,
  page: () => LiveDocument | undefined,
): Promise<{ path: string } | "not-judged" | undefined> {
  const [record, live] = [login(), page()];
  const operationId = record?.operationId;
  if (!rt.generation || !record || !live || !operationId) return "not-judged";
  if (
    rt.openedJudged.has(record.id) ||
    pagesLeft(record, operationId) < 2 ||
    !observable(rt, record)
  )
    return "not-judged";
  const incognito = ctx.incognito === true;
  // Both are kept before the request, so a restarted worker does not send the page again.
  noteOpenedJudged(rt, record.id, true);
  await advance(rt, record, { type: "JUDGING", operationId }, incognito);
  const answer = await askMoveJudge(rt, record, live, recipe, username);
  if (!answer || answer.verdict === "retry") {
    // Nothing was judged, so the login gets its page back.
    noteOpenedJudged(rt, record.id, false);
    const waiting = login();
    if (waiting?.operationId === operationId)
      await advance(rt, waiting, { type: "UNJUDGED", operationId }, incognito);
    return undefined;
  }
  const { verdict, reason, path } = answer;
  return verdict === "signed-in" || (verdict === "unclear" && reason === "judged-signed-in")
    ? { path }
    : undefined;
}

/** The login as it goes on: its execution's state, or its record as a restart reads it. */
const latestOf = (rt: Runtime, record: LoginAttemptMetadata) => {
  const run = rt.attempts.get(record.document.tabId);
  const own = run?.metadata.id === record.id ? run : undefined;
  return { run: own, before: own?.metadata ?? recoverLoginAttempt(record) };
};

/** Whether the login takes a result now: not while its click is still being delivered. */
const observable = (rt: Runtime, record: LoginAttemptMetadata) =>
  transitionLoginAttempt(latestOf(rt, record).before, AUTHENTICATED).state === "authenticated";

/** Applies `event` to the opener's login, whether or not an execution of it still runs. */
async function advance(
  rt: Runtime,
  record: LoginAttemptMetadata,
  event: LoginAttemptEvent,
  incognito: boolean,
): Promise<void> {
  const { run, before } = latestOf(rt, record);
  const completes = event.type === "OBSERVED";
  if (run && current(rt, run)) {
    const reason = completes ? "opened-tab" : undefined;
    await change(rt, run, event, undefined, undefined, undefined, reason);
    return;
  }
  const after = transitionLoginAttempt(before, event);
  if (!completes) {
    if (run) run.metadata = after;
    await keep(rt, after, false);
    return;
  }
  const { origin } = record.document;
  const stored = await storeEnd(rt, { incognito, origin }, run, before, after, {
    reason: "opened-tab",
  });
  if (!stored) throw new Error("storage-failed");
}
