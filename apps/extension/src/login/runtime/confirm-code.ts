import * as v from "valibot";
import { sameLoginDocument, type LoginDocument, type LoginTarget } from "@pateat/contracts";
import { newId } from "@pateat/contracts/ids";
import { registrableSite } from "@pateat/contracts/site";
import { senderDocumentOrigin } from "../../messaging/sender";
import { observedPath } from "../../observation/path";
import { CODE_WAIT_CLOCK_SLACK_MS, type CodeWaitResult } from "../../service/code-waits";
import type { CodeFillResponse } from "../code-wait-wire";
import { CONFIRM_CODE_ATTEMPT_PREFIX } from "../sign-in-fill-page";
import {
  codeFieldSchema,
  codePressSchema,
  SENT_CODE_WATCH_MAX_MS,
  type CodeFieldMessage,
} from "../wire";
import { send } from "./attempt";
import { birthDatesChanged } from "./birth-date-signal";
import {
  confirmCodeAccount,
  confirmCodeCurrent,
  confirmCodeMayRun,
  confirmCodePage,
  confirmCodePressedPage,
  confirmCodeTabFree,
  confirmCodeTop,
  mayHaveCodeAccount,
  type ConfirmCodeAccount,
  type ConfirmCodePage,
} from "./confirm-code-account";
import { choiceCodeLeft, choiceCodeMoved, endChoiceCode, recheckChoiceCodes } from "./choice-code";
import { codeStartOn, learnCodeStart, startsLogin } from "./code-learn";
import { checkConfirmCode, fillConfirmCode } from "./confirm-code-fill";
import {
  confirmCodeIn,
  confirmCodes,
  endConfirmCode,
  endConfirmCodes,
  isConfirmCode,
  pageKey,
  reportConfirmCode,
  stayUp,
  type AnnouncedPage,
  type ConfirmCodeReason,
  type ConfirmCodeWait,
  type ConfirmSentCode,
} from "./confirm-code-wait";
import { confirmRecipesOn } from "./generation-scope";
import { holdSentCode } from "./link-offer";
import { identify } from "./messages";
import { forgetResult } from "./sent-code";
import {
  loginCodeWaits,
  MAX_FIRST_CODE_WAITS,
  pageOfWait,
  registerWait,
} from "./sent-code-register";
import { noticeSentCode, showSentCode, unusedNotice } from "./sent-code-shown";
import { frameKey } from "./steps";
import type { Runtime } from "./state";
import { documentSettings } from "./plan-2";
import type { LiveDocument, Sender } from "./types";

// A code sent to the person that a page asks for after the login (ADR 0035 amendment of
// 2026-12-25; owner, 2026-12-25 12:08 UTC: "Fill only, automatically"): when Pateat waits for
// it, on which page, and when the wait ends. Pateat types the code and never sends it, and on
// a page that may move money it types only once the person presses **Fill the code**.

type Field = NonNullable<CodeFieldMessage["field"]>;
type Code = Exclude<CodeWaitResult, { status: unknown }>;

/** The live record of `document`, while the tab shows it and `token` is its content script's. */
function liveOf(rt: Runtime, document: LoginDocument, token: string): LiveDocument | undefined {
  const live = rt.documents.get(frameKey(document));
  return live?.token === token && sameLoginDocument(live.document, document) ? live : undefined;
}

/** Works on a tab's messages one after another, so a press is known before its page's field. */
function inTurn(rt: Runtime, tabId: number, work: () => Promise<void>): Promise<void> {
  const { queues } = rt.confirmCodes;
  const run = (queues.get(tabId) ?? Promise.resolve()).then(work).catch(() => undefined);
  queues.set(tabId, run);
  void run.then(() => {
    if (queues.get(tabId) === run) queues.delete(tabId);
    return undefined;
  });
  return run;
}

/** Targets of a verification page's recipes that its document is told at most (`readySchema`). */
const MAX_SENDS = 20;

/**
 * What a page may lead to a code page by: it did before (`leads`), or a verification recipe
 * (ADR 0035) is known on its path, after which a site may send a code as its next check
 * (`sends`: the fields its recipes fill there and the buttons they press).
 */
async function leading(
  rt: Runtime,
  page: { origin: string; path: string },
): Promise<{ leads?: true; sends?: LoginTarget[] }> {
  const recipes = await confirmRecipesOn(rt, page.origin, page.path);
  const targets = recipes
    .flatMap(({ steps }) => steps.filter((step) => step.path === page.path))
    .flatMap((step) =>
      step.kind === "fill"
        ? step.fields.map((field) => field.target)
        : step.kind === "click"
          ? [step.target]
          : [],
    );
  const sends = [...new Map(targets.map((target) => [JSON.stringify(target), target])).values()];
  return {
    ...((await rt.codePages.leadsToCode(page)) ? { leads: true } : {}),
    ...(sends.length ? { sends: sends.slice(0, MAX_SENDS) } : {}),
  };
}

/**
 * What the answer to a document's announcement adds (`codes`): the document watches for a
 * code's field, and reports the person's first press that may lead to one ({@link leading}).
 * Nothing for a page whose code Pateat would not type.
 */
export async function confirmCodesHere(
  rt: Runtime,
  sender: Sender,
  token: string,
): Promise<{ codes?: Awaited<ReturnType<typeof leading>> }> {
  if (!rt.codeWaits || sender.frameId !== 0 || sender.tab?.id === undefined) return {};
  const live = rt.documents.get(frameKey({ tabId: sender.tab.id, frameId: 0 }));
  if (live?.token !== token || live.document.documentId !== sender.documentId) return {};
  const page = await confirmCodePage(rt, live, () => documentSettings(rt, live));
  if (!page || !(await mayHaveCodeAccount(rt, page))) return {};
  return { codes: await leading(rt, { origin: live.document.origin, path: page.live.path }) };
}

/** Documents of a tab remembered as announced: the one it shows and the one it left. */
const ANNOUNCED_DOCUMENTS = 2;

/** The record of a top document's report, as the browser names the document. */
function announcedPage(sender: Sender, token: string): AnnouncedPage | undefined {
  const { tab, documentId, frameId, url } = sender;
  const origin = senderDocumentOrigin(sender);
  if (tab?.id === undefined || frameId !== 0 || !documentId || !url || !origin) return undefined;
  return {
    document: { origin, tabId: tab.id, frameId, documentId },
    token,
    url,
    ...(tab.incognito === undefined ? {} : { incognito: tab.incognito }),
  };
}

/** A top document announces itself: a press it reports is heard before it is recorded. */
export function confirmCodeAnnounced(rt: Runtime, sender: Sender, token: string): void {
  const page = announcedPage(sender, token);
  if (!rt.codeWaits || !page) return;
  const { tabId, documentId } = page.document;
  const others = (rt.confirmCodes.announced.get(tabId) ?? []).filter(
    ({ document }) => document.documentId !== documentId,
  );
  rt.confirmCodes.announced.set(tabId, [...others, page].slice(-ANNOUNCED_DOCUMENTS));
}

/** Resolves once the tab's top document is recorded, or the admission under way ended. */
async function admissionTells(rt: Runtime, tabId: number): Promise<void> {
  const admission = rt.admitting.get(`${tabId}:0`);
  if (!admission) return;
  const { recorded } = rt.confirmCodes;
  await Promise.race([
    admission.catch(() => undefined),
    new Promise<void>((resolve) => {
      recorded.set(tabId, [...(recorded.get(tabId) ?? []), resolve]);
    }),
  ]);
}

/**
 * The document the person pressed a button in. One still being admitted is waited for, as only
 * a recorded page can be asked whose account it shows; one whose tab moved on before that, or
 * that a worker started since never heard of, is taken as it announced itself or as the browser
 * names it. A document the tab showed longer ago, or another script's token, is none.
 */
async function pressedDocument(
  rt: Runtime,
  sender: Sender,
  document: LoginDocument,
  token: string,
): Promise<LiveDocument | undefined> {
  const { tabId, documentId } = document;
  const announced = () => rt.confirmCodes.announced.get(tabId) ?? [];
  if (!liveOf(rt, document, token) && announced().at(-1)?.document.documentId === documentId)
    await admissionTells(rt, tabId);
  const live = liveOf(rt, document, token);
  if (live) return live;
  const known = announced();
  const page = known.length
    ? known.find((entry) => entry.token === token && sameLoginDocument(entry.document, document))
    : rt.documents.has(frameKey({ tabId, frameId: 0 }))
      ? undefined
      : announcedPage(sender, token);
  const url = page && URL.parse(page.url);
  if (!url) return undefined;
  const seenAt = Date.now();
  return {
    ...page,
    path: observedPath(url.pathname),
    seenAt,
    timing: { since: seenAt, serviceMs: 0, networkMs: 0, personMs: 0 },
  };
}

/**
 * Works on what a document says of a code after the login, or answers undefined for another
 * message. The document gets no answer.
 */
export function confirmCodeMessage(
  rt: Runtime,
  message: unknown,
  sender: Sender,
): Promise<void> | undefined {
  const press = v.safeParse(codePressSchema, message);
  const shown = press.success ? undefined : v.safeParse(codeFieldSchema, message);
  if (!press.success && !shown?.success) return undefined;
  const tabId = sender.tab?.id;
  if (tabId === undefined || sender.frameId !== 0) return Promise.resolve();
  return inTurn(rt, tabId, async () => {
    if (!rt.codeWaits) return undefined;
    const document = await identify(rt, sender);
    if (!document) return undefined;
    if (press.success) {
      const { token, path, known } = press.output;
      const pressed = await pressedDocument(rt, sender, document, token);
      return pressed && confirmCodePressed(rt, pressed, path, known === true);
    }
    const { token, path, field, settled } = shown!.output as CodeFieldMessage;
    const live = liveOf(rt, document, token);
    if (!live) return undefined;
    if (field) return confirmCodeShown(rt, live, path, field);
    return settled ? noFieldHere(rt, live, path) : fieldGone(rt, live, path);
  });
}

/**
 * The documents of a tab whose automatic waits are remembered, the last ones that had one: the
 * browser may keep a document and show it again when the person goes back.
 */
export const USED_DOCUMENTS = 10;
const usedOn = (rt: Runtime, { tabId, documentId }: LoginDocument, path: string): boolean =>
  rt.confirmCodes.used.get(tabId)?.get(documentId)?.has(path) === true;
function noteUsed(rt: Runtime, { tabId, documentId }: LoginDocument, path: string): void {
  const { used } = rt.confirmCodes;
  const documents = used.get(tabId) ?? new Map<string, Set<string>>();
  const paths = documents.get(documentId) ?? new Set();
  documents.delete(documentId);
  documents.set(documentId, paths.add(path));
  if (documents.size > USED_DOCUMENTS) documents.delete(documents.keys().next().value!);
  used.set(tabId, documents);
}

/** Whether a login's own wait of the site stands or is being registered: its code is that login's. */
const loginWaits = (rt: Runtime, site: string): boolean =>
  loginCodeWaits(rt, site) || [...rt.firstCodes.values()].some((first) => first.site === site);

/** Whether the tab may still wait, on the page it shows by now. */
const tabFree = (rt: Runtime, live: LiveDocument): boolean => {
  const top = confirmCodeTop(rt, live);
  return (
    confirmCodeTabFree(rt, top) &&
    registrableSite(top.document.origin) === registrableSite(live.document.origin)
  );
};

/**
 * Registers the page's wait, hidden from the person until a page shows the code's field, in
 * place of any other of its site: a code that fits two waits is given to neither. It counts
 * toward the bound of such waits (`MAX_FIRST_CODE_WAITS`), and none starts beside a login's.
 * The first press of a leading page (`confirm-known`) may send no code, so it takes no wait
 * over whose page asks for its code already, or whose code came.
 */
async function begin(
  rt: Runtime,
  page: ConfirmCodePage,
  reason: ConfirmCodeReason,
  {
    codeLength,
    account: known,
  }: { codeLength?: number | undefined; account?: ConfirmCodeAccount } = {},
): Promise<ConfirmSentCode | undefined> {
  const { document, path } = page.live;
  const { tabId, origin } = document;
  const site = registrableSite(origin);
  if (site === undefined || loginWaits(rt, site)) return undefined;
  const account = known ?? (await confirmCodeAccount(rt, page));
  // A login that starts there says its page's title as well; a signed-in page's may name the
  // person.
  const said = reason === "confirm-start" ? await pageOfWait(rt, page.live, true) : { title: "" };
  if (!account || !tabFree(rt, page.live) || loginWaits(rt, site)) return undefined;
  if (
    reason === "confirm-known" &&
    confirmCodes(rt).some((wait) => wait.site === site && (wait.confirm.field || wait.arrived))
  )
    return undefined;
  endConfirmCodes(rt, { site, tabId }, "replaced");
  const { asking } = rt.confirmCodes;
  const hidden = [...rt.sentCodes.values()].filter((wait) => wait.first && !wait.ended).length;
  if (hidden + rt.firstCodes.size + asking.size >= MAX_FIRST_CODE_WAITS) return undefined;
  noteUsed(rt, document, path);
  const confirm: ConfirmCodeWait = {
    id: CONFIRM_CODE_ATTEMPT_PREFIX + newId(),
    reason,
    account,
    document,
    path,
    pages: [],
  };
  const ask = { site, confirm };
  asking.set(tabId, ask);
  try {
    const wait = await registerWait(rt, {
      id: confirm.id,
      origin,
      ...said,
      kind: "code",
      channel: "any",
      ...(codeLength === undefined ? {} : { codeLength }),
      tabId,
      first: true,
      confirm,
      stands: () => asking.get(tabId) === ask && tabFree(rt, page.live) && !loginWaits(rt, site),
      report: (outcome, detail) =>
        reportConfirmCode(rt, document, outcome, {
          channel: "any",
          ...(outcome === "registered" ? { reason } : detail),
        }),
    });
    if (!wait) return undefined;
    const registered = wait as ConfirmSentCode;
    // Nothing else ends a wait no page asks for, or a code no one had filled, in time.
    confirm.timer = setTimeout(
      () => endConfirmCode(rt, registered, "expired"),
      Math.max(0, wait.handle.expires + CODE_WAIT_CLOCK_SLACK_MS - Date.now()),
    );
    return registered;
  } finally {
    if (asking.get(tabId) === ask) asking.delete(tabId);
  }
}

/**
 * The person pressed a control that names sending a code, or, with `known`, the first button
 * of a page that may lead to one (`leads`). The first replaces a wait whose code did not come,
 * as the site sends a new one; the second starts the page's one automatic wait.
 */
async function confirmCodePressed(
  rt: Runtime,
  live: LiveDocument,
  path: string,
  known: boolean,
): Promise<void> {
  const own = confirmCodeIn(rt, live.document.tabId);
  if (known ? own || usedOn(rt, live.document, path) : own?.arrived) return;
  const page = await confirmCodePressedPage(rt, live, path);
  if (page) await begin(rt, page, known ? "confirm-known" : "confirm-press");
}

/**
 * Whether the wait outlasted a page without a code's field where the person pressed something,
 * and this is another one: they went on, and no code is asked for.
 */
const wentOn = ({ passed }: ConfirmCodeWait, documentId: string, path: string): boolean =>
  passed !== undefined && (passed.documentId !== documentId || passed.path !== path);

/**
 * The person pressed something on a page that shows no code's field (`settled`). A wait that
 * started at a first press that only may have led to a code (`confirm-known`) then ends at the
 * next page, so it takes no code that the person got for something else, unless this page may
 * lead to one as well, as the verification page shown again does. It does not end here, as a
 * page may draw its field late. A wait beside a press that names sending a code outlasts such
 * pages (`PAGES_WITHOUT_FIELD`).
 */
async function noFieldHere(rt: Runtime, live: LiveDocument, path: string): Promise<void> {
  const { documentId, origin } = live.document;
  const waits = () => {
    const wait = confirmCodeIn(rt, live.document.tabId);
    return wait?.confirm.reason === "confirm-known" &&
      !wait.confirm.field &&
      !wait.confirm.operation &&
      !(wait.confirm.document.documentId === documentId && wait.confirm.path === path)
      ? wait
      : undefined;
  };
  const wait = waits();
  if (!wait) return;
  const { leads, sends } = await leading(rt, { origin, path });
  if (leads || sends || waits() !== wait) return;
  // A page that changed its path in place may not have announced the new one.
  if (wentOn(wait.confirm, documentId, path)) endConfirmCode(rt, wait, "no-field");
  else wait.confirm.passed = { documentId, path };
}

/**
 * A page shows a code's empty field: the tab's wait is this field's from here on, and the
 * person sees it. Without one, a page whose words say its code was sent starts its one
 * automatic wait, unless another tab of the site waits already. A page a login may start at
 * (ADR 0049) is that login's, unless its words or an amount keep the login from it. One whose
 * code no account after a login takes may be learned, so that a login starts there
 * ({@link startHere}).
 */
async function confirmCodeShown(
  rt: Runtime,
  live: LiveDocument,
  path: string,
  field: Field,
): Promise<void> {
  const { document } = live;
  // An authenticator app's code is a login's alone.
  if (field.start === "totp") {
    const page = usedOn(rt, document, path) ? undefined : await confirmCodePage(rt, live);
    if (page?.live.path === path && !(await startsLogin(rt, page, "totp")))
      await startHere(rt, page, field.start, field);
    return;
  }
  const own = confirmCodeIn(rt, document.tabId);
  // The page came to say more than a sign-in's, so no login starts there.
  if (own?.confirm.reason === "confirm-start" && !field.start) {
    endConfirmCode(rt, own, "page");
    return;
  }
  const shown = own?.confirm.field;
  if (own && shown) {
    if (shown.path === path && shown.document.documentId === document.documentId)
      return fieldChanged(rt, own, live, field);
    if (own.confirm.operation) return;
    endConfirmCode(rt, own, "field-gone");
  }
  const page = await confirmCodePage(rt, live);
  if (page?.live.path !== path) return;
  const seen = rt.confirmCodes.pages.get(document.tabId);
  if (seen?.documentId === document.documentId && seen.page.path === path)
    seen.page.asksCode = true;
  let wait = confirmCodeIn(rt, document.tabId);
  // The page drew the field anew while the judge reads it.
  if (wait?.confirm.reason === "confirm-start") {
    await showField(rt, wait, live, path, field);
    return;
  }
  if (!field.other && (await startsLogin(rt, page, "sent-code"))) return;
  if (!wait) {
    const site = registrableSite(document.origin);
    if (!field.sent || usedOn(rt, document, path)) return;
    if (confirmCodes(rt).some((other) => other.site === site)) return;
    if ([...rt.confirmCodes.asking.values()].some((ask) => ask.site === site)) return;
    const account = await confirmCodeAccount(rt, page);
    if (!account) return field.start && startHere(rt, page, field.start, field);
    wait = await begin(rt, page, "confirm-field", { codeLength: field.length, account });
  } else if (!(await accountHere(rt, page, wait))) {
    endConfirmCode(rt, wait, "account");
    return;
  }
  if (!wait || wait.ended || liveOf(rt, document, live.token) === undefined) {
    if (wait) endConfirmCode(rt, wait, "field-gone");
    return;
  }
  noteUsed(rt, document, path);
  delete wait.first;
  if (!(await showField(rt, wait, live, path, field))) return;
  rememberPage(rt, page.live, path, field.from);
  showSentCode(rt, wait);
  const { held } = wait.confirm;
  // The code came while the field was away; or the service is still asked for it.
  if (!held && wait.confirm.asked) return;
  wait.confirm.asked = true;
  delete wait.confirm.held;
  void (held ? deliver(rt, wait, held) : awaitCode(rt, wait)).catch(() =>
    endConfirmCode(rt, wait, "error"),
  );
}

/** Has the wait stand for the field the document shows, or ends it once that is gone. */
async function showField(
  rt: Runtime,
  wait: ConfirmSentCode,
  live: LiveDocument,
  path: string,
  field: Field,
): Promise<boolean> {
  if (field.money) wait.confirm.money = true;
  wait.confirm.field = {
    document: live.document,
    token: live.token,
    path,
    target: field.target,
    money: wait.confirm.money === true,
    fillId: newId(),
  };
  if (await watchTyping(rt, wait, live)) return true;
  endConfirmCode(rt, wait, "field-gone");
  return false;
}

/**
 * Has the judge name the code page of a login that would start there (ADR 0049 amendment of
 * 2026-12-25), once per document and path. A mailed code's wait is registered first, as the
 * site has sent it already and fumi offers it once; it ends once the document asks for no start
 * any more and no login took it over. The judge is
 * not waited for, so the page's messages, as that the person typed, are heard meanwhile.
 */
async function startHere(
  rt: Runtime,
  page: ConfirmCodePage,
  kind: NonNullable<Field["start"]>,
  { target, length }: Field,
): Promise<void> {
  const { live } = page;
  const start = await codeStartOn(rt, page, kind, target);
  if (!start || !confirmCodeMayRun(rt, live)) return;
  rt.confirmCodes.learning.set(live.document.tabId, pageKey(live));
  let wait: ConfirmSentCode | undefined;
  if (kind === "sent-code") {
    const account: ConfirmCodeAccount = { account: start.account, source: "start" };
    wait = await begin(rt, page, "confirm-start", { codeLength: length, account });
    if (!wait || !(await showField(rt, wait, live, live.path, { target }))) return;
  } else noteUsed(rt, live.document, live.path);
  const learned = learnCodeStart(rt, page, start, kind, () => !wait?.ended).catch(() => "error");
  void learned.then((why) => {
    // One that a login took over is that login's.
    if (wait && isConfirmCode(wait)) endConfirmCode(rt, wait, why);
    return undefined;
  });
}

/**
 * Whether the page that shows the field has the account the wait started with. Another
 * document than the wait's may be another account's, as after a switch on the page between,
 * so its account is found anew and must be the same item.
 */
async function accountHere(
  rt: Runtime,
  page: ConfirmCodePage,
  { confirm }: ConfirmSentCode,
): Promise<boolean> {
  const { live } = page;
  if (live.document.documentId === confirm.document.documentId)
    return (await confirmCodeCurrent(rt, live, confirm.account)) !== undefined;
  const found = await confirmCodeAccount(rt, page);
  if (
    found?.account.connectionId !== confirm.account.account.connectionId ||
    found.account.itemId !== confirm.account.account.itemId ||
    !confirmCodeMayRun(rt, live)
  )
    return false;
  confirm.account = found;
  return true;
}

/** Has the document say when the person types into the field. */
async function watchTyping(
  rt: Runtime,
  wait: ConfirmSentCode,
  live: LiveDocument,
): Promise<boolean> {
  const { path, target } = wait.confirm.field!;
  const left = wait.handle.expires + CODE_WAIT_CLOCK_SLACK_MS - Date.now();
  const answer = await send(rt, live, {
    type: "login.sent-code.watch",
    path,
    target,
    timeoutMs: Math.max(0, Math.min(Math.ceil(left), SENT_CODE_WATCH_MAX_MS)),
  }).catch(() => undefined);
  return (answer as { ok?: unknown } | undefined)?.ok === true && !wait.ended;
}

/**
 * The field the wait knows was rendered anew, or its page now may move money. There another
 * field may be another transfer's, so the person is asked for it anew: it is a field of its
 * own, which a fill on its way to the one before notices.
 */
async function fieldChanged(
  rt: Runtime,
  wait: ConfirmSentCode,
  live: LiveDocument,
  now: Field,
): Promise<void> {
  const field = wait.confirm.field!;
  const named = now.money && !field.money;
  if (named) field.money = wait.confirm.money = true;
  const another = JSON.stringify(field.target) !== JSON.stringify(now.target);
  if (another && field.money) {
    wait.confirm.field = { ...field, target: now.target, fillId: newId() };
    delete wait.confirm.field.approved;
  } else if (another) field.target = now.target;
  if (field.money && (named || another)) showSentCode(rt, wait);
  if (another && !(await watchTyping(rt, wait, live))) endConfirmCode(rt, wait, "field-gone");
}

/**
 * The page shows no code's field any more. While its document and path stay, as when the page
 * draws the field anew, the wait is hidden again until one shows; else its code is the
 * person's. The person's earlier press of **Fill the code** is not for the next field.
 */
async function fieldGone(rt: Runtime, live: LiveDocument, path: string): Promise<void> {
  const wait = confirmCodeIn(rt, live.document.tabId);
  const field = wait?.confirm.field;
  if (
    !wait ||
    !field ||
    // A page that takes the code may put its field away as it goes in.
    wait.confirm.operation ||
    field.path !== path ||
    field.document.documentId !== live.document.documentId
  )
    return;
  const page = await confirmCodePage(rt, live);
  if (wait.confirm.field !== field || wait.confirm.operation) return;
  if (page?.live.path !== path) {
    endConfirmCode(rt, wait, "field-gone");
    return;
  }
  delete wait.confirm.field;
  wait.first = true;
  // From here on it ends as a hidden wait that started on this page (`confirmCodeMoved`).
  wait.confirm.document = field.document;
  wait.confirm.path = field.path;
  wait.confirm.pages = [];
  delete wait.confirm.passed;
  showSentCode(rt, wait, false);
}

/**
 * Remembers the page that led to this code page, for the person's next visit: where they last
 * pressed a button in this document (`from`), else the tab's page before it, unless that
 * asked for a code on this path too, as the code page loaded again does. Nothing of a private
 * window, or of one the browser did not name, is kept.
 */
function rememberPage(
  rt: Runtime,
  live: LiveDocument,
  path: string,
  from: string | undefined,
): void {
  if (live.incognito !== false) return;
  const { tabId, documentId, origin } = live.document;
  const seen = rt.confirmCodes.pages.get(tabId);
  const before = seen?.documentId === documentId ? seen.before : undefined;
  const page = from === undefined ? before : { origin, path: from };
  if (!page || registrableSite(page.origin) !== registrableSite(origin)) return;
  if (before?.asksCode && page === before && page.origin === origin && page.path === path) return;
  void rt.codePages.rememberCodePage({ origin: page.origin, path: page.path });
}

/** Holds the wait until its code comes, then types it or keeps it for the person's press. */
async function awaitCode(rt: Runtime, wait: ConfirmSentCode): Promise<void> {
  const result = await holdSentCode(rt, wait);
  if (wait.ended) {
    // The code came as the wait ended.
    noticeSentCode(
      rt,
      wait,
      unusedNotice(wait, result, wait.stopped ? "stopped" : wait.typed ? "typed" : "ended"),
    );
    forgetResult(result);
    return;
  }
  if ("status" in result) {
    noticeSentCode(rt, wait, unusedNotice(wait, result));
    endConfirmCode(rt, wait, result.status === "failed" ? result.error : result.status);
    return;
  }
  wait.arrived = true;
  wait.opened = true;
  showSentCode(rt, wait);
  await deliver(rt, wait, result);
}

const codeOf = (result: Code) => ("value" in result ? result.value : null);

/**
 * Types the code, or keeps it: while the page may move money and the person did not press, or
 * while the field is away.
 */
async function deliver(rt: Runtime, wait: ConfirmSentCode, result: Code): Promise<boolean> {
  const { confirm } = wait;
  const { field } = confirm;
  const arrived = () => {
    if (confirm.logged) return;
    confirm.logged = true;
    reportConfirmCode(rt, field?.document ?? confirm.document, "arrived", {
      channel: result.channel,
      via: result.via,
      reason: field?.money ? "confirm-money" : confirm.reason,
      waitedMs: Math.max(0, Date.now() - wait.registeredAt),
    });
  };
  const unused = (reason: Parameters<typeof unusedNotice>[2]) => {
    if (!wait.ended) {
      noticeSentCode(rt, wait, unusedNotice(wait, result, reason));
      endConfirmCode(rt, wait, reason ?? "ended");
    } else
      noticeSentCode(
        rt,
        wait,
        unusedNotice(wait, result, wait.typed ? "typed" : wait.stopped ? "stopped" : "ended"),
      );
    forgetResult(result);
    return false;
  };
  const code = codeOf(result);
  if (code === null) return unused("unreadable");
  const keep = () => {
    confirm.held = result;
    stayUp(rt, wait);
    showSentCode(rt, wait);
    return false;
  };
  if (!field && !wait.ended) return keep();
  // The field went away as the code came, and may show again by now.
  const moved = () => !wait.ended && confirm.field !== field;
  const waits = () => field?.money === true && !field.approved;
  const hold = () => {
    arrived();
    return keep();
  };
  if (waits()) {
    const checked = await checkConfirmCode(rt, wait, result.recipient);
    if (moved()) return deliver(rt, wait, result);
    if (!checked.ok) return unused(checked.reason);
    if (waits()) return hold();
  }
  const asked = field?.money ? "person" : "auto";
  const refused = await fillConfirmCode(rt, wait, code, result.recipient, asked);
  if (refused && moved()) return deliver(rt, wait, result);
  // The page came to show an amount or to name a transfer once the wait had begun.
  if (refused === "money" && !wait.ended && !wait.typed && field) {
    field.money = confirm.money = true;
    return waits() ? hold() : deliver(rt, wait, result);
  }
  if (refused) return unused(refused === "money" ? "page" : refused);
  wait.delivered = true;
  arrived();
  endConfirmCode(rt, wait, "filled");
  forgetResult(result);
  return true;
}

/**
 * The person pressed **Fill the code** for the page the popup names by `id`: the code that
 * came is typed now, or the one that comes to this document and path is typed once it does.
 */
export async function approveConfirmCode(
  rt: Runtime,
  { tabId, id }: { tabId: number; id: string },
): Promise<CodeFillResponse> {
  const wait = confirmCodeIn(rt, tabId);
  const field = wait?.confirm.field;
  if (!wait || !field?.money || field.fillId !== id || field.approved)
    return { ok: false, reason: "no-code" };
  field.approved = true;
  const { held } = wait.confirm;
  if (!held) {
    showSentCode(rt, wait);
    return { ok: true, state: "waits" };
  }
  delete wait.confirm.held;
  showSentCode(rt, wait);
  return (await deliver(rt, wait, held))
    ? { ok: true, state: "filled" }
    : { ok: false, reason: "no-code" };
}

/** The person typed into the field: the code is theirs. */
export function confirmCodeTyped(rt: Runtime, document: LoginDocument, token: string): void {
  const wait = confirmCodeIn(rt, document.tabId);
  const field = wait?.confirm.field;
  if (!wait || field?.token !== token || !sameLoginDocument(field.document, document)) return;
  wait.typed = true;
  // The page answers a fill under way, which stops at the person's typing.
  if (!wait.confirm.operation) endConfirmCode(rt, wait, "typed");
}

/** Documents a hidden wait outlasts without a code's field: a confirmation and one more. */
const PAGES_WITHOUT_FIELD = 2;

/**
 * The tab's top document announced itself: a wait whose field another document showed ends,
 * and so does one still hidden once the tab left the site or a second later page without a
 * code's field, or, beside a first press, a page where the person went on themselves
 * ({@link noFieldHere}).
 */
export function confirmCodeMoved(rt: Runtime, live: LiveDocument): void {
  choiceCodeMoved(rt, live);
  const { tabId, documentId, origin } = live.document;
  const { pages } = rt.confirmCodes;
  const seen = pages.get(tabId);
  const page = { origin, path: live.path };
  if (seen?.documentId !== documentId) pages.set(tabId, { documentId, page, before: seen?.page });
  else if (seen.page.path !== page.path) seen.page = page;
  const announced = rt.confirmCodes.announced
    .get(tabId)
    ?.find((entry) => entry.document.documentId === documentId);
  if (announced) announced.url = live.url;
  const { recorded } = rt.confirmCodes;
  for (const tell of recorded.get(tabId) ?? []) tell();
  recorded.delete(tabId);
  confirmCodeLeft(rt, tabId, origin);
  const wait = confirmCodeIn(rt, tabId);
  if (!wait || wait.confirm.operation) return;
  const { confirm } = wait;
  if (confirm.field) {
    if (confirm.field.document.documentId !== documentId) endConfirmCode(rt, wait, "field-gone");
    return;
  }
  if (wentOn(confirm, documentId, live.path)) {
    endConfirmCode(rt, wait, "no-field");
    return;
  }
  if (confirm.document.documentId === documentId || confirm.pages.includes(documentId)) return;
  confirm.pages.push(documentId);
  if (confirm.pages.length > PAGES_WITHOUT_FIELD) endConfirmCode(rt, wait, "no-field");
}

/** The tab shows a page of another site: its wait ends. */
export function confirmCodeLeft(rt: Runtime, tabId: number, url: string): void {
  const origin = URL.parse(url)?.origin;
  const site = origin === undefined ? undefined : registrableSite(origin);
  choiceCodeLeft(rt, tabId, site);
  const wait = confirmCodeIn(rt, tabId);
  const ask = rt.confirmCodes.asking.get(tabId);
  if ((wait && wait.site !== site) || (ask && ask.site !== site))
    endConfirmCodes(rt, { tabId }, "left-site");
}

/** A closed or replaced tab takes its wait along. */
export function forgetConfirmCodes(rt: Runtime, tabId: number, closed: boolean): void {
  endConfirmCodes(rt, { tabId }, "tab-closed", closed);
  endChoiceCode(rt, tabId, closed ? "closed" : "unwatched");
  const { pages, learning, used, announced, recorded } = rt.confirmCodes;
  pages.delete(tabId);
  learning.delete(tabId);
  used.delete(tabId);
  announced.delete(tabId);
  recorded.delete(tabId);
}

/**
 * The settings, a pause or the vault may have changed what the waits stood on: each whose
 * page or account no longer allows it ends, and such a registration under way is dropped, or
 * its wait ends when the service answered meanwhile. A page that got no birth date for such a
 * reason is looked at again.
 */
export async function recheckConfirmCodes(rt: Runtime, reason: string): Promise<void> {
  birthDatesChanged(rt);
  const { asking } = rt.confirmCodes;
  const all = [
    ...[...asking].map(([tabId, { confirm }]) => ({ tabId, confirm })),
    ...confirmCodes(rt),
  ];
  await Promise.all([
    recheckChoiceCodes(rt),
    ...all.map(async ({ tabId, confirm }) => {
      const live = rt.documents.get(frameKey({ tabId, frameId: 0 }));
      const current =
        live && (await confirmCodeCurrent(rt, live, confirm.account).catch(() => undefined));
      if (current) return;
      if (asking.get(tabId)?.confirm === confirm) asking.delete(tabId);
      const wait = rt.sentCodes.get(confirm.id);
      if (wait && isConfirmCode(wait)) endConfirmCode(rt, wait, reason);
    }),
  ]);
}
