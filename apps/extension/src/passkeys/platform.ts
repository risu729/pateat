import * as v from "valibot";
import { documentAdmits } from "./relay";
import { PAGE_CHANNEL, PAGE_TIMEOUT_MS, RELAY_ACK_TIMEOUT_MS } from "./wire";

/**
 * Pateat as the browser's platform authenticator (ADR 0007 amendment of 2026-12-30). Some sites
 * show their passkey button only where the browser has one, which Chrome on a PC without Windows
 * Hello, or in Lustret's container, does not.
 */

/**
 * How long the page waits for the answer once the relay has the question. Only the managed
 * build's background waits for the network, for the first settings sync.
 */
export const PLATFORM_TIMEOUT_MS = 5_000;

/**
 * The page script's question, which names nothing, then the relay's acknowledgement at once
 * and its answer, both to all that wait.
 */
const questionSchema = v.strictObject({
  channel: v.literal(PAGE_CHANNEL),
  type: v.literal("platform"),
});
const replySchema = v.variant("type", [
  v.strictObject({ channel: v.literal(PAGE_CHANNEL), type: v.literal("platform-ack") }),
  v.strictObject({
    channel: v.literal(PAGE_CHANNEL),
    type: v.literal("platform-answer"),
    available: v.boolean(),
  }),
]);

/** The capabilities that a platform authenticator with user verification gives a browser. */
const CAPABILITIES = [
  "userVerifyingPlatformAuthenticator",
  "passkeyPlatformAuthenticator",
] as const;

/**
 * MAIN world of a top document: where the browser has no platform authenticator, the page is
 * told that there is one if Pateat takes the site's passkey requests. Whatever else the
 * browser says stays, and so does its answer when the relay gives none.
 */
export function installPlatformPage(scope: Window & typeof globalThis = window): void {
  const credentialClass = scope.PublicKeyCredential as typeof PublicKeyCredential | undefined;
  if (scope.top !== scope || !credentialClass) return;
  const origin = scope.location.origin;

  const answers = () =>
    new Promise<boolean>((resolve) => {
      const finish = (available: boolean) => {
        clearTimeout(timer);
        clearTimeout(ackTimer);
        scope.removeEventListener("message", listener);
        resolve(available);
      };
      const listener = (event: MessageEvent<unknown>) => {
        if (event.source !== scope || event.origin !== origin) return;
        const reply = v.safeParse(replySchema, event.data);
        if (!reply.success) return;
        if (reply.output.type === "platform-ack") clearTimeout(ackTimer);
        else finish(reply.output.available);
      };
      const giveUp = () => finish(false);
      const timer = setTimeout(
        giveUp,
        import.meta.env.MODE === "managed" ? PAGE_TIMEOUT_MS : PLATFORM_TIMEOUT_MS,
      );
      // A page that calls `document.open()` on itself removes the relay's listener for good.
      const ackTimer = setTimeout(giveUp, RELAY_ACK_TIMEOUT_MS);
      scope.addEventListener("message", listener);
      scope.postMessage({ channel: PAGE_CHANNEL, type: "platform" }, origin);
    });

  const available = credentialClass.isUserVerifyingPlatformAuthenticatorAvailable;
  const capabilities = credentialClass.getClientCapabilities;
  // Methods keep the native functions' names, as the wrappers of `get` and `create` do.
  credentialClass.isUserVerifyingPlatformAuthenticatorAvailable = {
    async isUserVerifyingPlatformAuthenticatorAvailable(this: unknown) {
      return (await Reflect.apply(available, this, [])) || answers();
    },
  }.isUserVerifyingPlatformAuthenticatorAvailable;
  credentialClass.getClientCapabilities = {
    async getClientCapabilities(this: unknown) {
      const found = await Reflect.apply(capabilities, this, []);
      const missing = CAPABILITIES.filter((name) => found[name] === false);
      if (missing.length > 0 && (await answers())) for (const name of missing) found[name] = true;
      return found;
    },
  }.getClientCapabilities;
}

/** Isolated world: asks the background, whose failure leaves the page the browser's answer. */
export function installPlatformRelay(send: (message: unknown) => Promise<unknown>): void {
  const listener = async (event: MessageEvent<unknown>) => {
    if (event.source !== window || event.origin !== location.origin) return;
    if (!v.is(questionSchema, event.data)) return;
    window.postMessage({ channel: PAGE_CHANNEL, type: "platform-ack" }, location.origin);
    const available =
      documentAdmits("publickey-credentials-get") &&
      (await Promise.try(() => send({ version: 1, type: "passkey.platform" })).catch(
        () => undefined,
      )) === true;
    window.postMessage(
      { channel: PAGE_CHANNEL, type: "platform-answer", available },
      location.origin,
    );
  };
  window.addEventListener("message", listener);
}
