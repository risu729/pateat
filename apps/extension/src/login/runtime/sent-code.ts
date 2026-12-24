import * as v from "valibot";
import {
  SENT_CODE_HANDLER_SLOT,
  attemptPlan,
  codeKeywordAllowed,
  codeKeywordEntrySchema,
  codeSenderSchema,
  learnCodeSender,
  normalizeCodeKeyword,
  loginStepEffect,
  MAX_SETTINGS_DOCUMENT_BYTES,
  settingsDocumentBytes,
  type CodeWaitCandidate,
  type LearnedCodeEntry,
  type LocalSettings,
  transitionLoginAttempt,
  type LoginAttemptMetadata,
  type LoginDocument,
  type LoginOperation,
  type LoginRecipe,
} from "@pateat/contracts";
import { registrableSite } from "@pateat/contracts/site";
import {
  chosenLinkDomains,
  CODE_WAIT_CLOCK_SLACK_MS,
  learnedCodeWaitSenders,
  recipientFits,
  type CodeWaitHandle,
  type CodeWaitKind,
  type CodeWaitResult,
} from "../../service/code-waits";
import { exportedSettings } from "../../service/settings-sync";
import { loginUsernameFieldId, RemoteReadError } from "../vault";
import { readField } from "./field-read";
import { SENT_CODE_WATCH_MAX_MS, titleReplySchema } from "../wire";
import { change, current, report, send } from "./attempt";
import { idle, terminal } from "./attempt-state";
import { codeStep, pathNow } from "./steps";
import type { LoginReport } from "./report";
import type { Authorized, Execution } from "./types";
import type { Runtime } from "./state";
import type { CodeWaitChannel } from "../code-wait-wire";
import { holdSentCode, type LinkOffer, type LinkOpening } from "./link-offer";
import type { SentLinkScope } from "./link-scope";
import {
  dropLinkOffer,
  givenNotice,
  noticeSentCode,
  showSentCode,
  unusedNotice,
} from "./sent-code-shown";

// A login's wait for a code sent to the person by email or SMS (ADR 0092, delivery 6): it
// is registered just before the click that leads to a `sent-code` handler's page, or on
// that page when the login reaches it without one; the handler's fill waits for the code,
// checks the address it was sent to against the item's username, and types it. Nothing of
// the code, its sender, its recipient or the page's title is logged.

/**
 * The sender and the keywords that name the site a code the model check matched would
 * teach (ADR 0092, Learned senders and keywords); at least one of them.
 */
type SentCodeLearn = {
  site: string;
  channel: "email" | "sms";
  sender: string | null;
  keywords: string[];
};

/** One login's wait, in memory only (`Runtime.sentCodes`). */
export type SentCodeWait = {
  handle: CodeWaitHandle;
  /** The channel the wait asks for, and the login's registrable site, for the popup. */
  channel: CodeWaitChannel;
  site?: string;
  /**
   * What the wait was registered for: a code, a link, or either before the `sent` route's
   * next page is known (ADR 0092, delivery 8).
   */
  kind: CodeWaitKind;
  /**
   * The login reached a page that says a sign-in link was sent: the wait now brings
   * the link the login opens in its tab, and is kept while the login is watched there
   * (`sent-link.ts`).
   */
  link?: true;
  /** The page that says a link was sent, on which alone a link of the wait is opened. */
  scope?: SentLinkScope;
  /**
   * The link to the site in mail of another domain that the service last gave the wait, its
   * offer to the person once it passed the checks, and the press that opens it (ADR 0092
   * amendment of 2026-12-24, `link-offer.ts`).
   */
  foreign?: CodeWaitCandidate;
  offer?: LinkOffer;
  opening?: LinkOpening;
  /** The person's press opened that link, and the wait was removed on the service. */
  removed?: true;
  /** The tab the wait was registered in, whose badge shows it (ADR 0092). */
  tabId: number;
  /** Ends the held request: the login ended, or the person typed into the code input. */
  controller: AbortController;
  registeredAt: number;
  /** The document the person's typing is watched in (`login.sent-code.watch`). */
  watched?: string;
  /**
   * The wait's answer while the fill asks for it; dropped once read, so neither the code,
   * its recipient nor its sender stays after its fill, nor after the wait ends.
   */
  result?: Promise<CodeWaitResult>;
  /**
   * The held request answered: the wait no longer waits, so the badge and the popup's Stop
   * go at once, before the fill reads the answer (ADR 0092).
   */
  arrived?: true;
  /** The person typed into the code input during the wait, or after the code came. */
  typed?: true;
  /** A code of the wait was opened, so its end acknowledges it rather than removes it. */
  opened?: true;
  /** The code went to the page: no later fill types it again. */
  delivered?: true;
  /** The channel the delivered code came by, for a notice if the page refuses it. */
  came?: "email" | "sms";
  /** The wait ended on the service. */
  ended?: true;
  /** The person stopped the wait in the popup: the login leaves the code's page to them. */
  stopped?: true;
  /**
   * The page asked where to send the code and offered no single address, so the choice is
   * the person's and the code after it still the login's to type: the wait is kept while the
   * login leaves that page to them (ADR 0092 amendment of 2026-12-24).
   */
  personChooses?: true;
  /** The login's tab was closed: its notice says so rather than that the login ended. */
  closed?: true;
  /**
   * The login left the code's page to the person and watches it: its notice says so
   * rather than that the login ended (ADR 0092 amendment of 2026-12-18).
   */
  left?: true;
  /**
   * What the popup would say of an answer nothing read yet, without the code; told when
   * the wait goes unread, as when its tab closed (`noticeSentCode`).
   */
  unread?: ReturnType<typeof unusedNotice>;
  /** The popup was told once that a code of the wait came and was not typed. */
  noticed?: true;
  /** The sender the typed code would teach, until the step that submits the code. */
  candidate?: SentCodeLearn;
  /**
   * The same once Pateat submitted its own typed code: taught only if the login's next
   * state after the submission's result is `authenticated` (`sentCodeChanged`).
   */
  learn?: SentCodeLearn;
};

type CodeWaitReport = Extract<LoginReport, { type: "code-wait" }>;

export function reportWait(
  rt: Runtime,
  run: Execution,
  outcome: CodeWaitReport["outcome"],
  detail: Omit<Partial<CodeWaitReport>, "type" | "outcome"> = {},
) {
  report(rt, run.live.document, {
    type: "code-wait",
    tabId: run.live.document.tabId,
    origin: run.live.document.origin,
    recipeId: run.recipe.id,
    recipeRevision: run.recipe.revision,
    outcome,
    ...detail,
  });
}

/**
 * The channel a login's wait asks for: the one every `sent-code` and `code-destination`
 * handler of the recipe names, else `any`; undefined for a recipe without one.
 */
export function sentCodeChannel(recipe: LoginRecipe): "email" | "sms" | "any" | undefined {
  const channels = new Set(
    (recipe.handlers ?? []).flatMap((handler) =>
      handler.kind === "sent-code" || handler.kind === "code-destination" ? [handler.channel] : [],
    ),
  );
  if (!channels.size) return undefined;
  return channels.size === 1 ? [...channels][0] : "any";
}

/**
 * What a login's wait asks for (ADR 0092): on the `sent` route (delivery 8), a `link` when
 * the recipe knows only a page that says a link was sent, a `code` of its `sent-code`
 * handlers' channel when it knows only code pages, and either (`any`) when it knows both or
 * neither yet, as on its first run, where the press comes before the judge names the next
 * page. A link comes only by email, so an `any` wait is on `email` only when every code
 * page names email too, and otherwise on `any` channel, so a link page beside an SMS code
 * page still gets its link. On another route, a code of the `sent-code` handlers' channel.
 * Undefined for a login on another route whose recipe has no such handler.
 */
export function sentWaitOf(
  run: Pick<Execution, "recipe" | "metadata">,
): { kind: CodeWaitKind; channel: CodeWaitChannel } | undefined {
  const codes = sentCodeChannel(run.recipe);
  if (run.metadata.route !== "sent")
    return codes === undefined ? undefined : { kind: "code", channel: codes };
  const links = (run.recipe.handlers ?? []).some((handler) => handler.kind === "link");
  if (links && codes === undefined) return { kind: "link", channel: "email" };
  if (codes !== undefined && !links) return { kind: "code", channel: codes };
  return { kind: "any", channel: codes === "email" ? "email" : "any" };
}

/**
 * Whether the plan step at `index` is the click that leads to a `sent-code` handler's page
 * (ADR 0092, "When it is registered"): the route's last step that submits, as a password
 * page's submit, in a login that may enter the handler after it, or the `sent` route's
 * press, which makes the site send its mail (delivery 8). A login that starts at the
 * handler itself (ADR 0049 amendment of 2026-12-24) registers before its first step, the
 * code's fill. A fill-only login, a sign-in fill and a hand-off never reach it.
 */
export function leadsToSentCode(run: Execution, index: number): boolean {
  if (
    sentWaitOf(run) === undefined ||
    run.metadata.fillOnly === true ||
    run.metadata.signInFill === true ||
    run.metadata.ssoHandoff === true
  )
    return false;
  const { startHandler, startStep } = run.metadata;
  if (
    startHandler !== undefined &&
    index === startStep &&
    run.recipe.handlers?.[startHandler]?.kind === "sent-code"
  )
    return true;
  const plan = attemptPlan(run.recipe, run.metadata) ?? [];
  const submits = (entry: (typeof plan)[number] | undefined) =>
    entry !== undefined && entry.handler === undefined && loginStepEffect(entry.step) === "submit";
  return submits(plan[index]) && !plan.slice(index + 1).some(submits);
}

/**
 * What the synced settings say of the site's senders: those learned for its codes, and for a
 * wait that takes a link the domains whose links the person chose to always open (ADR 0092
 * amendment of 2026-12-24).
 */
function waitSenders(settings: LocalSettings, site: string, kind: CodeWaitKind) {
  const links = kind === "code" ? [] : chosenLinkDomains(settings.linkSenders, site);
  return {
    ...learnedCodeWaitSenders(settings.codeSenders, site),
    ...(links.length ? { links } : {}),
  };
}

/**
 * The login's wait, registered now when it has none: with the page's title, the recipe's
 * site and channel and the site's senders from the synced settings (ADR 0092).
 * Undefined, after a log line, when no wait can be registered: no code waits, no paired
 * service, no registrable site, or a refusal.
 */
export async function registerSentCode(
  rt: Runtime,
  run: Execution,
): Promise<SentCodeWait | undefined> {
  sweepSentCodes(rt);
  const known = rt.sentCodes.get(run.metadata.id);
  // A wait the person stopped stays, so its handler leaves the page to them (ADR 0092).
  if (known && (!known.ended || known.stopped)) return known;
  const asked = sentWaitOf(run);
  if (!rt.codeWaits || asked === undefined) return undefined;
  const { kind, channel } = asked;
  const titled = v.safeParse(
    titleReplySchema,
    await send(rt, run.live, { type: "login.title" }).catch(() => undefined),
  );
  const settings = await rt.settings
    .handle({ version: 1, type: "settings.get" })
    .catch(() => undefined);
  const site = registrableSite(run.recipe.origin);
  const registration = await rt.codeWaits.registerCodeWait({
    origin: run.recipe.origin,
    title: titled.success ? titled.output.title : "",
    channel,
    kind,
    ...(site && settings?.ok
      ? { senders: waitSenders(settings.snapshot.settings, site, kind) }
      : {}),
  });
  if (registration.kind !== "registered") {
    reportWait(rt, run, registration.kind === "failed" ? "failed" : "unavailable", {
      channel,
      reason:
        registration.kind === "rejected"
          ? "rejected"
          : registration.kind === "failed"
            ? registration.error
            : registration.reason,
    });
    return undefined;
  }
  // A login that ended meanwhile never uses it.
  if (!current(rt, run) || terminal(run.metadata)) {
    void rt.codeWaits.removeCodeWait(registration.handle);
    return undefined;
  }
  const wait: SentCodeWait = {
    handle: registration.handle,
    channel,
    kind,
    ...(site ? { site } : {}),
    tabId: run.live.document.tabId,
    controller: new AbortController(),
    registeredAt: Date.now(),
  };
  rt.sentCodes.set(run.metadata.id, wait);
  showSentCode(rt, wait);
  reportWait(rt, run, "registered", { channel });
  return wait;
}

/**
 * Whether this login entered a `code-destination` handler, which has the site send its code
 * (ADR 0092 amendment of 2026-12-24).
 */
export function choseDestination(run: Pick<Execution, "recipe" | "metadata">): boolean {
  return run.metadata.handlers.some(
    (entered) => run.recipe.handlers?.[entered.index]?.kind === "code-destination",
  );
}

/** Whether this login entered a `sent-code` handler, whose page asks for its code. */
const enteredSentCode = (run: Pick<Execution, "recipe" | "metadata">): boolean =>
  run.metadata.handlers.some(
    (entered) => run.recipe.handlers?.[entered.index]?.kind === "sent-code",
  );

/**
 * Whether the person was left to choose where this login's code goes, and its wait still
 * waits for the page that asks for it (ADR 0092 amendment of 2026-12-24): not once that page
 * was entered, nor once the person stopped the wait or took the page.
 */
export function personChose(rt: Runtime, run: Pick<Execution, "recipe" | "metadata">): boolean {
  const wait = rt.sentCodes.get(run.metadata.id);
  return wait?.personChooses === true && !wait.ended && !wait.typed && !enteredSentCode(run);
}

/**
 * Who chose, on the page before, where this login's code goes: the login, or the person it
 * left the choice to. The code's page then need not say the code was sent, only name no
 * authenticator app (ADR 0092 amendment of 2026-12-24).
 */
export function destinationChosen(
  rt: Runtime,
  run: Pick<Execution, "recipe" | "metadata">,
): "login" | "person" | undefined {
  if (choseDestination(run)) return "login";
  return rt.sentCodes.get(run.metadata.id)?.personChooses ? "person" : undefined;
}

/**
 * The person took the code's page of a login that left them the choice of its address: they
 * typed there, or it asks for an authenticator app's code. The wait ends on the service, and
 * its entry stays, stopped, so the login registers no other one.
 */
export function endPersonsWait(rt: Runtime, run: Execution): void {
  const wait = rt.sentCodes.get(run.metadata.id);
  if (!wait || !personChose(rt, run)) return;
  forgetSentCode(rt, run.metadata.id);
  wait.stopped = true;
  rt.sentCodes.set(run.metadata.id, wait);
}

/** How long the person's typing is watched for a wait: until it expires. */
const watchMs = (wait: SentCodeWait): number => {
  const left = wait.handle.expires + CODE_WAIT_CLOCK_SLACK_MS - Date.now();
  return Math.max(0, Math.min(Math.ceil(left), SENT_CODE_WATCH_MAX_MS));
};

/**
 * Has a page the person's choice may have led to say when they type into it, from its first
 * reading on: a code they typed and submitted before the login read that page is never
 * followed by Pateat's (`endPersonsWait`).
 */
export function watchPersonsTyping(rt: Runtime, run: Execution): void {
  const wait = rt.sentCodes.get(run.metadata.id);
  if (!wait || !personChose(rt, run)) return;
  void send(rt, run.live, {
    type: "login.sent-code.watch",
    path: pathNow(run.live),
    timeoutMs: watchMs(wait),
  }).catch(() => undefined);
}

/**
 * The `code-destination` handler whose page this login is about to leave to the person
 * because it offers no single address or number (`code-destinations`), while the tab still
 * shows the document and path it was read on.
 */
export function destinationsLeft(run: Execution) {
  const miss = run.destinationMiss;
  const { documentId } = run.live.document;
  if (miss?.documentId !== documentId) return undefined;
  const now = run.readPath?.documentId === documentId ? run.readPath.path : pathNow(run.live);
  if (now !== miss.path) return undefined;
  const handler = run.recipe.handlers?.[miss.handler];
  return handler?.kind === "code-destination" && !choseDestination(run) ? handler : undefined;
}

/**
 * Keeps, or registers, the wait of a login that left the choice of its code's address to the
 * person, before they choose, so the code of the page after it is typed (owner, 2026-12-24).
 */
export async function awaitPersonsDestination(
  rt: Runtime,
  run: Execution,
  channel: "email" | "sms",
): Promise<void> {
  if (!(await destinationWait(rt, run, channel))) return;
  const wait = rt.sentCodes.get(run.metadata.id);
  if (wait) wait.personChooses = true;
}

/**
 * Whether the login has a wait that can bring the code a `code-destination` handler has the
 * site send by `channel` (ADR 0092 amendment of 2026-12-24): its own, or a new one in place of
 * one for the other channel, registered before the judge learned the handler. None once the
 * person stopped it.
 */
export async function destinationWait(
  rt: Runtime,
  run: Execution,
  channel: "email" | "sms",
): Promise<boolean> {
  const brings = (wait: SentCodeWait | undefined) =>
    wait !== undefined && !wait.stopped && (wait.channel === "any" || wait.channel === channel);
  const wait = await registerSentCode(rt, run);
  if (!wait || wait.stopped || brings(wait)) return brings(wait);
  forgetSentCode(rt, run.metadata.id);
  return brings(await registerSentCode(rt, run));
}

/**
 * The code for a `sent-code` handler's fill (ADR 0092): the document watches the code
 * input for the person's typing, and the login holds the wait's request until the code
 * comes, the wait ends or the person types (`sentCodeTyped`). A code sent to another
 * address than the item's username is not typed. Undefined when there is none to type, the
 * attempt then ended `challenge` and its page left to the person, or no longer current.
 */
export async function sentCodeValue(
  rt: Runtime,
  run: Execution,
  operation: LoginOperation,
  authorized: Authorized,
): Promise<string | undefined> {
  const wait = rt.sentCodes.get(run.metadata.id);
  const step = operation.step;
  const field = step.kind === "fill" ? step.fields[0] : undefined;
  const leave = async (reason: string) => {
    await change(
      rt,
      run,
      {
        type: "VALUE_REJECTED",
        operationId: operation.operationId,
        document: run.live.document,
        stage: "before-fill",
        challenge: true,
      },
      undefined,
      undefined,
      undefined,
      reason,
    );
    return undefined;
  };
  // The person stopped the wait in the popup (ADR 0092): the page is theirs.
  if (wait?.stopped && !wait.delivered) {
    reportWait(rt, run, "ended", { reason: "stopped" });
    return leave("code-wait-stopped");
  }
  // A restarted worker holds no wait, nor its key: the code is the person's. A code already
  // typed is not typed again.
  if (!wait || wait.ended || wait.delivered || !rt.codeWaits || !field) {
    reportWait(rt, run, "ended", { reason: wait?.delivered ? "delivered" : "lost" });
    return leave(wait?.delivered ? "code-wait-delivered" : "code-wait-lost");
  }
  if (wait.typed) {
    reportWait(rt, run, "typed", { waitedMs: Math.max(0, Date.now() - wait.registeredAt) });
    return leave("code-typed");
  }
  // The person's typing is watched in the document the code goes to, also when the login
  // goes on in a new one while it waits.
  if (wait.watched !== run.live.document.documentId) {
    const watched = await send(rt, run.live, {
      type: "login.sent-code.watch",
      path: step.path,
      target: field.target,
      timeoutMs: watchMs(wait),
    });
    if (!current(rt, run)) return undefined;
    if ((watched as { ok?: unknown } | undefined)?.ok !== true) return leave("code-field-gone");
    wait.watched = run.live.document.documentId;
  }
  if (!wait.result) {
    const held = holdSentCode(rt, wait);
    wait.result = held;
    // An answer nothing reads, as when the tab closes meanwhile, is still told once. Once
    // it came the wait no longer waits: a Stop then answers `no-wait`.
    void held.then((answer) => {
      if (wait.result !== held) return undefined;
      wait.unread = unusedNotice(wait, answer);
      wait.arrived = true;
      showSentCode(rt, wait, false);
      return undefined;
    });
  }
  const result = await wait.result;
  // A login that goes on in another run reads the same answer there.
  if (!current(rt, run) || terminal(run.metadata)) return undefined;
  delete wait.result;
  delete wait.unread;
  // Whatever came, the wait is no longer awaited.
  showSentCode(rt, wait, false);
  const waitedMs = Math.max(0, Date.now() - wait.registeredAt);
  // The person typed or stopped the wait before the code could be typed: the page is theirs.
  const unused = () => {
    noticeSentCode(rt, wait, unusedNotice(wait, result, wait.typed ? "typed" : "stopped"));
    forgetResult(result);
    if (wait.stopped) {
      reportWait(rt, run, "ended", { reason: "stopped", waitedMs });
      return leave("code-wait-stopped");
    }
    reportWait(rt, run, "typed", { waitedMs });
    return leave("code-typed");
  };
  if (wait.typed || wait.stopped) return unused();
  if ("status" in result) {
    noticeSentCode(rt, wait, unusedNotice(wait, result));
    const reason = result.status === "failed" ? result.error : result.status;
    reportWait(rt, run, "ended", { reason, waitedMs });
    return leave(`code-wait-${reason}`);
  }
  wait.opened = true;
  // An `any` wait's value brings the code the page asks for, when the source held one.
  const code = result.kind === "code" ? result.value : result.kind === "any" ? result.value : null;
  if (code === null) {
    noticeSentCode(rt, wait, unusedNotice(wait, result, "unreadable"));
    forgetResult(result);
    reportWait(rt, run, "ended", { reason: "unreadable", waitedMs });
    return leave("code-wait-unreadable");
  }
  // The address the code went to is compared on the device only (owner, 2026-12-11 04:53
  // UTC); one that cannot be compared, as an SMS's number, is the one-wait rule's.
  const fieldId = loginUsernameFieldId(authorized.connection, run.metadata.account.itemId);
  let username: string | undefined;
  // An address that a remote vault did not give stops the login rather than typing a code
  // that may have gone to another one.
  let unread = false;
  if (fieldId)
    username = await readField(rt, run, {
      account: run.metadata.account,
      connection: authorized.connection,
      fieldId,
    }).catch((error: unknown) => {
      unread = error instanceof RemoteReadError;
      return undefined;
    });
  if (!current(rt, run)) {
    // Nothing types the code now: the popup is told, by the login's end when it still runs,
    // as another run of it may read the answer again, else at once.
    const notice = unusedNotice(wait, result);
    if (rt.sentCodes.get(run.metadata.id) === wait) wait.unread = notice;
    else noticeSentCode(rt, wait, notice);
    forgetResult(result);
    return undefined;
  }
  // The person typed in the code's inputs while the username was read: no code goes in, and
  // none teaches a sender.
  if (wait.typed || wait.stopped) return unused();
  if (unread) {
    noticeSentCode(rt, wait, unusedNotice(wait, result, "recipient-unread"));
    forgetResult(result);
    reportWait(rt, run, "ended", { reason: "recipient-unread", via: result.via, waitedMs });
    return leave("recipient-unread");
  }
  const fits = username ? recipientFits(result.recipient, username) : "unknown";
  username = "";
  if (fits === "differs") {
    noticeSentCode(rt, wait, unusedNotice(wait, result, "recipient-differs"));
    forgetResult(result);
    reportWait(rt, run, "recipient-differs", { via: result.via, waitedMs });
    return leave("recipient-differs");
  }
  const site = registrableSite(run.recipe.origin);
  const keywords = result.via === "model" ? [...(result.keywords ?? [])] : [];
  if (result.via === "model" && (result.sender || keywords.length) && site)
    wait.candidate = { site, channel: result.channel, sender: result.sender || null, keywords };
  reportWait(rt, run, "arrived", {
    channel: result.channel,
    via: result.via,
    reason: `recipient-${fits}`,
    waitedMs,
  });
  wait.delivered = true;
  wait.came = result.channel;
  const value = code;
  forgetResult(result);
  return value;
}

/**
 * The document refused to type the sent code (ADR 0092), or an authenticator app's code
 * of a login that started at its page (ADR 0049): the person typed into its inputs,
 * no watch of their typing ran there, the page no longer says a code was sent, as after
 * the person switched it to an authenticator app's code, the code holds a letter and
 * its input takes digits only (`code-letters`), or the page of a login that started there
 * now asks for more than a sign-in's code (`code-page`) or names no authenticator app any
 * more (`code-unnamed`). The page is left to them as `challenge`, and the code teaches
 * nothing. False for another failure.
 */
export async function sentCodeRefused(
  rt: Runtime,
  run: Execution,
  operation: LoginOperation,
  output: { detail?: string | undefined; mutation: "none" | "possible" },
): Promise<boolean> {
  const { detail } = output;
  if (
    detail !== "code-typed" &&
    detail !== "code-not-sent" &&
    detail !== "code-unwatched" &&
    detail !== "code-letters" &&
    detail !== "code-page" &&
    detail !== "code-unnamed"
  )
    return false;
  const wait = rt.sentCodes.get(run.metadata.id);
  if (wait) {
    delete wait.candidate;
    delete wait.learn;
    // The code came and went to the page, which refused it: the person is told once.
    if (wait.delivered)
      noticeSentCode(rt, wait, {
        channel: wait.came ?? wait.channel,
        reason:
          detail === "code-typed"
            ? "typed"
            : detail === "code-not-sent"
              ? "not-sent"
              : detail === "code-letters"
                ? "letters"
                : detail === "code-page"
                  ? "page"
                  : "unwatched",
      });
  }
  // An authenticator app's code waited for nothing: its login's own report says why.
  const awaited =
    operation.step.kind === "fill" &&
    operation.step.fields.some((field) => field.slot === SENT_CODE_HANDLER_SLOT);
  if (awaited && detail === "code-typed") reportWait(rt, run, "typed");
  else if (awaited) reportWait(rt, run, "ended", { reason: detail.slice("code-".length) });
  await change(
    rt,
    run,
    {
      type: "VALUE_REJECTED",
      operationId: operation.operationId,
      document: run.live.document,
      // The person may type between two characters of the code: part of it is in then.
      stage:
        output.mutation === "none"
          ? "before-fill"
          : loginStepEffect(operation.step) === "submit"
            ? "code-refused"
            : "after-fill",
      challenge: true,
    },
    undefined,
    detail,
  );
  return true;
}

/** Blanks what a wait's answer carried, once nothing reads it any more. */
export function forgetResult(result: CodeWaitResult): void {
  if ("status" in result) return;
  if (result.kind === "code") result.value = "";
  else if (result.kind === "link") result.url = "";
  else {
    if (result.value !== null) result.value = "";
    if (result.url !== null) result.url = "";
  }
  result.recipient = "";
  if (result.sender !== undefined) result.sender = "";
  delete result.keywords;
}

/**
 * The person typed into the code input while the login waited (ADR 0092): the wait is
 * stopped, and the login, once its fill reads why, removes it and leaves the input to them.
 * After the code came, a later fill types nothing, and the code, which the person may have
 * changed, teaches no sender. On a page the login has not entered yet, after the person chose
 * where the code goes, the wait ends at once.
 */
export function sentCodeTyped(rt: Runtime, run: Execution): void {
  if (personChose(rt, run)) {
    endPersonsWait(rt, run);
    return;
  }
  const wait = rt.sentCodes.get(run.metadata.id);
  if (!wait || wait.ended || wait.typed) return;
  wait.typed = true;
  delete wait.candidate;
  delete wait.learn;
  showSentCode(rt, wait, false);
  if (!wait.delivered) wait.controller.abort();
}

/**
 * The step at `index`, a `sent-code` handler's fill that submits or its button, submitted
 * the code Pateat typed (ADR 0092): the sender it would teach is taught if the login's next
 * result is `authenticated`. Any other submission teaches nothing.
 */
export function sentCodeSubmitted(rt: Runtime, run: Execution, index: number): void {
  const wait = rt.sentCodes.get(run.metadata.id);
  if (!wait?.candidate) return;
  const handler = attemptPlan(run.recipe, run.metadata)?.[index]?.handler;
  if (
    wait.delivered &&
    handler !== undefined &&
    run.recipe.handlers?.[handler]?.kind === "sent-code" &&
    codeStep(run.recipe, run.metadata, index) !== undefined
  )
    wait.learn = wait.candidate;
  delete wait.candidate;
}

/**
 * The login waits for the person, as for a CAPTCHA, after its code was typed: whatever
 * signs in then, the code teaches no sender (ADR 0092).
 */
export function sentCodeLeft(rt: Runtime, run: Execution): void {
  const wait = rt.sentCodes.get(run.metadata.id);
  if (!wait) return;
  delete wait.candidate;
  delete wait.learn;
}

/** The states a login passes from its code's submission to its result. */
const toResult = new Set(["awaiting-result", "reconciling", "authenticated"]);
/** And from the code's fill to its submission, a retried click included. */
const toSubmission = new Set([
  "ready",
  "executing",
  "submit-intent",
  "retryable",
  "awaiting-result",
  "reconciling",
]);

/**
 * After each change of a login with a wait (ADR 0092): a sender is taught only when the
 * login reaches `authenticated` straight from the submission of the code Pateat typed, so
 * a code refused, shown again, never typed or left to the person, or a login that went on
 * to another step, teaches nothing. A login that ended or is left to the person ends its
 * wait (`settleSentCode`).
 */
export async function sentCodeChanged(rt: Runtime, run: Execution): Promise<void> {
  const wait = rt.sentCodes.get(run.metadata.id);
  if (!wait) return;
  const { state } = run.metadata;
  if (wait.learn && (!toResult.has(state) || idle(run.metadata))) delete wait.learn;
  if (wait.candidate && (!toSubmission.has(state) || idle(run.metadata))) delete wait.candidate;
  // A link the person is asked about opens only while the login is watched on its page.
  if (wait.offer && state !== "watching") {
    dropLinkOffer(wait);
    showSentCode(rt, wait);
  }
  // A wait that brings a sign-in link stays while its login is watched on the link's page,
  // which the person cannot fill (ADR 0092, delivery 8); it ends with the login.
  const linkWatched = wait.link === true && !terminal(run.metadata) && state === "watching";
  // So does one whose code comes once the person chose where it goes, and the entry of one
  // they stopped, so the login registers no other.
  const choosing = !terminal(run.metadata) && (personChose(rt, run) || wait.stopped === true);
  if ((terminal(run.metadata) || idle(run.metadata)) && !linkWatched && !choosing)
    await settleSentCode(rt, run);
}

/**
 * Ends the login's wait on the service once the login is over or left to the person:
 * acknowledged when a code of it was opened, else removed, and the entry goes. A completed
 * login whose own typed code was its last submission learns the code's sender (ADR 0092,
 * Learned senders).
 */
async function settleSentCode(rt: Runtime, run: Execution): Promise<void> {
  const wait = rt.sentCodes.get(run.metadata.id);
  if (!wait) return;
  const learn =
    run.metadata.state === "authenticated" && !run.metadata.unconfirmed ? wait.learn : undefined;
  if (!terminal(run.metadata) && idle(run.metadata)) wait.left = true;
  forgetSentCode(rt, run.metadata.id);
  if (learn) await learnSender(rt, run, learn);
}

/**
 * Drops a login's wait once its login left `rt.attempts` or ended: removed on the service,
 * or acknowledged when a code of it was opened, as nothing types its code; with it go the
 * answer it held and any sender it would teach.
 */
export function forgetSentCode(rt: Runtime, attemptId: string, closed = false): void {
  const wait = rt.sentCodes.get(attemptId);
  if (!wait) return;
  if (closed) wait.closed = true;
  showSentCode(rt, wait, false);
  rt.sentCodes.delete(attemptId);
  // A code that came and that nothing read, as after its tab closed (ADR 0092), says the
  // tab closed only when it did (ADR 0092 amendment of 2026-12-18).
  if (wait.unread) noticeSentCode(rt, wait, wait.unread);
  delete wait.result;
  delete wait.candidate;
  delete wait.learn;
  if (wait.ended) return;
  wait.ended = true;
  if (wait.removed) return;
  wait.controller.abort();
  if (wait.opened) {
    void rt.codeWaits?.ackCodeWait(wait.handle);
    return;
  }
  // A code the service gave the wait as its held request was ended, as by the person's
  // typing or a closed tab, is told too (ADR 0092).
  void rt.codeWaits
    ?.removeCodeWait(wait.handle)
    .then((given) => {
      if (given) noticeSentCode(rt, wait, givenNotice(wait));
      return undefined;
    })
    .catch(() => undefined);
}

/**
 * Drops the waits of logins that are gone: neither run in a tab nor kept, not yet ended,
 * in the tabs' records, as after a path that let its login go without ending it.
 */
export function sweepSentCodes(rt: Runtime): void {
  if (!rt.sentCodes.size) return;
  const kept = (wait: SentCodeWait | undefined) =>
    wait?.personChooses === true || wait?.stopped === true;
  const live = new Set([
    ...[...rt.attempts.values()].map((run) => run.metadata.id),
    ...[...rt.persisted.values()]
      .filter(
        (metadata) =>
          !terminal(metadata) &&
          // One left to the person keeps the wait of their choice, and a Stop.
          (!idle(metadata) || kept(rt.sentCodes.get(metadata.id))),
      )
      .map((metadata) => metadata.id),
  ]);
  for (const id of [...rt.sentCodes.keys()]) if (!live.has(id)) forgetSentCode(rt, id);
}

/**
 * The entries a learned code teaches: its sender and its keywords, each checked by the
 * contract, and each keyword also by the rule of what is learned (`codeKeywordAllowed`);
 * those they refuse are left out.
 */
function learnedEntries(learn: SentCodeLearn, learnedAt: string): LearnedCodeEntry[] {
  const { site, channel } = learn;
  const sender =
    learn.sender === null
      ? undefined
      : v.safeParse(codeSenderSchema, {
          site,
          channel,
          sender: channel === "email" ? learn.sender.toLowerCase() : learn.sender.trim(),
          learnedAt,
        });
  const keywords = learn.keywords
    .map(normalizeCodeKeyword)
    .filter(codeKeywordAllowed)
    .map((keyword) => v.safeParse(codeKeywordEntrySchema, { site, channel, keyword, learnedAt }));
  return [sender, ...keywords].flatMap((entry) => (entry?.success ? [entry.output] : []));
}

/**
 * Adds the sender and the keywords that name the site to the owner's synced `codeSenders`
 * (ADR 0092, Learned senders and keywords), saved at once and uploaded like an SSO mapping
 * (ADR 0085), so its later codes for the site match without a model call. An entry the
 * list refuses is left out; when none is left, or the entries would push the settings
 * document over its cap, nothing is learned. The log says why, and how many keywords were
 * learned, never the sender or a keyword.
 */
async function learnSender(rt: Runtime, run: Execution, learn: SentCodeLearn): Promise<void> {
  const entries = learnedEntries(learn, new Date().toISOString());
  if (!entries.length) {
    reportWait(rt, run, "not-learned", { channel: learn.channel, reason: "sender-invalid" });
    return;
  }
  if (!rt.settings.update) {
    reportWait(rt, run, "not-learned", { channel: learn.channel, reason: "no-settings" });
    return;
  }
  let refused: string | undefined;
  try {
    await rt.settings.update(undefined, "code-sender", (snapshot) => {
      const codeSenders = entries.reduce(learnCodeSender, snapshot.settings.codeSenders ?? []);
      const settings = { ...snapshot.settings, codeSenders };
      if (settingsDocumentBytes(exportedSettings(settings)) > MAX_SETTINGS_DOCUMENT_BYTES) {
        refused = "settings-limit";
        throw new Error(refused);
      }
      return { ...snapshot, settings };
    });
  } catch {
    reportWait(rt, run, "not-learned", {
      channel: learn.channel,
      reason: refused ?? "save-failed",
    });
    return;
  }
  const keywords = entries.filter((entry) => "keyword" in entry).length;
  reportWait(rt, run, "learned", {
    channel: learn.channel,
    via: "model",
    ...(keywords ? { keywords } : {}),
  });
}

/**
 * Whether a new document of the tab replaced the page while the login's `sent-code` fill
 * still waited for its code (ADR 0092): nothing went to the page. A worker that restarted
 * holds no wait and cannot tell, nor can a fill whose code the person typed.
 */
export function codeUnsent(
  rt: Runtime,
  recipe: LoginRecipe,
  previous: LoginAttemptMetadata,
  document: LoginDocument,
): boolean {
  if (previous.document.documentId === document.documentId) return false;
  if (previous.operationKind !== "fill" || previous.operationId === undefined) return false;
  const handler = attemptPlan(recipe, previous)?.[previous.stepIndex]?.handler;
  if (handler === undefined || recipe.handlers?.[handler]?.kind !== "sent-code") return false;
  const wait = rt.sentCodes.get(previous.id);
  // A code the person typed may have gone in and been submitted by the page itself.
  return wait !== undefined && !wait.delivered && !wait.typed;
}

/**
 * The login as it stood when a new document of its tab replaced the page (ADR 0092): a
 * `sent-code` fill still waiting for its code sent nothing to the page, so the page
 * submitted no code by itself, as one the person left for another does. Its fill failed
 * with nothing sent and is tried again, rather than read as a code the page submitted
 * (ADR 0027) or one that may have been. A worker that restarted holds no wait and cannot
 * tell, nor can a fill whose code the person typed: the login stands as it was.
 */
export function unsentCode(
  rt: Runtime,
  recipe: LoginRecipe,
  previous: LoginAttemptMetadata,
  document: LoginDocument,
): LoginAttemptMetadata {
  if (!codeUnsent(rt, recipe, previous, document) || previous.operationId === undefined)
    return previous;
  return transitionLoginAttempt(previous, {
    type: "FAILED",
    reason: "timeout",
    mutation: "none",
    operationId: previous.operationId,
    document: previous.document,
  });
}
