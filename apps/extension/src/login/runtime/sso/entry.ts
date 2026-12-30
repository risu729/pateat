import * as v from "valibot";
import { personPick } from "../page-permission";
import {
  loginObservationSchema,
  resolvePagePermission,
  sameLoginDocument,
  sameLoginTarget,
  type LoginObservation,
  type LoginTarget,
  type SettingsResponse,
} from "@pateat/contracts";
import { newId } from "@pateat/contracts/ids";
import type { Aside } from "../../../observation/extract-types";
import { passkeyScriptsRun } from "../../../passkeys/rp-id";
import { extractResultSchema } from "../../wire";
import { ssoInspectResultSchema, ssoLinksResultSchema } from "../../sso-operation-wire";
import { choose } from "../choice-save";
import { offerChoice } from "../choice";
import { movedAccount } from "../moved-account";
import { frameKey, acceptedObservation, documentKey } from "../steps";
import { publish, saveSession, send } from "../attempt";
import { startsFor } from "../generation-scope";
import { quietly } from "../session-store";
import { itemFacts } from "../item-facts";
import { listedBrowserSite, pauseOf } from "../pause";
import { endManual, manualAuthorizationCurrent, manualChoosing } from "../manual-scope";
import { tabAttempt, heldForLogin } from "../hold";
import { leftByOpenedTab } from "../admit-record-policy";
import { terminal } from "../attempt-state";
import { askFor } from "../choice";
import { reloginLimited } from "../relogin";
import { asksEveryTime } from "../entry-press";
import { beginSso } from "./flow";
import { confirmClassifies, verificationClassifies } from "../confirm-admit";
import { ssoEntryReaches, ssoEntryReachesOther } from "./learned-entries";
import { handoffMiss } from "./handoff";
import { ssoItem } from "./item";
import { waysOnPage } from "./on-page";
import { PASSKEY_SIGNED_IN } from "../constants";
import { passkeyAnsweredOn, retryAfterPasskey } from "../passkey";
import { ssoPageAllowed } from "../sso-scope";
import { markTabMoved, reannounceMoved } from "../sso-choices";
import type { Saved } from "../../sso-choice-model";
import type { AdmitContext } from "../admit-context";
import type { PendingChoice } from "../session-schemas";
import type { Runtime } from "../state";
import type { LiveDocument, Readiness } from "../types";

/** Keeps a cancelled automatic offer's document, the 256 newest, across a restart. */
function rememberCancel(rt: Runtime, key: string) {
  rt.ssoCancels.delete(key);
  rt.ssoCancels.add(key);
  for (const old of rt.ssoCancels) {
    if (rt.ssoCancels.size <= 256) break;
    rt.ssoCancels.delete(old);
  }
  void quietly(rt, () => saveSession(rt));
}

export async function ssoObservation(
  rt: Runtime,
  live: LiveDocument,
  /** With the texts that tell what a button that names no provider signs in with. */
  signOn = false,
): Promise<{ observation: LoginObservation; aside: readonly Aside[] } | undefined> {
  for (const page of ["login", "signed-in", "entry"] as const) {
    const parsed = v.safeParse(
      extractResultSchema,
      // oxlint-disable-next-line no-await-in-loop -- stop after the first complete local observation
      await send(rt, live, {
        type: "login.extract",
        page,
        ...(signOn && page === "login" ? { signOn } : {}),
      }).catch(() => undefined),
    );
    if (!parsed.success || !parsed.output.ok || rt.documents.get(frameKey(live.document)) !== live)
      continue;
    const accepted = acceptedObservation(parsed.output, {
      origin: live.document.origin,
      path: live.path,
    });
    if (!("detail" in accepted) && accepted.observation.complete) return accepted;
  }
  return undefined;
}
/** The most candidates an observation holds (`loginObservationSchema`). */
const MAX_CANDIDATES = 48;
/**
 * `observation` with the sign-in links the page shows beside its login form (`isSignInLink`),
 * which a login observation leaves out: a page's own SSO entry may be one, as JRE POINT's
 * 「JRE IDでログイン」 (ADR 0085, amendment of 2026-12-25). Only a URL-form method's entry is
 * looked for and generated among them. Links beyond the candidates an observation holds are
 * left out. `added` are the IDs of the added ones, and `eased` those of every candidate that
 * only the rules for such a link let be pressed, one the page's description holds too.
 */
export async function withSignInLinks(
  rt: Runtime,
  live: LiveDocument,
  observation: LoginObservation,
): Promise<{
  observation: LoginObservation;
  added: ReadonlySet<string>;
  eased: ReadonlySet<string>;
}> {
  const none = { observation, added: new Set<string>(), eased: new Set<string>() };
  const parsed = v.safeParse(
    ssoLinksResultSchema,
    await send(rt, live, { type: "login.sso.links" }).catch(() => undefined),
  );
  if (!parsed.success || rt.documents.get(frameKey(live.document)) !== live) return none;
  const known = parsed.output.links.map((link) => ({
    link,
    candidate: observation.candidates.find(({ target }) => sameLoginTarget(target, link.target)),
  }));
  const eased = new Set(
    known.flatMap(({ link, candidate }) => (link.eased && candidate ? [candidate.id] : [])),
  );
  const links = known
    .filter(({ candidate }) => !candidate)
    .map(({ link: { target, label } }, place) => ({
      id: `sign-in-link-${place + 1}`,
      role: "link" as const,
      target,
      label,
    }));
  if (!links.length) return { ...none, eased };
  // A signed-in page's description, read where the login one is incomplete, names a link by
  // its path, which no press uses.
  const kept = observation.candidates.filter(
    ({ target, label }) =>
      target.by !== "href" || !links.some((link) => link.label === label?.trim()),
  );
  const extended = v.safeParse(loginObservationSchema, {
    ...observation,
    candidates: [...kept, ...links].slice(0, MAX_CANDIDATES),
  });
  if (!extended.success) return { ...none, eased };
  const added = new Set(links.map((link) => link.id));
  return { observation: extended.output, added, eased: new Set([...eased, ...added]) };
}
/**
 * Whether an SSO step may reach the IdP's `origin`: the IdP's side of the checks a flow's
 * scope makes before each press (`ssoPageAllowed`, `ssoScope`), with its pause.
 */
async function idpAllowed(rt: Runtime, ctx: AdmitContext, saved: Saved, origin: string) {
  return (
    ssoPageAllowed(saved.snapshot.settings, origin) &&
    !(await pauseOf(rt, { url: origin, incognito: ctx.incognito }))
  );
}
/**
 * Whether the person's one-page request may hop to `origin`: existing `auto` sign-in on
 * both the page and the IdP, with neither paused. A one-page grant never reaches the IdP.
 */
async function manualHopAllowed(rt: Runtime, ctx: AdmitContext, saved: Saved, origin: string) {
  const { settings } = saved.snapshot;
  return (
    resolvePagePermission(settings, ctx.live.url, "sign-in")?.permission === "auto" &&
    !(await pauseOf(rt, ctx.live)) &&
    (await idpAllowed(rt, ctx, saved, origin))
  );
}
export async function inspectSsoTarget(rt: Runtime, live: LiveDocument, target: LoginTarget) {
  const inspected = v.safeParse(
    ssoInspectResultSchema,
    await send(rt, live, { type: "login.sso.inspect", target }).catch(() => undefined),
  );
  return inspected.success &&
    inspected.output.ok &&
    inspected.output.url === live.url &&
    rt.documents.get(frameKey(live.document)) === live
    ? inspected.output
    : undefined;
}
/** The account the page would sign in with by these settings, or why none is looked for. */
async function chosenAccount(
  rt: Runtime,
  ctx: AdmitContext,
  saved: SettingsResponse,
): Promise<
  { answer: Readiness | undefined } | { saved: Saved; chosen: Awaited<ReturnType<typeof choose>> }
> {
  // The document announced itself again meanwhile, and that announcement decides.
  if (rt.documents.get(ctx.key) !== ctx.live)
    return { answer: { ok: false, reason: "stale-document" } };
  if (!saved.ok) return { answer: await ctx.refuse("settings-unavailable") };
  if (
    !ctx.manual &&
    resolvePagePermission(saved.snapshot.settings, ctx.live.url, "sign-in")?.permission !== "auto"
  )
    return { answer: undefined };
  const asking =
    askFor(rt, ctx.document.tabId, ctx.document.origin) ||
    reloginLimited(rt, ctx.document.origin, ctx.incognito === true) ||
    (await asksEveryTime(rt, ctx.document.origin, ctx.incognito === true, saved));
  return {
    saved,
    chosen: await choose(rt, saved, ctx.live, asking ? "account-asked" : undefined),
  };
}
/**
 * Account selection precedes method selection. A method is passed over only when the page
 * does not offer it (`waysOnPage`), or the service found no button for it (`noEntry`);
 * never because it is unresolved or a sign-in with it failed (ADR 0085, amended 2026-12-25).
 */
export async function offerSso(
  rt: Runtime,
  ctx: AdmitContext,
  /** What an earlier pass on this page settled, when the service found no button. */
  earlier?: { noEntry: ReadonlySet<number>; passkeyRefused: boolean },
): Promise<Readiness | undefined> {
  if (!rt.options.sso || !rt.ssoChoices) return undefined;
  // A hand-off no login took up yet, as after `form-not-ready`, is decided again on each
  // announcement of its document (#1847): the page may show an entry for the IdP by now,
  // as in a modal, or may no longer be an identifier page.
  const native = rt.sso.native.get(ctx.document.tabId);
  if (
    // So is any other in a managed browser, whose agent may have named an account since.
    (native?.handoff || (native && rt.options.agentAccounts)) &&
    native.attemptId === undefined &&
    sameLoginDocument(native.document, ctx.document)
  )
    rt.sso.native.delete(ctx.document.tabId);
  else if (native && !native.refused && sameLoginDocument(native.document, ctx.document))
    return undefined;
  if ((ctx.paused && !ctx.manual) || rt.sso.flows.has(ctx.document.tabId)) return undefined;
  const existing = tabAttempt(rt, ctx.document.tabId);
  const pick = personPick(rt, ctx.document.tabId);
  // The form a login that ended in an opened tab left shown offers nothing by itself.
  if (
    existing &&
    !ctx.manual &&
    leftByOpenedTab(existing, {
      documentId: ctx.document.documentId,
      picked: pick !== undefined,
      pickedAttemptId: pick?.attemptId,
      switching: false,
    })
  )
    return undefined;
  if (
    existing &&
    (!terminal(existing) ||
      (existing.state === "authenticated" &&
        !ctx.signIn &&
        !ctx.start &&
        !ctx.list &&
        !ctx.entryHello))
  )
    return undefined;
  // A confirmed tab's page that is classified first offers no SSO (ADR 0035 delivery 3).
  if (existing?.state === "authenticated" && (await confirmClassifies(rt, ctx))) return undefined;
  // What a managed browser read of its vault since the document announced tells of most items
  // that they sign in without SSO; anything else is read anew (ADR 0093).
  const held = await rt.options.heldSettings?.(ctx.live.timing.since).catch(() => undefined);
  let looked = held && (await chosenAccount(rt, ctx, held));
  if (
    !looked ||
    ("chosen" in looked &&
      ("reason" in looked.chosen ||
        ssoItem(looked.saved, looked.chosen.connectionId, looked.chosen.itemId)))
  )
    looked = await chosenAccount(
      rt,
      ctx,
      await rt.settings.handle({ version: 1, type: "settings.get" }),
    );
  if ("answer" in looked) return looked.answer;
  const { saved } = looked;
  let { chosen } = looked;
  // Several accounts for the agent of a managed browser to choose from (ADR 0093), on a page
  // that shows no form: whether it shows an identity provider's button is told below, with
  // the first of them that has an SSO method.
  let several: PendingChoice["candidates"] | undefined;
  // The choice of a password the site refused (ADR 0085) ends once another account is
  // chosen, as in the popup; until then the login's own admission asks.
  const refusedChoice = rt.sso.native.get(ctx.document.tabId);
  if (refusedChoice?.refused && sameLoginDocument(refusedChoice.document, ctx.document)) {
    const { account } = refusedChoice;
    if (
      "reason" in chosen ||
      (chosen.connectionId === account.connectionId && chosen.itemId === account.itemId)
    )
      return undefined;
    rt.sso.native.delete(ctx.document.tabId);
  }
  if ("reason" in chosen) {
    // The agent of a managed browser is told only of a page that shows a sign-in (ADR 0093).
    const shows = ctx.start ?? ctx.signIn ?? ctx.list ?? ctx.handlerStart;
    const candidates = Array.isArray(chosen.candidates) ? chosen.candidates : [];
    // A pick starts an SSO sign-in here, which needs an item with an SSO method and the tab's
    // own page. Any other would start nothing on a page without a recipe; a recipe's login
    // asks for itself (`refuseStart`). An account an agent names is kept for that login, so
    // it is asked.
    const useful = rt.options.agentAccounts
      ? shows
      : ctx.document.frameId === 0 &&
        candidates.some(({ connectionId, itemId }) => ssoItem(saved, connectionId, itemId));
    // The account of a login that just moved here goes on by itself.
    const goesOn = rt.options.agentAccounts && movedAccount(rt, ctx.live, candidates);
    if (candidates.length && useful && !goesOn)
      offerChoice(rt, ctx.document, candidates, chosen.ask ? "stopped-login" : undefined);
    const probed =
      rt.options.agentAccounts &&
      !useful &&
      !goesOn &&
      !ctx.manual &&
      chosen.reason === "account-ambiguous" &&
      ctx.document.frameId === 0
        ? candidates.find(({ connectionId, itemId }) => ssoItem(saved, connectionId, itemId))
        : undefined;
    if (!probed) return undefined;
    several = candidates;
    chosen = { ...probed, saved: false, source: "match" };
  }
  const eligible = ssoItem(saved, chosen.connectionId, chosen.itemId);
  if (!eligible) return undefined;
  if (ctx.document.frameId !== 0 || heldForLogin(rt, ctx.live))
    return ctx.refuse(ctx.document.frameId !== 0 ? "sso-top-document-only" : "origin-busy");
  // The person cancelled this document's automatic offer, perhaps before a worker
  // restart: only their own Log in now offers it again (ADR 0085, amended 2026-11-18).
  // Nothing else is read first, and the tab's passkey refusal stays for that request.
  const cancelKey = documentKey(ctx.document);
  if (!ctx.manual && rt.ssoCancels.has(cancelKey)) return ctx.refuse("sso-offer-cancelled");
  const connection = saved.catalog.connections.find((entry) => entry.id === chosen.connectionId);
  if (!connection) return ctx.refuse("vault-unavailable");
  const account = {
    origin: ctx.document.origin,
    connectionId: chosen.connectionId,
    itemId: chosen.itemId,
  };
  const facts = await itemFacts(
    rt,
    connection,
    { ...account, fieldIds: eligible.fieldIds },
    passkeyScriptsRun(account.origin, false) &&
      !listedBrowserSite(rt, saved.snapshot.settings, account.origin),
  );
  if (rt.documents.get(ctx.key) !== ctx.live) return ctx.refuse("stale-document");
  const described = await rt.options.sso.describe(account);
  if (rt.documents.get(ctx.key) !== ctx.live) return { ok: false, reason: "stale-document" };
  if (!described.ok) return ctx.refuse(described.reason);
  const targets = new Map<string, { target: LoginTarget; label: string }>();
  const linkIds = new Set<string>();
  // The label of every other observed button or link, as one by `href` or whose
  // inspection failed: one that names the IdP keeps the label rule from pressing anything
  // (ADR 0085, amended 2026-11-18). A field's label, as "Email or IBMid", is not counted.
  const otherLabels: string[] = [];
  // Why a URL-form method that finds no entry here may not hand off instead (#1847).
  let handoff: string | undefined = "no-url-method";
  // The page asks for one secret alone and is not classified yet, or as a verification.
  let classifies = false;
  // The page showed nothing to read yet, as a single-page app's sign-in before it renders.
  let unrendered = false;
  if (described.data.methods.some((method) => method.form === "url")) {
    const observation = (await ssoObservation(rt, ctx.live))?.observation;
    unrendered = !observation?.candidates.length;
    handoff = handoffMiss(
      rt,
      { ...ctx.document, path: ctx.live.path, manual: ctx.manual !== undefined },
      eligible.item,
      eligible.fieldIds,
      observation,
    );
    classifies = await verificationClassifies(
      rt,
      ctx,
      eligible.item,
      eligible.fieldIds,
      observation,
    );
    const linked = observation && (await withSignInLinks(rt, ctx.live, observation));
    const entries = linked?.observation.candidates ?? [];
    const pressable = new Set<unknown>();
    for (const candidate of entries) {
      if (
        candidate.target.by === "href" ||
        !["button", "link"].includes(candidate.role) ||
        !candidate.label?.trim()
      )
        continue;
      // oxlint-disable-next-line no-await-in-loop -- observations are checked locally, never inferred from labels
      if (await inspectSsoTarget(rt, ctx.live, candidate.target)) {
        pressable.add(candidate);
        const id = newId();
        if (linked?.eased.has(candidate.id)) linkIds.add(id);
        targets.set(id, {
          target: candidate.target,
          label: candidate.label.trim().slice(0, 128),
        });
      }
      if (targets.size >= 100) break;
    }
    for (const candidate of entries)
      if (
        !pressable.has(candidate) &&
        // One that cannot be pressed leaves the page's own entries as they were.
        !linked?.added.has(candidate.id) &&
        ["button", "link"].includes(candidate.role) &&
        candidate.label?.trim() &&
        otherLabels.length < 200
      )
        otherLabels.push(candidate.label.trim().slice(0, 128));
  }
  // The person's own request presses by itself only an SSO method the automatic order
  // decides and its scope reaches; otherwise it opens the method offer they choose from
  // (ADR 0088 amendment of 2026-11-18). The offer ends with that request, as on its time
  // running out or the person's cancel, so it never waits for a choice nothing could use.
  if (ctx.manual && !manualAuthorizationCurrent(rt, ctx.live, ctx.manual))
    return ctx.refuse("manual-request-ended");
  const methodOffer = ctx.manual ? new AbortController() : undefined;
  /** A fresh inspection finds the entry going nowhere but the page's own origin, if anywhere. */
  const ownOriginOnly = async (target: LoginTarget) => {
    const inspected = await inspectSsoTarget(rt, ctx.live, target);
    return (
      !!inspected &&
      inspected.destinations.every(
        (destination) => URL.parse(destination)?.origin === ctx.document.origin,
      )
    );
  };
  // After a passkey this account's login could not use, the chooser picks again without it.
  const refused = rt.sso.passkeyRefused.get(ctx.document.tabId);
  const passkeyRefused =
    earlier?.passkeyRefused === true ||
    (refused?.origin === account.origin &&
      refused.connectionId === account.connectionId &&
      refused.itemId === account.itemId);
  // The person's own request opens the methods to choose from, whatever the page shows.
  const onPage = ctx.manual
    ? undefined
    : await waysOnPage(rt, ctx.live, saved, account, described.data.methods, {
        passkey: facts.discoverablePasskey && !passkeyRefused,
        waits: !earlier,
      });
  // A button the page drew while the service looked at it without one counts; a stored one
  // that names no provider was there and is not this method's.
  const noEntry = new Set(
    [...(earlier?.noEntry ?? [])].filter(
      (number) => onPage && (!onPage.shown.has(number) || onPage.unnamed.has(number)),
    ),
  );
  if (rt.documents.get(ctx.key) !== ctx.live) return ctx.refuse("stale-document");
  // A passkey Pateat answered this page with, outside a login, is its sign-in: nothing is
  // pressed over it, nor after it when the site did not take it (ADR 0034 rule 6).
  const answered = ctx.manual ? undefined : passkeyAnsweredOn(rt, ctx.live, ctx.document.origin);
  if (answered && personPick(rt, ctx.document.tabId)?.documentId !== ctx.document.documentId) {
    // A step the page's recipe starts at, as a code's, is still the native admission's.
    if (!answered.waits && (ctx.start ?? ctx.handlerStart)) return undefined;
    const refusal = await ctx.refuse(PASSKEY_SIGNED_IN);
    if (answered.waits) retryAfterPasskey(rt, ctx.live, answered.at);
    return refusal;
  }
  // The tab's URL already moved off this path in place (`ssoTabLoaded`), or while this
  // announcement was admitted (`markTabMoved`): an offer now would wait at a path the page
  // no longer shows, so the document announces again (#1847). Nothing is awaited from the
  // mark's test to the request, which a later URL change withdraws.
  if (!ctx.manual) await markTabMoved(ctx);
  if (!ctx.manual && ctx.live.tabMoved) {
    const refusal = await ctx.refuse("page-changed");
    reannounceMoved(rt, ctx);
    return refusal;
  }
  // A page announced before it shows anything gets no automatic offer yet (#1879): the
  // offer would wait for an entry the page does not show, and the page waits for this
  // answer before it watches for its form. It watches for its recipe's first steps and
  // for a sign-in input instead, so it announces again once its form shows and the offer
  // is decided on what it shows then; an offer an earlier announcement left is replaced.
  if (unrendered && !ctx.manual && !ctx.start && !ctx.signIn) {
    rt.ssoChoices.invalidateTab(ctx.document.tabId, "replaced");
    const starts = await startsFor(rt, ctx.document.origin);
    if (rt.documents.get(ctx.key) !== ctx.live) return ctx.refuse("stale-document");
    ctx.live.state = "watching";
    delete ctx.live.reason;
    await publish(rt, ctx.live);
    return { ok: false as const, reason: "form-not-ready", starts, generate: true as const };
  }
  rt.sso.passkeyRefused.delete(ctx.document.tabId);
  if (ctx.manual && methodOffer) ctx.manual.request.methodOffer = methodOffer;
  const requested = await rt.ssoChoices.request({
    document: ctx.document,
    account,
    incognito: ctx.incognito === true,
    basis: saved,
    ...(methodOffer ? { signal: methodOffer.signal } : {}),
    native: {
      passkey: facts.discoverablePasskey && !passkeyRefused,
      password: facts.password,
      ...(handoff === undefined ? { handoff: true } : {}),
    },
    automatic: ctx.manual ? "sso" : true,
    ...(onPage ? { onPage: { ...onPage, noEntry } } : {}),
    // `saved` is the snapshot this request read; ssoScope reads the settings and pauses
    // again before any press, so a later change still stops the hop. An automatic hand-off,
    // which presses nothing a flow's scope checks, reads the IdP's side here (#1847).
    hopAllowed: (origin: string) =>
      ctx.manual ? manualHopAllowed(rt, ctx, saved, origin) : idpAllowed(rt, ctx, saved, origin),
    entries: [...targets].map(([id, entry]) => ({ id, label: entry.label })),
    linkIds,
    otherLabels,
    // A page where the site just refused the passkey keeps its choice open.
    classifies: classifies && !passkeyRefused,
    // A first visit (owner, 2026-11-18 14:14 UTC): the entry whose label names the mapped
    // IdP, as `entryLearned` checks its destinations, and never one a flow learned to
    // reach another IdP.
    entryLabeled: async (id: string, selectedOrigin: string) => {
      const entry = targets.get(id);
      return (
        !!entry &&
        (await ownOriginOnly(entry.target)) &&
        !(await ssoEntryReachesOther(
          ctx.document.origin,
          ctx.live.path,
          entry.target,
          selectedOrigin,
        ))
      );
    },
    entryOrigin: async (id: string, origin: string) => {
      const entry = targets.get(id);
      const inspected = entry && (await inspectSsoTarget(rt, ctx.live, entry.target));
      return (
        !!inspected?.destinations.length &&
        inspected.destinations.every((destination) => URL.parse(destination)?.origin === origin)
      );
    },
    entryCurrent: async (id) => {
      const entry = targets.get(id);
      return !!entry && !!(await inspectSsoTarget(rt, ctx.live, entry.target));
    },
    // A broker page's provider button submits to the site itself (ADR 0085 amendment of
    // 2026-11-18): it may be pressed only as the entry the page's own SSO layout learned
    // and a flow pressed there to reach this very IdP origin.
    entryLearned: async (id: string, selectedOrigin: string) => {
      const entry = targets.get(id);
      if (!entry || !(await ownOriginOnly(entry.target))) return false;
      if (
        !(await ssoEntryReaches(ctx.document.origin, ctx.live.path, entry.target, selectedOrigin))
      )
        return false;
      const heads = (await rt.recipes.sso?.(ctx.document.origin, ctx.live.path)) ?? [];
      return (
        rt.documents.get(ctx.key) === ctx.live &&
        heads.some((head) =>
          head.sso.layouts.some((layout) =>
            layout.entries.some((known) => sameLoginTarget(known.target, entry.target)),
          ),
        )
      );
    },
  });
  // The popup says the request waits for the person's choice, and its start answers now.
  if (ctx.manual && requested.waiting) manualChoosing(rt, ctx.live, ctx.manual, true);
  const result = await requested.result;
  if (!ctx.manual && !result.ok && result.reason === "cancelled") rememberCancel(rt, cancelKey);
  // Nothing on the page leads to the IdP, and its one secret may be a verification's: it
  // goes on without an offer, to its classification or the verification's own fill.
  if (!result.ok && result.reason === "entry-absent" && rt.documents.get(ctx.key) === ctx.live) {
    rt.ssoChoices.invalidateTab(ctx.document.tabId, "entry-absent");
    return undefined;
  }
  if (several && !result.ok && result.reason !== "page-changed") return undefined;
  if (ctx.manual && !manualAuthorizationCurrent(rt, ctx.live, ctx.manual))
    return ctx.refuse("manual-request-ended");
  // An unanswered offer's line names why it waited (`waited`), as `entry-required`, and
  // for a missing entry why the page was no hand-off, as `entry-required:identifier:fields`.
  // An offer the tab's URL change in place withdrew has its document announce again.
  if (!result.ok || rt.documents.get(ctx.key) !== ctx.live) {
    const refusal = await ctx.refuse(
      result.ok ? "stale-document" : result.reason,
      result.ok
        ? undefined
        : result.waited === "entry-required" && (result.handoff ?? handoff)
          ? `${result.waited}:identifier:${result.handoff ?? handoff}`
          : result.waited,
    );
    if (!result.ok && result.reason === "page-changed") reannounceMoved(rt, ctx);
    return refusal;
  }
  if (ctx.manual) manualChoosing(rt, ctx.live, ctx.manual, false);
  const receipt = await rt.ssoChoices.consume(result.choiceId);
  if (
    !receipt.ok ||
    !sameLoginDocument(receipt.document, ctx.document) ||
    rt.documents.get(ctx.key) !== ctx.live
  ) {
    // So does a choice that URL change withdrew while it was consumed (#1847).
    const refusal = await ctx.refuse("sso-choice-withdrawn");
    reannounceMoved(rt, ctx);
    return refusal;
  }
  if (several) {
    if (receipt.selection.kind !== "sso") return undefined;
    const { entryId, source } = receipt.selection;
    const { number } = source.method;
    if (entryId !== undefined || onPage?.seen.has(number) || onPage?.unnamed.has(number))
      offerChoice(rt, ctx.document, several);
    return undefined;
  }
  // An SSO sign-in of this account failed in the tab: no other method follows it by itself.
  // A native route goes on to the page's admission, which refuses only one that signs in.
  if (ctx.manual || receipt.picked) rt.sso.noteTried(ctx.document.tabId);
  else if (receipt.selection.kind === "sso") {
    const tried = rt.sso.triedMethod(ctx.document.tabId, account);
    if (tried !== undefined && tried !== receipt.selection.source.method.number)
      return ctx.refuse("sso-interrupted");
  }
  if (receipt.selection.kind === "native") {
    rt.sso.native.set(ctx.document.tabId, {
      document: ctx.document,
      account,
      chosen,
      route: receipt.selection.route,
      // The login types the item's Username and stops after Continue (ADR 0036, #1847).
      ...(receipt.selection.handoff ? { handoff: true as const } : {}),
      // Log in now never takes a native route by itself: it is the person's pick.
      ...(ctx.manual ? {} : { automatic: true as const }),
      ...(described.data.methods.length ? { methods: true as const } : {}),
      ...(receipt.picked ? { picked: true as const } : {}),
      ...(receipt.ssoMiss === undefined ? {} : { ssoMiss: receipt.ssoMiss }),
      ...(passkeyRefused ? { passkeyRefused: true as const } : {}),
    });
    return undefined;
  }
  if (ctx.manual) {
    if (!manualAuthorizationCurrent(rt, ctx.live, ctx.manual))
      return ctx.refuse("manual-request-ended");
    // A one-page grant cannot authorize a hop. Existing auto permission on both sites can.
    // ssoScope reads the current settings again before any press.
    if (!(await manualHopAllowed(rt, ctx, saved, receipt.selection.selected.origin)))
      return ctx.refuse("sso-manual-scope-unavailable");
    endManual(rt, ctx.document.tabId, undefined, ctx.manual.request);
  }
  const selectedEntry = receipt.selection.entryId
    ? targets.get(receipt.selection.entryId)
    : undefined;
  // What the item holds and why the login takes an SSO method, for its record (ADR 0055,
  // amended 2026-11-18).
  const methods = {
    held: [
      ...(facts.discoverablePasskey ? (["passkey"] as const) : []),
      "sso" as const,
      ...(facts.password ? (["password"] as const) : []),
    ],
    marks: {
      ...(receipt.picked ? { picked: true as const } : {}),
      ...(passkeyRefused ? { passkeyRefused: true as const } : {}),
    },
  };
  const { number } = receipt.selection.source.method;
  // The person's own pick of a method may lead through such a button too.
  const own = receipt.picked === true || ctx.manual !== undefined;
  const nameless = onPage?.unnamed.has(number) === true;
  const begun = await beginSso(
    rt,
    ctx,
    saved,
    chosen,
    receipt.selection,
    selectedEntry && receipt.labeled ? { ...selectedEntry, labeled: true } : selectedEntry,
    methods,
    !receipt.picked && onPage !== undefined && (nameless || !onPage.shown.has(number)),
    receipt.selection.entryId === undefined && (own || nameless),
  );
  return begun.reason === "sso-entry-absent"
    ? offerSso(rt, ctx, { noEntry: new Set([...noEntry, number]), passkeyRefused })
    : begun;
}
