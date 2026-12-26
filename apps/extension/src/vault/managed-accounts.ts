import { getItemEligibility, type LocalSettings, type VaultCatalog } from "@pateat/contracts";
import * as v from "valibot";
import type { AgentProgress } from "../login/agent-progress";

// The browser's host answers both requests itself. They never reach Recludat, so they do not
// wait behind the vault's own requests (`connectRecludat`).
const ENDPOINT = "http://pateat.invalid/vault";
/** The host only looks at its own record, so a silent one is not waited for as a vault is. */
const HOST_MS = 5_000;
/** When a notice is sent, and sent again after a failure: the last try ends within 30 s. */
const RETRY_MS = [0, 1_000, 5_000];
const after = (ms: number) =>
  new Promise<false>((resolve) => {
    setTimeout(resolve, ms, false);
  });

/** Runs `ask` again after a failure while `wanted`; `undefined` once it no longer is. */
export async function retried<T>(
  ask: () => Promise<T>,
  wanted: () => boolean,
  replaced?: Promise<true>,
): Promise<T | undefined> {
  let failure: unknown;
  for (const wait of RETRY_MS) {
    // oxlint-disable-next-line no-await-in-loop -- a try follows only a failed one
    if (wait) await Promise.race([after(wait), ...(replaced ? [replaced] : [])]);
    if (wait && !wanted()) return undefined;
    try {
      // oxlint-disable-next-line no-await-in-loop -- as above
      return await ask();
    } catch (error) {
      failure = error;
    }
  }
  throw failure;
}

const namedSchema = v.strictObject({
  accounts: v.pipe(v.array(v.pipe(v.string(), v.uuid())), v.maxLength(20)),
});

/** How a tab's sign-in goes, or why it waits, as the agent is told. */
export type AgentNotice = AgentChoice | ({ site: string } & AgentProgress);

export type AgentChoice = {
  /** Host of the page that asks for the account, from its document's origin. */
  site: string;
  /**
   * `choose_account`: several items match and the agent named none. `unknown_account`: the agent named an item this
   * browser may not use. The others start no login whichever account is named, except after
   * `rejected` for a password refused on an earlier visit (ADR 0085): another one may.
   */
  state: "choose_account" | "unknown_account" | "rejected" | "stopped" | "paused";
  /** `default` marks the one that the settings use where nobody names another. */
  accounts: { id: string; name: string; username: string | null; default?: true }[];
  /** How many more match than are listed. */
  more?: number;
};

export interface AgentAccounts {
  /** The vault items the agent named for this browser; throws when the host does not answer. */
  named(): Promise<readonly string[]>;
  /**
   * Tells the host how the sign-in of `tabId` goes, or that there is nothing to tell. `named` is what the agent had
   * named by then: the host hides a notice that a later choice has answered.
   */
  tell(tabId: number, notice: AgentNotice | undefined, named?: readonly string[]): Promise<void>;
}

/** Whether every item the agent named is a login that this browser may use on some page. */
export function everyNamedUsable(
  settings: LocalSettings,
  catalog: VaultCatalog,
  named: readonly string[],
): boolean {
  return named.every((itemId) =>
    catalog.connections.some(
      ({ id, quarantinedItemIds, items }) =>
        !quarantinedItemIds?.includes(itemId) &&
        getItemEligibility(settings, catalog, id, itemId).eligible &&
        // Not a card or an identity, whose own fields a catalog lists even while empty.
        !items
          .find((item) => item.id === itemId)
          ?.fields.some((field) => /^(?:card|identity)\./u.test(field.id)),
    ),
  );
}

/**
 * The agent that drives a managed browser learns from the browser's host which accounts a
 * sign-in stopped at, and names one there (ADR 0093, amendment of 2026-12-24). Nothing of it
 * is written into a page, where the site could read it.
 */
export function createAgentAccounts(
  send: typeof fetch = globalThis.fetch.bind(globalThis),
): AgentAccounts {
  async function ask(body: object): Promise<unknown> {
    const response = await send(ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      signal: AbortSignal.timeout(HOST_MS),
    });
    if (!response.ok) throw new Error("unavailable");
    return response.json();
  }
  /** Each tab's last message. A newer one waits for it, and ends its further tries. */
  const last = new Map<number, { sent: Promise<void>; replace(): void }>();
  return {
    async named() {
      try {
        return v.parse(namedSchema, await ask({ op: "accounts" })).accounts;
      } catch {
        // The original error could quote the answer.
        throw new Error("unavailable");
      }
    },
    tell(tabId, notice, named = []) {
      const body = { op: "notice", tab: tabId, ...(notice ? { named, notice } : { notice: null }) };
      const previous = last.get(tabId);
      previous?.replace();
      const replaced = Promise.withResolvers<true>();
      let latest = true;
      const sent = (async () => {
        await previous?.sent.catch(() => undefined);
        await retried(
          () => ask(body),
          () => latest,
          replaced.promise,
        );
      })();
      const entry = {
        sent,
        replace() {
          latest = false;
          replaced.resolve(true);
        },
      };
      last.set(tabId, entry);
      return sent.finally(() => {
        if (last.get(tabId) === entry) last.delete(tabId);
      });
    },
  };
}
