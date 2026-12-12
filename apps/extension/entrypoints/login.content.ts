import { defineContentScript } from "wxt/utils/define-content-script";
import { installLoginContent } from "../src/login/content";
import { installCardFillContent } from "../src/login/content-card-fill";
import { installCardFormContent } from "../src/login/content-card-form";
import { installCardHintWatch } from "../src/login/content-card-hint";

/**
 * Runs in the isolated world of every HTTP(S) page and frame (ADR 0050). It only announces the
 * document; the background needs a cached recipe for the origin before any observation,
 * and a frame also needs the tab's page to be admitted (ADR 0017). It also watches an https
 * document for a payment page's card hint, and describes the document for the card
 * judgement when the worker asks, and fills a card the person chose in the popup (ADR 0035
 * amendment of 2026-12-11).
 */
export default defineContentScript({
  matches: ["https://*/*", "http://*/*"],
  allFrames: true,
  runAt: "document_idle",
  noScriptStartedPostMessage: true,
  main(ctx) {
    ctx.onInvalidated(installLoginContent());
    ctx.onInvalidated(installCardFormContent());
    ctx.onInvalidated(installCardHintWatch());
    ctx.onInvalidated(installCardFillContent());
  },
});
