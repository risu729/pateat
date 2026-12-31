import * as v from "valibot";
import {
  onlyChoicesSince,
  type LocalSettings,
  type LoginAttemptMetadata,
  type VaultCatalog,
} from "@pateat/contracts";
import { newId } from "@pateat/contracts/ids";
import { readBirthDate } from "../details";
import { loginUsernameFieldId, type LoginFieldRequest } from "../vault";
import {
  birthDateAuthorizeSchema,
  birthDateFillResultSchema,
  birthDateShownSchema,
  LOGIN_STEP_WAIT_MS,
} from "../wire";
import { report, saveSession, send } from "./attempt";
import { waitForChange } from "./birth-date-signal";
import { loginHere, watchBirthDate } from "./birth-date-watch";
import { confirmPageNow, eligibleItem, tabWorksOnLogin } from "./confirm-code-account";
import { birthDateGiven, claimBirthDate, confirmBusy } from "./confirm-state";
import {
  declineProposal,
  detailOwner,
  detailSource,
  keepRefused,
  readDetail,
  refusalKey,
} from "./detail-source";
import { readAfterLogin } from "./field-read";
import { manualPending } from "./manual-scope";
import { detailSite } from "./master-password";
import { identify } from "./messages";
import { heldSettings } from "./plan-2";
import { quietly } from "./session-store";
import type { Runtime } from "./state";
import { accountDestinationRefusal } from "./step-destination";
import { frameKey } from "./steps";
import type { LiveDocument, Sender } from "./types";

// A page after a login that asks only for the birth date, to confirm it (ADR 0035 amendment of
// 2026-12-31; owner, 2026-12-31 04:35 UTC: fill it and submit it). The document finds the page
// (`content-birth-date.ts`); this decides whose date goes in, and that it goes in once per login.

/** The fill of one such page, in memory only and without the date. */
export type BirthDateWork = {
  /** The login the page comes after. */
  id: string;
  live: LiveDocument;
  path: string;
  fillId: string;
  /** Once the fill was sent: until when, and the settings and vault its date was read under. */
  sent?: {
    expiresAt: number;
    policyRevision: number;
    snapshotId: string | undefined;
    refuse: () => void;
  };
  /** `typing` once the login's one fill was claimed, `pressed` once the button may be. */
  stage?: "typing" | "pressed";
  /** Something it depends on changed meanwhile (`birthDatesChanged`). */
  changed?: boolean;
  /** Resolves once it ended. */
  ended: Promise<void>;
};

/** Why a page got no date for now: it is looked at again once something changed. */
export type WaitingBirthDate = { documentId: string; reason: string; looks: number };

/** A page that was submitted, or typed into and left, until the tab shows another path. */
export type SubmittedBirthDate = {
  id: string;
  origin: string;
  path: string;
  documentId: string;
  /** The first page the tab showed after it, which may be the site's sign-in page. */
  next?: { documentId: string; path: string };
  /** Keeps the value from being filled again unasked in this browser session. */
  refuse: () => void;
};

/** Works on what a document says of such a page, or answers undefined for another message. */
export function birthDateMessage(
  rt: Runtime,
  message: unknown,
  sender: Sender,
): Promise<boolean | void> | undefined {
  const shown = v.safeParse(birthDateShownSchema, message);
  if (shown.success) return pageShown(rt, shown.output, sender);
  const asked = v.safeParse(birthDateAuthorizeSchema, message);
  return asked.success ? authorize(rt, asked.output, sender) : undefined;
}

/** The tab's top document that sent a message with its own token. */
export async function senderPage(
  rt: Runtime,
  token: string,
  sender: Sender,
): Promise<LiveDocument | undefined> {
  const document = await identify(rt, sender);
  if (document?.frameId !== 0) return undefined;
  const live = rt.documents.get(frameKey(document));
  return live?.document.documentId === document.documentId && live.token === token
    ? live
    : undefined;
}

/** Answers false when an empty page got no date for a reason that may pass. */
async function pageShown(
  rt: Runtime,
  { token, path, shows }: v.InferOutput<typeof birthDateShownSchema>,
  sender: Sender,
): Promise<boolean | void> {
  const live = await senderPage(rt, token, sender);
  await rt.vars.loaded;
  await rt.vars.sessionLoaded;
  await rt.confirmFill.loaded;
  const { work: running, submitted, waiting } = rt.birthDates;
  if (!live || rt.documents.get(frameKey(live.document))?.token !== token) return;
  const { tabId, documentId, origin } = live.document;
  const own = running.get(tabId);
  if (own?.live.document.documentId === documentId) {
    if (shows !== "refused") return;
    if (own.stage !== "pressed") {
      // The page may take it back while the date is typed: it is asked again after the fill.
      own.changed = true;
      return false;
    }
    await own.ended;
  }
  const login = loginHere(rt, tabId, origin);
  if (!login) return;
  const log = (outcome: Outcome, reason?: string) =>
    report(
      rt,
      { frameId: 0, documentId },
      { type: "birth-date", tabId, origin, outcome, ...(reason ? { reason } : {}) },
    );
  // One page per login gets the date, whatever became of it.
  if (birthDateGiven(rt, login.id)) {
    const sent = submitted.get(tabId);
    if (sent?.id !== login.id || sent.path !== path || sent.next) return;
    // The same document may show its form while it sends the date: only an error is an answer.
    if (sent.documentId === documentId && shows !== "refused") return;
    submitted.delete(tabId);
    sent.refuse();
    log("shown-again");
    await quietly(rt, () => saveSession(rt));
    return;
  }
  // An error that the page already shows is not Pateat's: the person has begun there.
  if (shows !== "empty") return;
  const { promise: ended, resolve: end } = Promise.withResolvers<void>();
  const work: BirthDateWork = { id: login.id, live, path, fillId: newId(), ended };
  running.set(tabId, work);
  let result: Ended;
  try {
    result = await fill(rt, work, login);
  } finally {
    if (running.get(tabId) === work) running.delete(tabId);
    end();
  }
  const [outcome, reason] = result;
  // Nothing was typed, and what stopped it may pass.
  const waits =
    outcome === "stopped" &&
    !work.stage &&
    PASSING.has(reason!) &&
    waitForChange(rt, live, reason!);
  if (waits) {
    if (waits === "new") log(outcome, reason);
    if (work.changed) void Promise.resolve().then(() => watchBirthDate(rt, tabId));
    return false;
  }
  waiting.delete(tabId);
  log(outcome, reason);
  if (work.changed) watchBirthDate(rt, tabId);
}

/**
 * The site signed the tab out of `login`: its sign-in form shows on `live`, and the login is
 * released for another one (ADR 0062). Right after a birth date was submitted, that is how the
 * site refused it, so the next login does not give it again. `birthDateMoved` drops the
 * submission once the site went on to a page of its own.
 */
export function birthDateSignedOut(rt: Runtime, login: LoginAttemptMetadata, live: LiveDocument) {
  const { tabId, origin } = live.document;
  const sent = rt.birthDates.submitted.get(tabId);
  if (sent?.id !== login.id) return;
  rt.birthDates.submitted.delete(tabId);
  sent.refuse();
  report(rt, live.document, {
    type: "birth-date",
    tabId,
    origin,
    outcome: "shown-again",
    reason: "signed-out",
  });
  void quietly(rt, () => saveSession(rt));
}

type Outcome = "submitted" | "stopped" | "unlinked" | "shown-again";
type Ended = [Outcome, (string | undefined)?];
/**
 * What may pass without a new page: something else at work in the tab (`busy`), a pause, the
 * settings or the item's state (`not-allowed`), a vault that does not answer, and a page that
 * changed before anything was typed.
 */
const PASSING: ReadonlySet<string> = new Set([
  "busy",
  "not-allowed",
  "vault-unavailable",
  "page-changed",
]);

/** Whether the tab still shows the document of `live`, after `login`, with nothing else at work. */
export function restsAfterLogin(rt: Runtime, live: LiveDocument, login: string): boolean {
  const { tabId, documentId, origin } = live.document;
  return (
    rt.documents.get(frameKey(live.document))?.document.documentId === documentId &&
    rt.vars.storageHealthy &&
    loginHere(rt, tabId, origin)?.id === login &&
    !confirmBusy(rt, tabId) &&
    !manualPending(rt, live) &&
    !tabWorksOnLogin(rt, tabId, origin, live.incognito)
  );
}

/** The same while `work` is what fills it. */
const stands = (rt: Runtime, work: BirthDateWork): boolean =>
  rt.birthDates.work.get(work.live.document.tabId) === work &&
  (work.sent === undefined || Date.now() < work.sent.expiresAt) &&
  restsAfterLogin(rt, work.live, work.id);

/** Whether the login already holds the master password of its vault account. */
export const verified = (
  rt: Runtime,
  { id, live }: Pick<BirthDateWork, "id" | "live">,
  connectionId: string,
) => detailSite(rt, id, connectionId, live.url).verified;

/**
 * The page and the login's item as the browser, the settings and the vault have them now, or
 * undefined when Pateat may not fill there: not on this path any more, a site that is paused or
 * whose pages after the login the settings leave to the person, or an item that no longer fits.
 */
async function authority(rt: Runtime, work: BirthDateWork, login: LoginAttemptMetadata["account"]) {
  if (!stands(rt, work)) return undefined;
  const page = await confirmPageNow(rt, work.live, () => stands(rt, work));
  if (page?.live.path !== work.path) return undefined;
  const { origin, connectionId, itemId } = login;
  const account = { origin, connectionId, itemId };
  const item = await eligibleItem(rt, page, account, verified(rt, work, connectionId));
  return item && stands(rt, work) ? { page, item } : undefined;
}

type Found = NonNullable<ReturnType<typeof detailOwner>>;

/**
 * The birth date for the login's page (ADR 0061): of the owner's saved link, else of the login
 * item's own field, else of the identities and notes that all give the same. `unlinked` when none
 * gives one, and `unread` when the vault did not answer. Another item with Bitwarden's re-prompt
 * is left to the person unless the login already holds the master password.
 */
async function birthDateFor(
  rt: Runtime,
  login: LoginAttemptMetadata["account"],
  found: Found,
  authorized: { settings: LocalSettings; catalog: VaultCatalog },
  work: BirthDateWork,
  read: (request: LoginFieldRequest, other: boolean) => Promise<string | undefined>,
): Promise<{ value: string; refuse: () => void } | "unlinked" | "unread"> {
  const { owner, connection } = found;
  let unread = false;
  const reads = async (request: LoginFieldRequest, other: boolean) => {
    const value = await read(request, other).catch(() => undefined);
    unread ||= value === undefined;
    return value;
  };
  const source = await detailSource(
    rt,
    {
      account: login,
      verified: (id) => verified(rt, work, id),
      current: () => stands(rt, work),
      read: reads,
    },
    authorized,
    found,
    "birth-date",
  );
  if (!source || source === "unreadable") return unread ? "unread" : "unlinked";
  const { itemId, fieldId, proposed } = source;
  const item = connection.items.find((entry) => entry.id === itemId);
  // On any site: no window asks for the master password here.
  if (!item || (item.reprompt && itemId !== owner.itemId && !verified(rt, work, connection.id)))
    return "unlinked";
  const values = await readDetail(
    (request) => reads(request, itemId !== owner.itemId),
    login,
    connection,
    "birth-date",
    itemId,
    fieldId,
  );
  if (!values) return "unread";
  return {
    value: values[0],
    refuse: () =>
      proposed
        ? declineProposal(rt, proposed)
        : keepRefused(rt, refusalKey(rt, owner, "birth-date")),
  };
}

/** Finds the date, sends it to the page and says how that ended. */
async function fill(rt: Runtime, work: BirthDateWork, login: LoginAttemptMetadata): Promise<Ended> {
  if (!stands(rt, work)) return ["stopped", "busy"];
  const allowed = await authority(rt, work, login.account);
  if (!allowed) return ["stopped", stands(rt, work) ? "not-allowed" : "busy"];
  const { snapshot, catalog } = allowed.page.snapshot;
  const authorized = { settings: snapshot.settings, catalog };
  const found = detailOwner(rt, login.account, catalog);
  if (!found) return ["stopped", "vault-unavailable"];
  const read = (request: LoginFieldRequest, other: boolean) =>
    readAfterLogin(rt, request, work.id, () => (stands(rt, work) ? work.live : undefined), other);
  const source = await birthDateFor(rt, login.account, found, authorized, work, read);
  if (!stands(rt, work)) return ["stopped", "busy"];
  if (source === "unlinked") return ["unlinked"];
  if (source === "unread") return ["stopped", "vault-unavailable"];
  const date = readBirthDate(source.value);
  source.value = "";
  if (!date) return ["unlinked"];
  const { connection } = found;
  const usernameField = loginUsernameFieldId(connection, login.account.itemId);
  const username =
    usernameField &&
    (await read({ account: login.account, connection, fieldId: usernameField }, false).catch(
      () => undefined,
    ));
  if (!stands(rt, work)) return ["stopped", "busy"];
  const expiresAt = Date.now() + LOGIN_STEP_WAIT_MS;
  work.sent = {
    expiresAt,
    policyRevision: snapshot.revision,
    snapshotId: connection.snapshotId,
    refuse: source.refuse,
  };
  const two = (part: number) => String(part).padStart(2, "0");
  const command = {
    type: "login.birth-date.fill",
    fillId: work.fillId,
    path: work.path,
    origin: work.live.document.origin,
    expiresAt,
    date: {
      year: String(date.year).padStart(4, "0"),
      month: two(date.month),
      day: two(date.day),
    },
    ...(username ? { account: { username } } : {}),
  };
  date.year = date.month = date.day = 0;
  const answer = v.safeParse(
    birthDateFillResultSchema,
    await send(rt, work.live, command)
      .catch(() => undefined)
      .finally(() => {
        command.date = { year: "", month: "", day: "" };
        if (command.account) command.account.username = "";
      }),
  );
  // Without an answer the page left, as the press has it do. One that left while the date was
  // typed may have sent its form itself, by a script that no event tells of: whether it did
  // shows when the next page asks for the date again.
  if (!answer.success) {
    if (work.stage === "pressed") return ["submitted"];
    return ["stopped", work.stage ? "page-left" : "page-changed"];
  }
  if (answer.output.ok) return ["submitted", answer.output.itself ? "by-itself" : undefined];
  const { tabId, documentId } = work.live.document;
  if (rt.birthDates.submitted.get(tabId)?.documentId === documentId)
    rt.birthDates.submitted.delete(tabId);
  return ["stopped", answer.output.reason];
}

/**
 * Whether the page may type the date now, or press its button: everything is checked anew, and
 * the settings and the vault must be those the date was read under. The first question claims
 * the login's one fill, kept before the page hears that it may.
 */
async function authorize(
  rt: Runtime,
  request: v.InferOutput<typeof birthDateAuthorizeSchema>,
  sender: Sender,
): Promise<boolean> {
  const live = await senderPage(rt, request.token, sender);
  const work = live && rt.birthDates.work.get(live.document.tabId);
  const before = request.stage === "type" ? undefined : "typing";
  const asks = () => work?.fillId === request.fillId && work.stage === before && stands(rt, work);
  if (!live || !work?.sent || !asks()) return false;
  const { tabId, origin, documentId } = live.document;
  const login = loginHere(rt, tabId, origin);
  const { policyRevision, snapshotId, refuse } = work.sent;
  const allowed = login && (await authority(rt, work, login.account));
  if (
    !allowed ||
    !onlyChoicesSince(allowed.page.snapshot.snapshot, policyRevision) ||
    allowed.item.connection.snapshotId !== snapshotId
  )
    return false;
  for (const value of request.destinations) {
    const destination = URL.parse(value);
    if (
      !destination ||
      // eslint-disable-next-line no-await-in-loop
      (await accountDestinationRefusal(
        rt,
        { origin, account: login.account, policyRevision },
        destination,
        () => heldSettings(rt),
      )) !== undefined
    )
      return false;
  }
  if (!asks()) return false;
  if (request.stage === "press") {
    work.stage = "pressed";
    // What the page leads to was reached by a pressed button.
    void rt.options.pageReach?.acted(tabId);
    return true;
  }
  work.stage = "typing";
  if (!(await claimBirthDate(rt, work.id).catch(() => false)) || !stands(rt, work)) return false;
  rt.birthDates.submitted.set(tabId, { id: work.id, origin, path: work.path, documentId, refuse });
  return true;
}
