import { isFieldExcluded, type SettingsResponse } from "@pateat/contracts";
import { everyNamedUsable, retried, type AgentNotice } from "../../vault/managed-accounts";
import type { PageUsernameRead } from "../vault";
import { siteCandidates } from "./choice-save";
import { pageUsernames } from "./field-read";
import type { PendingChoice } from "./session-schemas";
import { frameKey } from "./steps";
import type { LiveDocument, Refusal } from "./types";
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
    return { reason: "account-ambiguous", candidates: candidates.slice(0, 100) };
  const matching = candidates.filter(({ itemId }) => named.includes(itemId));
  return matching.length > 1
    ? { reason: "account-ambiguous", candidates: matching.slice(0, 100) }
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

async function noticeFor(
  rt: Runtime,
  waiting: PendingChoice,
  named: readonly string[],
): Promise<AgentNotice | undefined> {
  const site = new URL(waiting.document.origin).hostname;
  if (waiting.paused) return { site, state: "paused", accounts: [] };
  if (waiting.ask) return { site, state: states[waiting.ask], accounts: [] };
  const saved = await rt.settings.handle({ version: 1, type: "settings.get" });
  const live = rt.documents.get(frameKey(waiting.document));
  if (!saved.ok || live?.document.documentId !== waiting.document.documentId) return undefined;
  const { settings } = saved.snapshot;
  const { catalog } = saved;
  const reads: PageUsernameRead[] = [];
  const accounts: AgentNotice["accounts"] = [];
  for (const { connectionId, itemId } of waiting.candidates.slice(0, NOTICE_ACCOUNTS)) {
    const connection = catalog.connections.find((entry) => entry.id === connectionId);
    const item = connection?.items.find((entry) => entry.id === itemId);
    if (!connection || !item) return undefined;
    accounts.push({ id: itemId, name: item.label.slice(0, NAME_LENGTH), username: null });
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

/** Tells the agent why the tab waits, or that it no longer waits. Without one, does nothing. */
export async function tellAgent(rt: Runtime, tabId: number): Promise<void> {
  const agent = rt.options.agentAccounts;
  if (!agent) return;
  const waiting = rt.pending.get(tabId);
  if (!waiting) {
    // The host may still hold what an earlier worker told it.
    rt.agentTold.delete(tabId);
    await agent.tell(tabId, undefined).catch(() => undefined);
    return;
  }
  const live = rt.documents.get(frameKey(waiting.document));
  const told: { page: string | undefined; key?: string } = rt.agentTold.get(tabId) ?? {
    page: undefined,
  };
  told.page = live?.topUrl ?? live?.url;
  rt.agentTold.set(tabId, told);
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

/** Whether a waiting tab has left the page that waits, also for one that never reports. */
export function agentPageLeft(rt: Runtime, tabId: number, url: string): boolean {
  if (!rt.pending.has(tabId)) return false;
  const next = URL.parse(url);
  const page = URL.parse(rt.agentTold.get(tabId)?.page ?? "");
  // A worker that has just started knows no page. It asks every page to report again.
  return !page || next?.origin !== page.origin || next.pathname !== page.pathname;
}
