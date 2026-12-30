import { defineContentScript } from "wxt/utils/define-content-script";
import { installPasskeyPage } from "../src/passkeys/page";
import { installPlatformPage } from "../src/passkeys/platform";

/**
 * ADR 0007 bridge: wraps `navigator.credentials.get` and `create` in the page's MAIN world of
 * every top-level HTTPS or `http://localhost` document at document start. Requests Pateat does not claim or decline
 * go to the browser unchanged; the isolated relay and the background decide.
 */
export default defineContentScript({
  // `http://localhost` too, as in Bitwarden (ADR 0050).
  matches: ["https://*/*", "http://localhost/*"],
  runAt: "document_start",
  world: "MAIN",
  main() {
    installPasskeyPage();
    // Some sites offer a passkey only where the browser says it can verify the person itself.
    installPlatformPage();
  },
});
