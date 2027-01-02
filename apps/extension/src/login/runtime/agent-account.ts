import {
  isFieldExcluded,
  siteDefaultConnection,
  type LoginDocument,
  type SettingsResponse,
} from "@pateat/contracts";
import { browser } from "wxt/browser";
import {
  everyNamedUsable,
  retried,
  type AgentAccounts,
  type AgentChoice,
  type AgentNotice,
} from "../../vault/managed-accounts";
import { nextProgress, pageProgress, waitsForDetail, type TabProgress } from "../agent-progress";
import type { PageUsernameRead } from "../vault";
import { saveSession } from "./attempt";
import { siteCandidates } from "./choice-save";
import { pageUsernames } from "./field-read";
import type { PendingChoice } from "./session-schemas";
import { frameKey } from "./steps";
import { quietly } from "./session-store";
import type { LoginReport } from "./report";
import { savedDefault } from "./site-default";
import { ssoChild } from "./sso-state";
import type { Execution, LiveDocument, Refusal } from "./types";
import type { Runtime } from "./state";

type Snapshot = Extract<SettingsResponse, { ok: true }>;
type Item = { connectionId: string; itemId: string };

const NAME_LENGTH = 128;
const NOTICE_ACCOUNTS = 20;

/**
 * The account an agent named for a managed browser (ADR 0093, amendment of 2026-12-24), when
 * it matches the page: it is used instead of the saved default. Several that match, or one
 * this browser may not use, refuse, so no other account signs in instead. `undefined` when
 * none was named or none of them matches this page, which then chooses as without them.
 */
export async function agentAccount(
  rt: Runtime,
  snapshot: Snapshot,
  live: LiveDocument,
): Promise<Item | Refusal | undefined> {
  const source = rt.options.agentAccounts;
  if (!source || !rt.uris) return undefined;
  const named = await source.named().catch(() => undefined);
  if (!named) return { reason: "vault-unavailable", detail: "agent-accounts-unavailable" };
  if (!named.length) return undefined;
  const found = await siteCandidates(rt, snapshot, live);
  if ("reason" in found)
    return { reason: found.reason, ...("detail" in found ? { detail: found.detail } : {}) };
  const candidates = found.candidates.map(({ connectionId, itemId }) => ({ connectionId, itemId }));
  if (!everyNamedUsable(snapshot.snapshot.settings, snapshot.catalog, named))
    return { reason: "account-ambiguous", candidates: candidates.slice(0, 100), named: true };
  const matching = candidates.filter(({ itemId }) => named.includes(itemId));
  return matching.length > 1
    ? { reason: "account-ambiguous", candidates: matching.slice(0, 100), named: true }
    : matching[0];
}

const states = {
  rejected: "rejected",
  "rejected-elsewhere": "rejected",
  "stopped-login": "stopped",
  "password-refused": "rejected",
  "relogin-limit": "stopped",
  "one-time-pick": "stopped",
} as const;

/** Tells the origin's saved default from the other accounts. */
function defaultOf(rt: Runtime, { snapshot, catalog }: Snapshot, origin: string) {
  const stored = snapshot.settings.siteDefaults.find((entry) => entry.origin === origin);
  const { usable } = savedDefault(rt, catalog, stored);
  const mapped = usable && siteDefaultConnection(usable, catalog);
  return ({ connectionId, itemId }: Item) =>
    mapped?.ok === true && mapped.connectionId === connectionId && usable?.itemId === itemId;
}

async function noticeFor(
  rt: Runtime,
  waiting: PendingChoice,
  named: readonly string[],
): Promise<AgentChoice | undefined> {
  const site = new URL(waiting.document.origin).hostname;
  if (waiting.paused) return { site, state: "paused", accounts: [] };
  if (waiting.ask) return { site, state: states[waiting.ask], accounts: [] };
  const saved = await rt.settings.handle({ version: 1, type: "settings.get" });
  const live = rt.documents.get(frameKey(waiting.document));
  if (!saved.ok || live?.document.documentId !== waiting.document.documentId) return undefined;
  const { settings } = saved.snapshot;
  const { catalog } = saved;
  const reads: PageUsernameRead[] = [];
  const accounts: AgentChoice["accounts"] = [];
  const isDefault = defaultOf(rt, saved, waiting.document.origin);
  const candidates = waiting.candidates.toSorted(
    (left, right) => Number(isDefault(right)) - Number(isDefault(left)),
  );
  for (const candidate of candidates.slice(0, NOTICE_ACCOUNTS)) {
    const { connectionId, itemId } = candidate;
    const connection = catalog.connections.find((entry) => entry.id === connectionId);
    const item = connection?.items.find((entry) => entry.id === itemId);
    if (!connection || !item) return undefined;
    accounts.push({
      id: itemId,
      name: item.label.slice(0, NAME_LENGTH),
      username: null,
      ...(isDefault(candidate) ? { default: true as const } : {}),
    });
    if (!isFieldExcluded(settings, catalog, connectionId, itemId, "login.username"))
      reads.push({ connection, itemId });
  }
  try {
    let index = 0;
    const wanted = () => rt.pending.get(waiting.document.tabId) === waiting;
    for await (const username of pageUsernames(rt, live, reads, wanted)) {
      const account = accounts.find(({ id }) => id === reads[index]!.itemId)!;
      account.username = username?.slice(0, NAME_LENGTH) || null;
      index += 1;
    }
  } catch {
    // The names of the items alone still let the agent choose.
  }
  const known = everyNamedUsable(settings, catalog, named);
  const more = waiting.candidates.length - accounts.length;
  return {
    site,
    state: known ? "choose_account" : "unknown_account",
    accounts,
    ...(more ? { more } : {}),
  };
}

/** What the agent was told of the tab, now for the page of `live`. */
function toldOf(rt: Runtime, tabId: number, live: LiveDocument | undefined) {
  const told: { page: string | undefined; key?: string } = rt.agentTold.get(tabId) ?? {
    page: undefined,
  };
  told.page = live?.topUrl ?? live?.url;
  rt.agentTold.set(tabId, told);
  return told;
}

/** Tells the agent how the tab's sign-in goes, or that there is nothing to tell. */
async function tellProgress(rt: Runtime, tabId: number, agent: AgentAccounts): Promise<void> {
  const progress = rt.agentProgress.get(tabId);
  const told = toldOf(rt, tabId, rt.documents.get(frameKey({ tabId, frameId: 0 })));
  let notice: AgentNotice | undefined;
  if (progress) {
    const { asking: _asking, asked: _asked, page: _page, ...rest } = progress;
    notice = rest;
  }
  // The host may still hold what an earlier worker told it, so the first one always goes.
  const key = JSON.stringify(notice ?? null);
  if (told.key === key) return;
  told.key = key;
  try {
    await agent.tell(tabId, notice);
  } catch {
    // The tab's next report tells it.
    if (told.key === key) delete told.key;
  }
}

/**
 * Tells the agent why the tab waits for an account, else how its sign-in goes. Without an
 * agent, does nothing.
 */
export async function tellAgent(rt: Runtime, tabId: number): Promise<void> {
  const agent = rt.options.agentAccounts;
  if (!agent) return;
  const waiting = rt.pending.get(tabId);
  if (!waiting) {
    await tellProgress(rt, tabId, agent);
    return;
  }
  const told = toldOf(rt, tabId, rt.documents.get(frameKey(waiting.document)));
  const waits = () => rt.pending.get(tabId) === waiting;
  let key: string | undefined;
  try {
    // A refused page may never report again, so a lost answer is asked for again.
    const named = await retried(() => agent.named(), waits);
    if (!named || !waits()) return;
    // A page offers the same choice again each time it reports. The usernames are then not
    // read again.
    const { document, candidates, ask, paused } = waiting;
    key = JSON.stringify([document.documentId, candidates, ask, paused, named]);
    if (told.key === key) return;
    const notice = await noticeFor(rt, waiting, named);
    // Another page, or a login, has replaced the choice in the meantime.
    if (!notice || !waits()) return;
    told.key = key;
    await agent.tell(tabId, notice, named);
  } catch {
    // The page's next report tells it.
    if (told.key === key) delete told.key;
  }
}

/**
 * Whether a restarted worker could not learn it again: why a login failed or never started,
 * or which detail its page needs.
 */
const lost = (progress: TabProgress | undefined): boolean =>
  progress !== undefined && (progress.state !== "running" || waitsForDetail(progress));

/** What `lost` says of each tab. */
export const agentProgressKept = (rt: Runtime) =>
  [...rt.agentProgress].flatMap(([tabId, progress]) => {
    const { state, reason, site, page } = progress;
    return lost(progress) && reason !== undefined
      ? [{ tabId, state, reason, site, ...(page ? { page } : {}) }]
      : [];
  });

/** Changes what is known of the tab's sign-in, and keeps what a restart would lose. */
function keepProgress(
  rt: Runtime,
  tabId: number,
  next: (TabProgress & { site: string; page: string | undefined }) | undefined,
): void {
  const before = rt.agentProgress.get(tabId);
  if (next) rt.agentProgress.set(tabId, next);
  else rt.agentProgress.delete(tabId);
  if (lost(before) || lost(next))
    void rt.vars.sessionLoaded.then(() => quietly(rt, () => saveSession(rt)));
}

function setProgress(
  rt: Runtime,
  tabId: number,
  origin: string,
  next: TabProgress | null,
  asked?: string,
): void {
  const top = rt.documents.get(frameKey({ tabId, frameId: 0 }));
  keepProgress(
    rt,
    tabId,
    next
      ? {
          ...next,
          site: new URL(origin).hostname,
          page: top?.document.documentId,
          ...(next.asking && asked ? { asked } : {}),
        }
      : undefined,
  );
  void tellAgent(rt, tabId);
}

/**
 * Reads a log report about `documentId` for how the tab's sign-in goes, as the badge does
 * (ADR 0038).
 */
export function reportToAgent(rt: Runtime, value: LoginReport, documentId?: string): void {
  if (!rt.options.agentAccounts) return;
  const { tabId } = value;
  // The offered choice says why the page was refused.
  if (value.type === "refused" && rt.pending.has(tabId)) return;
  const before = rt.agentProgress.get(tabId);
  // The model's answer about a page that the tab showed before the one it is asked about now.
  const answers = value.type === "generation" && value.outcome !== "sent";
  if (answers && before?.asking && before.asked !== documentId) return;
  const next = nextProgress(before, value);
  if (next !== undefined) setProgress(rt, tabId, value.origin, next, documentId);
}

/** Tells the agent of a sign-in form or an error page that answered the tab's login. */
export function pageToAgent(
  rt: Runtime,
  run: Execution,
  shown: Parameters<typeof pageProgress>[1],
): void {
  if (!rt.options.agentAccounts || run.metadata.outcome !== "unknown-submit") return;
  if (ssoChild(rt.sso, run.metadata)) return;
  const { tabId, origin } = run.live.document;
  const next = pageProgress(rt.agentProgress.get(tabId), {
    ...shown,
    formShown: shown.formShown && run.metadata.route === "password",
  });
  if (next !== undefined) setProgress(rt, tabId, origin, next);
}

/** Tells the agent that a login which had ended otherwise failed after all. */
export function agentLoginFailed(
  rt: Runtime,
  { tabId, origin }: LoginDocument,
  reason: string,
): void {
  if (rt.options.agentAccounts) setProgress(rt, tabId, origin, { state: "failed", reason });
}

/** The origin and path of a page. The space keeps it apart from a document's ID. */
const pageKey = ({ document, path }: LiveDocument) => `${document.origin} ${path}`;

/** The model is asked about a page without a recipe, and `agentAnswered` tells its answer. */
export function agentAsks(rt: Runtime, live: LiveDocument): void {
  if (rt.options.agentAccounts) rt.agentAsks.add(pageKey(live));
}

/**
 * Tells the agent the answer about `live` for each page like it that waited for it. With a
 * recipe those pages announce again and start.
 */
export function agentAnswered(rt: Runtime, live: LiveDocument, answer: LoginReport): void {
  const key = pageKey(live);
  if (!rt.agentAsks.delete(key)) return;
  for (const [tabId, progress] of [...rt.agentProgress])
    if (progress.asked === key)
      setProgress(rt, tabId, live.document.origin, nextProgress(progress, answer) ?? null);
}

/**
 * Tells the agent that a page waits for the model's answer about an earlier one like it, as
 * after a reload (`sending`), or that the model answered without a recipe (`sent`).
 *
 * A page is not asked for its form while the earlier one is in flight, so without `form` it
 * waits as well, unless it follows a sign-in. An answer that an earlier worker asked for
 * never comes.
 */
export function agentPageHeld(
  rt: Runtime,
  live: LiveDocument,
  hold: "sending" | "sent",
  form: boolean,
): void {
  const { tabId, frameId, documentId, origin } = live.document;
  if (!rt.options.agentAccounts || rt.agentProgress.has(tabId)) return;
  const key = pageKey(live);
  if (rt.agentAsks.has(key)) {
    if (form || (frameId === 0 && rt.afterSignIn.get(tabId) !== documentId))
      setProgress(rt, tabId, origin, { state: "running", asking: true }, key);
  } else if (form)
    setProgress(rt, tabId, origin, { state: "not_started", reason: `generation-${hold}` });
}

/**
 * Drops what a page said of the tab's sign-in, once left. A login goes on over its pages, but
 * the detail that one of them asked for goes with it.
 */
export function dropAgentPage(rt: Runtime, tabId: number): void {
  const progress = rt.agentProgress.get(tabId);
  if (!progress) return;
  if (progress.state !== "running" || progress.asking) keepProgress(rt, tabId, undefined);
  else if (waitsForDetail(progress)) {
    const { site, page } = progress;
    keepProgress(rt, tabId, { state: "running", site, page });
  }
}

/** A new top document of the tab says itself how its sign-in goes, also on the same path. */
export function agentPageShown(rt: Runtime, { document }: LiveDocument): void {
  const progress = rt.agentProgress.get(document.tabId);
  if (!progress || document.frameId !== 0 || progress.page === document.documentId) return;
  dropAgentPage(rt, document.tabId);
  void tellAgent(rt, document.tabId);
}

/**
 * Tells of the open tabs what an earlier worker kept, and withdraws what else it told: a page
 * that shows no sign-in any more would not say so.
 */
export async function tellOpenTabs(rt: Runtime): Promise<void> {
  if (!rt.options.agentAccounts) return;
  const tabs = await browser.tabs.query({});
  await rt.vars.sessionLoaded;
  for (const { id } of tabs) if (id !== undefined) void tellAgent(rt, id);
}

/** Tells the agent that the tab signs in through an identity provider. */
export function agentSsoStarted(rt: Runtime, { tabId, origin }: LoginDocument): void {
  if (rt.options.agentAccounts) setProgress(rt, tabId, origin, { state: "running" });
}

/** Withdraws everything about a tab that is gone. */
export function forgetAgentTab(rt: Runtime, tabId: number): void {
  if (!rt.options.agentAccounts) return;
  keepProgress(rt, tabId, undefined);
  void tellAgent(rt, tabId).finally(() => rt.agentTold.delete(tabId));
}

/** Whether a tab has left the page that the agent was told of, also for one that never reports. */
export function agentPageLeft(rt: Runtime, tabId: number, url: string): boolean {
  const next = URL.parse(url);
  const page = URL.parse(rt.agentTold.get(tabId)?.page ?? "");
  // A worker that has just started knows no page. It asks every page to report again.
  return !page || next?.origin !== page.origin || next.pathname !== page.pathname;
}
