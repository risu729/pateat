import type { SettingsChangeCause } from "@pateat/contracts";
import { browser } from "wxt/browser";
import { trustedRecord, sessionValue } from "../storage";
import { createCardFormService } from "../service/card-form";
import type { ServiceConnection } from "../service/runtime";
import type { ServiceTransport } from "../service/transport";
import { createCardDefaults, type CardDefaultSettings } from "./card-defaults";
import { createCardFill } from "./card-fill";
import { createCardFrameReports } from "./card-form-describe";
import { CARD_FORM_CACHE_KEY, createCardFormCache } from "./card-form-cache";
import { CARD_FORM_TABS_KEY, createCardTabStore } from "./card-form-state";
import { createCardForms } from "./card-forms";
import { CARD_USES_KEY, createCardUses } from "./card-uses";

type CardFormsOptions = Parameters<typeof createCardForms>[0];
type CardFillOptions = Parameters<typeof createCardFill>[0];

/**
 * The worker's card judgement and the popup's card section with its Fill as the background
 * wires them (ADR 0035 amendment of
 * 2026-12-11): calls on the paths of generation (ADR 0040), the paired service or the
 * device's own key, with judgements kept in `pateat.card-forms.v1` and each tab's state in
 * `storage.session`, following the tabs' moves and closings. The card section and its
 * Fill answer the `card` area in front of the judgement's own messages, and so does the
 * popup's default card of the tab's site or of all sites (`card.default`).
 */
export function createCardFormsRuntime(options: {
  settings: CardFormsOptions["settings"] & CardFillOptions["settings"] & CardDefaultSettings;
  /** A default card was written: running work follows the settings, and they are uploaded. */
  settingsSaved(cause: SettingsChangeCause): void;
  pause: CardFormsOptions["pause"];
  /** The paired service, or without a pairing the device's own route (ADR 0040). */
  service: { connection(): Promise<ServiceConnection | undefined> };
  judgeCardForm: ServiceTransport["judgeCardForm"];
  report: CardFormsOptions["report"];
  /** The login's field sources, which also hold the vault's cards. */
  fields: CardFillOptions["fields"];
  askMasterPassword: NonNullable<CardFillOptions["askMasterPassword"]>;
  reportFill: CardFillOptions["report"];
}) {
  const { service } = options;
  // The frames' nonce reports, which the judgement's descriptions and the fill both read.
  const reports = createCardFrameReports();
  const cardForms = createCardForms({
    reports,
    settings: options.settings,
    pause: options.pause,
    connected: () => service.connection().then((connection) => connection !== undefined),
    judge: createCardFormService({ service, transport: { judgeCardForm: options.judgeCardForm } })
      .judge,
    cache: createCardFormCache(trustedRecord(CARD_FORM_CACHE_KEY)),
    tabs: createCardTabStore(sessionValue(CARD_FORM_TABS_KEY)),
    report: options.report,
  });
  browser.tabs.onUpdated.addListener((tabId, change) => {
    if (change.url !== undefined) void cardForms.tabUpdated(tabId, change.url);
  });
  browser.tabs.onRemoved.addListener((tabId) => void cardForms.tabRemoved(tabId));
  const cardFill = createCardFill({
    cardForms,
    settings: options.settings,
    fields: options.fields,
    uses: createCardUses(trustedRecord(CARD_USES_KEY)),
    askMasterPassword: options.askMasterPassword,
    report: options.reportFill,
    reports,
    pause: options.pause,
  });
  browser.tabs.onUpdated.addListener((tabId, change) => {
    if (change.url !== undefined) cardFill.tabUpdated(tabId, change.url);
  });
  browser.tabs.onRemoved.addListener((tabId) => cardFill.tabRemoved(tabId));
  const defaults = createCardDefaults({
    state: (tabId, documentId) => cardForms.state(tabId, documentId),
    settings: options.settings,
    saved: options.settingsSaved,
  });
  return {
    /** The background's `card` area (see `createCardFill`) and `card.default`. */
    handle: async (request: unknown, sender: Parameters<typeof cardFill.handle>[1]) =>
      (await defaults.handle(request)) ?? cardFill.handle(request, sender),
    /** A tab Chrome replaced with a new ID: its card state goes with the old one. */
    tabReplaced(removed: number): void {
      void cardForms.tabRemoved(removed);
      cardFill.tabRemoved(removed);
    },
  };
}
