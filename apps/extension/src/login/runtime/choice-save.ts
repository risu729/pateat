import * as v from "valibot";
import { ssoChildOn } from "./sso-scope";
import { ssoChild } from "./sso-state";
import {
  getItemEligibility,
  isFieldExcluded,
  onlyChoicesSince,
  sameLoginDocument,
  siteDefaultConnection,
  type LoginDocument,
  type LocalSettings,
  type SettingsResponse,
} from "@pateat/contracts";
import { siteAccountResultSchema } from "../wire";
import {
  findLiveSiteCandidates,
  signsInOnlyThroughProvider,
  type LiveSiteCandidate,
} from "../../vault/site-candidates";
import type { PasskeyItem } from "../../passkeys/runtime";
import { loginUsernameFieldId, type PageUsernameRead } from "../vault";
import {
  type Execution,
  type LiveDocument,
  type Choice,
  type Refusal,
  type ChoicePasskeys,
  type ParkedRequest,
} from "./types";
import { type LoginReport } from "./report";
import { report, loginElsewhere, saveSession, send } from "./attempt";
import {
  withChoice,
  siteOf,
  choiceKey,
  frameKey,
  unsearchedCode,
  type AccountPlace,
} from "./steps";
import { choiceDefaults } from "./messages";
import { type PendingChoice, type PickedAccount } from "./session-schemas";
import { quietly } from "./session-store";
import { pageUsernames } from "./field-read";
import { pickInUse, recordFor } from "./hold";
import { movedAccount } from "./moved-account";
import { signInPermission } from "./page-permission";
import { parkedFor, reviewRequests } from "./passkey";
import { agentAccount } from "./agent-account";
import { DEFAULT_ITEM_GONE, LOST_REASON, savedDefault } from "./site-default";
import type { Runtime } from "./state";

/**
 * Saves an automatic account choice after confirmed `authenticated` (ADR 0013). The settings must
 * still be the revision the attempt was authorized under, or the newer one a watch took
 * over after checking its account; otherwise nothing is saved and the next login chooses
 * again.
 */
export async function remember(rt: Runtime, run: Execution): Promise<void> {
  // After a failure shown the person may have finished with another account (ADR 0029).
  if (ssoChild(rt.sso, run.metadata) || run.metadata.failureShown) {
    delete run.choice;
    return;
  }
  const choice = run.choice;
  delete run.choice;
  const { account: used } = run.metadata;
  // A repaired binding is saved only by `settleBindingReview`, inside its fences.
  if (!choice || run.bindingRepair || !rt.settings.update) return;
  const outcome = (value: Extract<LoginReport, { type: "choice" }>["outcome"]) =>
    report(rt, run.metadata.document, {
      type: "choice",
      tabId: run.metadata.document.tabId,
      origin: run.metadata.document.origin,
      outcome: value,
    });
  // Only the account this attempt authenticated with may be saved.
  if (
    choice.connectionId !== used.connectionId ||
    choice.binding.itemId !== used.itemId ||
    choice.binding.origin !== used.origin
  ) {
    outcome("account-changed");
    return;
  }
  if (loginElsewhere(rt, run)) {
    outcome("login-in-progress");
    return;
  }
  // A login another tab is admitting waits for this save, which the checks above may not
  // see yet: it has no run or record before its first step (see `admit`).
  const { promise: saving, resolve: finish } = Promise.withResolvers<void>();
  rt.savingChoices.add(saving);
  let writing = false;
  try {
    // Writing bumps the policy revision for every attempt, so skip a choice already saved.
    const latest = await rt.settings
      .handle({ version: 1, type: "settings.get" })
      .catch((error: unknown) => {
        outcome("settings-unavailable");
        throw error;
      });
    if (!latest.ok) {
      outcome("settings-unavailable");
      return;
    }
    if (withChoice(latest.snapshot.settings, choice) === latest.snapshot.settings) {
      // Only a pick in the popup replaces a saved default, also one whose item is gone from
      // the vault (ADR 0025, amendment of 2026-12-25).
      const kept = latest.snapshot.settings.siteDefaults.find(
        (entry) => entry.origin === choice.binding.origin,
      );
      outcome(kept && kept.itemId !== choice.binding.itemId ? "default-kept" : "already-saved");
      return;
    }
    writing = true;
    const written = await rt.settings
      // Checked in the settings queue: a choice written since the login's revision leaves
      // it standing (`CHOICE_ONLY_CAUSES`), and the choice applies to what the queue holds.
      .update(
        undefined,
        "account-choice",
        (snapshot) => ({
          ...snapshot,
          settings: withChoice(snapshot.settings, choice),
        }),
        async (snapshot) => onlyChoicesSince(snapshot, run.metadata.policyRevision),
      )
      .then(
        () => "saved" as const,
        () => "write-failed" as const,
      );
    outcome(written);
    // The saved default ends another tab's choice of the same origin (ADR 0034).
    if (written === "saved") void choiceDefaults(rt);
  } finally {
    if (writing) rt.vars.remembered += 1;
    rt.savingChoices.delete(saving);
    finish();
  }
}

/**
 * Every eligible provider URI match for the document across all enabled connections;
 * in a frame, only items that also match the tab's URL (ADR 0017). Any connection or
 * item that could not be evaluated refuses rather than listing part of them.
 */
export async function siteCandidates(
  rt: Runtime,
  snapshot: Extract<SettingsResponse, { ok: true }>,
  live: LiveDocument,
) {
  const find = (url: string) =>
    findLiveSiteCandidates({
      settings: snapshot.snapshot.settings,
      catalog: snapshot.catalog,
      url,
      match: rt.uris!,
    });
  // Why a connection could not be searched, for the log: its matches may be missing.
  const unavailable = (connections: readonly { reason: string }[]) => ({
    reason: "vault-unavailable",
    detail: unsearchedCode(connections[0]!.reason),
  });
  const scope = await find(live.url);
  if (!scope.ok) return { reason: scope.reason };
  if (scope.unavailableConnections.length > 0) return unavailable(scope.unavailableConnections);
  if (scope.incompleteItems.length > 0) return { reason: "item-uri-unevaluated" };
  if (!live.topUrl) return { candidates: scope.candidates };
  const top = await find(live.topUrl);
  if (!top.ok) return { reason: top.reason };
  if (top.unavailableConnections.length > 0) return unavailable(top.unavailableConnections);
  if (top.incompleteItems.length > 0) return { reason: "item-uri-unevaluated" };
  return {
    candidates: scope.candidates.filter((entry) =>
      top.candidates.some(
        (other) => other.connectionId === entry.connectionId && other.itemId === entry.itemId,
      ),
    ),
  };
}

/**
 * The accounts a paused page offers in the popup (ADR 0062): the saved default when its
 * connection is there, then every item that matches the page, at most 100. Matches that
 * could not be listed leave the saved default alone.
 */
export async function pausedCandidates(
  rt: Runtime,
  snapshot: Extract<SettingsResponse, { ok: true }>,
  live: LiveDocument,
  stored: LocalSettings["siteDefaults"][number] | undefined,
): Promise<PendingChoice["candidates"]> {
  const listed: PendingChoice["candidates"] = [];
  const saved = savedDefault(rt, snapshot.catalog, stored).usable;
  const mapped = saved && siteDefaultConnection(saved, snapshot.catalog);
  if (saved && mapped?.ok) listed.push({ connectionId: mapped.connectionId, itemId: saved.itemId });
  const found = rt.uris ? await siteCandidates(rt, snapshot, live) : undefined;
  for (const entry of found && !("reason" in found) ? found.candidates : [])
    if (
      !listed.some(
        (other) => other.connectionId === entry.connectionId && other.itemId === entry.itemId,
      )
    )
      listed.push({ connectionId: entry.connectionId, itemId: entry.itemId });
  return listed.slice(0, 100);
}

/**
 * The account for this document. A saved site default wins, unless its item is gone from
 * the vault (`savedDefault`). Without one, a single
 * eligible provider URI match across all enabled connections is used for this attempt
 * only (ADR 0013); none, several, or any connection or item that could not be evaluated
 * refuses rather than guessing. While the tab asks (`asking`, the refusal's reason), only
 * a pick logs in; with `fill`, the one account to use fills the page without pressing
 * anything (ADR 0021 D).
 */
export async function choose(
  rt: Runtime,
  snapshot: Extract<SettingsResponse, { ok: true }>,
  live: LiveDocument,
  asking?: "account-asked" | "relogin-limit",
  paused = false,
  fill = false,
  /** Where the document may show the account it remembers. */
  place: AccountPlace = { targets: [] },
  /** The page confirms a signed-in session rather than signing in (ADR 0035). */
  confirm = false,
  /** A running or resumed login checks its account again. */
  resuming = false,
): Promise<Choice | Refusal> {
  await rt.vars.sessionLoaded;
  const child = ssoChildOn(rt, live.document);
  if (child) return { ...child.selected.account, source: "match", saved: false };
  const native = rt.sso.native.get(live.document.tabId);
  // The agent of a managed browser may have named another account since.
  const decided = resuming || !rt.options.agentAccounts;
  // On a site paused since, only the person's own pick of a method still counts (ADR 0062).
  const pausedSince = paused && native?.automatic === true;
  if (
    native &&
    sameLoginDocument(native.document, live.document) &&
    decided &&
    !pausedSince &&
    !native.refused
  )
    return native.chosen;
  // An account switch's pick (ADR 0063) wins for the tab's next login page of its site,
  // over an older pick, a logout's asking and the saved default: it becomes the pick of
  // this document, and of the login it starts, which ends the switch's pick.
  const switching = await rt.accountPicks.switchFor(
    live.document.tabId,
    siteOf(live.document.origin),
    live.incognito === true,
  );
  if (switching) {
    const held = rt.picked.get(live.document.tabId);
    const pick =
      held?.attemptId === undefined &&
      held?.documentId === live.document.documentId &&
      held.origin === live.document.origin &&
      held.connectionId === switching.connectionId &&
      held.itemId === switching.itemId
        ? held
        : {
            tabId: live.document.tabId,
            origin: live.document.origin,
            documentId: live.document.documentId,
            connectionId: switching.connectionId,
            itemId: switching.itemId,
            makeDefault: switching.makeDefault,
            waitedMs: 0,
          };
    if (pick !== held) {
      rt.picked.set(live.document.tabId, pick);
      void quietly(rt, () => saveSession(rt));
    }
    return {
      connectionId: pick.connectionId,
      itemId: pick.itemId,
      saved: false,
      source: "switch",
      pick,
    };
  }
  // An account picked in the popup wins for the document it restarted and the attempt that
  // document started; its item must still match the page and pass every check below.
  let pick = rt.picked.get(live.document.tabId);
  // The page's own account input is honoured only where an automatic login would choose
  // among several matches: never on a paused site or a tab that asks (ADR 0062), where
  // only the person's pick logs in.
  if (
    pick?.site &&
    ((pick.attemptId === undefined && (paused || asking)) ||
      signInPermission(snapshot.snapshot.settings, live).permission !== "auto")
  ) {
    rt.picked.delete(live.document.tabId);
    void quietly(rt, () => saveSession(rt));
    pick = undefined;
  }
  const owner = recordFor(rt, live.document.tabId, live.document.origin);
  if (
    pick?.origin === live.document.origin &&
    (pick.attemptId === undefined
      ? pick.documentId === live.document.documentId
      : owner?.id === pick.attemptId)
  )
    return {
      connectionId: pick.connectionId,
      itemId: pick.itemId,
      saved: false,
      source: pick.site ? "site-value" : "pick",
      pick,
    };
  // An account an agent named stays the login's own, whatever is named meanwhile (ADR 0093).
  // Also on the page after the site was asked to use another account (ADR 0021).
  const switched = owner?.state === "blocked" && owner.outcome === "account-switched";
  if (owner?.accountNamed && (resuming || switched)) {
    const { connectionId, itemId } = owner.account;
    return { connectionId, itemId, saved: false, source: "named" };
  }
  const stored = snapshot.snapshot.settings.siteDefaults.find(
    (entry) => entry.origin === live.document.origin,
  );
  // One whose item is gone or unreadable is no account to use (#2345).
  const { usable: saved, lost } = savedDefault(rt, snapshot.catalog, stored);
  if (paused) {
    // A paused site logs in only with an account picked in the popup, which lists any
    // matching account, the saved default first (ADR 0062).
    const listed = await pausedCandidates(rt, snapshot, live, stored);
    return { reason: "paused", paused: true, ...(listed.length ? { candidates: listed } : {}) };
  }
  // The agent of a managed browser may name the account of a login that starts.
  const agent = resuming ? undefined : await agentAccount(rt, snapshot, live);
  if (agent && "reason" in agent && agent.reason !== "account-ambiguous") return agent;
  if (asking) {
    // The tab asks, with the saved default first (ADR 0021 D).
    const listed: PendingChoice["candidates"] = [];
    const mapped = saved && siteDefaultConnection(saved, snapshot.catalog);
    if (saved && mapped?.ok)
      listed.push({ connectionId: mapped.connectionId, itemId: saved.itemId });
    if (rt.uris) {
      const found = await siteCandidates(rt, snapshot, live);
      // Without the matches, the saved default alone is still offered.
      if ("reason" in found && !listed.length)
        return { reason: found.reason, ...("detail" in found ? { detail: found.detail } : {}) };
      for (const entry of "reason" in found ? [] : found.candidates)
        if (
          !listed.some(
            (other) => other.connectionId === entry.connectionId && other.itemId === entry.itemId,
          )
        )
          listed.push({ connectionId: entry.connectionId, itemId: entry.itemId });
    }
    if (!listed.length)
      return {
        reason: lost ? LOST_REASON[lost] : stored ? "default-unavailable" : "default-not-set",
      };
    // With one account to use, the saved default or the only match, the page is filled
    // without any click or submitting fill; the tab still asks (ADR 0021 D). A saved
    // default that cannot be used fills nothing, as it would refuse a login.
    // Nor does the default where the agent may choose among several.
    const only = saved
      ? mapped?.ok && (!rt.options.agentAccounts || listed.length === 1)
        ? listed[0]
        : undefined
      : listed.length === 1 && lost !== "unreadable"
        ? listed[0]
        : undefined;
    // Nor is another account's filled where the agent named one.
    if (fill && only && !agent)
      return {
        ...only,
        saved: Boolean(saved),
        source: saved ? "default" : "match",
        candidates: listed.length,
        fillOnly: true,
        asked: listed.slice(0, 100),
      };
    return { reason: asking, candidates: listed.slice(0, 100), ask: true };
  }
  if (agent) return "reason" in agent ? agent : { ...agent, saved: false, source: "named" };
  if (saved) {
    const connection = siteDefaultConnection(saved, snapshot.catalog);
    // An agent that named no account may not know that the site has several (ADR 0093,
    // amendment of 2026-12-26). A login that goes on after its site's account switch keeps
    // the account it began with.
    if (rt.options.agentAccounts && !resuming && !switched && connection.ok) {
      const own = { connectionId: connection.connectionId, itemId: saved.itemId };
      const several = await besideDefault(rt, snapshot, live, own, { paused, fill, confirm });
      const moved =
        several &&
        place.moved &&
        signInPermission(snapshot.snapshot.settings, live).permission === "auto"
          ? movedAccount(rt, live, several)
          : undefined;
      if (moved)
        return {
          connectionId: moved.connectionId,
          itemId: moved.itemId,
          saved: false,
          source: "site-value",
          candidates: several!.length,
          moved: true,
        };
      if (several) return { reason: "account-ambiguous", candidates: several.slice(0, 100) };
    }
    return connection.ok
      ? {
          connectionId: connection.connectionId,
          itemId: saved.itemId,
          saved: true,
          source: "default",
        }
      : {
          reason: connection.reason,
          ...(connection.reason === "vault-unavailable"
            ? { detail: "site-default-account-unknown" }
            : {}),
        };
  }
  // The vault holds the saved account, so no other one is used by itself.
  if (lost === "unreadable") return { reason: LOST_REASON.unreadable };
  if (!rt.uris) return { reason: lost ? LOST_REASON[lost] : "default-not-set" };
  // Any sync replaces a snapshot ID, so a new match from a later sync is still noticed.
  const snapshots = JSON.stringify(
    snapshot.catalog.connections.map((entry) => [
      entry.id,
      entry.snapshotId,
      entry.state,
      entry.signedOut,
    ]),
  );
  const cached = live.autoChoice;
  if (cached?.snapshots === snapshots)
    return {
      connectionId: cached.connectionId,
      itemId: cached.itemId,
      saved: false,
      source: "match",
      candidates: 1,
    };
  delete live.autoChoice;
  const found = await siteCandidates(rt, snapshot, live);
  if ("reason" in found)
    return { reason: found.reason, ...("detail" in found ? { detail: found.detail } : {}) };
  const candidates = ssoRunsOn(rt, snapshot, live, { paused, fill, confirm })
    ? [...found.candidates]
    : ownLogins(snapshot, found.candidates);
  if (candidates.length > 1) {
    // The account the page itself put into the recipe's account input picks one of them,
    // shows beside the password or code a login starts at, or lists alone, for this document and the
    // login it starts only, and is never saved (ADR 0028 amendments of 2026-10-23 and
    // 2026-12-25). It is kept as a pick, which the login's later pages use.
    const picked = rt.picked.get(live.document.tabId);
    const shown =
      signInPermission(snapshot.snapshot.settings, live).permission === "auto" &&
      (place.list || [place.targets, place.beside, place.codes].some((inputs) => inputs?.length)) &&
      !live.siteAsked
        ? await siteAccount(rt, snapshot, live, candidates, place)
        : undefined;
    // An account picked while the page was asked wins, and a document that announced again or
    // went leaves the choice to its next admission.
    if (rt.picked.get(live.document.tabId) !== picked)
      return choose(rt, snapshot, live, asking, paused, fill, place, confirm, resuming);
    if (shown && rt.documents.get(frameKey(live.document)) === live) {
      // It goes first, also once it could not log in.
      rt.movedAccounts.delete(live.document.tabId);
      const site: PickedAccount = {
        tabId: live.document.tabId,
        origin: live.document.origin,
        documentId: live.document.documentId,
        connectionId: shown.connectionId,
        itemId: shown.itemId,
        makeDefault: false,
        waitedMs: 0,
        site: true,
      };
      // A pick whose login goes on in the tab stays; this choice then covers this document.
      if (pickInUse(rt, live.document.tabId)?.attemptId === undefined) {
        rt.picked.set(live.document.tabId, site);
        await quietly(rt, () => saveSession(rt));
      }
      return {
        connectionId: shown.connectionId,
        itemId: shown.itemId,
        saved: false,
        source: "site-value",
        candidates: candidates.length,
        pick: site,
      };
    }
    // Else the account of the tab's login that just moved here goes on (ADR 0028 amendment of
    // 2026-12-26). It becomes a pick once its login starts (`startMovedAccount`).
    const moved =
      place.moved && signInPermission(snapshot.snapshot.settings, live).permission === "auto"
        ? movedAccount(rt, live, candidates)
        : undefined;
    if (moved)
      return {
        connectionId: moved.connectionId,
        itemId: moved.itemId,
        saved: false,
        source: "site-value",
        candidates: candidates.length,
        moved: true,
      };
  }
  if (candidates.length > 1)
    return {
      reason: "account-ambiguous",
      ...(lost ? { detail: DEFAULT_ITEM_GONE } : {}),
      candidates: candidates.map((entry) => ({
        connectionId: entry.connectionId,
        itemId: entry.itemId,
      })),
    };
  const [only] = candidates;
  if (!only)
    return lost ? { reason: LOST_REASON[lost] } : { reason: "default-not-set", noUriMatch: true };
  // The same answer covers the item origin check below; no second query is needed.
  live.uriMatch = {
    connectionId: only.connectionId,
    itemId: only.itemId,
    snapshotId: only.snapshotId,
  };
  live.autoChoice = { snapshots, connectionId: only.connectionId, itemId: only.itemId };
  return {
    connectionId: only.connectionId,
    itemId: only.itemId,
    saved: false,
    source: "match",
    candidates: candidates.length,
  };
}

/**
 * The saved default and the site's other accounts, the default first, or `undefined` where
 * there is no other one. Matches that cannot be listed leave the default alone, and a default
 * whose item is gone is refused as before unless several others match.
 */
async function besideDefault(
  rt: Runtime,
  snapshot: Extract<SettingsResponse, { ok: true }>,
  live: LiveDocument,
  own: { connectionId: string; itemId: string },
  page: { paused: boolean; fill: boolean; confirm: boolean },
): Promise<{ connectionId: string; itemId: string }[] | undefined> {
  if (!rt.uris) return undefined;
  const found = await siteCandidates(rt, snapshot, live);
  if ("reason" in found) return undefined;
  const matches = ssoRunsOn(rt, snapshot, live, page)
    ? found.candidates
    : ownLogins(snapshot, found.candidates);
  const others = matches
    .filter((entry) => entry.connectionId !== own.connectionId || entry.itemId !== own.itemId)
    .map(({ connectionId, itemId }) => ({ connectionId, itemId }));
  const held = snapshot.catalog.connections
    .find((entry) => entry.id === own.connectionId)
    ?.items.some((item) => item.id === own.itemId && !item.inactive);
  const listed = held ? [own, ...others] : others;
  return listed.length > 1 ? listed : undefined;
}

/**
 * The matches an automatic choice picks from: among several, an item that signs in only
 * through an identity provider (ADR 0026) is not one of the site's own accounts, so the
 * site's own item is used without asking. Until SSO logins exist such an item is still
 * used when it is the only match, or when every match is one, so its passkey route stays;
 * picks, defaults, the asked and paused lists, username hiding and the chooser's
 * comparisons still see every match.
 */
/**
 * Whether the SSO route could log in on this page by itself (ADR 0026): with SSO on, on a
 * top-level sign-in page set to log in automatically, unpaused and not only filled. Only
 * there does an item that signs in only through an IdP count among the site's accounts
 * when several match; elsewhere it could not log in, so the site's own item does.
 */
export function ssoRunsOn(
  rt: Runtime,
  snapshot: Extract<SettingsResponse, { ok: true }>,
  live: LiveDocument,
  page: { paused: boolean; fill: boolean; confirm: boolean },
): boolean {
  return (
    !!rt.options.sso &&
    !!rt.ssoChoices &&
    !page.paused &&
    !page.fill &&
    !page.confirm &&
    live.document.frameId === 0 &&
    signInPermission(snapshot.snapshot.settings, live).permission === "auto"
  );
}

export function ownLogins(
  snapshot: Extract<SettingsResponse, { ok: true }>,
  candidates: readonly LiveSiteCandidate[],
): LiveSiteCandidate[] {
  const own = candidates.filter((candidate) => {
    const found = getItemEligibility(
      snapshot.snapshot.settings,
      snapshot.catalog,
      candidate.connectionId,
      candidate.itemId,
    );
    return !found.eligible || !signsInOnlyThroughProvider(found.item, found.fieldIds);
  });
  return own.length ? own : [...candidates];
}

/**
 * The one candidate whose username equals the value the page itself set in one of
 * `targets` before anyone typed, else the one address it shows beside the password inputs
 * `beside`, or on a list the only account it lists, as the document's content script compares
 * them (ADR 0028 amendments of 2026-10-23 and 2026-12-25). The usernames are read only for
 * this comparison (`pageUsernames`), and never kept, logged or sent; a username that cannot be
 * read, or one the person excluded, compares nothing.
 */
export async function siteAccount(
  rt: Runtime,
  snapshot: Extract<SettingsResponse, { ok: true }>,
  live: LiveDocument,
  candidates: readonly LiveSiteCandidate[],
  { targets, beside, codes, list }: AccountPlace,
): Promise<LiveSiteCandidate | undefined> {
  if (candidates.length > 32) return undefined;
  const settingsValue = snapshot.snapshot.settings;
  const usernames = candidates.map(() => "");
  const reads: (PageUsernameRead & { index: number })[] = [];
  for (const [index, { connectionId, itemId }] of candidates.entries()) {
    const connection = snapshot.catalog.connections.find((entry) => entry.id === connectionId);
    if (!connection) return undefined;
    const fieldId = loginUsernameFieldId(connection, itemId);
    // An account without a username keeps its place and matches nothing.
    if (!fieldId) continue;
    if (isFieldExcluded(settingsValue, snapshot.catalog, connection.id, itemId, fieldId))
      return undefined;
    reads.push({ connection, itemId, index });
  }
  try {
    const left = reads.values();
    for await (const value of pageUsernames(rt, live, reads)) {
      if (value === undefined) return undefined;
      usernames[left.next().value!.index] = value;
    }
    const parsed = v.safeParse(
      siteAccountResultSchema,
      await send(rt, live, {
        type: "login.site.account",
        path: live.path,
        targets: list ? [] : targets.slice(0, 8),
        ...(list ? { list: true as const } : {}),
        ...(beside?.length ? { beside: beside.slice(0, 8) } : {}),
        ...(codes?.length ? { codes: codes.slice(0, 8) } : {}),
        usernames,
      }).catch(() => undefined),
    );
    if (!parsed.success) return undefined;
    // The document compared its value and answers no more (ADR 0028 amendment of
    // 2026-10-23), so it is not asked again.
    if (!parsed.output.ok) {
      if (parsed.output.spent) live.siteAsked = true;
      return undefined;
    }
    live.siteAsked = true;
    return candidates[parsed.output.index];
  } catch {
    // A vault that is not local failed, so nothing is compared.
    return undefined;
  } finally {
    usernames.fill("");
  }
}

/**
 * Records the popup choice a refused top document was offered, and whether the page's own
 * conditional request may wait for its pick: only outside an ask, on a recipe without a
 * passkey button (ADR 0034). The same choice offered again keeps its check.
 */
export function noteChoice(
  rt: Runtime,
  document: LoginDocument,
  candidates: PendingChoice["candidates"],
  applies: boolean,
): void {
  if (!applies) {
    rt.choicePasskeys.delete(document.tabId);
    return;
  }
  const key = choiceKey({ document, candidates });
  const known = rt.choicePasskeys.get(document.tabId);
  // The same choice offered again keeps a passkey found or a check running; one that found
  // none, as with a locked vault, or that a default ended, is checked again.
  if (known?.key !== key || known.defaulted || (!known.checking && known.holds !== true))
    rt.choicePasskeys.set(document.tabId, { key, documentId: document.documentId });
  // A request already waiting has its choice checked at once.
  if (parkedFor(rt, document)) reviewRequests(rt);
}

/**
 * Looks up once whether an item of a popup choice holds a discoverable, usable passkey
 * (ADR 0034), holding vault replacement off meanwhile. A locked vault, a search that
 * could not finish or a failed lookup count as none.
 */
export function checkChoice(rt: Runtime, entry: ChoicePasskeys, waiting: PendingChoice): void {
  if (entry.checking || entry.holds !== undefined) return;
  const lookup = rt.options.passkeyItems;
  if (!lookup) {
    entry.holds = false;
    return;
  }
  entry.checking = true;
  void (async () => {
    // A default saved before the choice was noted ends it too.
    await choiceDefaults(rt);
    let held: readonly PasskeyItem[] = [];
    const leave = await rt.options.vault?.enter(false).catch(() => undefined);
    try {
      held = await lookup(waiting.document.origin);
    } catch {
      held = [];
    } finally {
      leave?.();
    }
    entry.holds = waiting.candidates.some((candidate) =>
      held.some(
        (item) => item.connectionId === candidate.connectionId && item.itemId === candidate.itemId,
      ),
    );
    delete entry.checking;
    reviewRequests(rt);
  })();
}

/**
 * Whether the request's document waits for a pick in a popup choice outside an ask
 * (ADR 0034): `waits` while that choice is offered and one of its items holds a
 * discoverable passkey, or while its pick has not started a login yet; `checking` while
 * the choice's items are looked up, which starts the lookup once per choice.
 */
export function choiceWaits(rt: Runtime, parked: ParkedRequest): "waits" | "checking" | "none" {
  const waiting = rt.pending.get(parked.tabId);
  const entry = rt.choicePasskeys.get(parked.tabId);
  // As the popup sees it: a document that announced again and started a login, or
  // another document of the frame, no longer offers it.
  const live = waiting && rt.documents.get(frameKey(waiting.document));
  if (
    waiting &&
    entry &&
    !waiting.ask &&
    !entry.defaulted &&
    waiting.document.frameId === 0 &&
    waiting.document.documentId === parked.documentId &&
    waiting.document.origin === parked.origin &&
    entry.key === choiceKey(waiting) &&
    (!live || sameLoginDocument(live.document, waiting.document)) &&
    recordFor(rt, parked.tabId, parked.origin) === undefined
  ) {
    checkChoice(rt, entry, waiting);
    if (entry.holds === undefined) return "checking";
    if (entry.holds) return "waits";
  }
  // The pick clears the choice; until its login starts, the request waits for it too.
  const pick = rt.picked.get(parked.tabId);
  if (
    pick === undefined ||
    pick.attemptId !== undefined ||
    pick.origin !== parked.origin ||
    pick.documentId !== parked.documentId
  )
    return "none";
  if (parked.picking) return "waits";
  // Picked while its choice was still being checked.
  if (entry?.documentId !== parked.documentId || entry.defaulted) return "none";
  if (entry.checking) return "checking";
  return entry.holds ? "waits" : "none";
}
