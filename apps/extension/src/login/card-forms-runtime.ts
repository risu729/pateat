import type { SettingsChangeCause } from "@pateat/contracts";
import { browser } from "wxt/browser";
import * as v from "valibot";
import { trustedRecord, sessionValue } from "../storage";
import { createCardFormService } from "../service/card-form";
import type { ServiceConnection } from "../service/runtime";
import type { ServiceTransport } from "../service/transport";
import type { LoginBadge } from "./badge";
import { createCardDefaults, type CardDefaultSettings } from "./card-defaults";
import { createCardFill } from "./card-fill";
import { createCardFrameReports } from "./card-form-describe";
import { CARD_FORM_CACHE_KEY, createCardFormCache } from "./card-form-cache";
import { CARD_FORM_TABS_KEY, createCardTabStore } from "./card-form-state";
import { createCardForms } from "./card-forms";
import { cardFillChangedSchema } from "./card-fill-wire";
import { CARD_NOTICE_ALARM, CARD_NOTICES_KEY, createCardNotices } from "./card-notice";
import {
  CARD_FILL_WATCHES_KEY,
  CARD_SHORTCUT_COMMAND,
  createCardFillWatches,
  createCardShortcut,
} from "./card-shortcut";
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
 * popup's default card of the tab's site or of all sites (`card.default`). The keyboard
 * shortcut (`fill_card`) fills the card the owner's order decides as **Fill** does, names
 * it and where it went on the toolbar icon's badge and tooltip, and otherwise opens the
 * popup.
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
  /** The toolbar badge, which shows what the shortcut's last press did in each tab. */
  badge: Pick<LoginBadge, "card">;
  /** The connections whose vault is open now, which a notice may name a card of. */
  openVaults(): Promise<ReadonlySet<string>>;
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
  const uses = createCardUses(trustedRecord(CARD_USES_KEY));
  // Each tab's last fill whose documents may still hold its values, which a press of the
  // shortcut asks before it fills another card.
  const watches = createCardFillWatches(sessionValue(CARD_FILL_WATCHES_KEY));
  // What the shortcut's last press did in each tab, on the badge; an alarm wakes a stopped
  // worker to end the next one due.
  const notices = createCardNotices({
    store: sessionValue(CARD_NOTICES_KEY),
    badge: options.badge,
    async wake(when) {
      if (when === undefined) await browser.alarms.clear(CARD_NOTICE_ALARM);
      else await browser.alarms.create(CARD_NOTICE_ALARM, { when });
    },
  });
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === CARD_NOTICE_ALARM) void notices.restored.then(() => notices.due());
  });
  const cardFill = createCardFill({
    cardForms,
    settings: options.settings,
    fields: options.fields,
    uses,
    filled(done) {
      void watches.note(done).catch(() => undefined);
      // The tab holds another fill's values now; the shortcut names its own card again.
      notices.clear(done.tabId);
    },
    askMasterPassword: options.askMasterPassword,
    report: options.reportFill,
    reports,
    pause: options.pause,
  });
  browser.tabs.onRemoved.addListener((tabId) => {
    cardFill.tabRemoved(tabId);
    void watches.drop(tabId).catch(() => undefined);
    notices.removed(tabId);
  });
  const shortcut = createCardShortcut({
    state: (tabId) => cardFill.sectionOf(tabId),
    fill: (request, marker) => cardFill.fill(request, marker),
    idle: (tabId) => cardFill.idle(tabId),
    uses,
    watches,
    ask: (target, message) =>
      browser.tabs.sendMessage(target.tabId, message, {
        frameId: target.frameId,
        documentId: target.documentId,
      }),
    async openPopup(windowId) {
      await browser.action.openPopup(windowId === undefined ? {} : { windowId });
    },
    notices,
    report: options.reportFill,
  });
  // Chrome marks a page's load with `loading`, and a move to another URL with `url`.
  browser.tabs.onUpdated.addListener((tabId, change) => {
    if (change.url !== undefined) cardFill.tabUpdated(tabId, change.url);
    if (change.url !== undefined || change.status !== undefined)
      void shortcut
        .navigated(tabId, { url: change.url, loading: change.status === "loading" })
        .catch(() => undefined);
  });
  browser.commands.onCommand.addListener((command, tab) => {
    if (command === CARD_SHORTCUT_COMMAND) void shortcut.press(tab ?? {}).catch(() => undefined);
  });
  const defaults = createCardDefaults({
    state: (tabId, documentId) => cardForms.state(tabId, documentId),
    settings: options.settings,
    saved: options.settingsSaved,
  });
  return {
    /** The background's `card` area (see `createCardFill`) and `card.default`. */
    async handle(request: unknown, sender: Parameters<typeof cardFill.handle>[1]) {
      // A fill's values taken back end the badge's notice of the card filled.
      if (sender.tab?.id !== undefined && v.is(cardFillChangedSchema, request))
        shortcut.takenBack(sender.tab.id);
      return (await defaults.handle(request)) ?? cardFill.handle(request, sender);
    },
    /** A vault may have locked: the badge names no card of a locked vault (ADR 0035). */
    vaultStateMayChange(): Promise<void> {
      return notices.vaultsChanged(options.openVaults);
    },
    /**
     * A tab Chrome replaced with a new ID: its card state goes with the old one, and the
     * shortcut's notice moves with it, as the badge does.
     */
    tabReplaced(added: number, removed: number): void {
      void cardForms.tabRemoved(removed);
      cardFill.tabRemoved(removed);
      void watches.drop(removed).catch(() => undefined);
      notices.replaced(added, removed);
    },
  };
}
