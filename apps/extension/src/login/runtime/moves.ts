import * as v from "valibot";
import {
  onlyChoicesSince,
  recoverLoginAttempt,
  transitionLoginAttempt,
  type LoginAttemptMetadata,
  type LoginDocument,
  isLoginRouteRecipe,
  chooserRoute,
  identifierOnly,
  type LoginRecipe,
} from "@pateat/contracts";
import { stateResultSchema } from "../wire";
import { loginUsernameFieldId } from "../vault";
import { loginMoveFits } from "@pateat/contracts/site";
import { type Execution, type LiveDocument } from "./types";
import { send, reportAttempt } from "./attempt";
import { frameKey } from "./steps";
import { pageUsernames } from "./field-read";
import { SITE_MOVE_READINGS, SIGN_IN_RECHECK_MS, SITE_MOVE_MS, SITE_WAIT_MS } from "./constants";
import { tabAttempt } from "./hold";
import { siteWaitOver, terminal, watchOver } from "./attempt-state";
import { keep } from "./session-store";
import { browser } from "wxt/browser";
import type { Runtime } from "./state";

/**
 * The recipe revision a login on another page of its tab ran, from its execution or the
 * recipe cache: for a chooser login (ADR 0028), the route of its click. `undefined` when
 * that revision is no longer at hand.
 */
export async function attemptRecipe(
  rt: Runtime,
  record: LoginAttemptMetadata,
): Promise<LoginRecipe | undefined> {
  const run = rt.attempts.get(record.document.tabId);
  if (run?.metadata.id === record.id && run.recipe.revision === record.recipeRevision)
    return run.recipe;
  const { origin: loginOrigin } = record.account;
  const click = record.chooser?.click;
  const found = click
    ? await rt.recipes.chooser?.(loginOrigin, "/", record.recipeId, record.layout, record.start)
    : await rt.recipes.recipe(loginOrigin, "/", record.recipeId, record.layout, record.start);
  const route = found && (click && !isLoginRouteRecipe(found) ? chooserRoute(found, click) : found);
  return route && isLoginRouteRecipe(route) && route.revision === record.recipeRevision
    ? route
    : undefined;
}

/**
 * Marks `live` as a page that is only a robot check in place of the site's (`soonAfter`); one
 * right after another such page of its origin goes on with that one's time.
 */
export function noteRobotCheck(live: LiveDocument): void {
  const { robotCheck: check, seenAt } = live;
  const { origin } = live.document;
  if (check && check.until === undefined) return;
  const same = check?.until === seenAt && check.origin === origin;
  live.robotCheck = { origin, since: same ? check.since : seenAt };
}

/**
 * How long since `at` the tab showed only a robot check in place of the site's page (ADR 0029
 * amendment of 2026-12-30), for a page of `origin`, the tab's own unless given: nothing on
 * another origin than the check's, as the page a person who gave up on the check opened.
 */
function robotCheckMs(
  rt: Runtime,
  tabId: number,
  at: number,
  now: number,
  origin?: string,
): number {
  const live = rt.documents.get(frameKey({ tabId, frameId: 0 }));
  const check = live?.robotCheck;
  if (!check || check.since < at || check.origin !== (origin ?? live.document.origin)) return 0;
  return Math.max(0, Math.min(check.until ?? now, now) - check.since);
}

/**
 * Whether `now` is at most `SITE_MOVE_MS` after `at`, a step of the tab's login, without the
 * time of a robot check since then (`robotCheckMs`).
 */
export function soonAfter(
  rt: Runtime,
  tabId: number,
  at: number,
  now = Date.now(),
  origin?: string,
): boolean {
  return now - at - robotCheckMs(rt, tabId, at, now, origin) <= SITE_MOVE_MS;
}

/**
 * How much longer a page's hold on the tab's login, which ends at `until`, lasts because of a
 * robot check since `at`, when that page was there: for as long as the check took, but no
 * longer than the login's wait for the site. 0 without one.
 */
export function holdLonger(rt: Runtime, tabId: number, until: number, at: number): number {
  const now = Date.now();
  const checked = robotCheckMs(rt, tabId, at, now);
  if (checked === 0) return 0;
  const login = rt.attempts.get(tabId)?.metadata ?? tabAttempt(rt, tabId);
  // A press still under way has no such wait yet.
  const since = login?.timing.pageSince ?? at;
  return Math.max(0, Math.min(until + checked, since + SITE_WAIT_MS) - now);
}

/**
 * Whether `live`, the new top page of a move to another origin (ADR 0022), once loaded
 * and read again a second later, shows no password field, code input or CAPTCHA and has
 * not asked for a passkey since `since`, the page signs of ADR 0029. With `username`, it
 * must also show the account's username in its header or navigation (E2) in both
 * readings; the username goes to the page's content script for that comparison only, as
 * for E2 after an effect step. A page not showing the username yet is read again, a second
 * apart. So is one still loading: on the login's own site it has until `SITE_MOVE_MS` after
 * `since` to load, and the readings before that count only if it did not (amendment of
 * 2027-01-01). One that is only a robot check is not the page the move led to (`robot-check`):
 * the tab's next one is. Only reads.
 */
export async function quietMove(
  _rt: Runtime,
  live: LiveDocument,
  since: number,
  username?: string,
): Promise<boolean>;

/**
 * As above, with `split` telling apart, as `unproven`, a page that showed no such sign
 * in its last two loaded readings but never the username in two.
 */
export async function quietMove(
  _rt: Runtime,
  live: LiveDocument,
  since: number,
  username: string,
  split: true,
): Promise<"signed-in" | "unproven" | false>;

export async function quietMove(
  rt: Runtime,
  live: LiveDocument,
  since: number,
  username?: string,
  split = false,
): Promise<boolean | "signed-in" | "unproven"> {
  const { tabId, origin: pageOrigin } = live.document;
  let quiet = 0;
  let calm = 0;
  const login = tabAttempt(rt, tabId);
  const sameSite = login && loginMoveFits(login.document.origin, pageOrigin, false);
  // Also a robot check, whose time does not count, holds no page for longer than that.
  const loadsUntil = Date.now() + SITE_MOVE_MS;
  const mayLoad = () => sameSite === true && Date.now() < loadsUntil && soonAfter(rt, tabId, since);
  /** When the page was asked last, while it still loads: the next reading waits for its `load`. */
  let loading: number | undefined;
  // Each reading depends on the time passed since the last, so they run one after another.
  /* eslint-disable no-await-in-loop */
  for (let readings = 0, made = 0; readings < SITE_MOVE_READINGS && quiet < 2;) {
    if (made > 0) {
      const pause = (loading ?? Date.now()) + SIGN_IN_RECHECK_MS - Date.now();
      if (pause > 0) await new Promise<void>((resolve) => setTimeout(resolve, pause));
    }
    if (rt.documents.get(frameKey(live.document)) !== live) return false;
    const asked = Date.now();
    made++;
    let response: unknown;
    try {
      response = await send(rt, live, {
        type: "login.state",
        ...(username ? { account: { username } } : {}),
        ...(loading === undefined ? {} : { loadWithinMs: SIGN_IN_RECHECK_MS }),
      });
    } catch {
      live.moveMiss = "page-gone";
      return false;
    }
    const parsed = v.safeParse(stateResultSchema, response);
    if (!parsed.success || !parsed.output.ok) {
      live.moveMiss = "unreadable";
      return false;
    }
    const { signs } = parsed.output;
    live.errorStatus = parsed.output.errorStatus;
    const requested = rt.passkeyRequests.get(`${tabId} ${pageOrigin}`);
    if (signs.robotCheck) {
      noteRobotCheck(live);
      live.moveMiss = "robot-check";
      return false;
    }
    if (signs.password || signs.code || signs.captcha) {
      live.moveMiss = "sign-in-shown";
      live.asksCode = signs.code && !signs.password && !signs.captcha;
      return false;
    }
    if ((requested ?? 0) >= since) {
      live.moveMiss = "passkey-request";
      return false;
    }
    // A page that renders its header late, as a single-page site does, is read again.
    quiet = parsed.output.loaded && (!username || signs.username === true) ? quiet + 1 : 0;
    calm = parsed.output.loaded ? calm + 1 : 0;
    if (!parsed.output.loaded && mayLoad()) {
      loading = asked;
      continue;
    }
    // For one that did not load in that time, the readings meanwhile count after all.
    readings = parsed.output.loaded || loading === undefined ? readings + 1 : made;
    loading = undefined;
  }
  /* eslint-enable no-await-in-loop */
  if (quiet >= 2) return split ? "signed-in" : true;
  if (split && calm >= 2) return "unproven";
  live.moveMiss = "not-quiet";
  return false;
}

/**
 * The time of the attempt's last credential step at most `SITE_MOVE_MS` ago, the step
 * after which a move of its tab completes it on a quiet page (ADR 0022), whatever its
 * route (owner's choice on 2026-11-08 at 02:58 UTC): its last submitting step, not one
 * that asks for a passkey, after its fill of the item's password; a TOTP code it entered,
 * also on a page of another origin of the site (`movedCodes`);
 * or a passkey Pateat answered for its page after its last effect step. Once a page of another origin asked for a passkey and holds the attempt
 * (`passkeyPages`), only a passkey answered since counts: for the attempt's page, or for
 * that page and signed with the attempt's own item.
 */
export function lastCredential(
  rt: Runtime,
  record: LoginAttemptMetadata,
  tabId: number,
): number | undefined {
  const effect = rt.effects.get(tabId);
  if (effect?.attemptId !== record.id) return undefined;
  const kept = rt.passkeyPages.get(tabId);
  const page = kept?.attemptId === record.id ? kept : undefined;
  const fill = rt.passwordFills.get(tabId);
  const moved = page && rt.passkeyAnswers.get(`${tabId} ${page.document.origin}`);
  const own =
    moved?.item?.connectionId === record.account.connectionId &&
    moved.item.itemId === record.account.itemId
      ? moved
      : undefined;
  const since = page?.requestedAt ?? effect.at;
  const code = rt.movedCodes.get(tabId);
  const typedAt = code?.attemptId === record.id ? code.typedAt : undefined;
  const steps = [
    ...(page
      ? []
      : [
          ...(fill?.attemptId === record.id && fill.at !== undefined ? [fill.at] : []),
          ...(effect.code === undefined ? [] : [effect.code]),
          ...(typedAt === undefined ? [] : [typedAt]),
        ]),
    ...[rt.passkeyAnswers.get(`${tabId} ${record.document.origin}`), own].flatMap((answer) =>
      answer && answer.at >= since ? [answer.at] : [],
    ),
  ];
  const at = steps.length > 0 ? Math.max(...steps) : undefined;
  return at !== undefined && soonAfter(rt, tabId, at) ? at : undefined;
}

/**
 * The site answered the login with its sign-in form again in a new document, so what it was
 * sent before signed nobody in (ADR 0022 amendment of 2026-12-30).
 */
export function noteFormAgain(rt: Runtime, { metadata, live }: Execution): void {
  rt.formsAgain.set(live.document.tabId, { attemptId: metadata.id, at: Date.now() });
}

/**
 * The credential step that lets a top-level attempt's tab moving to `siteOrigin` complete
 * on a quiet page (`lastCredential`, ADR 0022), if any: `siteOrigin` is an HTTPS origin of
 * any site, or an HTTP one for a login on an `http:` origin (ADR 0050), such as
 * `https://www.logicool.co.jp` after a passkey of `id.logi.com`. Once the site answered
 * that step with its sign-in form again (`noteFormAgain`), only an origin of its own
 * registrable domain is left: a page of another site, as the next address an agent opens,
 * is not the step's result.
 */
export function credentialMoveFits(
  rt: Runtime,
  record: LoginAttemptMetadata,
  tabId: number,
  siteOrigin: string,
): { at: number } | undefined {
  if (record.document.frameId !== 0 || !loginMoveFits(record.document.origin, siteOrigin, true))
    return undefined;
  const at = lastCredential(rt, record, tabId);
  if (at === undefined) return undefined;
  const again = rt.formsAgain.get(tabId);
  return again?.attemptId === record.id &&
    again.at >= at &&
    !loginMoveFits(record.document.origin, siteOrigin, false)
    ? undefined
    : { at };
}

/**
 * Whether `document`, the new top page of a top-level attempt's tab on `siteOrigin`, may
 * hold the attempt while it answers a passkey (ADR 0022). The page already holding it
 * may, within `SITE_MOVE_MS` of its request, or of an answer given there since (its
 * signs are read by `stillAsking`). Another page may while none was answered since the
 * last such page asked: an HTTPS origin of any site, whatever the login's route (owner's
 * choice on 2026-11-08 at 02:58 UTC), whose page asked for a passkey after the attempt's
 * last effect step, at most `SITE_MOVE_MS` after it, and after the request of the page
 * that held it before.
 */
export function passkeyPageFits(
  rt: Runtime,
  record: LoginAttemptMetadata,
  document: LoginDocument,
  siteOrigin: string,
): boolean {
  const { tabId } = document;
  const effect = rt.effects.get(tabId);
  const kept = rt.passkeyPages.get(tabId);
  const page = kept?.attemptId === record.id ? kept : undefined;
  const answer = page && rt.passkeyAnswers.get(`${tabId} ${page.document.origin}`);
  const answered = page !== undefined && answer !== undefined && answer.at >= page.requestedAt;
  if (page?.document.documentId === document.documentId)
    return Date.now() - (answered ? answer!.at : page.requestedAt) <= SITE_MOVE_MS;
  const requested = rt.passkeyRequests.get(`${tabId} ${siteOrigin}`);
  return (
    record.document.frameId === 0 &&
    effect?.attemptId === record.id &&
    !answered &&
    requested !== undefined &&
    requested >= effect.at &&
    soonAfter(rt, tabId, effect.at, requested, siteOrigin) &&
    (page === undefined || requested > page.requestedAt) &&
    // Any site may hold it, as OpenAI's sign-in on `auth.openai.com` for `chatgpt.com`.
    loginMoveFits(record.document.origin, siteOrigin, true)
  );
}

/**
 * The running top-level login of a tab whose page moved to `pageOrigin`, another origin,
 * when the passkey request of `documentId` just made there may hold it
 * (`passkeyPageFits`): at most `SITE_MOVE_MS` after the login's last effect step, or
 * within that of the request or answer of the page already holding it (ADR 0036
 * amendment of 2026-11-17, owner's option D). A login that ended, settled or is watched,
 * or that only fills, is no such login; nor is one whose own origin is `pageOrigin`, which
 * `recordFor` finds. `sameSite` says whether `pageOrigin` is another origin of the login's
 * site; the caller checks a page of another site against the request's RP ID (ADR 0084).
 */
export async function movedLogin(
  rt: Runtime,
  tabId: number,
  pageOrigin: string,
  documentId: string,
): Promise<
  { connectionId: string; itemId: string; origin: string; sameSite: boolean } | undefined
> {
  await rt.vars.loaded;
  const record = tabAttempt(rt, tabId);
  if (
    !record ||
    terminal(record) ||
    record.settled === true ||
    record.state === "watching" ||
    record.fillOnly ||
    record.signInFill ||
    record.ssoChild !== undefined ||
    record.account.origin === pageOrigin ||
    !passkeyPageFits(rt, record, { tabId, frameId: 0, documentId, origin: pageOrigin }, pageOrigin)
  )
    return undefined;
  return {
    connectionId: record.account.connectionId,
    itemId: record.account.itemId,
    origin: record.account.origin,
    sameSite: loginMoveFits(record.document.origin, pageOrigin, false),
  };
}

/**
 * The last effect step of a top-level login whose tab moved to `siteOrigin`, a page of any
 * site, if that page is to be read for a passkey request that would hold it
 * (`passkeyPageFits`) when nothing else decides the move: delivered at most
 * `SITE_MOVE_MS` ago, with no page holding it yet.
 */
export function requestMoveFits(
  rt: Runtime,
  record: LoginAttemptMetadata,
  tabId: number,
  siteOrigin: string,
): { at: number } | undefined {
  const step = rt.effects.get(tabId);
  return record.document.frameId === 0 &&
    step?.attemptId === record.id &&
    soonAfter(rt, tabId, step.at) &&
    rt.passkeyPages.get(tabId)?.attemptId !== record.id &&
    loginMoveFits(record.document.origin, siteOrigin, true)
    ? step
    : undefined;
}

/**
 * Whether the page holding a moved attempt while it answers a passkey, announcing again,
 * still shows no password field, code input or CAPTCHA (ADR 0022), as when the person
 * dismissed the passkey prompt and the page offers its sign-in form instead. Only reads.
 */
export async function stillAsking(rt: Runtime, live: LiveDocument): Promise<boolean> {
  try {
    const parsed = v.safeParse(stateResultSchema, await send(rt, live, { type: "login.state" }));
    if (!parsed.success || !parsed.output.ok) return false;
    const { signs } = parsed.output;
    return !signs.password && !signs.code && !signs.captcha;
  } catch {
    return false;
  }
}

/**
 * Whether Pateat answered a passkey request for the tab's login `record` that its steps
 * may not show, a credential step its end records (`answered`, #1847): on a page of the
 * login's own origin since the login's time began, as the bridge does before the stop
 * records its answer (`bridgeAnswer`), or on the page of another origin that holds it
 * (`passkeyPages`) since that page asked. Answers are kept in memory only, so a login
 * this worker did not run, as after a restart, may have had one.
 */
export function answeredOutside(
  rt: Runtime,
  tabId: number,
  record: Pick<LoginAttemptMetadata, "id" | "document" | "timing">,
): boolean {
  if (rt.attempts.get(tabId)?.metadata.id !== record.id) return true;
  const own = rt.passkeyAnswers.get(`${tabId} ${record.document.origin}`);
  if (own !== undefined && own.at >= record.timing.since) return true;
  const page = rt.passkeyPages.get(tabId);
  if (page?.attemptId !== record.id) return false;
  const answer = rt.passkeyAnswers.get(`${tabId} ${page.document.origin}`);
  return answer !== undefined && answer.at >= page.requestedAt;
}

/**
 * Ends a moved attempt still held by a page that asked for a passkey once no next page
 * can complete it any more (ADR 0022), as when that page stays open: `left-origin`, on
 * that page, without resubmitting. It lasts longer while the tab shows only a robot check in
 * place of the next page (`holdLonger`). Kept in memory only, as the hold is.
 */
export function holdForPasskey(
  rt: Runtime,
  tabId: number,
  until = Date.now() + 2 * SITE_MOVE_MS + SIGN_IN_RECHECK_MS,
): void {
  const held = rt.passkeyPages.get(tabId);
  if (!held) return;
  const longer = () => holdLonger(rt, tabId, until, held.requestedAt);
  setTimeout(
    () => {
      if (rt.passkeyPages.get(tabId) !== held) return;
      // A check of the tab's next page decides instead.
      if (rt.siteMoves.has(tabId)) {
        holdForPasskey(rt, tabId);
        return;
      }
      if (longer() > 0) {
        holdForPasskey(rt, tabId, until);
        return;
      }
      const run = rt.attempts.get(tabId);
      const latest = run?.metadata ?? tabAttempt(rt, tabId);
      const answered = latest !== undefined && answeredOutside(rt, tabId, latest);
      rt.passkeyPages.delete(tabId);
      if (latest?.id !== held.attemptId || terminal(latest)) return;
      const before = run?.metadata ?? recoverLoginAttempt(latest);
      // A hold kept past the login's wait for the site ends it when that ran out (ADR 0022).
      const now = Date.now();
      const endedAt = siteWaitOver(before, now) ?? now;
      const ended = transitionLoginAttempt(
        before,
        { type: "NAVIGATED", document: held.document, ...(answered ? { answered } : {}) },
        endedAt,
      );
      if (run) run.metadata = ended;
      reportAttempt(rt, ended, run?.recipe, undefined, { endedAt });
      void keep(rt, ended).catch(() => undefined);
    },
    Math.max(until - Date.now(), longer(), SIGN_IN_RECHECK_MS),
  );
}

/**
 * The time of the step that lets a top-level attempt's tab moving to `siteOrigin`, an
 * HTTPS origin of the attempt's registrable domain, complete on the account's username or
 * the judge (ADR 0022), on any route (owner, 2026-11-08), when no credential step lets it
 * complete (`credentialMoveFits`), as after an identifier's Next: the attempt's last effect
 * step, not one that asks for a passkey itself (`request`: a later handler step on the
 * `passkey` route counts), delivered at most `SITE_MOVE_MS` ago. Once a page of
 * the site the tab moved to asked for a passkey (`passkeyPages`), only a passkey answered
 * there decides. A login that sent nothing but its account identifier before its stop
 * (`identifierOnly`, ADR 0036) has no such step: nothing it sent could sign it in (#1847).
 */
export function stepMoveFits(
  rt: Runtime,
  record: LoginAttemptMetadata,
  tabId: number,
  siteOrigin: string,
): { at: number } | undefined {
  const effect = rt.effects.get(tabId);
  return record.document.frameId === 0 &&
    effect?.attemptId === record.id &&
    !identifierOnly(record) &&
    !credentialMoveFits(rt, record, tabId, siteOrigin) &&
    rt.passkeyPages.get(tabId)?.attemptId !== record.id &&
    !effect.request &&
    soonAfter(rt, tabId, effect.at) &&
    loginMoveFits(record.document.origin, siteOrigin, false)
    ? effect
    : undefined;
}

/**
 * For a login in a frame whose tab showed a new top-level page (ADR 0086): the time of the
 * step the move follows, when that page is to be read for the login's result, as a
 * top-level login's move is: its last credential step (`lastCredential`), after which a
 * quiet page completes it (`credential`); or, on any route, its last effect step, other
 * than one that asks for a passkey itself, at most `SITE_MOVE_MS` ago, or its watch while it lasts, as when the
 * person entered a code the site sent. A login with a stop never runs in a frame.
 */
export function frameMoveFits(
  rt: Runtime,
  record: LoginAttemptMetadata,
  tabId: number,
): { at: number; credential?: true } | undefined {
  if (record.document.frameId === 0) return undefined;
  const credential = lastCredential(rt, record, tabId);
  if (credential !== undefined) return { at: credential, credential: true };
  const now = Date.now();
  const effect = rt.effects.get(tabId);
  const own = effect?.attemptId === record.id && !effect.request ? effect : undefined;
  const at = own?.at;
  if (at !== undefined && now >= at && soonAfter(rt, tabId, at, now)) return { at };
  if (record.watch !== undefined && !watchOver(record, now))
    return { at: at ?? record.watch.since };
  return undefined;
}

/**
 * Whether frame `frameId` of the tab still shows a document, asked by its frame ID alone,
 * which any document of it answers from its start (`login.frame.present`, ADR 0086): a
 * frame that moved to its next document is still there. Only Chrome's own answer that no
 * document of the frame listens means it is gone; a document that went away before it
 * answered, as one swapped for the frame's next, leaves the frame there. A frame that
 * does not answer within a second counts as still there, as for a new page (ADR 0017).
 */
export async function framePresent(tabId: number, frameId: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      browser.tabs
        .sendMessage(tabId, { version: 1, type: "login.frame.present" }, { frameId })
        .then(
          (answer) => answer === true,
          (error: unknown) => !String(error).includes("Receiving end does not exist"),
        ),
      new Promise<boolean>((resolve) => {
        timer = setTimeout(resolve, 1000, true);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The tab's page changed its URL: when a login in one of its frames may end
 * on the page there (`frameMoveFits`) and that frame no longer shows a document, as when a
 * single-page site's route replaced the sign-in frame after the sign-in (ADR 0086), the
 * tab's top document is asked to announce again, so its page is read for that login's
 * result as a new page around the frame is (`framePresent`).
 */
export async function frameLeftInPlace(rt: Runtime, tab: { id?: number | undefined }) {
  const tabId = tab.id;
  if (tabId === undefined) return;
  await rt.vars.sessionLoaded;
  const record = tabAttempt(rt, tabId);
  if (!record || terminal(record) || !frameMoveFits(rt, record, tabId)) return;
  const { frameId } = record.document;
  const key = frameKey({ tabId, frameId });
  const frame = rt.documents.get(key);
  const answers = await framePresent(tabId, frameId);
  const latest = tabAttempt(rt, tabId);
  const top = rt.documents.get(frameKey({ tabId, frameId: 0 }));
  if (answers || !top || latest?.id !== record.id || terminal(latest)) return;
  // A document of the frame that announced during the question is kept.
  if (frame && rt.documents.get(key) === frame) {
    rt.documents.delete(key);
    rt.ssoChoices?.documentChanged(frame.document, "document-gone");
  }
  rt.leftFrames.set(tabId, record.id);
  await browser.tabs
    .sendMessage(
      tabId,
      { version: 1, type: "login.reconnect" },
      { frameId: 0, documentId: top.document.documentId },
    )
    .catch(() => undefined);
}

/**
 * The username of a login's own account, for the E2 comparison on `live`, the page its tab
 * moved to (ADR 0022), read with the settings the login was authorized with. `undefined`
 * when the settings changed since, or the item has no username or it cannot be read.
 */
export async function moveUsername(
  rt: Runtime,
  record: LoginAttemptMetadata,
  live: LiveDocument,
): Promise<string | undefined> {
  const snapshot = await rt.settings.handle({ version: 1, type: "settings.get" });
  if (!snapshot.ok || !onlyChoicesSince(snapshot.snapshot, record.policyRevision)) return undefined;
  const { connectionId, itemId } = record.account;
  const connection = snapshot.catalog.connections.find((entry) => entry.id === connectionId);
  const fieldId = connection && loginUsernameFieldId(connection, itemId);
  if (!connection || !fieldId) return undefined;
  try {
    if (rt.usernames) {
      const [username] = await Array.fromAsync(pageUsernames(rt, live, [{ connection, itemId }]));
      return username || undefined;
    }
    return (await rt.fields({ account: record.account, connection, fieldId })) || undefined;
  } catch {
    return undefined;
  }
}
