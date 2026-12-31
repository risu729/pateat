import { createVaultSsoSource, localSsoVaults } from "../src/login/sso-vault";
import { ssoVaultNotices } from "../src/login/sso-notices";
import type { SettingsChangeCause } from "@pateat/contracts";
import { browser } from "wxt/browser";
import { defineBackground } from "wxt/utils/define-background";
import { createProbeCatalog } from "../src/login/dummy";
import {
  createLoginRuntime,
  LOGIN_SITE_WAIT_ALARM,
  LOGIN_WINDOWS_ALARM,
} from "../src/login/runtime";
import { bindingProfileScope } from "../src/login/runtime/binding-review-state";
import { reportLeavesLog } from "../src/login/runtime/report";
import { createRecipeRepairs } from "../src/login/repair";
import { createPageMoney, PAGE_MONEY_KEY } from "../src/login/page-money";
import { createLoginSites } from "../src/login/sites";
import {
  combineFieldSources,
  createVaultFieldSource,
  createVaultUriMatcher,
  createVaultUsernameSource,
  dummyFieldSource,
} from "../src/login/vault";
import { createBrowserCryptoHost } from "../src/crypto/browser";
import { createCryptoProbe, createCryptoProbeControls } from "../src/crypto/probe";
import { createManagedVault, heldSettings, MANAGED_PASSKEY_MS } from "../src/vault/managed";
import { agentPasskeySource } from "../src/vault/agent-passkeys";
import { createAgentAccounts } from "../src/vault/managed-accounts";
import { createVaultProbe } from "../src/vault/probe";
import { createSiteAccountsHandler } from "../src/vault/site-accounts";
import { actionIconState, createActionIcon } from "../src/connections/action-icon";
import { createConnectionRuntime } from "../src/connections/runtime";
import { createConnectionProbeTransport } from "../src/connections/probe";
import { createPasskeyBrowserSites, watchSettingsWrites } from "../src/passkeys/browser-sites";
import { createLoginReprompt, createVaultPasswordCheck } from "../src/login/reprompt";
import { createBrowserPasskeyChooser } from "../src/passkeys/browser-chooser";
import { createPasskeyCreateHandler } from "../src/passkeys/create";
import { answersPasskeys } from "../src/passkeys/platform-answer";
import { createProbePasskeySource } from "../src/passkeys/probe";
import { readPasskeyPolicy } from "../src/passkeys/policy";
import { createRelatedOrigins } from "../src/passkeys/related-origins";
import { createPasskeyRuntime } from "../src/passkeys/runtime";
import { createSignIns, SIGN_INS_KEY } from "../src/passkeys/sign-ins";
import { SETTINGS_STORAGE_KEY } from "../src/settings";
import { snapshotSetting } from "../src/profile-setting";
import { sessionValue, trustedRecord } from "../src/storage";
import { createBrowserVaultTimeout } from "../src/vault/browser-timeout";
import { keyRetention, parseVaultTimeout, VAULT_TIMEOUT_ALARM } from "../src/vault/timeout";
import { followLanguagePreference, i18n } from "../src/i18n";
import { createLoginBadge, LOGIN_BADGE_KEY, setActionBadge } from "../src/login/badge";
import { createCardFormsRuntime } from "../src/login/card-forms-runtime";
import {
  countedOrigin,
  createCountScope,
  createSiteCounter,
  recountingSettings,
  SITE_COUNT_KEY,
} from "../src/login/site-count";
import {
  createPasskeySource,
  createVaultPasskeyFinder,
  createVaultPasskeySource,
  itemPasskeyFacts,
  originPasskeyItems,
  rememberVaultPasskey,
  type VaultPasskeyCandidate,
} from "../src/passkeys/vault";
import {
  createDeviceModel,
  parseSpendLimits,
  DEVICE_CLEF_KEY,
  DEVICE_MODEL_KEY,
  DEVICE_MODEL_SPEND_KEY,
} from "../src/service/device-model";
import {
  createDeviceGeneration,
  createDeviceGenerationBackend,
  DEVICE_GENERATION_KEY,
  generationConnection,
} from "../src/service/device-generation";
import { createLoginGeneration } from "../src/service/generation";
import { createGenerationRequests } from "../src/service/generation-requests";
import { createKeepAwake, keepAlive } from "../src/service/keep-alive";
import { createLogoutService } from "../src/service/logout";
import { createLoginRecords } from "../src/service/login-records";
import { createManagedFetch, createManagedServiceStorage } from "../src/service/managed";
import { readServiceReports } from "../src/service/reports-setting";
import { createLoginOutcomes } from "../src/service/outcomes";
import { createProblemReports } from "../src/service/problems";
import { createRecipeUse } from "../src/service/recipe-use";
import { createSignInReports } from "../src/service/sign-in-reports";
import { createDeviceRecipes } from "../src/service/device-recipes";
import { CODE_WAITS_KEY, createCodeWaits } from "../src/service/code-waits";
import { createEntryBlocks, ENTRY_BLOCKS_KEY } from "../src/service/entry-blocks";
import { createRecipeSync } from "../src/service/recipes";
import { createTransfer } from "../src/service/transfer";
import { createServiceRuntime } from "../src/service/runtime";
import { createSettingsSync } from "../src/service/settings-sync";
import {
  createBrowserGeneratedSlotStorage,
  createBrowserGenerationAttemptStorage,
  createBrowserLoginOutcomeStorage,
  createBrowserPageSampleStorage,
  createBrowserDeviceRecipeStorage,
  createBrowserRecipeCacheStorage,
  createBrowserRecipeReplacementStorage,
  createBrowserRecipeRepairStorage,
  createBrowserRecipeScheduleStorage,
  createBrowserServiceStorage,
  createBrowserSettingsBaseStorage,
  createBrowserSettingsHoldStorage,
  createBrowserVaultSyncStorage,
} from "../src/service/storage";
import { createServiceTransport } from "../src/service/transport";
import { createDiagnosticsHandler } from "../src/diagnostics/status";
import { createDiagnosticsLog } from "../src/diagnostics/background";
import { workerDiagnosticsFacts } from "../src/diagnostics/worker-facts";
import { listenForBackgroundMessages, requestType } from "../src/messaging/background";
import {
  VAULT_SYNC_ALARM,
  VAULT_SYNC_ALARM_MINUTES,
  autoSyncedConnections,
  createVaultAutoSync,
  createVaultSyncRecords,
  type VaultSyncResult,
} from "../src/connections/auto-sync";

export default defineBackground(() => {
  // First, so the logger sees errors from everything set up below.
  const diagnosticsLog = createDiagnosticsLog({
    build: { version: browser.runtime.getManifest().version, revision: PATEAT_BUILD_REVISION },
    settings: () => settings.read(),
    recipeCache: () => recipeCacheStorage.read(),
    connections: () => connections.service.status(),
    onProblem: () => problemReports?.schedule(),
  });
  const { logger } = diagnosticsLog;
  // ADR 0066: warning and error lines, and why Pateat did nothing, go to the paired
  // service; set below, once the service is.
  let problemReports: ReturnType<typeof createProblemReports> | undefined;
  const catalog = import.meta.env.MODE === "probe" ? createProbeCatalog() : undefined;
  const cryptoControls = import.meta.env.MODE === "probe" ? createCryptoProbeControls() : undefined;
  const cryptoHost = createBrowserCryptoHost(
    cryptoControls
      ? { checkpoint: cryptoControls.checkpoint, requestTimeoutMs: cryptoControls.requestTimeoutMs }
      : {},
  );
  const cryptoProbe = cryptoControls ? createCryptoProbe(cryptoHost, cryptoControls) : undefined;
  const vaultProbe = import.meta.env.MODE === "probe" ? createVaultProbe(cryptoHost) : undefined;
  const syntheticSetup =
    import.meta.env.MODE === "probe" ? createConnectionProbeTransport() : undefined;
  const vaultSyncRecords = createVaultSyncRecords(createBrowserVaultSyncStorage());
  const ssoNotices = ssoVaultNotices();
  // Whether a managed browser may use its vault: its settings are synced and not revoked.
  const managedReady = async () =>
    !(await service.settingsSyncPending()) && !(await service.connection())?.rejected;
  // ADR 0093: in Lustret's managed browser the vault and the service are reached through the
  // browser's own host. Everything else is the ordinary runtime.
  const managed =
    import.meta.env.MODE === "managed"
      ? {
          fetch: createManagedFetch(),
          agent: createAgentAccounts(),
          vault: createManagedVault({
            ready: managedReady,
            // Outside the settings store's queue, where a save waits for this vault's catalog.
            settings: async () => (await settings.readStored()).settings,
          }),
        }
      : undefined;
  const connections = createConnectionRuntime(cryptoHost, {
    revisions: vaultSyncRecords,
    ...(catalog ? { baseCatalog: catalog } : {}),
    ...(managed ? { managedCatalog: managed.vault.catalog } : {}),
    ...(syntheticSetup
      ? {
          transportOptions: syntheticSetup.transportOptions,
          containsPermission: syntheticSetup.containsPermission,
        }
      : {}),
    onVaultStateMayChange: () => {
      void actionIcon.refresh();
      void siteCounter.refresh();
      diagnosticsLog.vaultStateMayChange();
      ssoNotices.notify();
      // A card shortcut's notice names no card of a vault that locked (ADR 0035); asked
      // after this setup, which creates the card runtime below.
      void Promise.resolve()
        .then(() => cardForms.vaultStateMayChange())
        .catch(() => undefined);
    },
    // A sync or a restore serves its snapshot only after the record write notified.
    onVaultOpened: () => void siteCounter.refresh(),
    onSync: diagnosticsLog.vaultSync,
    onSignIn: diagnosticsLog.vaultSignIn,
    onRefresh: diagnosticsLog.vaultRefresh,
    // A paired device uses no vault item until its first settings sync (ADR 0023).
    settingsSyncPending: () => service.settingsSyncPending(),
    retention: async () => keyRetention(parseVaultTimeout(await vaultTimeoutSetting.read())),
    vaultTimeout: {
      check: () => vaultTimeout.check(),
      used: (opened) => vaultTimeout.used(opened),
      unclosed: (connectionId) => vaultTimeout.unclosed(connectionId),
    },
  });
  // The vault timeout (ADR 0075), a profile setting synced with the others (ADR 0024). It
  // is read from the stored snapshot, not through the settings store's queue: a settings
  // read lists the vaults, which checks the timeout, so a queued read would wait on itself.
  // An unreadable value locks on restart, as `parseVaultTimeout` reads it.
  const settingsSnapshot = trustedRecord(SETTINGS_STORAGE_KEY);
  const vaultTimeoutSetting = {
    read: async () => snapshotSetting(await settingsSnapshot.read(), "vaultTimeout"),
  };
  const vaultTimeout = createBrowserVaultTimeout({
    setting: vaultTimeoutSetting,
    timeOut: (action, connectionIds, retry) => connections.timeOut(action, connectionIds, retry),
    keepKeys: (retention) => connections.keepKeys(retention),
    report: diagnosticsLog.vaultTimeout,
  });
  // The manifest default is the locked icon; a running worker switches it.
  const actionIcon = createActionIcon({
    states: () => connections.vaultStates(),
    setIcon: (path) => browser.action.setIcon({ path }),
  });
  void actionIcon.refresh();
  // The toolbar badge (ADR 0038): a waiting account choice, a model request in flight, and
  // how the tab's last login ended.
  const loginBadge = createLoginBadge({
    setBadge: setActionBadge,
    storage: sessionValue(LOGIN_BADGE_KEY),
  });
  // Restored at once, before the event that woke the worker saves over the stored badges.
  void loginBadge.restore();
  // Tooltips follow the language chosen on the settings page (ADR 0043); a badge drawn
  // before the stored choice is read is written again once it applies.
  i18n.on("languageChanged", () => loginBadge.relabel());
  void followLanguagePreference();
  // The popup, logins and the site count match a vault the same way, never opening it.
  const vaultUris = managed?.vault.uris ?? createVaultUriMatcher(connections);
  const vaultPasskeyFinder = managed?.vault.passkeys.find ?? createVaultPasskeyFinder(connections);
  // ADR 0021: how many vault items match each tab's HTTP(S) site, under the states above.
  // A count reads only vaults already open, through the login runtime's vault path.
  const siteCounter = createSiteCounter({
    scope: createCountScope(
      { ...connections, settingsSyncPending: () => service.settingsSyncPending() },
      { uris: vaultUris, passkeys: vaultPasskeyFinder },
      catalog,
    ),
    hold: () => login.siteCount.hold(),
    step: (job) => login.siteCount.step(job),
    show: (tabId, origin, state) => loginBadge.count(tabId, origin, state),
    storage: sessionValue(SITE_COUNT_KEY),
  });
  const showCount = (tabId: number) =>
    void browser.tabs
      .get(tabId)
      .then((tab) => siteCounter.apply(tabId, tab.url))
      .catch(() => undefined);
  void browser.tabs
    .query({})
    .then((tabs) => siteCounter.applyTabs(tabs))
    .catch(() => undefined);
  // Chrome resets a tab's badge when its page commits a navigation, which a url change
  // marks; the url shows only on pages Pateat can read.
  browser.tabs.onUpdated.addListener((tabId, change, tab) => {
    if (change.url !== undefined || change.status === "loading" || change.status === "complete")
      loginBadge.loaded(tabId, tab.url);
    if (change.status === "loading") siteCounter.loading(tabId);
    if (change.status === "complete") void siteCounter.loaded(tabId, tab.url);
  });
  browser.tabs.onActivated.addListener(({ tabId }) => showCount(tabId));
  browser.tabs.onRemoved.addListener((tabId) => {
    loginBadge.removed(tabId);
    siteCounter.removed(tabId);
  });
  const settings = connections.settings;
  const serviceTransport = createServiceTransport(managed ? { fetch: managed.fetch } : {});
  // ADR 0040: the recipes this device holds as its own, used while no service is paired.
  const deviceRecipes = createDeviceRecipes({
    storage: createBrowserDeviceRecipeStorage(),
    transport: serviceTransport,
    // Called only during a recipe sync, after the entry blocks below exist.
    uploaded: (recipe, revision, connection) => entryBlocks.uploaded(recipe, revision, connection),
    forgotten: (recipes) => entryBlocks.forgotten(recipes),
  });
  const service = createServiceRuntime({
    storage: managed ? createManagedServiceStorage() : createBrowserServiceStorage(),
    transport: serviceTransport,
    // Chrome match patterns do not carry ports; site access is granted per host.
    hasSiteAccess: (origin) =>
      browser.permissions.contains({ origins: [`https://${new URL(origin).hostname}/*`] }),
    // ADR 0066: a new device's lines start at its pairing.
    onPaired: (connection) => void problemReports?.paired(connection),
    deviceRecipes: {
      count: () => deviceRecipes.count(),
      // Called only after the recipe sync below exists.
      // The record of the limits of recipes made here describes the recipes replaced.
      keepSynced: async () => {
        const synced = await recipeSync.synced();
        if (synced?.length) await deviceRecipes.keep(synced);
        // ADR 0031: their entry blocks stay with them.
        await recipeSync
          .syncedBlocks()
          .then((blocks) => entryBlocks.keep(blocks))
          .catch(() => undefined);
        await deviceGenerationBackend.forget();
      },
      clear: async () => {
        await deviceRecipes.clear();
        await deviceGenerationBackend.forget();
      },
    },
  });
  // ADR 0040: with this device's own key saved, the device makes the model calls itself.
  const deviceModel = createDeviceModel({
    storage: trustedRecord(DEVICE_MODEL_KEY),
    // ADR 0083: with a Cloudflare token saved too, a device without a pairing asks Clef first.
    clef: trustedRecord(DEVICE_CLEF_KEY),
    spend: trustedRecord(DEVICE_MODEL_SPEND_KEY),
    // Read from the stored snapshot like the vault timeout, never behind the settings queue.
    limits: async () =>
      parseSpendLimits(snapshotSetting(await settingsSnapshot.read(), "modelSpendLimits")),
  });
  // ADR 0040: without a pairing, the same routes run here with the key and kept recipes.
  const deviceGenerationBackend = createDeviceGenerationBackend({
    recipes: deviceRecipes,
    storage: trustedRecord(DEVICE_GENERATION_KEY),
    key: deviceModel.direct,
    bindings: async () => (await settings.read()).settings.bindings,
    // A pairing that cannot be read counts as one, so no write is lost to an upload.
    paired: () =>
      service.connection().then(
        (connection) => connection !== undefined,
        () => true,
      ),
  });
  const settingsBaseStorage = createBrowserSettingsBaseStorage();
  const settingsHoldStorage = createBrowserSettingsHoldStorage();
  const settingsSync = createSettingsSync({
    transport: serviceTransport,
    settings,
    storage: settingsBaseStorage,
    hold: settingsHoldStorage,
    // Synced changes replace the policy that running attempts were authorized under.
    applied: () => {
      browserSites.changed();
      login.settingsChanged("synced");
      void siteCounter.refresh();
      passkeys.settingsChanged();
      diagnosticsLog.settingsChanged("synced");
    },
    deferred: () => login.active(),
    catalog: async () => {
      const current = await settings.handle({ version: 1, type: "settings.get" });
      return current.ok ? current.catalog : undefined;
    },
  });
  // ADR 0019, amended 2026-10-18: the first login of each recipe revision sends its result
  // code; one the service could not take goes with the next ended login or recipe sync.
  const loginOutcomes = createLoginOutcomes({
    service,
    transport: serviceTransport,
    storage: createBrowserLoginOutcomeStorage(),
    report: diagnosticsLog.loginOutcome,
  });
  // The profile's `serviceReports` setting turns off the next three.
  const serviceReportsSetting = () =>
    readServiceReports(async () => (await settings.read()).settings);
  // ADR 0055: every login on a recipe revision sends its result and times once it ended.
  const loginRecords = createLoginRecords({
    service,
    transport: serviceTransport,
    build: PATEAT_BUILD_REVISION,
    enabled: async () => (await serviceReportsSetting()).send,
    report: diagnosticsLog.loginRecord,
  });
  // ADR 0095: every sign-in Pateat makes, as it is made, closes the site's notice of it.
  const signInReports = createSignInReports({
    service,
    transport: serviceTransport,
    enabled: async () => (await serviceReportsSetting()).send,
    report: diagnosticsLog.signInReport,
  });
  problemReports = createProblemReports({
    service,
    transport: serviceTransport,
    log: logger,
    build: PATEAT_BUILD_REVISION,
    setting: serviceReportsSetting,
    report: diagnosticsLog.problemsSent,
  });
  // Lines a stopped worker had not sent yet go now.
  void problemReports.flush();
  // ADR 0058: every login that starts on a recipe revision tells the service it was used.
  const recipeUse = createRecipeUse({
    service,
    transport: serviceTransport,
    report: diagnosticsLog.recipeUse,
    // ADR 0060: unpaired, the layout a login starts on is marked used here.
    local: (recipeId, layout) => deviceGenerationBackend.markLayoutUsed(recipeId, layout),
  });
  // Generation and logout go to the paired service, or without a pairing to this device's
  // own routes while a key is saved (ADR 0040, ADR 0063).
  const generationService = {
    connection: () =>
      generationConnection(
        () => service.connection(),
        () =>
          // A key that cannot be read makes no recipes, as none does.
          deviceModel.direct.setting().then(
            (setting) => setting !== undefined,
            () => false,
          ),
      ),
  };
  const generationRequests = createGenerationRequests({
    device: createDeviceGeneration(deviceGenerationBackend),
    service: deviceModel.wrap(serviceTransport),
    samplePage: serviceTransport.samplePage,
  });
  const recipeCacheStorage = createBrowserRecipeCacheStorage();
  const recipeScheduleStorage = createBrowserRecipeScheduleStorage();
  const recipeSync = createRecipeSync({
    service,
    transport: serviceTransport,
    storage: recipeCacheStorage,
    schedule: recipeScheduleStorage,
    settings: settingsSync,
    device: deviceRecipes,
    // Vault items become usable here, so the badge and passkey requests read them again.
    settingsSynced: () => {
      void siteCounter.refresh();
      passkeys.settingsChanged();
    },
    build: PATEAT_BUILD_REVISION,
    report: (outcome, changes) => {
      diagnosticsLog.recipeSync(outcome, changes);
      if (outcome === "synced") {
        void loginOutcomes.flush();
        void entryBlocks.flush();
        void problemReports?.flush();
      }
    },
  });
  // ADR 0031, amended 2026-11-16: entry recipe revisions whose press led nowhere are the
  // owner's, sent to the service and brought to every device by its recipe sync. Not a
  // login record, so `serviceReports` does not turn it off.
  const entryBlocks = createEntryBlocks({
    storage: trustedRecord(ENTRY_BLOCKS_KEY),
    service,
    transport: serviceTransport,
    synced: () => recipeSync.entryBlocks(),
  });
  // Workers stop when idle, so the persisted schedule, not each start, paces syncs. A managed
  // browser may start from an older saved profile, so its pages wait for a first sync, and
  // each page tries again after a failed one.
  const firstSync = async () => {
    if (await service.settingsSyncPending()) await recipeSync.syncFirst().catch(() => undefined);
  };
  if (managed) void firstSync();
  recipeSync.refreshIfStale();
  // A saved account choice or passkey default is uploaded at once instead of waiting for
  // the next sync, and the site count badge recounts for it.
  const loginSettings: typeof settings = recountingSettings(settings, () => {
    void recipeSync.sync();
    void siteCounter.refresh();
  });
  // ADR 0092: waits for a code or link sent to the person. The login runtime removes those a
  // stopped worker left as it starts.
  const codeWaits = createCodeWaits({
    service,
    storage: sessionValue(CODE_WAITS_KEY),
    keepAlive,
    ...(managed ? { fetch: managed.fetch } : {}),
  });
  const held = managed && heldSettings(settings, managed.vault);
  const vaultFields = createVaultFieldSource(connections);
  const loginFields = combineFieldSources({
    bitwarden: managed?.vault.fields ?? vaultFields,
    ...(catalog ? { dummy: dummyFieldSource } : {}),
  });
  // ADR 0028 amendment of 2026-11-17: a page's shown address is compared with usernames.
  const vaultPasskeys = managed
    ? createPasskeySource(settings, managed.vault.passkeys, held)
    : createVaultPasskeySource(
        connections,
        createVaultUsernameSource({
          ...connections,
          settingsSyncPending: () => service.settingsSyncPending(),
        }),
      );
  // ADR 0093: a managed browser's agent may name the account a page's own request uses.
  const requestPasskeys = managed
    ? agentPasskeySource({
        source: vaultPasskeys,
        agent: managed.agent,
        settings: () => settings.handle({ version: 1, type: "settings.get" }),
        uris: managed.vault.uris,
      })
    : vaultPasskeys;
  // ADR 0084: RP lists of related origins, shared by logins and passkey requests.
  const relatedOrigins = createRelatedOrigins();
  // Automatic vault sync (ADR 0025): a revision check on page events and every five
  // minutes; the full sync and its replacement wait for logins and passkey requests.
  const vaultSync = createVaultAutoSync({
    records: vaultSyncRecords,
    connections: () =>
      autoSyncedConnections({
        configurations: () => connections.registry.list(),
        account: (connectionId) => connections.account(connectionId),
        settings: async () => (await settings.read()).settings,
      }),
    // A stopped worker would leave a refresh claimed and require password sign-in (ADR 0008).
    // A sync opens the next snapshot with the vault's key, so it waits for the timeout's check.
    run: (connectionId, hold) =>
      vaultTimeout
        .check()
        .then(() => vaultTimeout.unclosed(connectionId))
        .then(
          // A vault the timeout could not close stays refused.
          (unclosed): Promise<VaultSyncResult> | VaultSyncResult =>
            unclosed
              ? { outcome: "skipped", reason: "timeout-unclosed" }
              : keepAlive(connections.service.autoSync(connectionId, hold)),
          (): VaultSyncResult => ({ outcome: "skipped", reason: "timeout-check-failed" }),
        ),
    loginActive: () => login.active(),
    report: diagnosticsLog.vaultCheck,
  });
  // ADR 0007: Pateat's own sign-ins per tab, which a site's passkey registration may follow.
  const signIns = createSignIns(sessionValue(SIGN_INS_KEY), (listener) =>
    browser.tabs.onRemoved.addListener(listener),
  );
  const noteSignIn = (tabId: number, origin: string, rpId?: string) =>
    void signIns.add(tabId, { origin, ...(rpId === undefined ? {} : { rpId }) }).catch(() => {});
  let passkeyActive: ((documentId: string) => boolean) | undefined;
  const ssoSource = createVaultSsoSource(managed?.vault.sso ?? localSsoVaults(connections), () =>
    settings.handle({ version: 1, type: "settings.get" }),
  );
  // Bitwarden's re-prompt on a site that honours it, and for a card fill: the chooser window
  // asks first. A managed browser has nobody to type it.
  const reprompt = managed
    ? {}
    : {
        askMasterPassword: createLoginReprompt({
          chooser: () => passkeyChooser,
          check: createVaultPasswordCheck(connections),
          async tab(tabId) {
            const tab = await browser.tabs.get(tabId);
            const window = await browser.windows.get(tab.windowId);
            return { active: tab.active, focused: window.focused, incognito: tab.incognito };
          },
        }),
      };
  /** Sets the alarm `name` for a time, or clears it. */
  const wakeAt = (name: string) => (when: number | undefined) =>
    when === undefined
      ? browser.alarms.clear(name).then(() => undefined)
      : browser.alarms.create(name, { when });
  const login = createLoginRuntime(loginSettings, {
    sso: ssoSource,
    // ADR 0092: a `sent-code` handler waits for the code on the paired service.
    codeWaits,
    pageMoney: createPageMoney(sessionValue(PAGE_MONEY_KEY)),
    bindingScope: async (snapshot) =>
      bindingProfileScope(await settingsBaseStorage.read(), snapshot, await service.connection()),
    bindingSnapshotCurrent: managed?.vault.snapshotCurrent ?? connections.snapshotCurrent,
    passkeyActive: (documentId) => passkeyActive?.(documentId) ?? false,
    vault: vaultSync,
    // Wakes a stopped worker to end a login whose wait for the site or watch ran out
    // (ADR 0022).
    siteWait: wakeAt(LOGIN_SITE_WAIT_ALARM),
    // Wakes a stopped worker to take back the pop-ups a press was allowed (ADR 0009).
    windowsEnd: wakeAt(LOGIN_WINDOWS_ALARM),
    // While a login waits for the site, the worker stays up as for a model call, so the
    // waits kept in memory end it; the alarm covers a worker stopped anyway. A watch ends by
    // the alarm alone, so it keeps no worker up.
    keepAlive: (work) => void keepAlive(work),
    keepAwake: createKeepAwake(),
    fields: loginFields,
    ...(managed && held
      ? {
          usernames: managed.vault.usernames,
          agentAccounts: managed.agent,
          heldSettings: held.get,
        }
      : {}),
    sites: createLoginSites(settings),
    recipes: recipeSync.recipes,
    uris: vaultUris,
    generation: createLoginGeneration({
      service: generationService,
      transport: generationRequests,
      storage: createBrowserGenerationAttemptStorage(),
      slotStorage: createBrowserGeneratedSlotStorage(),
      sampleStorage: createBrowserPageSampleStorage(),
      replaceStorage: createBrowserRecipeReplacementStorage(),
      sync: () => recipeSync.sync(),
      refresh: () => recipeSync.sync({ settings: false }),
    }),
    // ADR 0063: an account switch from the popup signs the tab out first.
    logout: createLogoutService({
      service: generationService,
      transport: generationRequests,
      recipes: recipeSync.recipes,
      refresh: () => recipeSync.sync({ settings: false }),
    }),
    // ADR 0041: a generated recipe whose start page no longer matches is repaired.
    repairs: createRecipeRepairs(createBrowserRecipeRepairStorage()),
    // ADR 0027: a passkey handler runs only for an item Pateat can sign with.
    // ADR 0084: also a passkey of another site's RP ID that lists the page's origin.
    passkeys: (account) =>
      itemPasskeyFacts(held?.passkeys ?? vaultPasskeys, account, relatedOrigins),
    // ADR 0034: a popup choice keeps the page's request only when an item holds a passkey.
    passkeyItems: (origin) => originPasskeyItems(vaultPasskeys, origin),
    // ADR 0007: a hostname chosen "Always" counts as listed while its write waits.
    pendingBrowserSite: (origin) => browserSites.pending(origin),
    entryBlocks,
    report: (report) => {
      diagnosticsLog.login(report);
      // The IdP's own login inside an SSO flow is only logged (ADR 0026, amendment of
      // 2026-11-18): its parent is the login the badge, the service and the records see.
      if (!reportLeavesLog(report)) return;
      loginBadge.observe(report);
      // A site count the login stopped may run once it ended, settled or is only watched.
      if (
        report.type === "attempt" &&
        (report.state === "authenticated" ||
          report.state === "blocked" ||
          report.settled ||
          report.watched)
      )
        siteCounter.retryStopped();
      loginOutcomes.observe(report);
      loginRecords.observe(report);
      recipeUse.observe(report);
    },
    signedIn: (tabId, origin) => noteSignIn(tabId, origin),
    credentialSent: (tabId, origin) =>
      void signIns.add(tabId, { origin, sent: true }).catch(() => {}),
    signingIn: signInReports.signIn,
    badge: loginBadge,
    ...reprompt,
    // ADR 0035 amendment of 2026-12-25: a card verification form of a confirmed login.
    cardPage: {
      ready: (tabId) => cardForms.ready(tabId),
      holdsCode: (document, fields) => cardForms.holdsCode(document, fields),
    },
    // A late answer to the tab's previous page does not take the tab over from its new one.
    announced: (tabId, url) =>
      void browser.tabs
        .get(tabId)
        .then((tab) =>
          countedOrigin(tab.url) === countedOrigin(url)
            ? siteCounter.announced(tabId, url)
            : undefined,
        )
        .catch(() => undefined),
  });
  ssoNotices.attach(login);
  // A tab that moved to a page of a paused site shows `II` (ADR 0062); the badge drops the
  // pause first once the site changed.
  browser.tabs.onUpdated.addListener((_tabId, change, tab) => {
    if (change.url !== undefined) void login.tabLoaded(tab);
  });
  const setupProbe = syntheticSetup?.handler(connections);
  const siteAccounts = createSiteAccountsHandler({
    settings,
    matchUris: vaultUris,
    findPasskeys: vaultPasskeyFinder,
    report: diagnosticsLog.popupAccounts,
    readUsernames: createVaultUsernameSource({
      ...connections,
      settingsSyncPending: () => service.settingsSyncPending(),
    }),
  });
  const passkeyChooser = createBrowserPasskeyChooser();
  // A tab Chrome discards to save memory gets a new ID; its sign-ins and badge stay with it.
  browser.tabs.onReplaced.addListener((added, removed) => {
    loginBadge.replaced(added, removed);
    siteCounter.removed(removed);
    showCount(added);
    cardForms.tabReplaced(added, removed);
    void signIns.replaced(added, removed).catch(() => {});
  });
  // Saving bumps the revision every login attempt checks; never stop a running login with it.
  const rememberPasskey = async (origin: string, candidate: VaultPasskeyCandidate) => {
    if (await login.active()) return;
    await rememberVaultPasskey({ settings: loginSettings, origin, candidate });
    // ADR 0034: the saved default ends a popup choice of that origin in another tab.
    login.siteDefaultSaved();
  };
  // ADR 0007: the chooser's "Always for this site" hands every later passkey request of the
  // page's hostname to the browser, until the site is removed on the settings page.
  // A chosen hostname is written at once and holds while its write runs; a running login
  // and an open offer outlast its revision (`CHOICE_ONLY_CAUSES`).
  const browserSites = createPasskeyBrowserSites({
    // settingsSaved() below recounts and uploads, as loginSettings would.
    settings,
    // The person changed a setting, as a save on the settings page does.
    added: () => settingsSaved("passkey-browser-site"),
  });
  // Every write of the settings, from any path, is read again by the next request.
  watchSettingsWrites(browser.storage.local.onChanged, SETTINGS_STORAGE_KEY, () =>
    browserSites.changed(),
  );
  const passkeyBrowserSite = (origin: string) => browserSites.has(origin);
  // Reads the settings copy kept ahead of requests, so the passkey request does not wait for
  // the settings store; without one, the login runtime reads the store itself.
  const passkeyDefaultUnset = async (origin: string, incognito: boolean) =>
    login.defaultUnset(origin, incognito, await browserSites.settings().catch(() => undefined));
  const addBrowserSite = (origin: string) => browserSites.add(origin);
  const passkeyProbe =
    import.meta.env.MODE === "probe"
      ? createProbePasskeySource(vaultPasskeys, rememberPasskey)
      : undefined;
  // ADR 0022 and ADR 0007: a returned assertion may complete a login and is a sign-in. The
  // vault item that signed it lets a login whose tab moved to the page that asked complete.
  const passkeyAnswered = (
    tabId: number,
    origin: string,
    rpId: string,
    signed: object,
    facts?: { silent?: true; incognito: boolean; documentId: string },
  ) => {
    noteSignIn(tabId, origin, rpId);
    login.passkeyAnswered(
      tabId,
      origin,
      rpId,
      "connectionId" in signed &&
        typeof signed.connectionId === "string" &&
        "itemId" in signed &&
        typeof signed.itemId === "string"
        ? { connectionId: signed.connectionId, itemId: signed.itemId }
        : undefined,
      facts,
    );
  };
  // What both sources' passkey requests share.
  const passkeyOptions = {
    extensionId: browser.runtime.id,
    pagePermission: login.passkeyPagePermission,
    // A managed browser has no person at that window: a request that needs it is handed on.
    ...(managed ? {} : { chooser: passkeyChooser }),
    // ADR 0007: "Always for this site" hands the hostname's requests to the browser.
    browserSite: passkeyBrowserSite,
    addBrowserSite,
    // ADR 0027: a running login's passkey request is answered with its own item.
    loginAccount: login.loginAccount,
    // ADR 0035: unless a press since the login led to its page and money may move there.
    leftLogin: login.leftLogin,
    // ADR 0036 amendment of 2026-11-17: so is one of a login that moved to the page.
    movedLogin: login.movedLogin,
    // ADR 0029: the login logs whether the page asked for a passkey after a step.
    requested: login.passkeyRequested,
    // ADR 0034 amendment of 2026-12-25: a login whose click led to no request goes on.
    asked: login.passkeyAsked,
    // ADR 0022: a login whose tab moves to a quiet page after an answer completes.
    answered: passkeyAnswered,
    // ADR 0009: the pop-ups allowed for the press wait while its passkey is worked on.
    finished: login.windowsDue,
    // ADR 0035: a re-verification after Pateat's login in the tab is answered with that
    // login's item right after a press, never where money may move, else handed on.
    reverification: login.passkeyReverification,
    decideReverification: login.decideReverification,
    // ADR 0093: no dialog answers in a managed browser, so its page is told at once.
    ...(managed ? { refuseUnanswered: true } : {}),
    // ADR 0063: a site that asks every time opens the chooser with no default; so does a
    // paused site's own request, and one the relogin guard holds (ADR 0062).
    defaultUnset: passkeyDefaultUnset,
    // ADR 0034: the page's own conditional request waits for the login of its page.
    conditional: login.conditionalRequest,
    // The open vault is not replaced while a passkey request is looked up or signed.
    hold: () => vaultSync.enter(false),
  };
  const passkeys = passkeyProbe
    ? createPasskeyRuntime(passkeyProbe.source, {
        ...passkeyOptions,
        timeoutMs: passkeyProbe.timeoutMs,
        policy: passkeyProbe.policy,
        remember: passkeyProbe.remember,
      })
    : createPasskeyRuntime(requestPasskeys, {
        ...passkeyOptions,
        relatedOrigins,
        // ADR 0007: presence and verification as the profile's setting says, read per request.
        policy: async () => {
          // As for logins. The request is not admitted yet, so its time starts afterwards and
          // the first settings do not cancel it, though the page still can.
          if (managed) await firstSync();
          return readPasskeyPolicy(async () => (await settings.read()).settings);
        },
        ...(managed ? { timeoutMs: () => MANAGED_PASSKEY_MS } : {}),
        // Only the local log keeps it; the page never learns why.
        report: diagnosticsLog.passkey,
        remember: rememberPasskey,
      });
  passkeyActive = passkeys.active;
  // ADR 0007: an automatic registration listing the vault's passkey right after a Pateat
  // sign-in in the tab, or the credential it sent for one, is refused; every other one goes
  // to the browser. It only reads the vault.
  const passkeyCreate = createPasskeyCreateHandler(passkeyProbe?.source ?? vaultPasskeys, {
    extensionId: browser.runtime.id,
    signIns,
    browserSite: passkeyBrowserSite,
    ...(passkeyProbe
      ? { timeoutMs: passkeyProbe.timeoutMs }
      : { report: diagnosticsLog.passkeyCreate }),
    hold: () => vaultSync.enter(false),
  });

  // Value-free per-device state for bug reports (ADR 0019).
  const diagnostics = createDiagnosticsHandler({
    ...workerDiagnosticsFacts(),
    pseudonym: diagnosticsLog.pseudonyms,
    connections: {
      status: () => connections.service.status(),
      check: async (connectionId) => (await vaultSyncRecords.read()).connections[connectionId],
      async read(connectionId) {
        const configuration = await connections.registry.get(connectionId);
        return configuration ? connections.vaultFor(configuration.profile).store.read() : undefined;
      },
      server: (connectionId) => connections.serverConfig(connectionId),
    },
    cryptoHost: () => cryptoHost.status(),
    actionIcon: async () => actionIconState(await connections.vaultStates()),
    vaultTimeout: async () => parseVaultTimeout(await vaultTimeoutSetting.read()),
    async serviceState() {
      const response = await service.handle({ version: 1, type: "service.get" });
      if (!response.ok) throw new Error(response.error);
      return response.state;
    },
    serviceOrigin: async () => (await service.connection())?.origin,
    async serviceDevice(origin) {
      const connection = await service.connection();
      // Paired again meanwhile, or rejected by a sync since the page's own read.
      return connection?.origin === origin && !connection.rejected
        ? serviceTransport.device(connection.origin, connection.credential)
        : undefined;
    },
    settings: async () => (await settings.read()).settings,
    logSnapshot: () => logger.snapshot(),
    storage: {
      localBytes: () => browser.storage.local.getBytesInUse(null),
      recipeCache: () => recipeCacheStorage.read(),
      recipeSchedule: () => recipeScheduleStorage.read(),
      settingsBase: () => settingsBaseStorage.read(),
      settingsHold: () => settingsHoldStorage.read(),
    },
  });

  browser.runtime.onConnect.addListener((port) => {
    connections.attach(port);
  });
  browser.permissions.onRemoved.addListener(() => {
    void connections.service.permissionsRemoved().catch(() => undefined);
  });
  // Chrome may drop alarms on restart or update, so each worker start re-creates it.
  void browser.alarms
    .get(VAULT_SYNC_ALARM)
    .then((alarm) =>
      alarm
        ? undefined
        : browser.alarms.create(VAULT_SYNC_ALARM, { periodInMinutes: VAULT_SYNC_ALARM_MINUTES }),
    )
    .catch(() => undefined);
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === VAULT_SYNC_ALARM) vaultSync.refreshIfStale();
    if (alarm.name === VAULT_TIMEOUT_ALARM) void vaultTimeout.check().catch(() => undefined);
    if (alarm.name === LOGIN_SITE_WAIT_ALARM) void login.siteWaitDue().catch(() => undefined);
    if (alarm.name === LOGIN_WINDOWS_ALARM) login.windowsDue();
  });
  // Wakes the worker at browser start so automatic unlock shows the unlocked icon.
  browser.runtime.onStartup.addListener(() => {
    void actionIcon.refresh();
  });
  // ADR 0040: a file carries what a pairing shares, for a device without the service.
  const transfer = createTransfer({
    settings,
    recipes: () => recipeSync.inUse(),
    paired: () =>
      service.connection().then(
        (connection) => connection !== undefined,
        () => true,
      ),
    device: deviceRecipes,
    imported: () => settingsSaved(),
  });
  /**
   * Settings this device changed: running work follows them, and they are uploaded. A
   * `cause` of only a choice leaves running logins and passkey requests as they are.
   */
  function settingsSaved(cause?: SettingsChangeCause) {
    browserSites.changed();
    login.settingsChanged("saved", cause);
    void siteCounter.refresh();
    passkeys.settingsChanged(cause);
    diagnosticsLog.settingsChanged("saved");
    void recipeSync.sync();
  }
  // ADR 0035 amendment of 2026-12-11: payment pages' card judgements, on the paths of
  // generation (ADR 0040), kept on the device and per tab for the popup, with the popup's
  // card section and its Fill.
  const cardForms = createCardFormsRuntime({
    settings: held ? { ...settings, handle: held.handle } : settings,
    settingsSaved,
    pause: login.pauseOf,
    service: generationService,
    judgeCardForm: generationRequests.judgeCardForm,
    judgeCardChoice: generationRequests.judgeCardChoice,
    report: diagnosticsLog.cardForm,
    fields: loginFields,
    ...reprompt,
    reportFill: diagnosticsLog.cardFill,
    login: login.card,
    badge: loginBadge,
    async openVaults() {
      const states = await connections.vaultStatesById();
      const open = [...states].flatMap(([id, state]) => (state === "active" ? [id] : []));
      // The probe build's synthetic vaults never lock.
      return new Set([...open, ...(catalog?.connections.map((connection) => connection.id) ?? [])]);
    },
  });
  listenForBackgroundMessages({
    settings: (request) =>
      settings.handle(request).then((response) => {
        if (requestType(request) === "settings.save" && response.ok) settingsSaved();
        return response;
      }),
    siteAccounts: (request, from) =>
      siteAccounts(request, from).catch(() => ({ version: 1, ok: false, reason: "unavailable" })),
    transfer: (request) => transfer.handle(request),
    service: (request) => {
      const type = requestType(request);
      return service.handle(request).then(
        (response) => {
          // A completed pairing syncs at once; an open settings page keeps a stale cache moving.
          if (response.ok && response.state.kind === "connected") {
            if (type === "service.pair") void recipeSync.sync();
            else recipeSync.refreshIfStale();
          }
          // The previous owner's recipes are not kept once their device is gone.
          if ((type === "service.disconnect" || type === "service.forget") && response.ok)
            void recipeSync.clear();
          return response;
        },
        () => ({ ok: false, error: "storage-unavailable" }),
      );
    },
    diagnostics: (request) =>
      request.type === "diagnostics.status" ? diagnostics() : diagnosticsLog.handle(request),
    chooser: (request, sender) =>
      passkeyChooser.handle(request, sender)?.catch(() => ({ ok: false })),
    login: (request, sender) => {
      // Every document announces itself here, which tells the card forms the tab's new page.
      cardForms.documentShown(sender);
      const answer = () =>
        login
          .handle(request, sender)
          .catch(() => ({ ok: false, reason: "runtime-unavailable" }) as const);
      return managed ? firstSync().then(answer) : answer();
    },
    withdrawWindows: () => login.withdrawWindows(),
    card: (request, sender) => cardForms.handle(request, sender),
    passkeyCreate: (request, sender) =>
      passkeyCreate
        .handle(request, sender)
        .catch(() => ({ kind: "delegate", reason: "runtime-unavailable" })),
    passkeys: (request, sender) => {
      if (requestType(request) === "passkey.platform")
        return answersPasskeys(sender, {
          extensionId: browser.runtime.id,
          ready: async () =>
            managed ? firstSync().then(managedReady) : !(await service.settingsSyncPending()),
          // Outside the settings store's queue, which can wait for the vault.
          settings: async () => (await settings.readStored()).settings,
          leaving: browserSites.pending,
          vaultInUse: managed ? async () => true : connections.vaultInUse,
          chooser: !managed,
          defaultUnset: login.defaultUnset,
        }).catch(() => false);
      // The runtime holds the open vault while it reads it for a request, but not while a
      // conditional request waits for a login (ADR 0034); a cancel never waits.
      if (requestType(request) === "passkey.get") vaultSync.refreshIfStale();
      return passkeys
        .handle(request, sender)
        .catch(() => ({ kind: "delegate", reason: "runtime-unavailable" }));
    },
    setupProbe:
      setupProbe &&
      ((request) =>
        setupProbe(request).catch(() => ({ ok: false, error: { code: "setup-unavailable" } }))),
    vaultProbe,
    cryptoProbe,
    passkeyProbe: passkeyProbe?.control,
    // Logged as the unhandled rejection it was before the library caught it.
    failed: diagnosticsLog.rejection,
  });
});
