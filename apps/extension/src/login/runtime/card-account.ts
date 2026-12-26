import {
  getItemEligibility,
  type DetailLink,
  type LoginAttemptMetadata,
  type SettingsResponse,
} from "@pateat/contracts";
import { cardStatePage } from "../card-form-state";
import type { CardAccount, CardLogin } from "../card-verify";
import { linkedField, savedDetailLink, type DetailOwner } from "../details";
import { terminal } from "./attempt-state";
import { confirmCodeAccount, confirmPageNow } from "./confirm-code-account";
import { confirmCodeIn } from "./confirm-code-wait";
import { confirmBusy, hasConfirmAuthentication, pressPending } from "./confirm-state";
import { detailOwner, refusalKey, removeRefused, sameLink, writeDetailLinks } from "./detail-fill";
import { recordFor, switchingElsewhere, tabAttempt } from "./hold";
import { manualPending } from "./manual-scope";
import { itemMatchesUrl } from "./plan";
import { heldSettings } from "./plan-2";
import { frameKey, siteOf } from "./steps";
import type { Runtime } from "./state";

// Whose login a card verification form belongs to, and the card kept for it (ADR 0035
// amendment of 2026-12-25): the confirmed login of the tab, by the proof a confirmation
// fill reads (delivery 3), or, in a tab without a login of the origin, the account the page
// is signed in with by the rule of the codes after a login (amendment of 2026-12-26); and
// ADR 0061's two links of that login item on the page's origin. The card's values are read
// elsewhere (`card-fill.ts`).

/** The details of a card verification form, each with the vault field its link names. */
const LINKED = [
  { detail: "card-expiry", field: "card.expMonth" },
  { detail: "card-code", field: "card.code" },
] as const;

/**
 * The tab's confirmed login the page belongs to: the one of the page's origin; where the
 * tab has none of that origin, the only one of its registrable domain whose item matches
 * the page's URL, as an issuer signs in on one host and checks the card on another. A
 * login of the page's own origin that is not confirmed gives none, and so do two accounts
 * of the domain: the person may have signed in as either.
 */
async function confirmedLogin(
  rt: Runtime,
  tabId: number,
  page: { url: string; origin: string },
  snapshot: Extract<SettingsResponse, { ok: true }>,
): Promise<LoginAttemptMetadata | undefined> {
  const own = recordFor(rt, tabId, page.origin);
  if (own) return hasConfirmAuthentication(rt, own) ? own : undefined;
  const site = siteOf(page.origin);
  if (site === undefined) return undefined;
  const logins = [...rt.persisted.values()].filter(
    (record) =>
      record.document.tabId === tabId &&
      siteOf(record.account.origin) === site &&
      hasConfirmAuthentication(rt, record),
  );
  const accounts = new Set(
    logins.map(({ account }) => JSON.stringify([account.connectionId, account.itemId])),
  );
  // The latest one, of the one account they are of.
  const login = logins.at(-1);
  if (!login || accounts.size !== 1) return undefined;
  const matched = await itemMatchesUrl(rt, snapshot, login.account, page.url, snapshot.catalog);
  return "reason" in matched ? undefined : login;
}

/**
 * The account of a page in a tab without a login of its origin, as when the site's session was
 * still valid in a new tab: the one a code after the login would be typed for
 * (`confirmCodeAccount`), read anew each time. Its page is the one the tab shows now. The
 * page's only matching account does not count where the page shows another one, or where the
 * tab has a login of the site, which the page may belong to instead.
 */
async function sessionAccount(
  rt: Runtime,
  tabId: number,
  page: { url: string; origin: string },
): Promise<{ connectionId: string; itemId: string } | undefined> {
  const live = rt.documents.get(frameKey({ tabId, frameId: 0 }));
  if (!live || recordFor(rt, tabId, page.origin)) return undefined;
  const shown = await confirmPageNow(rt, live);
  if (!shown || cardStatePage(shown.live.url) !== page.url) return undefined;
  const found = await confirmCodeAccount(rt, shown);
  if (!found || found.proof) return undefined;
  const site = siteOf(page.origin);
  const elsewhere = [...rt.persisted.values()].some(
    ({ document, account }) => document.tabId === tabId && siteOf(account.origin) === site,
  );
  return found.source === "only" && (found.other || elsewhere) ? undefined : found.account;
}

/** The one card both of the owner's links name, when the device may read it from there. */
function linkedCard(
  rt: Runtime,
  snapshot: Extract<SettingsResponse, { ok: true }>,
  found: NonNullable<ReturnType<typeof detailOwner>>,
): CardAccount["linked"] {
  const { settings } = snapshot.snapshot;
  const items = LINKED.map(({ detail, field }) => {
    // A refused link is not used, also while its removal is not written yet.
    if (rt.refusedDetails.has(refusalKey(rt, found.owner, detail))) return undefined;
    const link = savedDetailLink(settings, found.owner, detail);
    const source = link && linkedField(settings, snapshot.catalog, found.connection, link);
    return source?.fieldId === field ? source.itemId : undefined;
  });
  const [itemId] = items;
  return itemId !== undefined && items.every((other) => other === itemId)
    ? { connectionId: found.connection.id, itemId }
    : undefined;
}

async function cardAccount(
  rt: Runtime,
  tabId: number,
  url: string,
): Promise<CardAccount | undefined> {
  const parsed = URL.parse(url);
  if (parsed?.protocol !== "https:") return undefined;
  const page = { url, origin: parsed.origin };
  await rt.vars.loaded;
  await rt.vars.sessionLoaded;
  await rt.confirmFill.loaded;
  if (!rt.confirmFill.healthy || !rt.vars.storageHealthy) return undefined;
  const snapshot = await heldSettings(rt).catch(() => undefined);
  if (!snapshot?.ok) return undefined;
  const login = await confirmedLogin(rt, tabId, page, snapshot);
  const account = login?.account ?? (await sessionAccount(rt, tabId, page));
  if (!account) return undefined;
  const found = detailOwner(rt, { ...account, origin: page.origin }, snapshot.catalog);
  const item = found?.connection.items.find((entry) => entry.id === account.itemId);
  if (
    !found ||
    !item ||
    found.connection.quarantinedItemIds?.includes(item.id) ||
    !getItemEligibility(
      snapshot.snapshot.settings,
      snapshot.catalog,
      account.connectionId,
      account.itemId,
    ).eligible
  )
    return undefined;
  const linked = linkedCard(rt, snapshot, found);
  const chosen = LINKED.some(
    ({ detail }) =>
      rt.refusedDetails.has(refusalKey(rt, found.owner, detail)) ||
      (snapshot.snapshot.settings.detailLinks ?? []).some((link) =>
        sameLink(rt, link, found.owner, detail),
      ),
  );
  return {
    ...(login ? { loginId: login.id } : {}),
    owner: found.owner,
    connectionId: found.connection.id,
    label: item.label,
    ...(linked ? { linked } : {}),
    ...(chosen ? { chosen: true as const } : {}),
  };
}

/**
 * Whether nothing else of Pateat works in the tab, as a confirmation fill requires
 * (`confirmCurrent`): the login still stands, or the tab still has none, and no login, SSO
 * flow, confirmation fill, mailed code being typed, account switch or press of the person
 * runs there. An automatic card fill gives way.
 */
function cardFree(rt: Runtime, tabId: number, documentId: string, account: CardAccount): boolean {
  const { origin } = account.owner;
  const running = tabAttempt(rt, tabId);
  const flow = rt.sso.flows.get(tabId);
  const top = rt.documents.get(frameKey({ tabId, frameId: 0 }));
  return (
    rt.confirmFill.healthy &&
    rt.vars.storageHealthy &&
    (account.loginId === undefined
      ? !recordFor(rt, tabId, origin)
      : [...rt.persisted.values()].some(
          (record) => record.id === account.loginId && hasConfirmAuthentication(rt, record),
        )) &&
    (!running || terminal(running)) &&
    (!flow || flow.ended === true) &&
    !confirmBusy(rt, tabId) &&
    !confirmCodeIn(rt, tabId)?.confirm.operation &&
    !pressPending(rt, tabId) &&
    (top?.document.documentId !== documentId || !manualPending(rt, top)) &&
    !rt.manualStarts.get(tabId)?.pick &&
    !rt.switchesRunning.has(tabId) &&
    !switchingElsewhere(rt, tabId, siteOf(origin)) &&
    !rt.accountPicks.switchingHere(tabId, siteOf(origin), rt.incognitoTabs.get(tabId))
  );
}

/** Whether `link` is one of the owner's two card links, of `itemId` when it is given. */
const isCardLink = (rt: Runtime, link: DetailLink, owner: DetailOwner, itemId?: string) =>
  LINKED.some(({ detail }) => sameLink(rt, link, owner, detail)) &&
  (itemId === undefined || link.source.itemId === itemId);

/** What a card verification form asks of the logins (`CardLogin`). */
export const createCardLogin = (rt: Runtime): CardLogin => ({
  account: (tabId, page) => cardAccount(rt, tabId, page),
  free: (tabId, documentId, account) => cardFree(rt, tabId, documentId, account),
  async link(owner, itemId, guessed) {
    // Read again with the links the write is made over, so a guess replaces no choice.
    let taken = false as boolean;
    const written = await writeDetailLinks(rt, undefined, (links) => {
      taken =
        guessed === true &&
        (links.some((link) => isCardLink(rt, link, owner)) ||
          LINKED.some(({ detail }) => rt.refusedDetails.has(refusalKey(rt, owner, detail))));
      if (taken) return links;
      return [
        ...links.filter((link) => !isCardLink(rt, link, owner)),
        ...LINKED.map(({ detail, field }) => ({ ...owner, detail, source: { itemId, field } })),
      ];
    });
    if (taken) return "taken";
    // The person's new choice replaces one the site refused before, once it is written.
    if (written === "saved" || written === "unchanged")
      for (const { detail } of LINKED) rt.refusedDetails.delete(refusalKey(rt, owner, detail));
    return written;
  },
  async unlink(owner, refused) {
    if (!refused)
      return writeDetailLinks(rt, undefined, (links) =>
        links.filter((link) => !isCardLink(rt, link, owner)),
      );
    const snapshot = await rt.settings
      .handle({ version: 1, type: "settings.get" })
      .catch(() => undefined);
    // The person may have chosen another card meanwhile, which the site did not refuse.
    if (
      snapshot?.ok &&
      !(snapshot.snapshot.settings.detailLinks ?? []).some((link) =>
        isCardLink(rt, link, owner, refused.itemId),
      )
    )
      return "unchanged";
    // No login or page uses the links from here, even after a write that failed, which is
    // made again when a login ends (`removeRefused`).
    for (const { detail } of LINKED)
      rt.refusedDetails.set(refusalKey(rt, owner, detail), { ...owner, detail });
    return removeRefused(rt);
  },
});
