import * as v from "valibot";
import { browser } from "wxt/browser";
import {
  attemptUsesCode,
  chooserRoute,
  extendsRecipe,
  handlerSteps,
  isLoginRouteRecipe,
  LOGIN_OPERATION_MS,
  movedCodeAt,
  onlyChoicesSince,
  projectionOn,
  sameLoginDocument,
  sameLoginTarget,
  TOTP_HANDLER_SLOT,
  totpCodeRefusal,
  type LoginAttemptMetadata,
  type LoginDocument,
  type LoginObservation,
  type LoginOperation,
  type LoginRecipe,
  type LoginStep,
  type MovedCode,
} from "@pateat/contracts";
import { newId } from "@pateat/contracts/ids";
import { loginMoveFits } from "@pateat/contracts/site";
import { senderDocumentOrigin } from "../../messaging/sender";
import { observedPath } from "../../observation/path";
import { MOVED_CODE_ATTEMPT_PREFIX } from "../sign-in-fill-page";
import {
  awaitResultSchema,
  codeGoneResultSchema,
  executionResultSchema,
  LOGIN_STEP_WAIT_MS,
  observationSchema,
} from "../wire";
import { report, send } from "./attempt";
import { terminal } from "./attempt-state";
import { codeStartOf, holdCodeStarts, undoCodeStart } from "./code-start";
import { eligibleItem } from "./confirm-code-account";
import { SIGN_IN_RECHECK_MS, SITE_MOVE_MS } from "./constants";
import { pageScope } from "./field-read";
import { tabAttempt } from "./hold";
import { announceAgain, announceMovedFrames, endMove } from "./move-end";
import { askMoveJudge, describeMove } from "./move-judge";
import { attemptRecipe, holdLonger, moveUsername, quietMove, soonAfter } from "./moves";
import { signInPermission } from "./page-permission";
import { pauseOf } from "./pause";
import type { LoginReport } from "./report";
import { keep } from "./session-store";
import { accountDestinationRefusal } from "./step-destination";
import { codeFieldOf, frameKey } from "./steps";
import type { Runtime } from "./state";
import type { LiveDocument, Sender } from "./types";

// The authenticator app's code on another origin of the login's site (ADR 0022 amendment of
// 2026-12-25). The tab moved there right after the password, so the login's own steps, which
// belong to its origin, stay as they are; the page holds the login until its code went in once
// and the site answered it.

/** A page of another origin that holds a login for its code, in `rt.movedCodes`. */
export interface MovedCodePage {
  readonly attemptId: string;
  /** The page's document, as the login's end records it. */
  readonly document: LoginDocument;
  /** The document's latest announcement (`holding`). */
  live: LiveDocument;
  /**
   * When the hold ends at the latest: no code is typed over 60 seconds after the password was
   * sent, or over 30 seconds after the page came later than that because of a robot check, and
   * the site has 30 seconds to answer it. A robot check in place of the page after this one
   * keeps the hold longer (`holdLonger`; ADR 0029 amendment of 2026-12-30).
   */
  until: number;
  /** When the page was last allowed to type or send the code, which it is once a login. */
  typedAt?: number;
  /** The site's hold on starts at a code page from before the code's own (`noteCodeTyped`). */
  startsBefore?: ReturnType<typeof codeStartOf>;
  /** Whether the hold's work (`runHold`) is under way. */
  running?: true;
  /** The code page found for this document, asked of the judge once. */
  found?: Promise<FoundCode>;
  /** The step the page runs now; `allowed` once it asked and may go on. */
  operation?: { step: LoginOperation; allowed?: true };
}

type FoundCode = { code: MovedCode; source: "kept" | "learned" } | { reason: string };
type MovedCodeReport = Extract<LoginReport, { type: "moved-code" }>;

const pageHold = (rt: Runtime, tabId: number, attemptId: string) => {
  const page = rt.movedCodes.get(tabId);
  return page?.attemptId === attemptId ? page : undefined;
};

/** The tab's latest state of the login `page` holds, while it still runs. */
function heldLogin(rt: Runtime, page: MovedCodePage): LoginAttemptMetadata | undefined {
  const { tabId } = page.document;
  const latest = rt.attempts.get(tabId)?.metadata ?? tabAttempt(rt, tabId);
  return latest?.id === page.attemptId && !terminal(latest) ? latest : undefined;
}

/**
 * Whether the tab shows the page's document, as far as the worker knows. The document
 * announcing again changes nothing: `page` goes on with its latest announcement.
 */
function shows(rt: Runtime, page: MovedCodePage): boolean {
  const live = rt.documents.get(frameKey(page.document));
  if (live?.document.documentId !== page.document.documentId) return false;
  page.live = live;
  return true;
}

/** Whether `page` still holds its login, in the document the tab shows. */
const holding = (rt: Runtime, page: MovedCodePage) =>
  rt.movedCodes.get(page.document.tabId) === page &&
  shows(rt, page) &&
  heldLogin(rt, page) !== undefined;

/**
 * Whether `live`, the new top page of a login's tab, which shows a code input and no password
 * input or CAPTCHA (`asksCode`), may hold the login for its authenticator app's code: an HTTPS
 * page of another origin of the same registrable site, at most `SITE_MOVE_MS` after the login
 * sent the item's password (a later submitting step does not count, nor does the time of a
 * robot check on that origin, `soonAfter`), for a login that does not only fill and typed no
 * code.
 */
export function movedCodeFits(
  rt: Runtime,
  record: LoginAttemptMetadata,
  live: LiveDocument,
): boolean {
  const { tabId, frameId, origin } = live.document;
  const fill = rt.passwordFills.get(tabId);
  const effect = rt.effects.get(tabId);
  return (
    live.asksCode === true &&
    record.codeTyped === undefined &&
    pageHold(rt, tabId, record.id)?.typedAt === undefined &&
    frameId === 0 &&
    live.topUrl === undefined &&
    record.document.frameId === 0 &&
    !record.fillOnly &&
    !record.signInFill &&
    record.ssoChild === undefined &&
    record.settled !== true &&
    record.state !== "watching" &&
    origin !== record.account.origin &&
    origin.startsWith("https://") &&
    loginMoveFits(record.account.origin, origin, false) &&
    rt.passkeyPages.get(tabId)?.attemptId !== record.id &&
    fill?.attemptId === record.id &&
    fill.submitted &&
    fill.sentAt !== undefined &&
    soonAfter(rt, tabId, fill.sentAt) &&
    effect?.attemptId === record.id &&
    effect.code === undefined
  );
}

const reportCode = (
  rt: Runtime,
  page: MovedCodePage,
  record: LoginAttemptMetadata,
  outcome: MovedCodeReport["outcome"],
  reason?: string,
) =>
  report(rt, page.live.document, {
    type: "moved-code",
    tabId: page.document.tabId,
    origin: page.document.origin,
    recipeId: record.recipeId,
    recipeRevision: record.recipeRevision,
    outcome,
    ...(reason === undefined ? {} : { reason }),
  });

/**
 * Has `live` hold the login while its code is typed once and the site answers it. The hold is
 * kept in memory only.
 */
export function holdForCode(rt: Runtime, record: LoginAttemptMetadata, live: LiveDocument): void {
  const { tabId, documentId, origin } = live.document;
  const page: MovedCodePage = {
    attemptId: record.id,
    document: { tabId, frameId: 0, documentId, origin },
    live,
    until: Math.max(
      (rt.passwordFills.get(tabId)?.sentAt ?? Date.now()) + 2 * SITE_MOVE_MS,
      // The page may have come later than that after a robot check (`soonAfter`).
      Date.now() + SITE_MOVE_MS,
    ),
  };
  rt.movedCodes.set(tabId, page);
  reportCode(rt, page, record, "held");
  boundHold(rt, page);
  startHold(rt, page, record);
}

/**
 * Whether `live` is the document that holds the login for its code, announced again: the hold
 * goes on where it is, and looks at the page again when it had stopped to wait for the next.
 */
export function heldForCode(
  rt: Runtime,
  record: LoginAttemptMetadata,
  live: LiveDocument,
): boolean {
  const page = pageHold(rt, live.document.tabId, record.id);
  if (page?.document.documentId !== live.document.documentId) return false;
  page.live = live;
  if (!page.running) startHold(rt, page, record);
  return true;
}

function startHold(rt: Runtime, page: MovedCodePage, record: LoginAttemptMetadata): void {
  page.running = true;
  void runHold(rt, page, record)
    .catch(() => finish(rt, page, { reason: "threw" }))
    .finally(() => delete page.running);
}

/**
 * Ends the hold once its time is over, unless a check of the tab's next page decides it or a
 * robot check stands in for that page (`holdLonger`).
 */
function boundHold(rt: Runtime, page: MovedCodePage): void {
  const { tabId } = page.document;
  const longer = () => holdLonger(rt, tabId, page.until, page.live.seenAt);
  setTimeout(
    () => {
      if (rt.movedCodes.get(tabId) !== page) return;
      if (Date.now() < page.until || longer() > 0 || rt.siteMoves.has(tabId)) boundHold(rt, page);
      else void finish(rt, page, { reason: "timeout" });
    },
    Math.max(page.until - Date.now(), longer(), SIGN_IN_RECHECK_MS),
  );
}

async function runHold(rt: Runtime, page: MovedCodePage, record: LoginAttemptMetadata) {
  if (page.typedAt === undefined) {
    const refused = await sendCode(rt, page, record);
    // The tab's next page, which announced itself meanwhile, decides the login instead.
    if (refused !== undefined && !shows(rt, page)) return undefined;
    if (refused !== undefined) return finish(rt, page, { reason: refused });
  }
  if (await signedInHere(rt, page, record)) await finish(rt, page, { signedIn: true });
  else if (holding(rt, page) && Date.now() >= page.until && !rt.siteMoves.has(page.document.tabId))
    await finish(rt, page, { reason: "timeout" });
  return undefined;
}

/**
 * Ends the held login on its page: signed in, or `left-origin` without sending anything again.
 * A page without the code typed is then admitted as any page is; one that took the code and
 * still asks is the person's.
 */
async function finish(
  rt: Runtime,
  page: MovedCodePage,
  result: { signedIn: true } | { reason: string },
): Promise<void> {
  const { tabId } = page.document;
  if (rt.movedCodes.get(tabId) !== page) return;
  const signedIn = "signedIn" in result;
  const latest = heldLogin(rt, page);
  if (latest) {
    reportCode(
      rt,
      page,
      latest,
      signedIn ? "signed-in" : page.typedAt === undefined ? "refused" : "unanswered",
      signedIn ? undefined : result.reason,
    );
    await endMove(
      rt,
      { tabId, incognito: page.live.incognito === true },
      rt.attempts.get(tabId),
      latest,
      page.document,
      signedIn,
    );
  }
  if (rt.movedCodes.get(tabId) === page) rt.movedCodes.delete(tabId);
  announceMovedFrames(rt, tabId, page.attemptId);
  if (signedIn || page.typedAt === undefined) announceAgain(tabId, page.document);
}

type Checked = {
  live: LiveDocument;
  revision: number;
  recipe: LoginRecipe;
  item: NonNullable<Awaited<ReturnType<typeof eligibleItem>>>;
  codeField: string;
};

/**
 * Reads everything the code needs anew: the tab still shows the document, on `path` when one
 * is known, on a site Pateat may act on, neither paused nor excluded, where it signs in by
 * itself; the settings allow the login's own item, whose URIs match the page's whole URL; and
 * the item has a code field, while the login typed no code and chose no other one.
 */
async function check(
  rt: Runtime,
  page: MovedCodePage,
  path?: string,
): Promise<Checked | { reason: string }> {
  const { tabId, origin } = page.document;
  const tab = await browser.tabs.get(tabId).catch(() => undefined);
  const url = tab?.url === undefined ? null : URL.parse(tab.url);
  const shown = url && observedPath(url.pathname);
  if (!url || !shown || url.origin !== origin || (path !== undefined && shown !== path))
    return { reason: "page-changed" };
  const live: LiveDocument = { ...page.live, url: url.href, path: shown };
  if (url.href !== page.live.url) delete live.uriMatch;
  if ((await rt.sites?.admission(url).catch(() => undefined)) !== "admitted")
    return { reason: "no-site-access" };
  if (await pauseOf(rt, live)) return { reason: "paused" };
  const snapshot = await rt.settings
    .handle({ version: 1, type: "settings.get" })
    .catch(() => undefined);
  const record = heldLogin(rt, page);
  if (!record) return { reason: "login-ended" };
  if (!snapshot?.ok || !onlyChoicesSince(snapshot.snapshot, record.policyRevision))
    return { reason: "settings-changed" };
  const { settings, revision } = snapshot.snapshot;
  if (signInPermission(settings, live).permission !== "auto") return { reason: "not-automatic" };
  const { connectionId, itemId } = record.account;
  const item = await eligibleItem(rt, { live, snapshot }, { origin, connectionId, itemId });
  if (!item) return { reason: "item-mismatch" };
  const recipe = await attemptRecipe(rt, record);
  if (!recipe) return { reason: "recipe-unavailable" };
  // The mark of a code typed on this page (`noteCodeTyped`) does not keep it from being sent.
  const { codeTyped, ...before } = record;
  if (
    (codeTyped && page.typedAt === undefined) ||
    attemptUsesCode(recipe, before) ||
    choseCode(recipe, record)
  )
    return { reason: "code-used" };
  const codeField = codeFieldOf(item.connection, itemId, settings.bindings, recipe);
  if (
    codeField === undefined ||
    !item.fieldIds.includes(codeField) ||
    item.item.fields.some((field) => field.id === codeField && field.empty === true)
  )
    return { reason: "no-totp" };
  if (!holding(rt, page)) return { reason: "page-changed" };
  return { live, revision, recipe, item, codeField };
}

/** Whether the login chose or typed a code sent to the person, which the page then asks for. */
const choseCode = (recipe: LoginRecipe, record: LoginAttemptMetadata) =>
  record.handlers.some(({ index }) =>
    ["sent-code", "code-destination", "email-code", "link"].includes(
      recipe.handlers?.[index]?.kind ?? "",
    ),
  );

/**
 * Whether the page shows the input of `kept` and has its button, which it may still hide, or
 * no button in the input's form for one kept without. One that cannot be asked counts as if it
 * did: it is then not judged for nothing.
 */
async function showsCode(
  rt: Runtime,
  page: MovedCodePage,
  recipe: LoginRecipe,
  kept: MovedCode,
): Promise<boolean> {
  const answer = await send(rt, page.live, {
    type: "login.observe",
    path: kept.path,
    targets: [kept.field, ...(kept.target ? [kept.target] : [])],
    require: ["shown", ...(kept.target ? ["shown"] : [])],
  }).catch(() => undefined);
  const observed = v.safeParse(observationSchema, answer);
  if (!observed.success) return true;
  const [field, target] = observed.output.targets;
  if (field !== "unique" || target === "missing" || target === "ambiguous") return false;
  if (kept.target) return true;
  // Kept for a page that sent the code by itself. The service keeps none so for a form that
  // shows a button (`totpCodeRefusal`), so a page that shows one by now is judged again.
  const { observation } = await describeMove(rt, page.live, recipe);
  return !observation || !needsButton(observation, kept);
}

const needsButton = (observation: LoginObservation, { field }: MovedCode) => {
  const input = observation.candidates.find(({ target }) => sameLoginTarget(target, field));
  return input !== undefined && totpCodeRefusal(observation, input, undefined) === "submit-unnamed";
};

/**
 * The page's code input and button: those its recipe holds for the origin and path, while the
 * page has them, else those the judge names on it, which the service keeps for the next login.
 */
async function findCode(
  rt: Runtime,
  page: MovedCodePage,
  record: LoginAttemptMetadata,
  { live, recipe }: Checked,
  username: string,
): Promise<FoundCode> {
  const { origin } = page.document;
  const kept = movedCodeAt(recipe, origin, live.path);
  if (kept && (await showsCode(rt, page, recipe, kept))) return { code: kept, source: "kept" };
  const answer = await askMoveJudge(rt, record, page.live, recipe, username);
  if (!answer) return { reason: "not-judged" };
  if (answer.path !== live.path) return { reason: "page-changed" };
  // The service answers on the recipe's own start path, and the login runs the recipe on the
  // one it started on (ADR 0060 amendment of 2026-11-18).
  const added =
    answer.added && record.start !== undefined
      ? projectionOn(answer.added, record.start)
      : answer.added;
  const click = record.chooser?.click;
  const route = added && (click && !isLoginRouteRecipe(added) ? chooserRoute(added, click) : added);
  const code =
    route && isLoginRouteRecipe(route) && extendsRecipe(recipe, route)
      ? movedCodeAt(route, origin, live.path)
      : undefined;
  return code ? { code, source: "learned" } : { reason: "not-learned" };
}

/**
 * Types the item's code into the page and sends it, once. Answers why nothing was sent;
 * `undefined` once it was, or once the page went away with the code, also to another path of
 * its own: the page it leads to then decides.
 */
async function sendCode(
  rt: Runtime,
  page: MovedCodePage,
  record: LoginAttemptMetadata,
): Promise<string | undefined> {
  const first = await check(rt, page);
  if ("reason" in first) return first.reason;
  const username = await moveUsername(rt, record, first.live);
  if (!username) return "no-username";
  page.found ??= findCode(rt, page, record, first, username);
  const found = await page.found;
  if ("reason" in found) return found.reason;
  const { code, source } = found;
  const steps = handlerSteps({
    kind: "totp",
    path: code.path,
    field: code.field,
    ...(code.target ? { target: code.target } : {}),
  });
  const [fill, press] = steps;
  // The judge's answer took a while, and the code is read only for a page that still fits.
  const ready = await check(rt, page, code.path);
  if ("reason" in ready) return ready.reason;
  const value = await rt
    .fields(
      {
        account: { ...record.account, origin: page.document.origin },
        connection: ready.item.connection,
        fieldId: ready.codeField,
        code: true,
      },
      pageScope(rt, record.id, () => (holding(rt, page) ? ready.live : undefined)),
    )
    .catch(() => undefined);
  if (!value) return "code-unread";
  if (!holding(rt, page)) return "page-changed";
  const typed = await runStep(rt, page, ready.revision, fill!, username, {
    values: [{ slot: TOTP_HANDLER_SLOT, value, secret: "otp" as const }],
    code: code.target ? { submit: code.target } : {},
  });
  const left = async () => page.typedAt !== undefined && (await wentAway(rt, page, code.path));
  // `submitted`: the page sent the code itself once it was in, so its button is left alone.
  const sent =
    typed === "left" || typed === "submitted" || (typed === undefined ? !press : await left());
  if (!sent && typed !== undefined) return typed;
  reportCode(rt, page, record, "typed", source);
  const byPage = () => {
    reportCode(rt, page, record, "sent", "page");
    return undefined;
  };
  if (sent) return byPage();
  // The page enables its button once the code is in.
  const enabled = await send(rt, page.live, {
    type: "login.await",
    readiness: { path: code.path, require: "clickable", targets: [code.target!] },
    timeoutMs: LOGIN_STEP_WAIT_MS,
  }).then(
    (answer) => v.safeParse(awaitResultSchema, answer),
    () => undefined,
  );
  // No answer: the document went away while it was asked.
  if (!enabled) return byPage();
  if (!enabled.success || !enabled.output.ok) return (await left()) ? byPage() : "button-disabled";
  const pressed = await runStep(rt, page, ready.revision, press!, username, {
    values: [],
    codeSubmit: true,
  });
  // `page-changed`: it went away before it asked to press.
  if (pressed === "page-changed") return byPage();
  if (pressed !== undefined && pressed !== "left") return (await left()) ? byPage() : pressed;
  reportCode(rt, page, record, "sent", "pressed");
  return undefined;
}

/** Whether the tab shows another document or another path by now than the page the code is for. */
async function wentAway(rt: Runtime, page: MovedCodePage, path: string): Promise<boolean> {
  const tab = await browser.tabs.get(page.document.tabId).catch(() => undefined);
  const url = tab?.url === undefined ? null : URL.parse(tab.url);
  return (
    !shows(rt, page) || url?.origin !== page.document.origin || observedPath(url.pathname) !== path
  );
}

/**
 * Records on the login that its code is about to be typed, before the page may: after a worker
 * restart, which forgets the hold, no other page of the login types a second one, a `totp`
 * handler's on its own origin among them (`attemptUsesCode`). It also holds the site: a page
 * that refused the code ends this login, and no other one starts by itself at a code page for a
 * while (`holdCodeStarts`), as at the same page by its own origin's recipe. Answers whether the
 * login's record was stored.
 */
async function noteCodeTyped(rt: Runtime, page: MovedCodePage): Promise<boolean> {
  const record = heldLogin(rt, page);
  if (!record) return false;
  const marked = { ...record, codeTyped: true as const };
  const run = rt.attempts.get(page.document.tabId);
  if (run?.metadata.id === record.id) run.metadata = marked;
  const stored = await keep(rt, marked).then(
    () => true,
    () => false,
  );
  if (!stored) return false;
  const incognito = page.live.incognito === true;
  page.startsBefore = codeStartOf(rt, marked.account.origin, incognito);
  await holdCodeStarts(rt, marked, incognito, true);
  return true;
}

/**
 * Has the page run one step of the code, which it asks for again before it acts
 * (`authorizeMovedCode`). The page reads its own words, its inputs and the account it shows in
 * the task that types or presses (`codeStart`). Answers why it did not; `left` for a page that
 * went away once it was allowed to.
 */
async function runStep(
  rt: Runtime,
  page: MovedCodePage,
  policyRevision: number,
  step: LoginStep,
  username: string,
  extra: Record<string, unknown> & { values: { slot: string; value: string; secret: "otp" }[] },
): Promise<string | undefined> {
  const running: NonNullable<MovedCodePage["operation"]> = {
    step: {
      version: 1,
      attemptId: `${MOVED_CODE_ATTEMPT_PREFIX}${page.attemptId}`,
      operationId: newId(),
      document: page.document,
      policyRevision,
      stepIndex: 0,
      step,
      // The hold's own bound too, so the page itself types no code after it.
      expiresAt: Math.min(Date.now() + LOGIN_OPERATION_MS, page.until),
    },
  };
  const account = { username };
  page.operation = running;
  try {
    const answer = await send(rt, page.live, {
      type: "login.execute",
      operation: running.step,
      account,
      codeStart: "moved-totp",
      ...extra,
    }).then(
      (result) => v.safeParse(executionResultSchema, result),
      () => undefined,
    );
    if (!answer) return running.allowed ? "left" : "page-changed";
    if (
      !answer.success ||
      answer.output.operationId !== running.step.operationId ||
      answer.output.documentId !== page.document.documentId
    )
      return "no-answer";
    const { ok, reason, detail, mutation } = answer.output;
    // A page that took nothing of the code leaves the login as if none was typed.
    if (!ok && mutation === "none" && step.kind === "fill" && page.typedAt !== undefined) {
      delete page.typedAt;
      undoCodeStart(rt, page.attemptId, page.startsBefore);
    }
    return ok ? undefined : reason === "submitted" ? reason : (detail ?? reason ?? "no-answer");
  } finally {
    for (const value of extra.values) value.value = "";
    account.username = "";
    if (page.operation === running) delete page.operation;
  }
}

/**
 * Whether the document may type or send the code now, or send its form to `destination`, with
 * everything read anew (`check`); undefined for an operation that is no such code's.
 */
export async function authorizeMovedCode(
  rt: Runtime,
  request: { token: string; attemptId: string; operationId: string },
  sender: Sender,
  destination?: URL,
): Promise<boolean | undefined> {
  if (!request.attemptId.startsWith(MOVED_CODE_ATTEMPT_PREFIX)) return undefined;
  const tabId = sender.tab?.id;
  const page = tabId === undefined ? undefined : rt.movedCodes.get(tabId);
  const running = page?.operation;
  const origin = senderDocumentOrigin(sender);
  if (
    !page ||
    !running ||
    tabId === undefined ||
    sender.id !== browser.runtime.id ||
    origin === undefined ||
    sender.frameId === undefined ||
    !sender.documentId ||
    page.live.token !== request.token ||
    running.step.attemptId !== request.attemptId ||
    running.step.operationId !== request.operationId ||
    !sameLoginDocument(page.document, {
      tabId,
      frameId: sender.frameId,
      documentId: sender.documentId,
      origin,
    })
  )
    return false;
  const checked = await check(rt, page, running.step.step.path);
  if ("reason" in checked) return false;
  if (
    destination &&
    (await accountDestinationRefusal(
      rt,
      {
        origin: page.document.origin,
        account: heldLogin(rt, page)?.account ?? { connectionId: "", itemId: "" },
        policyRevision: running.step.policyRevision,
      },
      destination,
    ))
  )
    return false;
  const may = () =>
    page.operation === running && holding(rt, page) && Date.now() < running.step.expiresAt;
  if (!may()) return false;
  if (!destination) {
    if (page.typedAt === undefined) {
      if (!(await noteCodeTyped(rt, page))) return false;
      if (!may()) {
        // The page was told no, so nothing was typed.
        undoCodeStart(rt, page.attemptId, page.startsBefore);
        return false;
      }
    }
    // From here on the code counts as sent: the page may submit it by itself and leave.
    running.allowed = true;
    page.typedAt = Date.now();
    page.until = page.typedAt + SITE_MOVE_MS;
  }
  return true;
}

/**
 * Whether the page that took the code turned, in place, into a quiet one (`quietMove`), read at
 * each change it signals: on another path, or on the code's own once it also shows the
 * account's username, as a form the page only hides while it checks the code says nothing. A
 * page that goes away leaves the result to the tab's next page, and one that keeps asking for a
 * code to the hold's end; its code is never typed again.
 */
async function signedInHere(
  rt: Runtime,
  page: MovedCodePage,
  record: LoginAttemptMetadata,
): Promise<boolean> {
  const found = await page.found;
  if (!found || "reason" in found) return false;
  const { path, field } = found.code;
  // Each reading waits for the page to change from the last one.
  /* eslint-disable no-await-in-loop */
  while (page.typedAt !== undefined && holding(rt, page) && Date.now() < page.until) {
    const { live } = page;
    const answer = await send(rt, live, {
      type: "login.code.gone",
      path,
      field,
      timeoutMs: Math.max(1, Math.min(LOGIN_STEP_WAIT_MS, page.until - Date.now())),
    }).catch(() => undefined);
    const gone = v.safeParse(codeGoneResultSchema, answer);
    if (!gone.success || !holding(rt, page)) return false;
    if (!gone.output.ok) continue;
    const username = gone.output.moved ? undefined : await moveUsername(rt, record, live);
    if (!gone.output.moved && !username) return false;
    if (await quietMove(rt, live, page.typedAt, username)) return holding(rt, page);
    // The document announced itself again meanwhile: it is read anew.
    if (holding(rt, page) && page.live !== live) continue;
    if (live.moveMiss !== "sign-in-shown" && live.moveMiss !== "not-quiet") return false;
  }
  /* eslint-enable no-await-in-loop */
  return false;
}
