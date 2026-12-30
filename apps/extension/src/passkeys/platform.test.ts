import { createDefaultSettings, type LocalSettings } from "@pateat/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import mainScript from "../../entrypoints/passkey-main.content";
import { answersPasskeys } from "./platform-answer";
import { installPlatformPage, installPlatformRelay, PLATFORM_TIMEOUT_MS } from "./platform";
import { PAGE_CHANNEL, PAGE_TIMEOUT_MS, RELAY_ACK_TIMEOUT_MS } from "./wire";

const origin = "https://login.example.com";
const extensionId = "extension";
const sender = {
  id: extensionId,
  tab: { id: 1 },
  frameId: 0,
  documentId: "document",
  documentLifecycle: "active",
  origin,
  url: `${origin}/sign-in`,
} as never;

/** What Chrome on Linux answers without a platform authenticator, in part. */
const nativeCapabilities = {
  conditionalCreate: true,
  conditionalGet: false,
  passkeyPlatformAuthenticator: false,
  userVerifyingPlatformAuthenticator: false,
};

/**
 * A top page with the relay, whose messages to the background go to `background`; without one,
 * no relay runs. The page script is installed as `install` does.
 */
function page(
  background?: (message: unknown) => unknown,
  { native = false, allowed = true, top = true, install = () => installPlatformPage() } = {},
) {
  const listeners: Array<(event: unknown) => void> = [];
  const posted: Array<Record<string, unknown>> = [];
  const available = vi.fn(async () => native);
  const capabilities = vi.fn(async () => ({
    ...nativeCapabilities,
    ...(native
      ? { passkeyPlatformAuthenticator: true, userVerifyingPlatformAuthenticator: true }
      : {}),
  }));
  const credentialClass = {
    prototype: {},
    isUserVerifyingPlatformAuthenticatorAvailable: available,
    getClientCapabilities: capabilities,
    isConditionalMediationAvailable: vi.fn(),
  };
  const location = { origin, pathname: "/sign-in" };
  const scope: Record<string, unknown> = {
    navigator: { credentials: { get: vi.fn(), create: vi.fn() } },
    PublicKeyCredential: credentialClass,
    AuthenticatorAssertionResponse: { prototype: {} },
    AbortSignal,
    DOMException,
    location,
    isSecureContext: true,
    addEventListener: (type: string, listener: (event: unknown) => void) => {
      if (type === "message") listeners.push(listener);
    },
    removeEventListener: (_type: string, listener: (event: unknown) => void) => {
      const index = listeners.indexOf(listener);
      if (index !== -1) listeners.splice(index, 1);
    },
    postMessage(data: unknown) {
      const copy = structuredClone(data) as Record<string, unknown>;
      posted.push(copy);
      queueMicrotask(() => {
        for (const listener of [...listeners]) listener({ source: scope, origin, data: copy });
      });
    },
  };
  scope["top"] = top ? scope : {};
  vi.stubGlobal("window", scope);
  vi.stubGlobal("location", location);
  vi.stubGlobal("document", { featurePolicy: { allowsFeature: () => allowed } });
  const send = vi.fn(async (message: unknown) => background?.(message));
  if (background) installPlatformRelay(send);
  install();
  return { credentialClass, available, capabilities, posted, send };
}

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

describe("Pateat as the platform authenticator (ADR 0007)", () => {
  it("answers true where the browser says false and Pateat answers passkeys", async () => {
    const { credentialClass, posted, send } = page(() => true);
    expect(await credentialClass.isUserVerifyingPlatformAuthenticatorAvailable()).toBe(true);
    expect(send).toHaveBeenCalledExactlyOnceWith({ version: 1, type: "passkey.platform" });
    expect(posted).toEqual([
      { channel: PAGE_CHANNEL, type: "platform" },
      { channel: PAGE_CHANNEL, type: "platform-ack" },
      { channel: PAGE_CHANNEL, type: "platform-answer", available: true },
    ]);
  });

  it("changes only the two capabilities of a platform authenticator", async () => {
    const { credentialClass } = page(() => true);
    expect(await credentialClass.getClientCapabilities()).toEqual({
      conditionalCreate: true,
      conditionalGet: false,
      passkeyPlatformAuthenticator: true,
      userVerifyingPlatformAuthenticator: true,
    });
  });

  it("asks nothing where the browser has a platform authenticator", async () => {
    const { credentialClass, posted } = page(() => false, { native: true });
    expect(await credentialClass.isUserVerifyingPlatformAuthenticatorAvailable()).toBe(true);
    expect(await credentialClass.getClientCapabilities()).toMatchObject({
      userVerifyingPlatformAuthenticator: true,
    });
    expect(posted).toEqual([]);
  });

  it.each([
    ["Pateat leaves the site to the browser", () => false, true],
    ["the background gives no answer", () => undefined, true],
    [
      "the background fails",
      () => {
        throw new Error("gone");
      },
      true,
    ],
    ["the document may not ask for a passkey", () => true, false],
  ])("keeps the browser's answer when %s", async (_name, background, allowed) => {
    const { credentialClass, posted } = page(background, { allowed });
    expect(await credentialClass.isUserVerifyingPlatformAuthenticatorAvailable()).toBe(false);
    expect(await credentialClass.getClientCapabilities()).toEqual(nativeCapabilities);
    // The page never learns why.
    expect(posted.filter(({ type }) => type === "platform-answer")).toEqual(
      Array(2).fill({ channel: PAGE_CHANNEL, type: "platform-answer", available: false }),
    );
  });

  it("keeps the browser's answer soon where no relay is left in the page", async () => {
    vi.useFakeTimers();
    vi.stubEnv("MODE", "managed");
    const { credentialClass } = page();
    const settled = vi.fn();
    void credentialClass.isUserVerifyingPlatformAuthenticatorAvailable().then(settled);
    void credentialClass.getClientCapabilities().then(settled);
    await vi.advanceTimersByTimeAsync(RELAY_ACK_TIMEOUT_MS - 1);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled.mock.calls).toEqual([[false], [nativeCapabilities]]);
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each([
    ["production", PLATFORM_TIMEOUT_MS],
    ["managed", PAGE_TIMEOUT_MS],
  ])("waits longer once the relay has the question, in the %s build", async (mode, limit) => {
    vi.useFakeTimers();
    vi.stubEnv("MODE", mode);
    const late = page(() => new Promise((resolve) => setTimeout(() => resolve(true), limit - 1)));
    const answer = late.credentialClass.isUserVerifyingPlatformAuthenticatorAvailable();
    await vi.advanceTimersByTimeAsync(limit - 1);
    expect(await answer).toBe(true);
    expect(vi.getTimerCount()).toBe(0);

    const settled = vi.fn();
    const silent = page(() => new Promise(() => {}));
    void silent.credentialClass.isUserVerifyingPlatformAuthenticatorAvailable().then(settled);
    await vi.advanceTimersByTimeAsync(limit - 1);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(settled).toHaveBeenCalledExactlyOnceWith(false);
  });

  it("passes on the browser's own failure", async () => {
    const { credentialClass, available } = page(() => true);
    available.mockRejectedValue(new TypeError("no"));
    await expect(credentialClass.isUserVerifyingPlatformAuthenticatorAvailable()).rejects.toThrow(
      TypeError,
    );
  });

  it("keeps the functions' names and lengths, and leaves frames alone", async () => {
    const { credentialClass } = page(() => true);
    for (const name of [
      "isUserVerifyingPlatformAuthenticatorAvailable",
      "getClientCapabilities",
    ] as const) {
      expect(credentialClass[name].name).toBe(name);
      expect(credentialClass[name]).toHaveLength(0);
    }
    const frame = page(() => true, { top: false });
    expect(frame.credentialClass.isUserVerifyingPlatformAuthenticatorAvailable).toBe(
      frame.available,
    );
  });
});

describe("the page script's entrypoint", () => {
  it.each(["managed", "production", "probe"])("covers the %s build", async (mode) => {
    vi.stubEnv("MODE", mode);
    const install = () => void mainScript.main(undefined as never);
    const { credentialClass, available, capabilities } = page(() => true, { install });
    const { isUserVerifyingPlatformAuthenticatorAvailable, getClientCapabilities } =
      credentialClass;
    expect(isUserVerifyingPlatformAuthenticatorAvailable).not.toBe(available);
    expect(getClientCapabilities).not.toBe(capabilities);
    expect(await isUserVerifyingPlatformAuthenticatorAvailable()).toBe(true);
  });
});

describe("whether Pateat takes a site's passkey requests", () => {
  const settings = (changes: Partial<LocalSettings> = {}) => ({
    ...createDefaultSettings(),
    ...changes,
  });
  const options = (changes: Partial<Parameters<typeof answersPasskeys>[1]> = {}) => ({
    extensionId,
    ready: async () => true,
    settings: async () => settings(),
    leaving: () => false,
    vaultInUse: async () => true,
    chooser: true,
    defaultUnset: async () => false as const,
    ...changes,
  });
  const from = (changes: object) => ({ ...(sender as object), ...changes }) as never;
  const incognito = from({ tab: { id: 1, incognito: true } });
  const paused = { defaultUnset: async () => "paused" as const };

  it.each([
    ["with a chooser", true],
    ["without one", false],
  ])("does on an ordinary site, also one that asks every time, %s", async (_name, chooser) => {
    for (const asking of [sender, incognito])
      for (const unset of [false, true])
        expect(
          // eslint-disable-next-line no-await-in-loop
          await answersPasskeys(asking, options({ chooser, defaultUnset: async () => unset })),
        ).toBe(true);
  });

  it("does on a paused site only where the chooser can ask", async () => {
    expect(await answersPasskeys(sender, options(paused))).toBe(true);
    expect(await answersPasskeys(incognito, options(paused))).toBe(false);
    expect(await answersPasskeys(sender, options({ ...paused, chooser: false }))).toBe(false);
  });

  it("does not on a site left to the browser, also one just chosen", async () => {
    const listed = settings({ passkeyBrowserSites: [{ hostname: "login.example.com" }] });
    expect(await answersPasskeys(sender, options({ settings: async () => listed }))).toBe(false);
    const leaving = (site: string) => site === origin;
    expect(await answersPasskeys(sender, options({ leaving }))).toBe(false);
  });

  it("does not without a vault in use or before the settings are synced", async () => {
    const chosen = settings();
    const vaultInUse = vi.fn(async () => false);
    expect(
      await answersPasskeys(sender, options({ vaultInUse, settings: async () => chosen })),
    ).toBe(false);
    expect(vaultInUse).toHaveBeenCalledExactlyOnceWith(chosen);
    const read = vi.fn(async () => settings());
    expect(
      await answersPasskeys(sender, options({ ready: async () => false, settings: read })),
    ).toBe(false);
    expect(read).not.toHaveBeenCalled();
  });

  it("does not for a frame, another extension or a host WebAuthn refuses", async () => {
    expect(await answersPasskeys(from({ frameId: 2 }), options())).toBe(false);
    expect(await answersPasskeys(from({ id: "another" }), options())).toBe(false);
    const address = from({ origin: "https://192.0.2.1", url: "https://192.0.2.1/" });
    expect(await answersPasskeys(address, options())).toBe(false);
  });
});
