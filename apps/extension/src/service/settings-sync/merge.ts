import {
  cardSiteDefaultsWithin,
  codeSenderKey,
  detailLinkKey,
  getPagePermissionDefaults,
  linkSenderKey,
  newestCodeSenders,
  newestLinkSenders,
  newestRefusedDetails,
  pagePermissionDocument,
  refusedDetailKey,
  ssoMappingKey,
  type CardSiteDefault,
  type PagePermissionKind,
} from "@pateat/contracts";
import { mergeDetailLinks, mergeEntries, mergeValue, same } from "./entries";
import type {
  SiteDefault,
  SiteRule,
  PasskeyBrowserSite,
  Binding,
  AccountPolicy,
  ItemPolicy,
  CustomFieldReview,
  SyncedSettings,
} from "./synced";

const siteKey = (entry: SiteRule | PasskeyBrowserSite) => entry.hostname;

const defaultKey = (entry: SiteDefault) => entry.origin;

const cardSiteKey = (entry: CardSiteDefault) => entry.site;

const bindingKey = (entry: Binding) =>
  JSON.stringify([
    entry.recipeId,
    entry.origin,
    entry.provider,
    entry.server,
    entry.userId,
    entry.itemId,
  ]);

const accountKey = (entry: AccountPolicy) =>
  JSON.stringify([entry.provider, entry.server, entry.userId]);

const itemKey = (entry: ItemPolicy | CustomFieldReview) =>
  JSON.stringify([entry.provider, entry.server, entry.userId, entry.itemId]);

/** What each side last agreed to: the service's copy and the local copy it accounts for. */
export type SyncBase = { service: SyncedSettings; local: SyncedSettings };

/**
 * An item's policy and its custom-field review merged as one entry: a review changes
 * both, and taking one from each side could pair a review with custom-field exclusions it
 * did not choose, making a field the reviewer excluded usable (ADR 0023).
 */
type ItemEntry = { key: string; policy?: ItemPolicy; review?: CustomFieldReview };

function itemEntries(policies: ItemPolicy[], reviews: CustomFieldReview[]): ItemEntry[] {
  const entries = new Map<string, ItemEntry>();
  for (const policy of policies) entries.set(itemKey(policy), { key: itemKey(policy), policy });
  for (const review of reviews) {
    const key = itemKey(review);
    entries.set(key, { key, ...entries.get(key), review });
  }
  return [...entries.values()];
}

/** A merged value that is absent stays out of the settings, as its default. */
const present = <K extends string, T>(key: K, value: T | undefined) =>
  (value === undefined ? {} : { [key]: value }) as { [P in K]?: T };

export function mergeSyncedSettings(
  base: SyncBase,
  local: SyncedSettings,
  service: SyncedSettings,
): SyncedSettings {
  const part = <K extends keyof SyncedSettings>(name: K) => ({
    service: base.service[name],
    local: base.local[name],
  });
  const items = mergeEntries(
    {
      service: itemEntries(base.service.itemPolicies, base.service.customFieldReviews),
      local: itemEntries(base.local.itemPolicies, base.local.customFieldReviews),
    },
    itemEntries(local.itemPolicies, local.customFieldReviews),
    itemEntries(service.itemPolicies, service.customFieldReviews),
    (entry) => entry.key,
  );
  const defaultParts = {
    service: getPagePermissionDefaults(base.service),
    local: getPagePermissionDefaults(base.local),
  };
  const localDefaults = getPagePermissionDefaults(local);
  const serviceDefaults = getPagePermissionDefaults(service);
  const defaultFor = <K extends PagePermissionKind>(kind: K) =>
    mergeValue(
      { service: defaultParts.service[kind], local: defaultParts.local[kind] },
      localDefaults[kind],
      serviceDefaults[kind],
    );
  const pagePermissions = pagePermissionDocument({
    pagePermissionDefaults: {
      "sign-in": defaultFor("sign-in"),
      confirm: defaultFor("confirm"),
      "personal-details": defaultFor("personal-details"),
    },
    sitePagePermissions: mergeEntries(
      {
        service: base.service.sitePagePermissions ?? [],
        local: base.local.sitePagePermissions ?? [],
      },
      local.sitePagePermissions ?? [],
      service.sitePagePermissions ?? [],
      siteKey,
    ),
  });
  return {
    ...pagePermissions,
    accountPolicies: mergeEntries(
      part("accountPolicies"),
      local.accountPolicies,
      service.accountPolicies,
      accountKey,
    ),
    itemPolicies: items.flatMap((entry) => (entry.policy ? [entry.policy] : [])),
    customFieldReviews: items.flatMap((entry) => (entry.review ? [entry.review] : [])),
    excludedSites: mergeEntries(
      part("excludedSites"),
      local.excludedSites,
      service.excludedSites,
      siteKey,
    ),
    passkeyBrowserSites: mergeEntries(
      part("passkeyBrowserSites"),
      local.passkeyBrowserSites,
      service.passkeyBrowserSites,
      siteKey,
    ),
    repromptSites: mergeEntries(
      part("repromptSites"),
      local.repromptSites,
      service.repromptSites,
      siteKey,
    ),
    allowedSites: mergeEntries(
      part("allowedSites"),
      local.allowedSites,
      service.allowedSites,
      siteKey,
    ),
    allowedSitesEnabled: mergeValue(
      part("allowedSitesEnabled"),
      local.allowedSitesEnabled,
      service.allowedSitesEnabled,
    ),
    siteDefaults: mergeEntries(
      part("siteDefaults"),
      local.siteDefaults,
      service.siteDefaults,
      defaultKey,
    ),
    ...(mergeValue(
      part("loginInPrivateWindows"),
      local.loginInPrivateWindows,
      service.loginInPrivateWindows,
    )
      ? { loginInPrivateWindows: true }
      : {}),
    ...present(
      "serviceReports",
      mergeValue(part("serviceReports"), local.serviceReports, service.serviceReports),
    ),
    ...present(
      "passkeyPolicy",
      mergeValue(part("passkeyPolicy"), local.passkeyPolicy, service.passkeyPolicy),
    ),
    ...present(
      "vaultTimeout",
      mergeValue(part("vaultTimeout"), local.vaultTimeout, service.vaultTimeout),
    ),
    ...present("language", mergeValue(part("language"), local.language, service.language)),
    ...present("theme", mergeValue(part("theme"), local.theme, service.theme)),
    ...present(
      "modelSpendLimits",
      mergeValue(part("modelSpendLimits"), local.modelSpendLimits, service.modelSpendLimits),
    ),
    // Two devices that each set defaults near the list's limit never refuse the merge:
    // past it, the service's entries are kept first (`cardSiteDefaultsWithin`).
    cardSiteDefaults: cardSiteDefaultsWithin(
      mergeEntries(
        part("cardSiteDefaults"),
        local.cardSiteDefaults,
        service.cardSiteDefaults,
        cardSiteKey,
      ),
      service.cardSiteDefaults,
    ),
    ...present(
      "cardDefault",
      mergeValue(part("cardDefault"), local.cardDefault, service.cardDefault),
    ),
    bindings: mergeEntries(part("bindings"), local.bindings, service.bindings, bindingKey),
    detailLinks: mergeDetailLinks(part("detailLinks"), local.detailLinks, service.detailLinks),
    ssoMappings: mergeEntries(
      part("ssoMappings"),
      local.ssoMappings,
      service.ssoMappings,
      ssoMappingKey,
    ),
    // Learned senders merge per entry, and past the list's limit the oldest learned go
    // (ADR 0092), so two devices that each learned some never refuse the merge.
    codeSenders: newestCodeSenders(
      mergeEntries(part("codeSenders"), local.codeSenders, service.codeSenders, codeSenderKey),
    ),
    // The domains whose links the person chose to always open merge the same way. They are
    // apart from the learned senders, whose mail gives codes, and whose links open too and may
    // lead to the sender's own domain; a chosen domain gives links to the site itself alone,
    // and no code (ADR 0092, amendment of 2026-12-24).
    linkSenders: newestLinkSenders(
      mergeEntries(part("linkSenders"), local.linkSenders, service.linkSenders, linkSenderKey),
    ),
    refusedDetailValues: newestRefusedDetails(
      mergeEntries(
        part("refusedDetailValues"),
        local.refusedDetailValues,
        service.refusedDetailValues,
        refusedDetailKey,
      ),
    ),
    popupPageSection: mergeValue(
      part("popupPageSection"),
      local.popupPageSection,
      service.popupPageSection,
    ),
  };
}

/** Order-insensitive comparison, so a reordered copy is not a change. */
export function equalSynced(left: SyncedSettings, right: SyncedSettings): boolean {
  const sorted = <T>(entries: T[], key: (entry: T) => string) =>
    entries.map((entry) => [key(entry), entry] as const).sort(([a], [b]) => (a < b ? -1 : 1));
  return (
    same(sorted(left.accountPolicies, accountKey), sorted(right.accountPolicies, accountKey)) &&
    same(sorted(left.itemPolicies, itemKey), sorted(right.itemPolicies, itemKey)) &&
    same(sorted(left.customFieldReviews, itemKey), sorted(right.customFieldReviews, itemKey)) &&
    same(sorted(left.excludedSites, siteKey), sorted(right.excludedSites, siteKey)) &&
    same(getPagePermissionDefaults(left), getPagePermissionDefaults(right)) &&
    same(
      sorted(left.sitePagePermissions ?? [], siteKey),
      sorted(right.sitePagePermissions ?? [], siteKey),
    ) &&
    same(sorted(left.passkeyBrowserSites, siteKey), sorted(right.passkeyBrowserSites, siteKey)) &&
    same(sorted(left.repromptSites, siteKey), sorted(right.repromptSites, siteKey)) &&
    same(sorted(left.allowedSites, siteKey), sorted(right.allowedSites, siteKey)) &&
    left.allowedSitesEnabled === right.allowedSitesEnabled &&
    same(sorted(left.siteDefaults, defaultKey), sorted(right.siteDefaults, defaultKey)) &&
    left.loginInPrivateWindows === right.loginInPrivateWindows &&
    same(left.serviceReports, right.serviceReports) &&
    same(left.passkeyPolicy, right.passkeyPolicy) &&
    same(left.vaultTimeout, right.vaultTimeout) &&
    left.language === right.language &&
    left.theme === right.theme &&
    same(left.modelSpendLimits, right.modelSpendLimits) &&
    same(sorted(left.cardSiteDefaults, cardSiteKey), sorted(right.cardSiteDefaults, cardSiteKey)) &&
    same(left.cardDefault, right.cardDefault) &&
    same(sorted(left.bindings, bindingKey), sorted(right.bindings, bindingKey)) &&
    same(sorted(left.detailLinks, detailLinkKey), sorted(right.detailLinks, detailLinkKey)) &&
    same(sorted(left.ssoMappings, ssoMappingKey), sorted(right.ssoMappings, ssoMappingKey)) &&
    same(sorted(left.codeSenders, codeSenderKey), sorted(right.codeSenders, codeSenderKey)) &&
    same(sorted(left.linkSenders, linkSenderKey), sorted(right.linkSenders, linkSenderKey)) &&
    same(
      sorted(left.refusedDetailValues, refusedDetailKey),
      sorted(right.refusedDetailValues, refusedDetailKey),
    ) &&
    left.popupPageSection === right.popupPageSection
  );
}
