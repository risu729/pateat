import {
  pagePermissionDocument,
  popupPageSectionShown,
  type CardItemReference,
  type CardSiteDefault,
  type LearnedCodeEntry,
  type LinkSender,
  type LocalSettings,
  type PagePermissionDefaults,
  type RefusedDetailValue,
  type SitePagePermission,
  type SsoMapping,
} from "@pateat/contracts";

export type SiteDefault = LocalSettings["siteDefaults"][number];
export type SiteRule = LocalSettings["excludedSites"][number];
export type PasskeyBrowserSite = LocalSettings["passkeyBrowserSites"][number];
export type Binding = LocalSettings["bindings"][number];
export type AccountPolicy = LocalSettings["accountPolicies"][number];
export type ItemPolicy = LocalSettings["itemPolicies"][number];
export type CustomFieldReview = LocalSettings["customFieldReviews"][number];
type DetailLink = NonNullable<LocalSettings["detailLinks"]>[number];

/**
 * The part of the settings that means the same on every device (ADR 0013): site
 * exclusions, defaults and bindings, each provider account's vault policy and
 * custom-field reviews (ADR 0023), the links to the vault fields that hold a login's
 * personal details (ADR 0061), the identity provider account and origin each SSO method
 * uses (ADR 0085), the senders learned for a site's codes and the domains whose sign-in
 * links open without asking (ADR 0092), the fields whose value a site refused (ADR 0061
 * amendment of 2026-12-30) and the default cards (ADR 0035 amendment of
 * 2026-12-11). Bindings, detail links, SSO mappings, code senders, link senders and refused
 * values belong to the owner; the rest to a profile (ADR 0076). Vault connections stay on this device,
 * and so does the policy of the unsynced demo provider.
 */
export type SyncedSettings = {
  accountPolicies: AccountPolicy[];
  itemPolicies: ItemPolicy[];
  customFieldReviews: CustomFieldReview[];
  excludedSites: SiteRule[];
  passkeyBrowserSites: PasskeyBrowserSite[];
  repromptSites: SiteRule[];
  /** Kept while the list is off; absent in the settings is the same as empty (ADR 0077). */
  allowedSites: SiteRule[];
  allowedSitesEnabled: boolean;
  siteDefaults: SiteDefault[];
  /** Page permissions are profile policy; absent at the defaults or with no overrides. */
  pagePermissionDefaults?: PagePermissionDefaults;
  sitePagePermissions?: SitePagePermission[];
  /**
   * Automatic login in private windows, absent while off (ADR 0062). Like the sites' rules
   * it says how this profile's browsers log in, so it is synced (ADR 0024).
   */
  loginInPrivateWindows?: true;
  /** What the profile's devices send on their own (ADR 0055); absent while sending. */
  serviceReports?: NonNullable<LocalSettings["serviceReports"]>;
  /** The passkey flags claimed (ADR 0007); absent while both are `always`. */
  passkeyPolicy?: NonNullable<LocalSettings["passkeyPolicy"]>;
  /** When the vaults lock or log out (ADR 0075); absent at the default. */
  vaultTimeout?: NonNullable<LocalSettings["vaultTimeout"]>;
  /** The pages' language (ADR 0043) and theme; absent while they follow the browser. */
  language?: NonNullable<LocalSettings["language"]>;
  theme?: NonNullable<LocalSettings["theme"]>;
  /** The spend limits of a device's own key (ADR 0040); absent at the defaults. */
  modelSpendLimits?: NonNullable<LocalSettings["modelSpendLimits"]>;
  /** The default cards the person set (ADR 0035 amendment of 2026-12-11). */
  cardSiteDefaults: CardSiteDefault[];
  cardDefault?: CardItemReference;
  bindings: Binding[];
  detailLinks: DetailLink[];
  /** Owner's mappings from a site's SSO method to its IdP item and origin (ADR 0085). */
  ssoMappings: SsoMapping[];
  /** Owner's senders learned for a site's codes (ADR 0092). */
  codeSenders: LearnedCodeEntry[];
  /** Owner's sites and domains whose sign-in links open without asking (ADR 0092). */
  linkSenders: LinkSender[];
  /** Owner's vault fields whose value a site refused (ADR 0061 amendment of 2026-12-30). */
  refusedDetailValues: RefusedDetailValue[];
  popupPageSection: boolean;
};

const LOCAL_PROVIDER = "dummy";

const shared = <T extends { provider: string }>(entries: T[]) =>
  entries.filter((entry) => entry.provider !== LOCAL_PROVIDER);

const localOnly = <T extends { provider: string }>(entries: T[]) =>
  entries.filter((entry) => entry.provider === LOCAL_PROVIDER);

export function syncedSettings(settings: LocalSettings): SyncedSettings {
  return {
    accountPolicies: shared(settings.accountPolicies),
    itemPolicies: shared(settings.itemPolicies),
    customFieldReviews: shared(settings.customFieldReviews),
    excludedSites: settings.excludedSites,
    ...pagePermissionDocument(settings),
    passkeyBrowserSites: settings.passkeyBrowserSites,
    repromptSites: settings.repromptSites,
    allowedSites: settings.allowedSites ?? [],
    allowedSitesEnabled: settings.allowedSitesEnabled ?? false,
    siteDefaults: settings.siteDefaults,
    ...(settings.loginInPrivateWindows ? { loginInPrivateWindows: true } : {}),
    ...(settings.serviceReports ? { serviceReports: settings.serviceReports } : {}),
    ...(settings.passkeyPolicy ? { passkeyPolicy: settings.passkeyPolicy } : {}),
    ...(settings.vaultTimeout ? { vaultTimeout: settings.vaultTimeout } : {}),
    ...(settings.language ? { language: settings.language } : {}),
    ...(settings.theme ? { theme: settings.theme } : {}),
    ...(settings.modelSpendLimits ? { modelSpendLimits: settings.modelSpendLimits } : {}),
    cardSiteDefaults: settings.cardSiteDefaults ?? [],
    ...(settings.cardDefault ? { cardDefault: settings.cardDefault } : {}),
    bindings: settings.bindings,
    detailLinks: settings.detailLinks ?? [],
    ssoMappings: settings.ssoMappings ?? [],
    codeSenders: settings.codeSenders ?? [],
    linkSenders: settings.linkSenders ?? [],
    refusedDetailValues: settings.refusedDetailValues ?? [],
    popupPageSection: popupPageSectionShown(settings),
  };
}

export const emptySynced: SyncedSettings = {
  accountPolicies: [],
  itemPolicies: [],
  customFieldReviews: [],
  excludedSites: [],
  passkeyBrowserSites: [],
  repromptSites: [],
  allowedSites: [],
  allowedSitesEnabled: false,
  siteDefaults: [],
  cardSiteDefaults: [],
  bindings: [],
  detailLinks: [],
  ssoMappings: [],
  codeSenders: [],
  linkSenders: [],
  refusedDetailValues: [],
  popupPageSection: true,
};

/**
 * Local settings with the synced part replaced; the demo provider's policy stays. The
 * popup's choice is kept only while it hides the page's status, as in the documents, and
 * a setting turned off is the absent field, so the local copy's field goes as well.
 */
export function applySynced(settings: LocalSettings, merged: SyncedSettings): LocalSettings {
  const {
    popupPageSection,
    ssoMappings,
    codeSenders,
    linkSenders,
    refusedDetailValues,
    cardSiteDefaults,
    ...lists
  } = merged;
  const {
    popupPageSection: _replaced,
    ssoMappings: _mappings,
    codeSenders: _senders,
    linkSenders: _linkSenders,
    refusedDetailValues: _refused,
    cardSiteDefaults: _cardSites,
    cardDefault: _card,
    pagePermissionDefaults: _pageDefaults,
    sitePagePermissions: _pageSites,
    loginInPrivateWindows: _off,
    serviceReports: _reports,
    passkeyPolicy: _policy,
    vaultTimeout: _timeout,
    language: _language,
    theme: _theme,
    modelSpendLimits: _limits,
    ...rest
  } = settings;
  return {
    ...rest,
    ...lists,
    accountPolicies: [...merged.accountPolicies, ...localOnly(settings.accountPolicies)],
    itemPolicies: [...merged.itemPolicies, ...localOnly(settings.itemPolicies)],
    customFieldReviews: [...merged.customFieldReviews, ...localOnly(settings.customFieldReviews)],
    ...(ssoMappings.length ? { ssoMappings } : {}),
    ...(codeSenders.length ? { codeSenders } : {}),
    ...(linkSenders.length ? { linkSenders } : {}),
    ...(refusedDetailValues.length ? { refusedDetailValues } : {}),
    ...(cardSiteDefaults.length ? { cardSiteDefaults } : {}),
    ...(popupPageSection ? {} : { popupPageSection: false }),
  };
}

/** The service holds only the synced part; it never stores device-local connections. */
export const serviceDocument = ({
  popupPageSection,
  ssoMappings,
  codeSenders,
  linkSenders,
  refusedDetailValues,
  cardSiteDefaults,
  ...lists
}: SyncedSettings): LocalSettings => ({
  connections: [],
  ...lists,
  // Left out while empty: an optional list that is absent holds none.
  ...(ssoMappings.length ? { ssoMappings } : {}),
  ...(codeSenders.length ? { codeSenders } : {}),
  ...(linkSenders.length ? { linkSenders } : {}),
  ...(refusedDetailValues.length ? { refusedDetailValues } : {}),
  ...(cardSiteDefaults.length ? { cardSiteDefaults } : {}),
  ...(popupPageSection ? {} : { popupPageSection: false }),
});

/** The synced part of the local settings as an exported file holds it (ADR 0040). */
export function exportedSettings(settings: LocalSettings): LocalSettings {
  return serviceDocument(syncedSettings(settings));
}
