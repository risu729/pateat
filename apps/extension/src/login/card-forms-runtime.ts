import type { LoginFieldTarget, SettingsChangeCause } from "@pateat/contracts";
import { browser } from "wxt/browser";
import * as v from "valibot";
import { trustedRecord, sessionValue } from "../storage";
import { createCardFormService } from "../service/card-form";
import { createCardChoiceService } from "../service/card-choice";
import type { ServiceConnection } from "../service/runtime";
import type { ServiceTransport } from "../service/transport";
import type { LoginBadge } from "./badge";
import { createCardDefaults, type CardDefaultSettings } from "./card-defaults";
import { createCardFill } from "./card-fill";
import { createCardFrameReports } from "./card-form-describe";
import { CARD_FORM_CACHE_KEY, createCardFormCache } from "./card-form-cache";
import { CARD_FORM_TABS_KEY, createCardTabStore } from "./card-form-state";
import { createCardForms } from "./card-forms";
import { cardCodeAnswerSchema, cardFillChangedSchema } from "./card-fill-wire";
import { CARD_NOTICE_ALARM, CARD_NOTICES_KEY, createCardNotices } from "./card-notice";
import {
  CARD_FILL_WATCHES_KEY,
  CARD_SHORTCUT_COMMAND,
  createCardFillWatches,
  createCardShortcut,
} from "./card-shortcut";
import { CARD_ASKS_KEY, CARD_PICKS_KEY, createCardPicker } from "./card-pick";
import { CARD_USES_KEY, createCardUses } from "./card-uses";
import { CARD_VERIFIES_KEY, createCardVerify, type CardLogin } from "./card-verify";

type CardFormsOptions = Parameters<typeof createCardForms>[0];
type CardFillOptions = Parameters<typeof createCardFill>[0];

/**
 * How long a confirmation fill waits, at most, for the judgement of a page whose input's own
 * texts hint at a card's security code: the bound of a wait on the end of the looks at that
 * page (ADR 0082).
 */
const CARD_LOOK_WAIT_MS = 15_000;

/**
 * The worker's card judgement and the popup's card section with its Fill as the background
 * wires them (ADR 0035 amendment of
 * 2026-12-11): calls on the paths of generation (ADR 0040), the paired service or the
 * device's own key, with judgements kept in `pateat.card-forms.v3` and each tab's state in
 * `storage.session`, following the tabs' moves and closings. The card section and its
 * Fill answer the `card` area in front of the judgement's own messages, and so does the
 * popup's default card of the tab's site or of all sites (`card.default`). The keyboard
 * shortcut (`fill_card`) fills the card the owner's order decides as **Fill** does, names
 * it and where it went on the toolbar icon's badge and tooltip, and otherwise opens the
 * popup. A card verification form is filled by the card the person chose for the tab's
 * login (`card-verify.ts`, ADR 0035 amendment of 2026-12-25), or where they chose none by
 * the one its name or the AI decides (`card-pick.ts`).
 */
export function createCardFormsRuntime(options: {
  settings: CardFormsOptions["settings"] & CardFillOptions["settings"] & CardDefaultSettings;
  /** A default card was written: running work follows the settings, and they are uploaded. */
  settingsSaved(cause: SettingsChangeCause): void;
  pause: CardFormsOptions["pause"];
  /** The paired service, or without a pairing the device's own route (ADR 0040). */
  service: { connection(): Promise<ServiceConnection | undefined> };
  judgeCardForm: ServiceTransport["judgeCardForm"];
  judgeCardChoice: ServiceTransport["judgeCardChoice"];
  report: CardFormsOptions["report"];
  /** The login's field sources, which also hold the vault's cards. */
  fields: CardFillOptions["fields"];
  /** Left out where nobody can type it: a card that asks for it is then not filled. */
  askMasterPassword?: NonNullable<CardFillOptions["askMasterPassword"]>;
  reportFill: CardFillOptions["report"];
  /** The toolbar badge, which shows what the shortcut's last press did in each tab. */
  badge: Pick<LoginBadge, "card">;
  /** The tab's confirmed login and the card kept for it (`card-account.ts`). */
  login: CardLogin;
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
    judged: (tabId) => void cardVerify.fillLinkedCard(tabId),
  });
  const cardVerify = createCardVerify({
    store: sessionValue(CARD_VERIFIES_KEY),
    login: options.login,
    state: (tabId, documentId) => cardForms.state(tabId, documentId),
    fill: (request, marker) => cardFill.fill(request, marker),
    report: options.reportFill,
    pick: createCardPicker({
      record: trustedRecord(CARD_PICKS_KEY),
      asks: sessionValue(CARD_ASKS_KEY),
      settings: options.settings,
      pause: options.pause,
      tab: (tabId) => browser.tabs.get(tabId),
      ask: createCardChoiceService({
        service,
        transport: { judgeCardChoice: options.judgeCardChoice },
      }).choose,
      report: options.reportFill,
    }),
    ask: (tabId) =>
      browser.tabs.sendMessage(tabId, { version: 1, type: "card.ask" }, { frameId: 0 }),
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
    verify: cardVerify.hooks,
    login: options.login,
    filled(done) {
      void watches.note(done).catch(() => undefined);
      // The tab holds another fill's values now; the shortcut names its own card again.
      notices.clear(done.tabId);
    },
    ...(options.askMasterPassword ? { askMasterPassword: options.askMasterPassword } : {}),
    report: options.reportFill,
    reports,
    pause: options.pause,
  });
  browser.tabs.onRemoved.addListener((tabId) => {
    cardFill.tabRemoved(tabId);
    void cardVerify.tabRemoved(tabId);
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
    if (change.url !== undefined) {
      cardFill.tabUpdated(tabId, change.url);
      void cardVerify.navigated(tabId, change.url);
    }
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
    /**
     * The background's `card` area (see `createCardFill`), `card.default`, and a card
     * verification form's messages (see `createCardVerify`).
     */
    async handle(request: unknown, sender: Parameters<typeof cardFill.handle>[1]) {
      // A fill's values taken back end the badge's notice of the card filled.
      if (sender.tab?.id !== undefined && v.is(cardFillChangedSchema, request))
        shortcut.takenBack(sender.tab.id);
      const verified = await cardVerify.handle(request, sender);
      if (verified) return verified.answer;
      return (await defaults.handle(request)) ?? cardFill.handle(request, sender);
    },
    /**
     * The tab's login was confirmed, a confirmation fill of it ended, or its page is known in
     * a tab without a login: a card verification form it shows may be filled now.
     */
    ready: (tabId: number): void => void cardVerify.fillLinkedCard(tabId),
    /**
     * A content script spoke, on any channel: each document announces itself for a login
     * (`installLoginContent`), so a submitted card verification form learns which top
     * documents the tab showed since. Chrome's `loading` marks no document, as a page may
     * have several.
     */
    documentShown({ tab, frameId, documentId }: Parameters<typeof cardFill.handle>[1]): void {
      if (tab?.id !== undefined && frameId === 0 && documentId)
        void cardVerify.documentShown(tab.id, documentId);
    },
    /**
     * Whether one of `fields` in `document` is a card's security code, so no password goes
     * into it. The document itself tells which input each locator finds: one the card
     * judgement names, or one whose own texts hint at a security code (`cardCodeHintInput`).
     * Only a hinted one waits for the judgement of its page, and is taken for one when the
     * looks at the page end without it or {@link CARD_LOOK_WAIT_MS} passed: a password
     * input of any other page never waits.
     */
    async holdsCode(
      document: { tabId: number; frameId: number; documentId: string },
      fields: readonly LoginFieldTarget[],
    ): Promise<boolean> {
      const { tabId, frameId, documentId } = document;
      if (!fields.length) return false;
      const judgement = async () =>
        (await cardForms.state(tabId).catch(() => undefined))?.documents.find(
          (entry) => entry.documentId === documentId,
        )?.judgement;
      const ask = async (judged: Awaited<ReturnType<typeof judgement>>) => {
        const codes =
          judged?.outcome === "judged"
            ? judged.details.flatMap((detail) =>
                detail.field === "card-code" ? [detail.target] : [],
              )
            : [];
        const answer = v.safeParse(
          cardCodeAnswerSchema,
          await browser.tabs
            .sendMessage(
              tabId,
              { version: 1, type: "card.code", codes, fields },
              { frameId, documentId },
            )
            .catch(() => undefined),
        );
        // A document that does not say keeps the password out.
        return answer.success ? answer.output : ({ same: true, hinted: true } as const);
      };
      const shown = await ask(await judgement());
      if (shown.same || !shown.hinted) return shown.same;
      const bound = new AbortController();
      const timer = setTimeout(() => bound.abort(), CARD_LOOK_WAIT_MS);
      await cardForms.judged(document, bound.signal);
      clearTimeout(timer);
      const judged = await judgement();
      if (judged?.outcome !== "judged" && judged?.outcome !== "abstained") return true;
      return (await ask(judged)).same;
    },
    /** A vault may have locked: the badge names no card of a locked vault (ADR 0035). */
    vaultStateMayChange(): Promise<void> {
      return notices.vaultsChanged(options.openVaults);
    },
    /**
     * A tab Chrome replaced with a new ID: its card state goes with the old one. The
     * shortcut's notice moves with it, as the badge does, and so does what card
     * verification forms were given in it.
     */
    tabReplaced(added: number, removed: number): void {
      void cardForms.tabRemoved(removed);
      cardFill.tabRemoved(removed);
      void cardVerify.tabReplaced(added, removed);
      void watches.drop(removed).catch(() => undefined);
      notices.replaced(added, removed);
    },
  };
}
