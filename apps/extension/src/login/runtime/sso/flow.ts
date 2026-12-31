import { agentSsoStarted } from "../agent-account";
import { pickInUse, tabAttempt } from "../hold";
import { terminal } from "../attempt-state";
import { heldByOtherFrame } from "../admit-policy";
import { holdInterrupted, interruptedAdmit, releaseInterrupted } from "./interrupted";
import { admitAsksAgain, ssoAsksAgain } from "./asks-again";
import { ssoDependenciesKept } from "./dependencies";
import { browser } from "wxt/browser";
import * as v from "valibot";
import {
  itemAsksForMasterPassword,
  parseAttemptMetadata,
  normalizeSsoLabel,
  type SsoEntry,
  type SsoLayout,
  sameLoginTarget,
  sameLoginDocument,
  ssoLabelSchema,
  type LoginAttemptMetadata,
  type LoginDocument,
  type LoginObservation,
  type LoginTarget,
  type SettingsResponse,
  type LoginMethod,
} from "@pateat/contracts";
import { newId } from "@pateat/contracts/ids";
import type { SsoResolvedChoice } from "../../sso-choice";
import { ssoIdpResultSchema } from "../../sso-operation-wire";
import { LOGIN_STEP_WAIT_MS } from "../../wire/constants";
import { send, publish, reportAttempt } from "../attempt";
import { birthDatesChanged } from "../birth-date-signal";
import { keep, quietly } from "../session-store";
import { choiceAccount, itemMatchesUrl } from "../plan";
import { noteSigningIn } from "../credential-sent";
import { hideUsernames } from "../markers";
import { openPasswordWindow } from "../master-password";
import { openMethods, type MethodMarks } from "../methods";
import {
  dropSsoMappings,
  ssoCurrent,
  ssoReturnCandidate,
  ssoReturnOrigin,
  ssoScope,
} from "../sso-scope";
import { ssoPress, ssoPressed } from "../sso-effects";
import { ssoChild, type SsoWork } from "../sso-state";
import { ssoObservation, inspectSsoTarget, withSignInLinks } from "./entry";
import { learnSsoEntry, ssoEntryReaches, ssoEntryReachesOther } from "./learned-entries";
import { detachChild, pauseNativeChild, releaseChild } from "./child";
import { SSO_FLOW_MS, reconnectLeft, ssoReturnMoved } from "./moved";
import { cancelled, returned, signedIn, username, whileReading } from "./return";
import { settleReturn } from "./settle";
import { DocumentGone } from "../document-gone";
import type { AdmitContext } from "../admit-context";
import type { Readiness } from "../types";
import type { Choice, Execution, LiveDocument } from "../types";
import type { Runtime } from "../state";

type Saved = Extract<SettingsResponse, { ok: true }>;
/** The layout's entry for a label, ignoring letter case; a layout holds one per label. */
const entryFor = (layout: SsoLayout, label: string) =>
  layout.entries.find((entry) => normalizeSsoLabel(entry.label) === normalizeSsoLabel(label));
/**
 * The master password for the flow's item on `live`, when the item asks for it there:
 * `verified` when given or not asked for, `closed` when the person closed its window,
 * `unavailable` when it cannot be asked, and `interrupted` when the window was cut off or
 * the page is no longer the flow's, as after the tab left it (ADR 0026, amendment of
 * 2026-11-22).
 */
export async function ssoReprompt(
  rt: Runtime,
  work: SsoWork,
  live: LiveDocument,
  idp = false,
): Promise<"verified" | "closed" | "unavailable" | "interrupted"> {
  const account = idp ? { ...work.selected.account, origin: work.selected.origin } : work.account;
  const connection = work.saved.catalog.connections.find(
    (entry) => entry.id === account.connectionId,
  );
  const item = connection?.items.find((entry) => entry.id === account.itemId);
  if (!connection || !item) return "unavailable";
  if (!itemAsksForMasterPassword(work.saved.snapshot.settings, item, live.url)) return "verified";
  if (!rt.options.askMasterPassword) return "unavailable";
  if (!ssoCurrent(rt, work, live)) return "interrupted";
  const key = `${live.document.tabId} ${live.document.documentId}`;
  const ask =
    rt.passwordAsks.get(key) ??
    openPasswordWindow(rt, "detail", key, {
      tabId: live.document.tabId,
      origin: live.document.origin,
      account,
      connection,
      item,
    });
  const answer = await ask.answer;
  if (answer.aborted) return "interrupted";
  if (answer.answer !== "verified") return answer.answer;
  if (ask.connectionId !== connection.id) return "unavailable";
  return ssoCurrent(rt, work, live) ? "verified" : "interrupted";
}
/**
 * Ends a tab's flow. `goesOn` names a document that goes on with its own login, such as the
 * page whose Log in now ended the flow: it gets no cancel and keeps its state.
 */
export function cancelSso(
  rt: Runtime,
  tabId: number,
  reason = "sso-cancelled",
  goesOn?: LoginDocument,
) {
  const work = rt.sso.flows.get(tabId);
  if (!work || work.ended) return;
  work.ended = true;
  work.endReason = reason;
  work.abort.abort();
  clearTimeout(work.timer);
  clearTimeout(work.settling);
  rt.sso.flows.delete(tabId);
  birthDatesChanged(rt, tabId);
  rt.sso.native.delete(tabId);
  holdInterrupted(rt, tabId, work);
  // A flow whose sign-in was already recorded ends its IdP login signed in too.
  void quietly(rt, () => releaseChild(rt, work, work.recorded === true));
  const kept = goesOn !== undefined && sameLoginDocument(work.live.document, goesOn);
  if (!kept) void send(rt, work.live, { type: "login.cancel" }).catch(() => undefined);
  void rt.sso.write().catch(() => undefined);
  if (work.parent && work.parent.state !== "authenticated") {
    const ended = cancelled(work, work.parent);
    work.parent = ended;
    work.closing = quietly(rt, async () => {
      await keep(rt, ended);
      reportAttempt(rt, ended, undefined, undefined, { reason });
    });
  }
  if (kept) return;
  work.live.state = "denied";
  work.live.reason = reason;
  void publish(rt, work.live);
}
/**
 * Whether a tab's SSO flow only waits on this RP page, so the person's **Log in now** may
 * end it (ADR 0026, ADR 0088): its entry was spent and the tab came back, or its IdP login
 * finished, and nothing is in flight. An operation being written or pressed, the flow's
 * own step, a reading of the RP page and an admission of the tab's top page still under way
 * keep the request out.
 */
export function ssoWaiting(rt: Runtime, live: LiveDocument, record: LoginAttemptMetadata) {
  const work = rt.sso.flows.get(live.document.tabId);
  return (
    work !== undefined &&
    !work.ended &&
    !work.busy &&
    !work.reading &&
    work.parent?.id === record.id &&
    live.document.frameId === 0 &&
    ssoReturnOrigin(work, live.document.origin) &&
    (work.operation === undefined || work.operation.stage === "spent") &&
    ((work.phase === "entering-idp" && work.operation?.stage === "spent") ||
      work.phase === "returning-rp") &&
    !rt.admitting.has(`${live.document.tabId}:0`)
  );
}
/**
 * A vault notice or a settings change ends the flows whose own accounts, pages or rules
 * changed; a status read, another site's account choice or a sync of unrelated settings
 * keeps them, carried over to the newer settings. Each later effect checks the current
 * settings again before it acts.
 */
export async function ssoVaultChanged(
  rt: Runtime,
  reason: "sso-vault-changed" | "sso-settings-changed" = "sso-vault-changed",
): Promise<void> {
  // A vault notice or a settings save drops each flow's kept mapping (ADR 0026, amendment
  // of 2026-11-22), whether or not the flow goes on.
  dropSsoMappings(rt);
  if (rt.sso.flows.size === 0) return;
  const saved = await rt.settings
    .handle({ version: 1, type: "settings.get" })
    .catch(() => undefined);
  for (const [tabId, work] of [...rt.sso.flows]) {
    if (work.ended) continue;
    if (!saved?.ok || !ssoDependenciesKept(work, work.saved, saved)) cancelSso(rt, tabId, reason);
    else work.saved = saved;
  }
}
/** The ends of `beginSso` before any press where nothing found an entry on the page. */
const noEntry: ReadonlySet<string> = new Set([
  "sso-observation-unavailable",
  "sso-observation-private",
  "sso-generation-refused",
  "sso-entry-unresolved",
]);
export async function beginSso(
  rt: Runtime,
  ctx: AdmitContext,
  saved: Saved,
  chosen: Choice,
  selection: Extract<SsoResolvedChoice, { kind: "sso" }>,
  /** `labeled`: the entry was chosen by its label alone (ADR 0085, amended 2026-11-18). */
  observed?: { target: LoginTarget; label: string; labeled?: true },
  /** What the item holds and why the chooser took this method (ADR 0055, amended 2026-11-18). */
  methods?: { held: readonly LoginMethod[]; marks: MethodMarks },
  /**
   * The page shows no certain button of this method (`waysOnPage`): the service looks for one
   * named in other words, and the automatic order goes on when there is none, or when the
   * service cannot look, as after its one call per page and window.
   */
  absent = false,
  /**
   * Nothing on the page names the method (`OnPage.unnamed`), or the person chose it: the
   * button of an organisation's single sign-on counts too, by the page's words alone (ADR
   * 0085, amended 2026-12-25).
   */
  unnamed = false,
) {
  await rt.sso.loaded;
  if (
    !rt.sso.healthy() ||
    rt.sso.flows.has(ctx.document.tabId) ||
    rt.documents.get(ctx.key) !== ctx.live
  )
    return ctx.refuse("sso-scope-changed");
  // A frame's login may have begun since the page was offered this method (ADR 0022,
  // amended 2026-12-30).
  const running = tabAttempt(rt, ctx.document.tabId);
  if (
    running &&
    !terminal(running) &&
    heldByOtherFrame(running, {
      frameId: ctx.document.frameId,
      siteOrigin: ctx.document.origin,
      newPage: false,
      frameMoved: false,
    })
  )
    return ctx.refuse("tab-busy");
  const account = {
    origin: ctx.document.origin,
    connectionId: chosen.connectionId,
    itemId: chosen.itemId,
  };
  const work: SsoWork = {
    id: newId(),
    account,
    chosen,
    source: selection.source,
    selected: selection.selected,
    ...(selection.label ? { label: selection.label } : {}),
    ...(selection.entryId ? { entryId: selection.entryId } : {}),
    phase: "prepared",
    rpLive: ctx.live,
    live: ctx.live,
    saved,
    abort: new AbortController(),
    startedAt: Date.now(),
    used: new Set(),
    busy: true,
    ended: false,
  };
  // What an ended login left, picked at another site or named by a page, is no newer pick than
  // this flow's account. The person's own pick for this site stays, and refuses another account.
  const left = pickInUse(rt, ctx.document.tabId) ? undefined : rt.picked.get(ctx.document.tabId);
  if (left && left !== chosen.pick && (left.site || left.origin !== ctx.document.origin))
    rt.picked.delete(ctx.document.tabId);
  rt.sso.flows.set(ctx.document.tabId, work);
  work.timer = setTimeout(() => cancelSso(rt, ctx.document.tabId, "sso-expired"), SSO_FLOW_MS);
  try {
    if (!(await ssoScope(rt, work)) || (await ssoReprompt(rt, work, ctx.live)) !== "verified")
      throw new Error("sso-scope-changed");
    const described = await rt.options.sso!.describe(account);
    const method =
      described.ok &&
      described.data.methods.find((entry) => entry.method.number === work.source.method.number);
    if (!method || !described.ok || described.data.sourceEvidence !== work.source.sourceEvidence)
      throw new Error("sso-source-changed");
    work.form = method.form;
    work.reprompted = true;
    let label = selection.label ?? observed?.label;
    let target = observed?.target;
    let nameless = false;
    let privatePage: LoginObservation | undefined;
    if (method.form === "url") {
      if (!observed) throw new Error("sso-entry-unresolved");
      const page = await ssoObservation(rt, ctx.live);
      if (!page) throw new Error("sso-observation-unavailable");
      const { observation: listed } = await withSignInLinks(rt, ctx.live, page.observation);
      const rp = await username(rt, work, ctx.live, false);
      const idp = await username(rt, work, ctx.live, true);
      const hidden = hideUsernames(
        rt,
        listed,
        rp !== undefined && idp !== undefined ? [rp, idp] : undefined,
        ctx.live,
        page.aside,
      );
      if ("reason" in hidden || !(await ssoScope(rt, work)))
        throw new Error("sso-observation-private");
      const candidates = hidden.observation.candidates.filter((candidate) =>
        sameLoginTarget(candidate.target, observed.target),
      );
      const sanitized = candidates.length === 1 && candidates[0]!.label?.trim();
      // A label holds no bracket (ADR 0085), so a redaction such as `[account]` reads
      // `(account)` in it; the description the model reads keeps its own form.
      const entryLabel = sanitized && sanitized.replaceAll(/\[([a-z]+)\]/gu, "($1)");
      if (!sanitized || !entryLabel || !v.is(ssoLabelSchema, entryLabel))
        throw new Error("sso-entry-label-private");
      const publicText = sanitized
        .replaceAll(/\[[a-z]+\]/gu, "")
        .normalize("NFKC")
        .toLowerCase();
      if (
        [rp, idp].some(
          (value) => value && publicText.includes(value.trim().normalize("NFKC").toLowerCase()),
        )
      )
        throw new Error("sso-entry-label-private");
      label = entryLabel;
      work.label = entryLabel;
      privatePage = hidden.observation;
    }
    let heads = (await rt.recipes.sso?.(account.origin, ctx.live.path)) ?? [];
    const matches = heads
      .flatMap((head) =>
        head.sso.layouts.flatMap((layout) => {
          const entry = label && entryFor(layout, label);
          return entry &&
            (method.form !== "url" || (observed && sameLoginTarget(entry.target, observed.target)))
            ? [{ head, layout, entry }]
            : [];
        }),
      )
      .sort((a, b) => b.layout.createdAt - a.layout.createdAt);
    /** An entry that shows, but no nameless one that led to another IdP when it was pressed. */
    const usable = async (entry: SsoEntry) =>
      !!(await inspectSsoTarget(rt, ctx.live, entry.target)) &&
      !(
        entry.unnamed &&
        (await ssoEntryReachesOther(
          account.origin,
          ctx.live.path,
          entry.target,
          work.selected.origin,
        ))
      );
    for (const match of matches) {
      // oxlint-disable-next-line no-await-in-loop -- one currently observed layout is selected
      if (await usable(match.entry)) {
        work.recipe = match.head;
        work.layout = match.layout.key;
        target = match.entry.target;
        nameless = match.entry.unnamed === true;
        break;
      }
    }
    if (!work.recipe && label && rt.generation?.generateSso) {
      if (!privatePage) {
        const page = await ssoObservation(rt, ctx.live, unnamed);
        if (!page) throw new Error("sso-observation-unavailable");
        const rp = await username(rt, work, ctx.live, false);
        const idp = await username(rt, work, ctx.live, true);
        const hidden = hideUsernames(
          rt,
          page.observation,
          rp !== undefined && idp !== undefined ? [rp, idp] : undefined,
          ctx.live,
          page.aside,
        );
        if ("reason" in hidden) throw new Error("sso-observation-private");
        privatePage = hidden.observation;
      }
      if (!(await ssoScope(rt, work))) throw new Error("sso-scope-changed");
      const generated = await rt.generation.generateSso({
        version: 1,
        kind: "sso",
        observation: privatePage,
        labels: [label],
        ...(unnamed ? { unnamed } : {}),
        ...(heads.length === 1
          ? { repair: { recipeId: heads[0]!.id, revision: heads[0]!.revision } }
          : {}),
      });
      if (generated.outcome !== "recipe") throw new Error("sso-generation-refused");
      const repaired = generated.recipe.sso.layouts
        .flatMap((layout) => {
          const entry = entryFor(layout, label);
          return entry &&
            (method.form !== "url" || (observed && sameLoginTarget(entry.target, observed.target)))
            ? [{ layout, entry }]
            : [];
        })
        .sort((a, b) => b.layout.createdAt - a.layout.createdAt);
      let selected = false;
      for (const candidate of repaired) {
        // oxlint-disable-next-line no-await-in-loop -- only a currently observed repaired layout may execute
        if (await usable(candidate.entry)) {
          work.recipe = generated.recipe;
          work.layout = candidate.layout.key;
          target = candidate.entry.target;
          nameless = candidate.entry.unnamed === true;
          selected = true;
          break;
        }
      }
      // One that names no provider and led to another IdP is as good as none on the page.
      if (!selected)
        throw new Error(
          repaired.length && repaired.every(({ entry }) => entry.unnamed)
            ? "sso-entry-unresolved"
            : "sso-entry-missing",
        );
    }
    if (!target || !work.recipe || !work.layout) throw new Error("sso-entry-unresolved");
    work.parent = parseAttemptMetadata({
      version: 1,
      id: work.id,
      recipeId: work.recipe.id,
      recipeRevision: work.recipe.revision,
      layout: work.layout,
      policyRevision: saved.snapshot.revision,
      account,
      route: "sso",
      ssoParent: true,
      ...(chosen.source === "named" ? { accountNamed: true } : {}),
      facts: { password: false, totp: false, passkey: false, discoverablePasskey: false },
      handlers: [],
      document: ctx.document,
      state: "reconciling",
      stepIndex: 0,
      stepCount: 1,
      submissions: 1,
      maxSubmissions: 1,
      retries: 0,
      maxRetries: 2,
      usedOperationIds: [],
      timing: { ...ctx.live.timing, pageMs: 0 },
    });
    const owner = choiceAccount(rt, saved.catalog, chosen, account.origin);
    if (
      owner &&
      !chosen.saved &&
      chosen.source !== "site-value" &&
      chosen.source !== "named" &&
      (!chosen.pick || chosen.pick.makeDefault)
    )
      work.choice = {
        binding: owner,
        connectionId: chosen.connectionId,
        ...(chosen.pick?.makeDefault ? { replace: true } : {}),
      };
    if (chosen.pick) chosen.pick.attemptId = work.id;
    if (methods) openMethods(rt, work.id, methods.held, methods.marks, ["sso"]);
    work.phase = "entering-idp";
    if (method.form === "url")
      work.entry = { path: ctx.live.path, target, ...(observed?.labeled ? { labeled: true } : {}) };
    // What a nameless button leads to is known only once the tab was seen there.
    else if (nameless)
      work.entry = {
        path: ctx.live.path,
        target,
        ...((await ssoEntryReaches(account.origin, ctx.live.path, target, work.selected.origin))
          ? {}
          : { labeled: true }),
      };
    await rt.sso.write();
    agentSsoStarted(rt, ctx.document);
    if (!(await ssoPress(rt, work, ctx.live, target, "rp-entry")))
      throw new Error(work.stopReason ?? "sso-entry-stopped");
    return { ok: false as const, reason: "sso-in-progress" };
  } catch (error) {
    const stopped = error instanceof Error ? error.message : "sso-stopped";
    const reason = absent && noEntry.has(stopped) ? "sso-entry-absent" : stopped;
    if (reason === "sso-entry-absent" && !work.ended) {
      // Nothing was pressed: the page goes on with the item's next way to sign in.
      cancelSso(rt, ctx.document.tabId, reason, ctx.document);
      return { ok: false as const, reason };
    }
    cancelSso(rt, ctx.document.tabId, reason);
    return ctx.refuse(work.live.reason ?? "sso-stopped");
  } finally {
    work.busy = false;
  }
}
/** The URL-form or nameless entry this flow pressed and is on its way through, if any. */
const pressedEntry = (work: SsoWork) => (work.phase === "entering-idp" ? work.entry : undefined);
/**
 * Records once that the pressed entry reached the mapped IdP: a later automatic
 * press of it on this page is for this IdP only (ADR 0085 amendment of 2026-11-18).
 */
function learnPressedEntry(work: SsoWork, entry = pressedEntry(work)) {
  if (!entry) return;
  delete work.entry;
  void learnSsoEntry(work.account.origin, entry.path, entry.target, work.selected.origin).catch(
    () => undefined,
  );
}
/**
 * Ends a flow whose return page proves no sign-in. One that asks for the item's second
 * secret instead (`asks`, from `ssoAsksAgain`) goes on being admitted, as a verification.
 */
async function unconfirmedReturn(rt: Runtime, ctx: AdmitContext, work: SsoWork, asks: boolean) {
  const latest = rt.documents.get(ctx.key);
  // The same page announced again while it was checked: that announcement decides.
  if (
    rt.sso.flows.get(ctx.document.tabId) !== work ||
    (latest !== undefined &&
      latest !== ctx.live &&
      sameLoginDocument(latest.document, ctx.document))
  )
    return { ok: false as const, reason: "stale-document" };
  cancelSso(rt, ctx.document.tabId, "sso-return-unconfirmed", asks ? ctx.document : undefined);
  if (!asks) return ctx.refuse("sso-return-unconfirmed");
  // The flow's end is reported with what its record holds before that is released.
  await work.closing;
  return admitAsksAgain(rt, ctx, work);
}
/**
 * One RP page is read at a time: a page that announced again meanwhile, as after its URL
 * changed in place, is read after it, as it then shows.
 */
async function afterReading(rt: Runtime, ctx: AdmitContext, work: SsoWork) {
  await work.reading;
  if (signedIn(work)) return { ok: false as const, reason: "sso-completed" };
  return rt.documents.get(ctx.key) === ctx.live
    ? ssoAdmit(rt, ctx)
    : { ok: false as const, reason: "stale-document" };
}
export async function ssoAdmit(rt: Runtime, ctx: AdmitContext): Promise<Readiness | undefined> {
  await rt.sso.loaded;
  const work = rt.sso.flows.get(ctx.document.tabId);
  if (!work) return interruptedAdmit(rt, ctx);
  // A top page of another site is the RP's return once the RP item matches it, which the
  // tab's navigation there may not have found yet (ADR 0085 amendment of 2026-11-29).
  if (
    ctx.document.frameId === 0 &&
    !ssoReturnOrigin(work, ctx.document.origin) &&
    ssoReturnCandidate(work, ctx.document.origin)
  ) {
    await itemReturns(rt, work, ctx.live.url);
    if (rt.sso.flows.get(ctx.document.tabId) !== work) return ssoAdmit(rt, ctx);
  }
  // The person's own Log in now on the RP ends the flow, and the page is admitted as any
  // manual request is: an RP page never waits for a flow the person has moved past.
  if (ctx.manual && ctx.document.frameId === 0 && ssoReturnOrigin(work, ctx.document.origin)) {
    cancelSso(rt, ctx.document.tabId, "sso-manual-request", ctx.document);
    return interruptedAdmit(rt, ctx);
  }
  if (ctx.document.frameId !== 0) return ctx.refuse("sso-top-document-only");
  if (work.parent?.state === "authenticated") return ctx.refuse("sso-completed");
  // A page of any other origin ends the flow, and is then admitted as the tab's page with
  // no flow, as when the tab's navigation there ended it first: which of the two checks
  // ends it never decides how that page is admitted.
  if (!ssoReturnOrigin(work, ctx.document.origin) && ctx.document.origin !== work.selected.origin) {
    cancelSso(rt, ctx.document.tabId, "sso-forbidden-origin");
    return interruptedAdmit(rt, ctx);
  }
  // Two announcements of the same IdP page have different live objects. Only the
  // newer one may report its checks. Even refusing through ctx would update the page.
  const stale = { ok: false as const, reason: "stale-document" };
  const idp = ctx.document.origin === work.selected.origin;
  const superseded = () => {
    if (rt.sso.flows.get(ctx.document.tabId) !== work) return true;
    const latest = rt.documents.get(ctx.key);
    return (
      idp &&
      latest !== undefined &&
      latest !== ctx.live &&
      sameLoginDocument(latest.document, ctx.document) &&
      latest.token === ctx.live.token &&
      latest.url === ctx.live.url &&
      latest.incognito === ctx.live.incognito
    );
  };
  // An IdP document the tab has left, as one asked to announce again (`leftDocument`) that
  // answers after the flow pressed its finite step, or the tab leaves while it is checked,
  // ends nothing and is not read: the tab's next document is (ADR 0026, amendment of
  // 2026-11-20).
  // One still the tab's document, whose URL its own routing replaced, is asked once to
  // announce again.
  const leftIdp = (url: string | undefined) => idp && url !== undefined && url !== ctx.live.url;
  // The tab's next document announced while this one was checked. A late announcement of the
  // page before it is recorded with the URL the tab shows by then, the next page's, so the
  // URL alone does not tell that the tab left it (ADR 0026, amendment of 2026-12-25).
  const replaced = () => {
    const latest = rt.documents.get(ctx.key);
    return latest !== undefined && !sameLoginDocument(latest.document, ctx.document);
  };
  const left = () => {
    reconnectLeft(rt, work, ctx.live);
    return ctx.refuse("sso-in-progress", idp ? "idp:left" : "rp-return:left");
  };
  const moved = idp && leftIdp(await tabUrl(ctx.document.tabId));
  if (superseded()) return stale;
  if (moved) return left();
  const prior = work.live;
  /**
   * Ends the flow for `reason`, unless the tab left this IdP page while it was read, as a
   * risk check that posts itself on at once: such a page ends nothing, and the tab's next
   * page is read, once per document; a document refused so before ends the flow, so a
   * page that keeps changing its URL cannot keep a failure waiting (ADR 0026, amendment
   * of 2026-11-22). Once the tab's next document announced (`replaced`), it always waits.
   * `gone` is a page that unloaded before it answered, as a check that reloads its own URL:
   * the tab still shows that URL, and its next document is read.
   */
  const stop = async (reason: string, cancel = reason, gone = false) => {
    const id = ctx.document.documentId;
    const departed =
      replaced() ||
      (!work.leftWhileRead?.has(id) &&
        (gone ||
          rt.documents.get(ctx.key) !== ctx.live ||
          leftIdp(await tabUrl(ctx.document.tabId))));
    if (superseded()) return stale;
    // The same document announced again at a new URL: that announcement reads it, and this
    // one's failure neither ends the flow nor counts as the document's one departure.
    const latest = rt.documents.get(ctx.key);
    if (
      idp &&
      latest !== undefined &&
      latest !== ctx.live &&
      sameLoginDocument(latest.document, ctx.document) &&
      latest.token === ctx.live.token
    )
      return stale;
    if (departed) {
      (work.leftWhileRead ??= new Set()).add(id);
      if (work.live === ctx.live) work.live = prior;
      return left();
    }
    cancelSso(rt, ctx.document.tabId, cancel);
    return ctx.refuse(reason);
  };
  work.live = ctx.live;
  const scope = await ssoScope(rt, work, ctx.live);
  if (superseded()) return stale;
  if (!scope) {
    const url = await tabUrl(ctx.document.tabId);
    if (superseded()) return stale;
    if (leftIdp(url) || replaced()) {
      if (work.live === ctx.live) work.live = prior;
      return left();
    }
    // The same page announced again meanwhile: that announcement checks it.
    const latest = rt.documents.get(ctx.key);
    if (latest !== undefined && latest !== ctx.live && latest.token === ctx.live.token)
      return stale;
    // An RP page after the IdP whose URL changed in place since it announced is asked to
    // announce again, as it now shows (ADR 0026, amendment of 2026-11-20).
    if (ssoReturnMoved(rt, ctx.document.tabId, url))
      return ctx.refuse("sso-in-progress", "rp-return:moved");
    cancelSso(rt, ctx.document.tabId, "sso-scope-changed");
    return ctx.refuse("sso-scope-changed");
  }
  if (ssoReturnOrigin(work, ctx.document.origin)) {
    const original = ctx.live.document.documentId === work.rpLive.document.documentId;
    if (work.phase === "prepared" || work.phase === "entering-idp") {
      // An IdP with an existing grant and session can send the tab straight back, so no
      // IdP page is ever admitted: once the entry was pressed, a new RP page may be the
      // return. It completes only on the page's own evidence, with no judge, and without
      // it the flow waits, as an RP page on the way to the IdP does.
      if (!original && work.phase === "entering-idp" && work.operation?.stage === "spent") {
        if (work.reading) return afterReading(rt, ctx, work);
        if (work.parent) noteSigningIn(rt, work.parent.id, [work.account.origin]);
        const pressed = pressedEntry(work);
        // An entry pressed for its label alone and never seen at the mapped origin may
        // have gone to another provider that answered by a redirect alone, as an IdP with
        // a live grant does. Where the RP's evidence would complete, it cannot tell which
        // IdP signed in, so the flow neither completes nor learns it; any other RP page,
        // as an interstitial on the way to the IdP, waits as for any press (ADR 0085,
        // amended 2026-11-18).
        const result = await whileReading(work, () =>
          returned(rt, work, ctx.live, true, pressed?.labeled),
        );
        if (result === "evidence") {
          cancelSso(rt, ctx.document.tabId, "sso-idp-unseen");
          return ctx.refuse("sso-idp-unseen");
        }
        if (result === "completed") {
          // The IdP's own session sent the tab back without a page: the completion is
          // where the pressed entry led.
          learnPressedEntry(work, pressed);
          return { ok: false as const, reason: "sso-completed" };
        }
        // The IdP refused at once, as a failed silent sign-in or a revoked grant does: the
        // site shows its sign-in again, so the flow ends rather than waiting for nothing.
        if (result === "refused")
          return unconfirmedReturn(rt, ctx, work, await ssoAsksAgain(rt, ctx, work));
        // One the site's own way to its IdP soon leaves, and one that stays is read once more.
        settleReturn(rt, work, ctx.live);
        return ctx.refuse("sso-in-progress");
      }
      // Before that no RP page is the return: the original page waits while its entry is
      // pressed. A new page before anything was pressed ends the flow.
      if (original || work.phase === "entering-idp") return ctx.refuse("sso-in-progress");
      cancelSso(rt, ctx.document.tabId, "sso-page-changed");
      return ctx.refuse("sso-page-changed");
    }
    if (original) {
      // The original page shown again once the IdP was reached comes back from the
      // back/forward cache: the person left the flow.
      cancelSso(rt, ctx.document.tabId, "sso-abandoned");
      return ctx.refuse("sso-abandoned");
    }
    if (work.reading) return afterReading(rt, ctx, work);
    work.phase = "returning-rp";
    if (work.parent) noteSigningIn(rt, work.parent.id, [work.account.origin]);
    const { result, asks } = await whileReading(work, async () => {
      await detachChild(rt, work);
      const read = await returned(rt, work, ctx.live);
      return {
        result: read,
        asks: read === "refused" && (await ssoAsksAgain(rt, ctx, work)),
      };
    });
    if (result === "completed") return { ok: false as const, reason: "sso-completed" };
    if (result === "refused") return unconfirmedReturn(rt, ctx, work, asks);
    if (result === "unscoped")
      ssoReturnMoved(rt, ctx.document.tabId, await tabUrl(ctx.document.tabId));
    // An RP page that proves nothing yet, as the RP's own callback or a page still loading
    // on the way to its signed-in page, waits for the tab's next page, as an instant return
    // does, bounded by the flow's ten minutes (ADR 0026, amendment of 2026-11-20).
    return ctx.refuse("sso-in-progress", `rp-return:${result}`);
  }
  learnPressedEntry(work);
  work.phase = "at-idp";
  const child = rt.attempts.get(ctx.document.tabId);
  // A person who closed the master password's window ends the flow, wherever the tab went.
  const reprompt = await ssoReprompt(rt, work, ctx.live, true);
  if (rt.sso.flows.get(ctx.document.tabId) !== work) return stale;
  if (reprompt === "interrupted") return stop("sso-reprompt-required");
  if (reprompt !== "verified") {
    cancelSso(rt, ctx.document.tabId, "sso-reprompt-required");
    return ctx.refuse("sso-reprompt-required");
  }
  if (superseded()) return stale;
  let value = await username(rt, work, ctx.live, true);
  if (superseded()) return stale;
  if (!value) return stop("sso-username-unavailable");
  let gone = false;
  const parsed = v.safeParse(
    ssoIdpResultSchema,
    await send(rt, ctx.live, {
      type: "login.sso.idp",
      username: value,
      // Only before the IdP's own login began, a page that reads as nothing yet may still
      // render its sign-in form (ADR 0026, amendment of 2026-12-25).
      ...(work.childId || ctx.signIn?.passkey ? {} : { settleMs: LOGIN_STEP_WAIT_MS }),
    }).catch((error: unknown) => {
      gone = error instanceof DocumentGone && error.reason !== "send-failed";
      return undefined;
    }),
  );
  if (!parsed.success || !(await ssoScope(rt, work, ctx.live))) {
    value = undefined;
    return stop("sso-idp-unreadable", "sso-cancelled", gone);
  }
  if (superseded()) return stale;
  // The IdP's own login runs in the tab: it has not ended signed in or stopped, and it is
  // watched only for its result (ADR 0027).
  const childRuns =
    child !== undefined &&
    child.metadata.id === work.childId &&
    !["authenticated", "blocked"].includes(child.metadata.state);
  if (
    parsed.output.kind === "native" ||
    (parsed.output.kind === "unknown" && ctx.signIn?.passkey)
  ) {
    if (!work.childId || childRuns) return undefined;
  }
  if (
    parsed.output.kind === "account" ||
    parsed.output.kind === "continue" ||
    parsed.output.kind === "stay-signed-in"
  ) {
    // The step the flow already pressed on this document, still shown as the page answers
    // the press, as a Continue whose page awaits its request before it moves on, is not
    // pressed again and ends nothing: the tab's next page is read (ADR 0026, amendment of
    // 2026-12-05).
    if (ssoPressed(work, ctx.live, parsed.output.target, `idp-${parsed.output.kind}`)) {
      value = undefined;
      return ctx.refuse("sso-in-progress", "idp:pressed");
    }
    const pausing = pauseNativeChild(rt, work);
    const paused = await pausing;
    // Keep a failed acknowledgement visible until this continuation can end the flow.
    if (work.pausingChild === pausing) delete work.pausingChild;
    if (rt.sso.flows.get(ctx.document.tabId) !== work) return stale;
    if (!paused) {
      value = undefined;
      cancelSso(rt, ctx.document.tabId, "sso-native-detach-failed");
      return ctx.refuse("sso-native-detach-failed");
    }
    if (superseded()) return stale;
    const pressed = await ssoPress(
      rt,
      work,
      ctx.live,
      parsed.output.target,
      `idp-${parsed.output.kind}`,
      { username: value, kind: parsed.output.kind },
    );
    value = undefined;
    if (rt.sso.flows.get(ctx.document.tabId) !== work) return stale;
    if (!pressed) {
      // Not pressed, or its answer lost, as the page went on to the next one by itself.
      if (replaced()) {
        // A step that was never pressed is not in flight on a page the tab left.
        if (work.operation?.live === ctx.live && work.operation.stage !== "spent")
          delete work.operation;
        if (work.live === ctx.live) work.live = prior;
        return left();
      }
      cancelSso(rt, ctx.document.tabId, "sso-idp-stopped");
    }
    return { ok: false as const, reason: "sso-in-progress" };
  }
  value = undefined;
  // A page of the IdP's own origin that is neither its sign-in form nor a finite step, as a
  // risk check or a method chooser after the IdP's own submit, is that login's next page:
  // it is admitted with its record, as a direct login of the IdP goes on to its handlers
  // or its watch there (ADR 0026, amendment of 2026-11-18). An unsafe page still ends the
  // flow.
  if (parsed.output.kind === "unknown") {
    if (childRuns) return undefined;
    // Before that login began, or after it signed in, only a page that offers the person
    // nothing to choose, as an interstitial that sends the tab on by itself, waits as a
    // sign-in in progress: nothing is pressed, the flow's own time bounds it, and only the
    // RP's own evidence completes the flow. A page with its own choices, and any page
    // after that login stopped, ends it.
    const ended = child?.metadata.id === work.childId ? child?.metadata : work.childRecord;
    if (!parsed.output.controls && (!work.childId || ended?.state === "authenticated"))
      return ctx.refuse("sso-in-progress");
  }
  cancelSso(rt, ctx.document.tabId, "sso-idp-stop");
  // The kind of page it was, and of an unsafe one why: one of the reader's fixed words.
  return ctx.refuse(
    "sso-idp-stop",
    parsed.output.kind === "unsafe"
      ? `idp:unsafe:${parsed.output.reason}`
      : `idp:${parsed.output.kind}`,
  );
}
export function ssoChildChanged(rt: Runtime, run: Execution) {
  if (!ssoChild(rt.sso, run.metadata)) return;
  const work = rt.sso.flows.get(run.metadata.document.tabId);
  if (!work || work.childId !== run.metadata.id || work.ended) return;
  work.childRecord = run.metadata;
  // A result that settled as unknown or a challenge is watched (ADR 0027): its next IdP page
  // may enter a handler, or the IdP may send the tab back to the RP, whose own evidence
  // completes the flow. Only a login that stopped ends it (ADR 0026, amendment of
  // 2026-11-18).
  if (run.metadata.state === "blocked")
    cancelSso(rt, run.metadata.document.tabId, "sso-idp-child-stopped");
  else if (run.metadata.state === "authenticated") {
    work.phase = "returning-rp";
    void rt.sso.write().catch(() => undefined);
  }
}

const tabUrl = async (tabId: number) => (await browser.tabs.get(tabId).catch(() => undefined))?.url;
/**
 * Whether the RP item matches `url`, a page of another origin than the RP's that may be its
 * return (`ssoReturnCandidate`), as an item saved with a Domain rule matches its site's
 * other origins or one saved for two sites matches both. An origin of another site it
 * matches is then a return of the flow while the flow runs (`returnOrigins`, ADR 0085
 * amendment of 2026-11-29); `ssoScope` still checks each page's URL.
 */
async function itemReturns(rt: Runtime, work: SsoWork, url: string) {
  const origin = URL.parse(url)?.origin;
  if (!origin || !ssoReturnCandidate(work, origin)) return false;
  const matched = await itemMatchesUrl(rt, work.saved, work.account, url, work.saved.catalog).catch(
    () => undefined,
  );
  const matches = matched !== undefined && !("reason" in matched);
  if (matches && !work.ended) (work.returnOrigins ??= new Set()).add(origin);
  return matches;
}
export function installSsoLifecycle(rt: Runtime) {
  browser.tabs.onUpdated.addListener((tabId, change) => {
    const work = rt.sso.flows.get(tabId);
    const url = change.url ? URL.parse(change.url) : null;
    // A tab that went on to another site ends its interrupted hold.
    if (url) releaseInterrupted(rt, tabId, url.origin);
    if (!work || !change.url) return;
    if (
      !url ||
      (url.origin !== work.selected.origin &&
        !ssoReturnOrigin(work, url.origin) &&
        !ssoReturnCandidate(work, url.origin))
    )
      cancelSso(rt, tabId, "sso-forbidden-origin");
    // An RP page waiting after the IdP that changed its URL in place is read again.
    else if (ssoReturnMoved(rt, tabId, change.url)) return;
    // The tab reached the IdP after the press, even before any IdP page is admitted.
    else if (url.origin === work.selected.origin && !work.ended) learnPressedEntry(work);
    // Another origin is a return only where the RP item matches it: on the RP's site as
    // under a Domain rule, and on another site once that match is found, the flow going on
    // meanwhile. A flow whose item does not match, as under a Host rule, stops there.
    else if (url.origin !== work.account.origin)
      void itemReturns(rt, work, url.href).then((matches) => {
        if (!matches && rt.sso.flows.get(tabId) === work && !work.ended)
          cancelSso(rt, tabId, "sso-forbidden-origin");
        return undefined;
      });
  });
  browser.tabs.onCreated?.addListener((tab) => {
    if (tab.openerTabId !== undefined && rt.sso.flows.has(tab.openerTabId))
      cancelSso(rt, tab.openerTabId, "sso-new-context");
  });
}
