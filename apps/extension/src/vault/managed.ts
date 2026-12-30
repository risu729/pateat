import {
  LOGIN_OPERATION_MS,
  type LocalSettings,
  type SettingsResponse,
  type SettingsSnapshot,
  type VaultCatalog,
} from "@pateat/contracts";
import { createOffscreenRegexRunner } from "../crypto/regex-offscreen";
import type { RegexRunner } from "../crypto/regex";
import { RemoteReadError, type LoginFieldSource, type PageUsernameSource } from "../login/vault";
import type { SsoVaults } from "../login/sso-vault";
import { createPasskeySource, type PasskeyVault } from "../passkeys/vault";
import type { MetadataProvider } from "../settings";
import { createRecludatLogin } from "./recludat-login";
import type { RecludatHost } from "./recludat-session";
import { connectRecludat } from "./recludat-transport";
import type { LiveUriMatcher } from "./site-candidates";

/** Budget of a passkey request. Each check asks the browser's host, about four times in all. */
export const MANAGED_PASSKEY_MS = 30_000;

async function connectToHost(): Promise<RecludatHost> {
  const signal = AbortSignal.timeout(LOGIN_OPERATION_MS);
  // Packed by wxt.config.ts from the pinned @risu729/recludat-client.
  const module = await WebAssembly.compileStreaming(fetch("/recludat-client.wasm", { signal }));
  return connectRecludat({ module, signal });
}

/**
 * The settings store for checks that release no value themselves, answering a read with the
 * vault metadata of the last one while that is held (`heldCatalog`), instead of asking the
 * browser's host each time. A value read with it fails once the vault has changed.
 */
export function heldSettings<
  Store extends {
    read(): Promise<SettingsSnapshot>;
    handle(value: unknown): Promise<SettingsResponse>;
  },
>(settings: Store, vault: Pick<ReturnType<typeof createManagedVault>, "heldCatalog" | "passkeys">) {
  /** `since`: a read that began before it does not count. */
  const get = async (since?: number): Promise<SettingsResponse | undefined> => {
    const snapshot = await settings.read();
    const catalog = await vault.heldCatalog(snapshot, since);
    return catalog && { version: 1, ok: true, snapshot, catalog };
  };
  const handle = async (value: unknown): Promise<SettingsResponse> =>
    ((value as { type?: unknown }).type === "settings.get" &&
      (await get().catch(() => undefined))) ||
    settings.handle(value);
  return {
    get,
    handle,
    /** For what a login looks up of its item's passkeys. One that signs reads the vault. */
    passkeys: createPasskeySource({ read: () => settings.read(), handle }, vault.passkeys),
  };
}

/**
 * The vault of a managed browser (ADR 0093), in place of the local connections. The browser's
 * host fixes one account for the whole launch. It is asked for on the first use, and again
 * while it gives none, so a login that finds no account ends like one without a vault.
 */
export function createManagedVault({
  ready,
  settings,
  connect = connectToHost,
  regex = createOffscreenRegexRunner(),
}: {
  /** Whether this browser start has the owner's current settings (ADR 0023). */
  ready(): Promise<boolean>;
  /** The stored settings, read without this source's catalog and without waiting for it. */
  settings(): Promise<LocalSettings>;
  connect?: () => Promise<RecludatHost>;
  regex?: RegexRunner;
}) {
  type Login = ReturnType<typeof createRecludatLogin>;
  let live: Login | undefined;
  let opening: Promise<Login> | undefined;
  async function start(): Promise<Login> {
    const host = await connect();
    const { connectionId, server, userId, keyGeneration } = host;
    const connections = [{ connectionId, server, userId, keyGeneration }];
    live = createRecludatLogin({
      hosts: [host],
      launch: async () => ({ ready: await ready(), connections }),
      settings,
      regex,
    });
    return live;
  }
  function open(): Promise<Login> {
    opening ??= start().catch((error: unknown) => {
      opening = undefined;
      throw error;
    });
    return opening;
  }
  // No value was read, so the login stops as after any other failed read.
  const remote = () =>
    open().catch(() => {
      throw new RemoteReadError(false);
    });

  const catalog: Extract<MetadataProvider["catalog"], Function> = (snapshot) =>
    open().then(
      ({ metadata }) => metadata.catalog(snapshot),
      () => ({ connections: [] }),
    );
  /** The last answer again, without a new read of the vault, or `undefined` without one. */
  const heldCatalog = async (
    snapshot: SettingsSnapshot,
    since?: number,
  ): Promise<VaultCatalog | undefined> => live?.heldCatalog(snapshot, since);
  const uris: LiveUriMatcher = (...args) =>
    open().then(
      (login) => login.uris(...args),
      () => undefined,
    );
  const fields: LoginFieldSource = async (...args) => (await remote()).fields(...args);
  const usernames: PageUsernameSource = async (...args) => (await remote()).usernames(...args);
  const passkeys: PasskeyVault = {
    remote: true,
    find: (...args) => open().then((login) => login.passkeys.find(...args)),
    rpIds: (...args) => open().then((login) => login.passkeys.rpIds(...args)),
    usernames: async (...args) => (await remote()).passkeys.usernames(...args),
    sign: async (...args) => (await remote()).passkeys.sign(...args),
  };
  /** Whether `snapshotId` is still what the last read of the vault returned. */
  const snapshotCurrent = (connectionId: string, snapshotId: string) =>
    live?.snapshotCurrent(connectionId, snapshotId) ?? false;
  const sso: SsoVaults = {
    open: async (...args) => (await open()).sso.open(...args),
    username: async (...args) => (await open()).sso.username(...args),
    snapshotCurrent,
  };
  return { catalog, heldCatalog, uris, fields, usernames, passkeys, sso, snapshotCurrent };
}
