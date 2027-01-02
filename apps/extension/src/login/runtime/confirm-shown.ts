// The account a verification page shows, in a tab without Pateat's login (ADR 0035,
// amended 2026-11-22): the page is filled automatically only when it shows the username
// of exactly one of its matching accounts, or, amended 2026-12-10, when only one account
// matches it at all.
import * as v from "valibot";
import { itemAsksForMasterPassword } from "@pateat/contracts";
import { stateResultSchema } from "../wire";
import { send } from "./attempt";
import { pageUsernames } from "./field-read";
import { generationSlotsFor, usernameReads } from "./generation-scope";
import { confirmScopeKey } from "./confirm-state";
import { MAX_HINT_USERNAMES } from "./constants";
import type { LiveDocument } from "./types";
import type { Runtime } from "./state";

/** The account a verification page in a tab without Pateat's login is filled with. */
export type ShownConfirmAccount = {
  account: { origin: string; connectionId: string; itemId: string };
  /**
   * `shown` when the page shows its username, `only` when it is the page's only matching
   * account and the page does not show its username or it has none.
   */
  source: "shown" | "only";
  /** For `only`: the `confirmScopeKey` its scope was found with. */
  scopeKey?: string;
  /** For `only`: the page shows an account that is not this one's username. */
  other?: true;
};

/**
 * The one matching account whose username the page shows in its header or navigation,
 * or, for an all-digit username, masked anywhere on the page (`showsMaskedNumber`), read
 * once, as ADR 0029's E2 reads it: each account's username is read from the vault,
 * sent to the page's content script for its comparison and dropped. Only items matching
 * the page's own URL count, and every one of them is compared, so two items with the
 * same username leave the page to the person. When only one item matches the page at all
 * (amended 2026-12-10), it is the account whether the page shows its username or not
 * (`only`), and an item without a username counts too, unless a matching item this device
 * may not use was left out; the settings and vault snapshots
 * its scope was found with must not change meanwhile (`scopeKey`). None when no account
 * or more than one is found, when the one found asks for the master password on the page,
 * when a vault is unavailable or an item's URIs could not all be checked, when a username
 * cannot be read or the page does not answer, when more than `MAX_HINT_USERNAMES` accounts
 * would be read, or once `here` no longer finds the document on its path.
 */
export async function shownConfirmAccount(
  rt: Runtime,
  live: LiveDocument,
  here: () => LiveDocument | undefined,
): Promise<ShownConfirmAccount | undefined> {
  const found = await shownAccount(rt, live, here);
  return found?.asks ? undefined : found?.shown;
}

/**
 * The same, also when the account's item asks for the master password on the page (`asks`), for
 * a page that no other account may be filled on then.
 */
export async function shownAccount(
  rt: Runtime,
  live: LiveDocument,
  here: () => LiveDocument | undefined,
): Promise<{ shown: ShownConfirmAccount; asks: boolean } | undefined> {
  const read = async () => {
    const snapshot = await rt.settings
      .handle({ version: 1, type: "settings.get" })
      .catch(() => undefined);
    return snapshot?.ok ? confirmScopeKey(snapshot) : undefined;
  };
  const before = await read();
  const scope = await generationSlotsFor(rt, live).catch(() => undefined);
  if (!scope?.complete) return undefined;
  const after = await read();
  // The only item, counted the way the shown account's items are. Any matching item this
  // device may not use may be the page's account instead (`leftOut`); a vault turned off
  // for Pateat is not searched. A top document's scope has no frame-only items today
  // (only a frame's or a selected account's has); the check guards that should it change.
  const only =
    scope.items.length === 1 &&
    !scope.leftOut &&
    !scope.frameOnly?.length &&
    before !== undefined &&
    before === after
      ? scope.items[0]
      : undefined;
  const reads = usernameReads(rt, { ...scope, frameOnly: [] });
  if (reads.length > MAX_HINT_USERNAMES) return undefined;
  if (!reads.length && !only) return undefined;
  const shown: { connectionId: string; itemId: string }[] = [];
  let other = false;
  if (!here()) return undefined;
  const left = reads.values();
  try {
    // One page, asked about one account at a time, as for E2.
    for await (let username of pageUsernames(rt, live, reads)) {
      const { connection, itemId } = left.next().value!;
      // An account whose username could not be read may be the one the page shows.
      if (username === undefined) return undefined;
      if (username) {
        const account: { username: string; masked: true } = { username, masked: true };
        username = "";
        const page = here();
        const answer =
          page && (await send(rt, page, { type: "login.state", account }).catch(() => undefined));
        account.username = "";
        const parsed = v.safeParse(stateResultSchema, answer);
        if (!parsed.success || !parsed.output.ok) return undefined;
        if (parsed.output.signs.username === true)
          shown.push({ connectionId: connection.id, itemId });
        other ||= parsed.output.signs.other === true;
      }
      // Before the next account is read.
      if (!here()) return undefined;
    }
  } catch {
    // A vault that is not local failed, so the accounts were not all compared.
    return undefined;
  }
  const [one] = shown;
  const found =
    shown.length === 1 && one
      ? { ...one, source: "shown" as const }
      : !shown.length && only
        ? { connectionId: only.connection.id, itemId: only.item.id, source: "only" as const }
        : undefined;
  if (!found || !here()) return undefined;
  const item = scope.items.find(
    (entry) => entry.connection.id === found.connectionId && entry.item.id === found.itemId,
  )?.item;
  if (!item) return undefined;
  return {
    asks: itemAsksForMasterPassword(scope.settings, item, live.url),
    shown: {
      account: {
        origin: live.document.origin,
        connectionId: found.connectionId,
        itemId: found.itemId,
      },
      source: found.source,
      ...(found.source === "only" && after !== undefined ? { scopeKey: after } : {}),
      ...(found.source === "only" && other ? { other } : {}),
    },
  };
}
