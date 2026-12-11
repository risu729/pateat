import { browser } from "wxt/browser";
import { trustedRecord, sessionValue } from "../storage";
import { createCardFormService } from "../service/card-form";
import type { ServiceConnection } from "../service/runtime";
import type { ServiceTransport } from "../service/transport";
import { createCardFrameReports } from "./card-form-describe";
import { CARD_FORM_CACHE_KEY, createCardFormCache } from "./card-form-cache";
import { CARD_FORM_TABS_KEY, createCardTabStore } from "./card-form-state";
import { createCardForms } from "./card-forms";

type CardFormsOptions = Parameters<typeof createCardForms>[0];

/**
 * The worker's card judgement as the background wires it (ADR 0035 amendment of
 * 2026-12-11): calls on the paths of generation (ADR 0040), the paired service or the
 * device's own key, with judgements kept in `pateat.card-forms.v1` and each tab's state in
 * `storage.session`, following the tabs' moves and closings.
 */
export function createCardFormsRuntime(options: {
  settings: CardFormsOptions["settings"];
  pause: CardFormsOptions["pause"];
  /** The paired service, or without a pairing the device's own route (ADR 0040). */
  service: { connection(): Promise<ServiceConnection | undefined> };
  judgeCardForm: ServiceTransport["judgeCardForm"];
  report: CardFormsOptions["report"];
}) {
  const { service } = options;
  const cardForms = createCardForms({
    reports: createCardFrameReports(),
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
  return cardForms;
}
