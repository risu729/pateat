import { browser } from "wxt/browser";
import { ssoChild } from "./sso-state";
import { ssoMoved } from "./sso/moved";
import { ssoCurrent, ssoScope } from "./sso-scope";
import {
  onlyChoicesSince,
  attemptFillRoute,
  handlerSlots,
  type SettingsResponse,
} from "@pateat/contracts";
import { type Execution, type Authorized, type LiveDocument } from "./types";
import { current, change } from "./attempt";
import { planFor } from "./plan";
import { personPick, signInPermission } from "./page-permission";
import { settingsPause, stopForPause } from "./pause";
import type { Runtime } from "./state";
import { manualExecutionConflict } from "./hold";
import { note } from "./generation";
import { identifierFirstReadsSecret } from "./identifier-first";

/** The tab's SSO flow runs this hop's login as its own. */
function hopOwned(rt: Runtime, run: Execution): boolean {
  return rt.sso.flows.get(run.metadata.document.tabId)?.childId === run.metadata.id;
}

/**
 * Whether a policy check of an SSO hop's login may go on to its next await: the flow
 * still owns it and the parts of its scope checked without awaiting hold (`ssoCurrent`).
 * Where they do not, the full check (`hopScope`) says why, as it would at the end, and
 * nothing is planned for a login no flow runs (ADR 0026, amendment of 2026-11-30).
 */
async function hopHolds(rt: Runtime, run: Execution): Promise<boolean> {
  if (!ssoChild(rt.sso, run.metadata)) return true;
  const parent = rt.sso.flows.get(run.metadata.document.tabId);
  if (parent?.childId === run.metadata.id && ssoCurrent(rt, parent, run.live)) return true;
  await hopScope(rt, run);
  return false;
}

/**
 * Whether an SSO hop's own login may still act: its parent flow runs and owns it, and the
 * flow's scope holds for its document. A scope that no longer holds, as when the tab's URL
 * moved on before its document announced it, is logged once for its page, so a step that
 * does not run says why (ADR 0026, amendment of 2026-11-18); the flow's own time bounds it.
 * A tab whose URL is no longer the document's left it, for a new page or a URL changed in
 * place: the login's reads of that document stop (`leftDocument`) and wait for the tab's
 * next page, or for this document, asked once, to announce its new URL (amended
 * 2026-11-20).
 */
async function hopScope(rt: Runtime, run: Execution): Promise<boolean> {
  if (!hopOwned(rt, run)) return false;
  const parent = rt.sso.flows.get(run.metadata.document.tabId)!;
  if ((await ssoScope(rt, parent, run.live))?.()) return true;
  if (!current(rt, run) || parent.ended) return false;
  note(rt, run.live.document, run.live.url, "sso-scope-changed", "idp-step");
  const live = run.live;
  if (run.leftDocument === live) return false;
  const tab = await browser.tabs.get(live.document.tabId).catch(() => undefined);
  if (current(rt, run) && run.live === live && tab?.url !== live.url) {
    run.leftDocument = live;
    ssoMoved(rt, live.document, live.token);
  }
  return false;
}

/**
 * The stored settings with the vault metadata a managed browser holds, where it has any that
 * was read after `since`.
 */
export async function heldSettings(rt: Runtime, since?: number): Promise<SettingsResponse> {
  const held = await rt.options.heldSettings?.(since).catch(() => undefined);
  return held ?? rt.settings.handle({ version: 1, type: "settings.get" });
}

/**
 * The same for a document that is admitted: the metadata counts from the document's own
 * time, so a page opened after a vault edit is looked up in the vault as it is now.
 */
export const documentSettings = (rt: Runtime, live: LiveDocument): Promise<SettingsResponse> =>
  heldSettings(rt, live.timing.since);

/**
 * Whether a login may read its page or wait there: as `allowed`, but in a managed browser with
 * the vault metadata of the last read, up to 30 seconds old (ADR 0093, amendment of
 * 2026-12-25). It lets no step touch the page: a value read with this metadata fails once the
 * vault has changed, and `allowed` checks each step again before it goes to the page.
 */
export async function mayRead(rt: Runtime, run: Execution): Promise<Authorized | undefined> {
  return allowed(rt, run, () => heldSettings(rt));
}

/** How long after a step went to its page the read made just before still answers the page. */
export const DELIVERY_CHECK_MS = 1_000;

/**
 * Whether the page may run the step it was just sent. Its first question comes at once, so the
 * vault read made just before the step was sent answers it, with the settings as they are now.
 * A later question, or one of a page that was slow to ask, reads the vault anew (ADR 0093
 * amendment of 2026-12-30).
 */
export function mayRun(rt: Runtime, run: Execution): Promise<Authorized | undefined> {
  const check = run.deliveryCheck;
  delete run.deliveryCheck;
  return check && check.operationId === run.operation?.operationId && Date.now() <= check.until
    ? allowed(rt, run, () => heldSettings(rt, check.since))
    : allowed(rt, run);
}

/** Resolve against a fresh live catalog; returns the authorizing metadata and binding. */
export async function allowed(
  rt: Runtime,
  run: Execution,
  read: () => Promise<SettingsResponse> = () =>
    rt.settings.handle({ version: 1, type: "settings.get" }),
): Promise<Authorized | undefined> {
  if (!current(rt, run) || !rt.vars.storageHealthy || manualExecutionConflict(rt, run))
    return undefined;
  // An SSO hop's login checks its flow's full scope once, at the end.
  if (!(await hopHolds(rt, run))) return undefined;
  let snapshot = await read();
  if (!current(rt, run) || manualExecutionConflict(rt, run) || !(await hopHolds(rt, run)))
    return undefined;
  // A read that another check of the same login overtook says nothing: a watched login
  // checks again later, any other reads once more, as its step waits on this check.
  if (snapshot.ok && snapshot.snapshot.revision < run.metadata.policyRevision) {
    if (run.metadata.watch !== undefined) return undefined;
    snapshot = await read();
    if (!current(rt, run) || manualExecutionConflict(rt, run) || !(await hopHolds(rt, run)))
      return undefined;
  }
  // Newer settings stop a login only when they no longer plan its account on this page:
  // a vault sync, which Pateat's own vault writes make frequent, or a change for another
  // site does not (owner, 2026-12-26, ADR 0027; for a watched login since 2026-10-12). A
  // revision of only choices leaves the login's revision as it is (below).
  const revised =
    snapshot.ok &&
    snapshot.snapshot.revision > run.metadata.policyRevision &&
    !onlyChoicesSince(snapshot.snapshot, run.metadata.policyRevision);
  // A revision that only wrote a choice for one site leaves the login authorized, as it was
  // already applied before the write landed (`CHOICE_ONLY_CAUSES`).
  if (
    !snapshot.ok ||
    (!onlyChoicesSince(snapshot.snapshot, run.metadata.policyRevision) && !revised)
  ) {
    await change(
      rt,
      run,
      { type: "POLICY_CHANGED" },
      { cause: snapshot.ok ? "settings-revision" : "settings-unavailable" },
    );
    return undefined;
  }
  if (
    run.metadata.signInFill &&
    signInPermission(snapshot.snapshot.settings, run.live).permission !== "fill"
  ) {
    await change(rt, run, { type: "POLICY_CHANGED" }, { cause: "settings-revision" });
    return undefined;
  }
  // The recorded route alone is checked, so an excluded field of another variant never
  // stops this login, with the fields of the handlers it entered (ADR 0027). A `passkey`
  // login that types its identifier first fills with the password route's binding (ADR
  // 0027 amendment of 2026-12-11).
  const plan = await planFor(rt, snapshot, run.live, run.recipe, {
    route: attemptFillRoute(run.metadata),
    handlerSlots: handlerSlots(run.recipe, run.metadata),
  });
  if (manualExecutionConflict(rt, run) || !(await hopHolds(rt, run))) return undefined;
  if (
    !plan.ok ||
    plan.account.connectionId !== run.metadata.account.connectionId ||
    plan.account.itemId !== run.metadata.account.itemId
  ) {
    await change(
      rt,
      run,
      { type: "POLICY_CHANGED" },
      { cause: "plan", reason: plan.ok ? "account-changed" : plan.reason },
    );
    return undefined;
  }
  // A `passkey` login that types its identifier first reads no secret into those fills,
  // checked again at every step, as a revised recipe or a resynced vault may change what
  // `IDENTIFIER_FIRST` checked (ADR 0027 amendment of 2026-12-11).
  if (identifierFirstReadsSecret(run.recipe, run.metadata, plan.connection, plan.binding)) {
    await change(
      rt,
      run,
      { type: "POLICY_CHANGED" },
      { cause: "plan", reason: "identifier-secret" },
    );
    return undefined;
  }
  // Newer settings that turn the page to filling only, or the other way, change how the
  // login may go on (ADR 0035), so they stop it as before.
  if (revised && Boolean(plan.signInFill) !== Boolean(run.metadata.signInFill)) {
    await change(rt, run, { type: "POLICY_CHANGED" }, { cause: "settings-revision" });
    return undefined;
  }
  // Newer settings that pause the page, as an exclusion rule, stop the login before this
  // step, as a pause from the popup does; a login the person picked in the popup goes on
  // (ADR 0062). Pausing settings that cannot be read stop it too.
  if (revised && personPick(rt, run.live.document.tabId)?.attemptId !== run.metadata.id) {
    const pausing = rt.sites ? await rt.sites.pausing().catch(() => null) : undefined;
    if (!current(rt, run)) return undefined;
    if (pausing === null) {
      await change(rt, run, { type: "POLICY_CHANGED" }, { cause: "settings-unavailable" });
      return undefined;
    }
    if (settingsPause(rt, pausing, run.live)) {
      await stopForPause(rt, run);
      return undefined;
    }
  }
  if (revised) {
    const { revision } = snapshot.snapshot;
    await change(rt, run, { type: "POLICY_REVISED", policyRevision: revision });
    if (!current(rt, run)) return undefined;
    // A check that read newer settings meanwhile took them over: this one checks again
    // against those, as the step it authorizes waits on it.
    if (run.metadata.policyRevision > revision) return allowed(rt, run, read);
    if (run.metadata.policyRevision !== revision) return undefined;
    // The step in flight goes on under the revision it was just checked against, as every
    // check of its operation compares the two.
    if (run.operation && run.operation.operationId === run.metadata.operationId)
      run.operation.policyRevision = revision;
  }
  if (manualExecutionConflict(rt, run)) return undefined;
  // An SSO hop's login checks its flow's scope once, last, after every other await of the
  // check, so the scope it authorizes on is the latest (ADR 0026, amendment of 2026-11-30).
  if (ssoChild(rt.sso, run.metadata) && !(await hopScope(rt, run))) return undefined;
  return {
    connection: plan.connection,
    binding: plan.binding,
    fieldIds: plan.account.fieldIds,
    bindings: snapshot.snapshot.settings.bindings,
    settings: snapshot.snapshot.settings,
    catalog: snapshot.catalog,
  };
}
