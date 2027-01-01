import { findLiveSiteCandidates } from "../../vault/site-candidates";
import { MAX_BY_HAND, writeConfirmState, type ByHand, type ConfirmWork } from "./confirm-state";
import { documentSettings, heldSettings } from "./plan-2";
import type { SettingsResponse } from "@pateat/contracts";
import type { Runtime } from "./state";
import { frameKey, siteOf } from "./steps";
import type { LiveDocument, SignInShown } from "./types";

// Where a sign-in page that a vault item matches showed in this browser session, with no login of
// Pateat confirmed there since (ADR 0035 amendment of 2027-01-01). The person may have signed in
// there with an account the vault does not hold, so the only matching account of a page on that
// site, or on another site of the same item, is not known to be the page's. A sign-in page that
// the vault could not be asked about counts for every account it may have matched, until the vault
// is asked again: by its address, or by its origin once the worker restarted.

type Items = NonNullable<ByHand["items"]>;
const sameKind = (one: ByHand, other: ByHand) => one.private === other.private;
const sameItem = (one: Items[number], other: Items[number]) =>
  one.connectionId === other.connectionId && one.itemId === other.itemId;
const kindOf = (incognito: boolean | undefined): ByHand => (incognito ? { private: true } : {});
const write = (rt: Runtime) => void writeConfirmState(rt).catch(() => undefined);

/**
 * The pages of the entries whose items are not all known, in memory only. An item may match a
 * page's path alone, and a private window's page is named nowhere else.
 */
const pages = new WeakMap<ByHand, LiveDocument>();

/** Whether a page that announces itself so is the site's sign-in page. */
export const showsSignIn = (
  start: { handler?: unknown } | undefined,
  signIn: SignInShown | undefined,
): boolean => (start !== undefined && !start.handler) || signIn?.identifier === true;

/**
 * The vault's items that match the page, and those that may: a connection alone stands for each
 * of its items. Undefined when nothing is known.
 */
async function matching(
  rt: Runtime,
  { url, incognito }: Pick<LiveDocument, "url" | "incognito">,
  read: SettingsResponse,
): Promise<{ items: Items; named: boolean; waits: boolean } | undefined> {
  if (!rt.uris) return undefined;
  if (!read.ok) return undefined;
  const { catalog, snapshot } = read;
  // The vault is not asked about a private window's pages where the person wants nothing there.
  if (incognito && !snapshot.settings.loginInPrivateWindows) return undefined;
  const scope = await findLiveSiteCandidates({
    settings: snapshot.settings,
    catalog,
    url,
    match: rt.uris,
  });
  // Pateat does not run on such a page at all.
  if (!scope.ok)
    return scope.reason === "invalid-url" ? { items: [], named: false, waits: false } : undefined;
  const found = scope.candidates.map(({ connectionId, itemId }) => ({ connectionId, itemId }));
  return {
    named: found.length > 0,
    waits: scope.unavailableConnections.length > 0,
    items: [
      ...found,
      ...scope.incompleteItems.map(({ connectionId, itemId }) => ({ connectionId, itemId })),
      ...scope.unavailableConnections.map(({ connectionId }) => ({ connectionId })),
      // Its items are not looked for now, but may be once somebody signs in to it.
      ...catalog.connections.flatMap(({ id, signedOut }) =>
        signedOut ? [{ connectionId: id }] : [],
      ),
    ],
  };
}

const union = (entries: readonly ByHand[]): Items => {
  const all: Items = [];
  for (const item of entries.flatMap(({ items }) => items ?? []))
    if (!all.some((entry) => sameItem(entry, item))) all.push(item);
  return all;
};

/** Keeps at most `MAX_BY_HAND` of a kind. What is dropped counts for every site from then on. */
function bound(rt: Runtime, kind: ByHand): void {
  const state = rt.confirmFill;
  const own = state.byHand.filter((entry) => sameKind(entry, kind));
  if (own.length <= MAX_BY_HAND) return;
  const unnamed = own.filter(({ site, items }) => site === undefined && items);
  const dropped = unnamed.length > 1 ? unnamed : own;
  state.byHand = [
    ...state.byHand.filter((entry) => !dropped.includes(entry)),
    {
      ...(kind.private ? { private: true as const } : {}),
      ...(dropped === unnamed ? { items: union(unnamed) } : {}),
    },
  ];
}

/**
 * Asks the vault which items match the entry's page, and keeps its site only where one does.
 * `here` is the site of the page to press, when it is asked again for that.
 */
async function look(rt: Runtime, entry: ByHand, here?: string): Promise<void> {
  const live = pages.get(entry);
  const origin = live?.document.origin ?? entry.origin;
  if (origin === undefined) return;
  const page = live ?? { url: `${origin}/` };
  const found = await (live && here === undefined ? documentSettings(rt, live) : heldSettings(rt))
    .then((read) => matching(rt, page, read))
    .catch(() => undefined);
  const state = rt.confirmFill;
  // A login of Pateat's, the end of the private windows or the limit may have taken it meanwhile.
  if (!found || !state.byHand.includes(entry)) return;
  const site = siteOf(origin);
  const { items, waits } = found;
  // The item of the page to press matches its site, if perhaps not this page without its path.
  const named = found.named || (!live && site !== undefined && site === here);
  if ((!items.length && !named) || (site !== undefined && entry.except?.includes(site))) {
    state.byHand = state.byHand.filter((other) => other !== entry);
    return write(rt);
  }
  entry.items = items;
  if (named && site !== undefined) entry.site = site;
  if (!waits) delete entry.origin;
  if (items.every(({ itemId }) => itemId !== undefined)) {
    delete entry.document;
    pages.delete(entry);
    const merged = state.byHand.filter(
      (other) =>
        other !== entry &&
        sameKind(other, entry) &&
        other.site === entry.site &&
        other.document === undefined &&
        other.items,
    );
    entry.items = union([...merged, entry]);
    state.byHand = state.byHand.filter((other) => !merged.includes(other));
  }
  write(rt);
}

/** A sign-in page shows on `live`. Until the vault was asked, it counts for every account. */
export function signInShown(rt: Runtime, live: LiveDocument): void {
  // Nothing is pressed where it is not known how a page was reached (`preparePress`).
  if (!rt.options.pageReach) return;
  const state = rt.confirmFill;
  const { documentId } = live.document;
  const kind = kindOf(live.incognito);
  const own = state.byHand.filter((entry) => sameKind(entry, kind));
  const every = own.find(({ document, site, items }) => !document && site === undefined && !items);
  const entry = every ?? own.find(({ document }) => document === documentId) ?? kind;
  // What Pateat signed in to before is as unsure as the rest again.
  delete entry.except;
  if (every) return write(rt);
  entry.document = documentId;
  if (!live.incognito) entry.origin = live.document.origin;
  pages.set(entry, live);
  if (!own.includes(entry)) state.byHand = [...state.byHand, entry];
  bound(rt, kind);
  write(rt);
  void look(rt, entry);
}

/** Whether the entry leaves it open whose account the page's is, where only the vault tells. */
function bars(entry: ByHand, { live, account }: ConfirmWork, site: string): boolean {
  return (
    sameKind(entry, kindOf(live.incognito)) &&
    !entry.except?.includes(site) &&
    (entry.site === site ||
      (entry.site === undefined && !entry.items) ||
      entry.items?.some(
        ({ connectionId, itemId }) =>
          connectionId === account.connectionId &&
          (itemId === undefined || itemId === account.itemId),
      ) === true)
  );
}

/** Asks the vault again about the sign-in pages that bar the account only for not being known. */
export async function signInsLooked(rt: Runtime, work: ConfirmWork): Promise<void> {
  const site = siteOf(work.live.document.origin);
  if (site === undefined) return;
  await Promise.all(
    rt.confirmFill.byHand.map((entry) =>
      entry.document !== undefined && bars(entry, work, site) ? look(rt, entry, site) : undefined,
    ),
  );
}

/** Whether the person may have signed in themselves where the page's account is used. */
export function signedInByHand(rt: Runtime, work: ConfirmWork): boolean {
  const site = siteOf(work.live.document.origin);
  return site === undefined || rt.confirmFill.byHand.some((entry) => bars(entry, work, site));
}

/** A login of Pateat's signed in to `origin` in the tab, so its site's account is known. */
export function signedInByPateat(rt: Runtime, tabId: number, origin: string): void {
  const state = rt.confirmFill;
  const site = siteOf(origin);
  if (site === undefined || !state.byHand.length) return;
  const kind = kindOf(rt.documents.get(frameKey({ tabId, frameId: 0 }))?.incognito);
  state.byHand = state.byHand.filter((entry) => !sameKind(entry, kind) || entry.site !== site);
  for (const entry of state.byHand)
    if (sameKind(entry, kind) && !entry.except?.includes(site))
      entry.except = [...(entry.except ?? []), site].slice(-MAX_BY_HAND);
}

/** The last private window closed, and their session with it. */
export async function forgetPrivateSignIns(rt: Runtime): Promise<void> {
  const state = rt.confirmFill;
  await state.loaded;
  const left = state.byHand.filter((entry) => !entry.private);
  if (left.length === state.byHand.length) return;
  state.byHand = left;
  await writeConfirmState(rt);
}
