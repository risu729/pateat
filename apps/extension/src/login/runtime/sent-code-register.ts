import {
  attemptPlan,
  loginStepEffect,
  parseAttemptMetadata,
  type LocalSettings,
  type LoginAttemptMetadata,
  type LoginRecipe,
} from "@pateat/contracts";
import { registrableSite } from "@pateat/contracts/site";
import * as v from "valibot";
import {
  chosenLinkDomains,
  learnedCodeWaitSenders,
  type CodeWaitKind,
} from "../../service/code-waits";
import type { CodeWaitChannel } from "../code-wait-wire";
import { titleReplySchema } from "../wire";
import { current, save, send } from "./attempt";
import { idle, terminal } from "./attempt-state";
import { confirmCodeIn, endConfirmCodes, type ConfirmCodeWait } from "./confirm-code-wait";
import {
  beyondLink,
  forgetSentCode,
  reportWait,
  sweepSentCodes,
  type SentCodeWait,
} from "./sent-code";
import { dropLinkOffer, givenNotice, noticeSentCode, showSentCode } from "./sent-code-shown";
import { followsSentLink } from "./sent-route";
import type { Runtime } from "./state";
import { heldSettings } from "./plan-2";
import type { Execution, LiveDocument } from "./types";

// When a login's wait for a code sent to the person is registered, and for what (ADR 0092):
// before the click that leads to a code page the recipe knows, on such a page, or, before any
// page is known to ask for one, beside each click of the login that goes to the site.

/**
 * The channel a login's wait asks for: `any` for a recipe with a `sent-code` handler, as a site
 * may send one page's code by SMS at one login and by email at the next, so the channel the
 * judge read once says nothing of this login's (ADR 0092 amendment of 2026-12-27). Without one,
 * that of the choice Pateat makes itself: the one every `code-destination` handler names, email
 * for an `email-code` one. Undefined for a recipe with none of them.
 */
export function sentCodeChannel(recipe: LoginRecipe): "email" | "sms" | "any" | undefined {
  const channels = new Set(
    (recipe.handlers ?? []).flatMap((handler) =>
      handler.kind === "email-code"
        ? ["email" as const]
        : handler.kind === "sent-code"
          ? ["email" as const, "sms" as const]
          : handler.kind === "code-destination"
            ? [handler.channel]
            : [],
    ),
  );
  if (!channels.size) return undefined;
  return channels.size === 1 ? [...channels][0] : "any";
}

/**
 * The channel this login's wait asks for: a mail alone once Pateat chose one on a page that
 * offers it (`codeBy`, ADR 0092 amendment of 2026-12-30), else {@link sentCodeChannel}'s.
 */
const codeChannelOf = ({
  recipe,
  metadata,
}: Pick<Execution, "recipe" | "metadata">): CodeWaitChannel | undefined =>
  metadata.codeBy ?? sentCodeChannel(recipe);

/**
 * What a login's wait asks for (ADR 0092): on the `sent` route (delivery 8), a `link` when
 * the recipe knows only a page that says a link was sent, a `code` when it knows only code
 * pages, and either (`any`) when it knows both or neither yet, as on its first run, where the
 * press comes before the judge names the next page. A code is taken on
 * {@link codeChannelOf}'s channel, and a link comes only by email, so an `any` wait is on
 * `email` only when that is email too. On another route, a code, and a known page's link where
 * the login follows one ({@link followsSentLink}). Undefined for a login on another route whose
 * recipe has no such handler.
 */
export function sentWaitOf(
  run: Pick<Execution, "recipe" | "metadata">,
): { kind: CodeWaitKind; channel: CodeWaitChannel } | undefined {
  const codes = codeChannelOf(run);
  const links =
    followsSentLink(run) && (run.recipe.handlers ?? []).some((handler) => handler.kind === "link");
  if (run.metadata.route !== "sent" && !links)
    return codes === undefined ? undefined : { kind: "code", channel: codes };
  if (links && codes === undefined) return { kind: "link", channel: "email" };
  if (codes !== undefined && !links) return { kind: "code", channel: codes };
  return { kind: "any", channel: codes === "email" ? "email" : "any" };
}

/**
 * What the plan step at `index` is when it is the last step of the login's route that goes to
 * the site: its last `submit`, or, on a route that submits nothing, its last `advance`, as
 * Vercel's "Continue with Email" below the address alone (ADR 0092 amendment of 2026-12-25).
 */
function lastPress(run: Execution, index: number): "submit" | "advance" | undefined {
  // The steps from the login's stop on never run, as the password's of an item without one.
  const effects = (attemptPlan(run.recipe, run.metadata) ?? [])
    .slice(0, run.metadata.stopAt)
    .map((entry) => (entry.handler === undefined ? loginStepEffect(entry.step) : undefined));
  const effect = effects.includes("submit") ? "submit" : "advance";
  return index >= 0 && effects.lastIndexOf(effect) === index ? effect : undefined;
}

/** A login that only fills, or whose page another login's hop fills, never reaches a code page. */
const fillsOnly = ({ metadata }: Execution): boolean =>
  metadata.fillOnly === true || metadata.signInFill === true || metadata.ssoHandoff === true;

/**
 * Whether the plan step at `index` is the click that leads to a `sent-code` handler's page
 * (ADR 0092, "When it is registered"): the route's last step that submits, as a password
 * page's submit, in a login that may enter the handler after it, or its last that advances
 * when none submits ({@link lastPress}), or the `sent` route's press, which makes the site
 * send its mail (delivery 8). A login that starts at the
 * handler itself (ADR 0049 amendment of 2026-12-24) registers before its first step, the
 * code's fill. A fill-only login, a sign-in fill and a hand-off never reach it.
 */
export function leadsToSentCode(run: Execution, index: number): boolean {
  if (sentWaitOf(run) === undefined || fillsOnly(run)) return false;
  const { startHandler, startStep } = run.metadata;
  if (
    startHandler !== undefined &&
    index === startStep &&
    run.recipe.handlers?.[startHandler]?.kind === "sent-code"
  )
    return true;
  return lastPress(run, index) !== undefined;
}

/**
 * Whether the plan step at `index` is a click from which on a password login waits for a code
 * before any page asks for one (ADR 0092, owner, 2026-12-26): each of its own steps that goes
 * to the site, the address's "Continue" as well as the password's submit, whatever page the
 * recipe expects next. Each starts the wait anew (`awaitFirstCode`), so one that only goes on
 * after a submit does not count: the code the submit sent may still come.
 */
export function mayLeadToFirstCode(run: Execution, index: number): boolean {
  if (run.metadata.route !== "password" || fillsOnly(run)) return false;
  // A wait for a link is registered where the recipe says one is sent.
  if ((sentWaitOf(run)?.kind ?? "code") !== "code") return false;
  if (run.metadata.stopAt !== undefined && index >= run.metadata.stopAt) return false;
  const effects = (attemptPlan(run.recipe, run.metadata) ?? []).map((entry) =>
    entry.handler === undefined ? loginStepEffect(entry.step) : undefined,
  );
  const effect = effects[index];
  return (
    effect === "submit" || (effect === "advance" && !effects.slice(0, index).includes("submit"))
  );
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

/** What a wait is registered with, for a login or for a page after one. */
export type WaitAsk = {
  /** The wait's key in `Runtime.sentCodes`. */
  id: string;
  origin: string;
  /** The page's title, or "" for none. */
  title: string;
  kind: CodeWaitKind;
  channel: CodeWaitChannel;
  codeLength?: number;
  /** When the page that says its code was sent was requested. */
  sentSince?: number;
  tabId: number;
  /** The person does not see it until a page asks for the code. */
  first?: true;
  confirm?: ConfirmCodeWait;
  /** The wait it takes the place of, which stands until this one is registered. */
  replaces?: SentCodeWait;
  /** What the wait carries on from that one, or is for, from its first moment on. */
  marks?: Pick<SentCodeWait, "link" | "scope" | "beyond" | "operator" | "personChooses">;
  /** Whether it is still wanted once the service answered. */
  stands: () => boolean;
  report: (outcome: "registered" | "unavailable" | "failed", detail: { reason?: string }) => void;
};

/**
 * Asks the service for a wait, with the site's senders from the synced settings (ADR 0092).
 * Undefined, after a log line, when none can be registered: no paired service, no
 * registrable site, or a refusal; and when nothing wants it any more (`stands`), the wait
 * then removed again.
 */
export async function registerWait(rt: Runtime, ask: WaitAsk): Promise<SentCodeWait | undefined> {
  if (!rt.codeWaits) return undefined;
  const { kind, channel, first } = ask;
  // Only the settings are read here, so any vault metadata will do.
  const settings = await heldSettings(rt).catch(() => undefined);
  const site = registrableSite(ask.origin);
  const registration = await rt.codeWaits.registerCodeWait({
    origin: ask.origin,
    title: ask.title,
    channel,
    kind,
    ...(ask.codeLength === undefined ? {} : { codeLength: ask.codeLength }),
    ...(ask.sentSince === undefined ? {} : { sentSince: ask.sentSince }),
    ...(site && settings?.ok
      ? { senders: waitSenders(settings.snapshot.settings, site, kind) }
      : {}),
  });
  if (registration.kind !== "registered") {
    // Without a paired service every password login would say so.
    if (!first || registration.kind !== "unavailable")
      ask.report(registration.kind === "failed" ? "failed" : "unavailable", {
        reason:
          registration.kind === "rejected"
            ? "rejected"
            : registration.kind === "failed"
              ? registration.error
              : registration.reason,
      });
    return undefined;
  }
  const wait: SentCodeWait = {
    handle: registration.handle,
    channel,
    kind,
    ...(first ? { first } : {}),
    ...(ask.confirm ? { confirm: ask.confirm } : {}),
    ...(site ? { site } : {}),
    ...ask.marks,
    tabId: ask.tabId,
    controller: new AbortController(),
    registeredAt: Date.now(),
  };
  // A login that ended meanwhile never uses it; a code that already came is told, as one of
  // a wait that ends is (`forgetSentCode`).
  if (!ask.stands()) {
    void rt.codeWaits
      .removeCodeWait(wait.handle)
      .then((given) => {
        if (given) noticeSentCode(rt, wait, givenNotice(wait));
        return undefined;
      })
      .catch(() => undefined);
    return undefined;
  }
  if (ask.replaces) forgetSentCode(rt, ask.id);
  rt.sentCodes.set(ask.id, wait);
  showSentCode(rt, wait);
  ask.report("registered", {});
  return wait;
}

/** The record of the login with this ID, whichever run it goes on in, unless it ended. */
function goingOn(rt: Runtime, id: string): LoginAttemptMetadata | undefined {
  const now =
    [...rt.attempts.values()].find((other) => other.metadata.id === id)?.metadata ??
    [...rt.persisted.values()].find((metadata) => metadata.id === id);
  return now && !terminal(now) ? now : undefined;
}

/**
 * Registers a wait that takes the place of the login's `old` one, which stands until then: one
 * that cannot be registered leaves the old as it was, and a page read meanwhile finds it and
 * awaits this one (`registerSentCode`). It is registered for the login, not for the document it
 * runs in, as the page after a mailed link may be a new one. Undefined, with nothing changed,
 * also once the old one ended, was stopped or no longer `fits`.
 */
async function replaceWait(
  rt: Runtime,
  run: Execution,
  old: SentCodeWait,
  asked: { kind: CodeWaitKind; channel: CodeWaitChannel },
  marks: NonNullable<WaitAsk["marks"]>,
  fits: () => boolean = () => true,
): Promise<SentCodeWait | undefined> {
  const { id } = run.metadata;
  const stands = () =>
    rt.sentCodes.get(id) === old && !old.stopped && fits() && goingOn(rt, id) !== undefined;
  const next = register(rt, run, asked, stands, { replaces: old, marks }).catch(() => undefined);
  old.next = next;
  const wait = await next;
  if (old.next === next) delete old.next;
  return wait;
}

/**
 * How long before the service ends it a wait the person's step still holds is registered anew:
 * more than the minute a CAPTCHA wait's round may last, so a press right after the CAPTCHA
 * passed still leaves the code minutes to come.
 */
export const HELD_WAIT_RENEW_MS = 5 * 60_000;

/**
 * Registers anew the login's wait while the person's step holds the press that makes the site
 * send its code, as a press held under a CAPTCHA or a result that waits over one (ADR 0029
 * amendment of 2026-12-26, ADR 0092): the service keeps a wait ten minutes from its
 * registration (`CODE_WAIT_MS`), and the person may solve the CAPTCHA, and the site send the
 * code, much later. Only once less than `HELD_WAIT_RENEW_MS` is left, and not for a wait no
 * page asked for yet, one the person stopped, one that brought its code or link, or one being
 * replaced already.
 */
export async function renewHeldWait(rt: Runtime, run: Execution): Promise<void> {
  const wait = rt.sentCodes.get(run.metadata.id);
  if (
    !wait ||
    wait.first ||
    wait.confirm ||
    wait.ended ||
    wait.stopped ||
    wait.next ||
    wait.arrived ||
    wait.delivered ||
    wait.handle.expires - Date.now() > HELD_WAIT_RENEW_MS
  )
    return;
  const { link, scope, beyond, operator, personChooses } = wait;
  await replaceWait(
    rt,
    run,
    wait,
    { kind: wait.kind, channel: wait.channel },
    {
      ...(link ? { link } : {}),
      ...(scope ? { scope } : {}),
      ...(beyond ? { beyond } : {}),
      ...(operator === undefined ? {} : { operator }),
      ...(personChooses ? { personChooses } : {}),
    },
    () => !wait.arrived && !wait.delivered && !wait.ended,
  );
}

/**
 * Widens the login's wait for a link alone to one that takes a code too, once its page
 * went on to one that may ask for a code (ADR 0092 amendment of 2026-12-25): a site may send
 * that code before the judge names the page, and fumi offers a source once. The new wait still
 * takes the link, as the page may only have added a code's input beside it. Undefined, with the
 * wait left as it is, for one that takes both, that already answered, or whose link the person
 * is asked about.
 */
export async function widenLinkWait(
  rt: Runtime,
  run: Execution,
): Promise<SentCodeWait | undefined> {
  const wait = rt.sentCodes.get(run.metadata.id);
  if (!wait || !beyondLink(rt, run) || wait.kind !== "link" || wait.next) return undefined;
  const fits = () => !wait.arrived && !wait.foreign && !wait.delivered;
  if (!fits()) return undefined;
  const { scope, beyond, operator } = wait;
  return replaceWait(
    rt,
    run,
    wait,
    { kind: "any", channel: run.metadata.codeBy ?? "any" },
    {
      link: true,
      ...(scope ? { scope } : {}),
      ...(beyond ? { beyond } : {}),
      ...(operator === undefined ? {} : { operator }),
    },
    fits,
  );
}

/**
 * The title of the page a wait is registered on and, for one that says its code was sent
 * already, when the page was requested, if the person pressed nothing on it since (ADR 0092
 * amendment of 2026-12-25).
 */
export async function pageOfWait(
  rt: Runtime,
  live: LiveDocument,
  sent: boolean,
): Promise<Pick<WaitAsk, "title" | "sentSince">> {
  const said = v.safeParse(
    titleReplySchema,
    await send(rt, live, { type: "login.title" }).catch(() => undefined),
  );
  if (!said.success) return { title: "" };
  const { title, age } = said.output;
  return { title, ...(sent && age !== undefined ? { sentSince: Date.now() - age } : {}) };
}

/** Whether the login stands at the `sent-code` handler it starts at, before its first step. */
const startsAtSentCode = ({ recipe, metadata }: Execution): boolean =>
  metadata.startHandler !== undefined &&
  metadata.stepIndex === metadata.startStep &&
  recipe.handlers?.[metadata.startHandler]?.kind === "sent-code";

/**
 * A login that starts at the code page a `confirm-start` wait was registered on takes the wait
 * over, before it ends the site's others: `registerSentCode` finds it as the login's own. One
 * of another account, or in another document, is left to end.
 */
export function takeStartWait(rt: Runtime, run: Execution): void {
  const { document } = run.live;
  const wait = confirmCodeIn(rt, document.tabId);
  if (wait?.confirm.reason !== "confirm-start" || !startsAtSentCode(run)) return;
  const { confirm } = wait;
  const { connectionId, itemId } = confirm.account.account;
  if (
    confirm.document.documentId !== document.documentId ||
    connectionId !== run.metadata.account.connectionId ||
    itemId !== run.metadata.account.itemId
  )
    return;
  clearTimeout(confirm.timer);
  rt.sentCodes.delete(confirm.id);
  delete (wait as SentCodeWait).confirm;
  rt.sentCodes.set(run.metadata.id, wait);
}

/** The login's own wait (`registerWait`), with its page's title and the recipe's site. */
async function register(
  rt: Runtime,
  run: Execution,
  { kind, channel }: { kind: CodeWaitKind; channel: CodeWaitChannel },
  stands: () => boolean,
  { first, replaces, marks }: Pick<WaitAsk, "first" | "replaces" | "marks"> = {},
): Promise<SentCodeWait | undefined> {
  if (!rt.codeWaits) return undefined;
  const page = await pageOfWait(
    rt,
    run.live,
    // A code page drawn late: its mail may have come before the page.
    startsAtSentCode(run) || run.lateCode === true,
  );
  return registerWait(rt, {
    id: run.metadata.id,
    origin: run.recipe.origin,
    ...page,
    kind,
    channel,
    tabId: run.live.document.tabId,
    ...(first ? { first } : {}),
    ...(replaces ? { replaces } : {}),
    ...(marks ? { marks } : {}),
    stands,
    report: (outcome, detail) =>
      reportWait(rt, run, outcome, {
        channel,
        ...(outcome === "registered" && first ? { reason: "first" } : detail),
      }),
  });
}

/**
 * The login's wait, registered now when it has none. One registered before the login knew
 * its code page (`awaitFirstCode`) is that page's from here on: it takes only a code of
 * {@link codeChannelOf}'s channel, and the person sees it.
 */
export async function registerSentCode(
  rt: Runtime,
  run: Execution,
  /** The page the login reached says a link was sent, so a wait for one is right. */
  onLinkPage = false,
  /** What a new wait takes instead: the channel Pateat is about to ask by, or the person's. */
  chosen?: CodeWaitChannel,
): Promise<SentCodeWait | undefined> {
  const pending = rt.firstCodes.get(run.metadata.id);
  if (pending) {
    await pending.done;
    if (!current(rt, run)) return undefined;
  }
  // One that takes the place of the login's own is awaited, so no second one stands beside it.
  const replacing = rt.sentCodes.get(run.metadata.id)?.next;
  if (replacing) {
    await replacing;
    if (!current(rt, run)) return undefined;
  }
  sweepSentCodes(rt);
  const wanted = sentWaitOf(run);
  const asked = wanted && chosen ? { ...wanted, channel: chosen } : wanted;
  const known = rt.sentCodes.get(run.metadata.id);
  let afterLink = false;
  if (known?.first && asked) {
    // One that takes a code alone never brings the link its page now says was sent.
    const brings = known.kind !== "code" || asked.kind === "code";
    if (brings && !known.ended && Date.now() < known.handle.expires) {
      delete known.first;
      known.channel = asked.channel;
      showSentCode(rt, known);
      return known;
    }
    forgetSentCode(rt, run.metadata.id);
  } else if (
    !onLinkPage &&
    (known?.kind === "link" || known?.link) &&
    !known.stopped &&
    asked &&
    asked.kind !== "link"
  ) {
    // The link page went on to one that asks for a code. A wait that takes either and still
    // waits, or holds the code already, is this page's from here on (ADR 0092 amendment of
    // 2026-12-25); one for a link alone, or whose link was opened, never brings it.
    const spent = known.arrived === true && known.result === undefined;
    if (
      known.kind === "any" &&
      !known.ended &&
      !known.delivered &&
      !spent &&
      Date.now() < known.handle.expires
    ) {
      dropLinkOffer(known);
      known.personChooses = true;
      delete known.link;
      delete known.scope;
      delete known.beyond;
      delete known.kept;
      known.channel = codeChannelOf(run) ?? known.channel;
      showSentCode(rt, known, !known.arrived);
      return known;
    }
    afterLink = known.link === true;
    forgetSentCode(rt, run.metadata.id);
  } else if (
    known &&
    (known.stopped || (!known.ended && (known.arrived || Date.now() < known.handle.expires)))
  ) {
    // A wait the person stopped stays, so its handler leaves the page to them (ADR 0092). One
    // whose time on the service ran out, as while its press was held for a CAPTCHA, is
    // registered anew, unless its code or link came already.
    return known;
  }
  if (asked === undefined) return undefined;
  dropFirstCodes(rt, run);
  const wait = await register(
    rt,
    run,
    asked,
    () => current(rt, run) && !terminal(run.metadata),
    // Its page then need not say that the code was sent (`destinationChosen`).
    afterLink ? { marks: { personChooses: true } } : {},
  );
  // One whose registration ended meanwhile.
  if (wait) dropFirstCodes(rt, run);
  return wait;
}

/**
 * Drops the waits of other logins of the site that no page asked for yet, and those of its
 * pages after a login (`confirm`): a code that fits two waits is given to neither, and this
 * login's page asks for it while theirs only may.
 */
function dropFirstCodes(rt: Runtime, run: Execution): void {
  const site = registrableSite(run.recipe.origin);
  endConfirmCodes(rt, { site }, "login");
  for (const [id, wait] of rt.sentCodes)
    if (wait.first && site !== undefined && wait.site === site) forgetSentCode(rt, id);
}

/**
 * Drops the wait that an earlier click of the login registered before any page asked for a
 * code (`awaitFirstCode`), as the login's next click to the site gets its own: a code sent
 * before the password is not the one asked for after it, and two codes would spoil one wait.
 * That of a login that starts at the code page (`takeStartWait`) is the page's and stays.
 */
export function dropEarlierWait(rt: Runtime, run: Execution): void {
  const { id } = run.metadata;
  if (startsAtSentCode(run)) return;
  if (rt.firstCodes.has(id) || rt.sentCodes.get(id)?.first) forgetSentCode(rt, id);
}

/**
 * How many waits that no page asked for yet may stand at once in this browser: half of the
 * eight the service holds for one owner over all browsers, so that many tabs logging in
 * together leave room for the waits of known code pages.
 */
export const MAX_FIRST_CODE_WAITS = 4;

/**
 * Whether the wait of a login of the site stands. That of a page after a login (`confirm`) is
 * none: it gives way to one.
 */
export const loginCodeWaits = (rt: Runtime, site: string): boolean =>
  [...rt.sentCodes.values()].some((wait) => !wait.confirm && !wait.ended && wait.site === site);

/**
 * Registers a wait before any page is known to ask for a code, beside a click that may lead to
 * one (`mayLeadToFirstCode`, ADR 0092 amendments of 2026-12-25 and 2026-12-26): a site can send its
 * code before the judge names the page, and fumi offers a source once. The click does not
 * wait for it, and the person does not see it, as most logins send no code. It ends with its
 * login, or once the login is left to the person, as any wait does (`sentCodeChanged`). None
 * beside another wait of the site: a code that fits both would be given to neither.
 */
export function awaitFirstCode(rt: Runtime, run: Execution): void {
  const { id } = run.metadata;
  if (!rt.codeWaits) return;
  dropEarlierWait(rt, run);
  if (rt.sentCodes.has(id)) return;
  sweepSentCodes(rt);
  // A page after a login gives way to a login of its site (ADR 0035, 2026-12-25).
  endConfirmCodes(rt, { site: registrableSite(run.recipe.origin) }, "login");
  const standing = [...rt.sentCodes.values()].filter((wait) => wait.first && !wait.ended).length;
  if (standing + rt.firstCodes.size >= MAX_FIRST_CODE_WAITS) return;
  const site = registrableSite(run.recipe.origin);
  if (site === undefined || loginCodeWaits(rt, site)) return;
  // The click may bring a new document, on which the login goes on in another run.
  const stands = () => {
    if (rt.firstCodes.get(id)?.done !== done || loginCodeWaits(rt, site)) return false;
    const now = goingOn(rt, id);
    return now !== undefined && !idle(now);
  };
  const channel = sentWaitOf(run)?.channel ?? "any";
  const done: Promise<unknown> = register(rt, run, { kind: "code", channel }, stands, {
    first: true,
  })
    .then((wait) => {
      // One that a page after a login started meanwhile.
      if (wait) endConfirmCodes(rt, { site }, "login");
      return undefined;
    })
    .catch(() => undefined)
    .finally(() => {
      if (rt.firstCodes.get(id)?.done === done) rt.firstCodes.delete(id);
    });
  rt.firstCodes.set(id, { site, done });
}

/**
 * Has the login's wait take a code by either channel, as the person, who chooses where it goes,
 * may take the phone (ADR 0092 amendment of 2026-12-30). One the service holds for one channel
 * alone stands until the new one is registered.
 */
export async function awaitPersonsChannel(
  rt: Runtime,
  run: Execution,
  wait: SentCodeWait,
): Promise<void> {
  wait.personChooses = true;
  if (wait.handle.channel === "any" || wait.arrived || wait.ended) return;
  await replaceWait(
    rt,
    run,
    wait,
    { kind: wait.kind, channel: "any" },
    { personChooses: true },
    () => !wait.arrived && !wait.ended,
  );
}

/**
 * Keeps, or registers, the wait of a login that left the choice of its code's address to the
 * person, before they choose, so the code of the page after it is typed (owner, 2026-12-24),
 * whichever way they take ({@link awaitPersonsChannel}).
 */
export async function awaitPersonsDestination(rt: Runtime, run: Execution): Promise<void> {
  // A mail that Pateat chose on the page before no longer decides how the code comes.
  if (run.metadata.codeBy) {
    run.metadata = parseAttemptMetadata({ ...run.metadata, codeBy: undefined });
    await save(rt, run);
  }
  const wait = await registerSentCode(rt, run, false, "any");
  if (wait && !wait.stopped) await awaitPersonsChannel(rt, run, wait);
}

/**
 * Pateat opened the login's mailed link, and the recipe knows a page that asks for a code,
 * which the site may send as soon as the link is opened, as Beem's SMS (ADR 0092 amendment of
 * 2026-12-25): the wait for the link gives way at once to one for that code, kept while the
 * login is watched as after the person's choice of an address.
 */
export async function awaitCodeAfterLink(rt: Runtime, run: Execution): Promise<void> {
  const { id } = run.metadata;
  const channel = codeChannelOf(run);
  await rt.sentCodes.get(id)?.next;
  const link = rt.sentCodes.get(id);
  if (channel === undefined || !link?.link || !link.delivered || link.stopped) return;
  dropFirstCodes(rt, run);
  await replaceWait(rt, run, link, { kind: "code", channel }, { personChooses: true });
}

/** Whether the wait stands and takes a code sent by `channel`. */
const brings = (wait: SentCodeWait | undefined, channel: "email" | "sms") =>
  wait !== undefined && !wait.stopped && (wait.channel === "any" || wait.channel === channel);

/**
 * Whether the login has a wait that can bring the code a `code-destination` handler has the
 * site send by `channel` (ADR 0092 amendment of 2026-12-24): its own, or a new one in place of
 * one for the other channel, registered before the judge learned the handler. `chosen` is the
 * channel of the option the page now offers, where it is another than the handler's
 * (amendment of 2026-12-30). None once the person stopped it.
 */
export async function destinationWait(
  rt: Runtime,
  run: Execution,
  channel: "email" | "sms",
  chosen?: "email" | "sms",
): Promise<boolean> {
  const by = chosen ?? channel;
  const wait = await registerSentCode(rt, run, false, chosen);
  if (!wait || wait.stopped || brings(wait, by)) return brings(wait, by);
  forgetSentCode(rt, run.metadata.id);
  return brings(await registerSentCode(rt, run, false, chosen), by);
}

/**
 * Whether another login of the site waits for a code: one sent now could be either's. One whose
 * time on the service ran out takes none any more (amendment of 2026-12-30), and that of a page
 * after a login (`confirm`) gives way instead (`dropFirstCodes`).
 */
function anotherWaits(rt: Runtime, run: Execution): boolean {
  const site = registrableSite(run.recipe.origin);
  return [...rt.sentCodes].some(
    ([id, wait]) =>
      id !== run.metadata.id &&
      site !== undefined &&
      wait.site === site &&
      !wait.first &&
      !wait.confirm &&
      !wait.ended &&
      !wait.stopped &&
      Date.now() < wait.handle.expires,
  );
}

/**
 * The same for the button of a page that takes the code itself (ADR 0092 amendment of
 * 2026-12-25), with a new wait each time: the one the login had since its password may hold a
 * code the site sent before, which the press makes void. It takes a code of the button's
 * `channel` alone, as it is registered for this press (amendment of 2026-12-27). None once the person stopped it, nor
 * while another login of the site waits for its own code.
 */
export async function freshDestinationWait(
  rt: Runtime,
  run: Execution,
  channel: "email" | "sms",
): Promise<boolean> {
  sweepSentCodes(rt);
  if (rt.sentCodes.get(run.metadata.id)?.stopped || anotherWaits(rt, run)) return false;
  forgetSentCode(rt, run.metadata.id);
  const wait = await registerSentCode(rt, run, false, channel);
  return brings(wait, channel) && !anotherWaits(rt, run);
}

/**
 * The same for a press that chooses a mail on a page that shows the choice (ADR 0092 amendment
 * of 2026-12-30): only a wait the service itself holds for a mail alone keeps a text message's
 * code out, so one it holds for either channel is replaced, not told apart here. The one the
 * login has stays only while it is such a wait and brought nothing yet.
 */
export async function mailWait(rt: Runtime, run: Execution): Promise<boolean> {
  const { id } = run.metadata;
  await rt.firstCodes.get(id)?.done;
  await rt.sentCodes.get(id)?.next;
  if (!current(rt, run) || anotherWaits(rt, run)) return false;
  const wait = rt.sentCodes.get(id);
  const stands =
    wait !== undefined &&
    wait.handle.channel === "email" &&
    wait.kind !== "link" &&
    !wait.arrived &&
    !wait.ended &&
    Date.now() < wait.handle.expires;
  if (!stands) return freshDestinationWait(rt, run, "email");
  return !wait.stopped && brings(await registerSentCode(rt, run, false, "email"), "email");
}

/**
 * Whether a press now has a wait to bring its code: a worker that restarted since the login
 * entered the handler holds none and never presses, a Stop leaves the page to the person, and
 * one who pressed the button meanwhile gets no second code.
 */
export function awaitsSentCode(rt: Runtime, run: Execution): boolean {
  const wait = rt.sentCodes.get(run.metadata.id);
  return wait !== undefined && !wait.ended && !wait.stopped && !run.metadata.codeAsked;
}
