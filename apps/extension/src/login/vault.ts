import type { LoginAccount, LoginDocument, VaultConnectionMetadata } from "@pateat/contracts";
import type { ConnectionRuntime } from "../connections/runtime";
import type { LiveUriMatcher } from "../vault/site-candidates";
import { vaultFailure } from "../vault/record";
import { resolveDummyField } from "./dummy";
import { LOGIN_USERNAMES_PER_REQUEST } from "../crypto/wire";
import type { LoginSecretKind } from "./wire";

export { RemoteReadError } from "./remote-read";

export type LoginFieldRequest = {
  account: LoginAccount;
  /** Catalog entry from the same settings read that authorized this operation. */
  connection: VaultConnectionMetadata;
  fieldId: string;
  /**
   * Resolve the field as a TOTP code (the `totp` slot): the provider generates it from the
   * login TOTP or a custom field's seed, and a source answers only with a generated code.
   */
  code?: true;
};
/** The page a value is read for, as the worker knows it at the moment it is asked. */
export type LoginFieldPage = {
  /**
   * What the value is for: a running login's ID, or the attempt ID of a fill of a page after
   * the login (ADR 0035), which is a constant for some of them. It must stay the same during
   * the read, and no remote service is given it.
   */
  attemptId: string;
  document: LoginDocument;
  topDocumentId: string;
  url: string;
  topUrl: string;
  incognito: boolean;
};
/**
 * What a login, or a fill of a page after it, lets a remote source check around one read. The
 * local source needs none of it, and its host has its own time limit.
 */
export type LoginFieldScope =
  | {
      detail?: false;
      /** `undefined` once that work or its page is gone, which ends the read. */
      page(): LoginFieldPage | undefined;
    }
  | {
      /**
       * The value is a personal, card or bank account detail (ADR 0035, ADR 0061) of another
       * item than the login's, which the caller chose by its own rules. Such an item need not
       * match the page, and a card's fill needs no running login.
       */
      detail: true;
      page(): Omit<LoginFieldPage, "attemptId"> | undefined;
    };
/**
 * Resolve one bound field for an immediate fill. Values are never cached or persisted. A
 * running login's own steps, the fills of a page after the login and a card's fill pass a
 * `scope`; a remote source refuses a read without one.
 */
export type LoginFieldSource = (
  request: LoginFieldRequest,
  scope?: LoginFieldScope,
) => Promise<string | undefined>;

/** One account whose login username is compared with what a page shows, or hidden from it. */
export type PageUsernameRead = { connection: VaultConnectionMetadata; itemId: string };
/**
 * The login usernames of several accounts, read together for one page, in the order asked;
 * `undefined` for one without a username that Pateat may use. A remote source answers all of
 * them from one check of every connection, or none. No login has to run, but the page must
 * stay the same until the answer.
 */
export type PageUsernameSource = (
  reads: readonly PageUsernameRead[],
  scope: { page(): Omit<LoginFieldPage, "attemptId"> | undefined },
) => Promise<(string | undefined)[]>;

/**
 * Live connections resolve through the connection runtime, which rechecks the saved
 * snapshot, eligibility, quarantine and field exclusions. Only text-like values fill inputs,
 * and a `code` request fills only a generated code, never a field's raw value.
 */
export function createVaultFieldSource(
  connections: Pick<ConnectionRuntime, "registry" | "vaultFor" | "resolveField">,
): LoginFieldSource {
  return async ({ account, connection, fieldId, code }) => {
    if (
      connection.provider !== "bitwarden" ||
      connection.id !== account.connectionId ||
      !connection.snapshotId
    )
      return undefined;
    const configuration = await connections.registry.get(account.connectionId);
    if (!configuration) return undefined;
    const handle = connections.vaultFor(configuration.profile).manager.status().handle;
    // The authorizing catalog must describe the snapshot that is currently open.
    if (!handle || handle.snapshotId !== connection.snapshotId) return undefined;
    const ref = {
      connectionId: account.connectionId,
      userId: handle.userId,
      itemId: account.itemId,
      snapshotId: connection.snapshotId,
      fieldId,
    };
    const resolved = await (code
      ? connections.resolveField(account.connectionId, ref, { code })
      : connections.resolveField(account.connectionId, ref));
    if (!resolved.ok) return undefined;
    if (code) return resolved.data.kind === "otp" ? resolved.data.value : undefined;
    return resolved.data.kind === "text" || resolved.data.kind === "otp"
      ? resolved.data.value
      : undefined;
  };
}

/**
 * The login usernames of several items of one live connection, kept by its open snapshot's
 * crypto Worker (ADR 0080); `undefined` when the connection's open snapshot is not the one
 * the catalog describes. Callers check settings eligibility first.
 */
export type LoginUsernameSource = (
  connection: VaultConnectionMetadata,
  itemIds: readonly string[],
) => Promise<Record<string, string | null> | undefined>;

export function createVaultUsernameSource(
  connections: Pick<ConnectionRuntime, "registry" | "vaultFor"> & {
    /** A device paired since the catalog was built uses no item before its first settings sync (ADR 0023). */
    settingsSyncPending?: () => Promise<boolean>;
  },
): LoginUsernameSource {
  return async (connection, itemIds) => {
    if (connection.provider !== "bitwarden" || !connection.snapshotId || !itemIds.length)
      return undefined;
    const configuration = await connections.registry.get(connection.id);
    if (!configuration) return undefined;
    const { manager } = connections.vaultFor(configuration.profile);
    const handle = manager.status().handle;
    // The authorizing catalog must describe the snapshot that is currently open.
    if (!handle || handle.snapshotId !== connection.snapshotId) return undefined;
    const usernames: Record<string, string | null> = {};
    // The Worker answers at most this many items per request.
    for (let start = 0; start < itemIds.length; start += LOGIN_USERNAMES_PER_REQUEST) {
      // oxlint-disable-next-line no-await-in-loop -- the vault's Worker takes one job at a time
      const found = await manager.loginUsernames(
        handle,
        itemIds.slice(start, start + LOGIN_USERNAMES_PER_REQUEST),
      );
      if (!found.ok) return undefined;
      Object.assign(usernames, found.data.usernames);
    }
    if (await connections.settingsSyncPending?.().catch(() => true)) return undefined;
    return usernames;
  };
}

/**
 * Provider URI candidates from the connection's currently open snapshot. A locked or
 * unconfigured connection answers as unavailable, never as "no match".
 */
export function createVaultUriMatcher(
  connections: Pick<ConnectionRuntime, "registry" | "vaultFor">,
): LiveUriMatcher {
  return async (connectionId, targetUrl) => {
    const configuration = await connections.registry.get(connectionId);
    if (!configuration) return vaultFailure("invalid-request");
    const { manager } = connections.vaultFor(configuration.profile);
    const handle = manager.status().handle;
    return handle ? manager.matchUris(handle, targetUrl) : vaultFailure("crypto-locked");
  };
}

/**
 * Which inputs a value may fill (`acceptsSecret`). A Bitwarden Linked custom field follows
 * the field it reads, and a Hidden custom field fills only password or short numeric
 * inputs, or answers a verification page's secret question (`answerValue`); other values
 * fill any writable input.
 */
export function loginSecretKind(
  connection: Pick<VaultConnectionMetadata, "provider" | "items">,
  itemId: string,
  fieldId: string,
): LoginSecretKind | undefined {
  if (connection.provider === "dummy")
    return fieldId === "password"
      ? "password"
      : fieldId === "totp"
        ? "otp"
        : fieldId === "security-code"
          ? "hidden"
          : undefined;
  if (connection.provider !== "bitwarden") return undefined;
  const field = connection.items
    .find((item) => item.id === itemId)
    ?.fields.find((entry) => entry.id === fieldId);
  const source = field?.kind === "linked" ? field.linkedFieldId : fieldId;
  if (source === "login.password") return "password";
  if (source === "login.totp-code") return "otp";
  if (field?.kind === "hidden") return "hidden";
  return undefined;
}

/** The item's login username field, which a fill of a secret but no username compares with the page. */
export function loginUsernameFieldId(
  connection: Pick<VaultConnectionMetadata, "provider" | "items">,
  itemId: string,
): string | undefined {
  if (connection.provider === "dummy") return "username";
  if (connection.provider !== "bitwarden") return undefined;
  const item = connection.items.find((entry) => entry.id === itemId);
  return item?.fields.some((field) => field.id === "login.username") ? "login.username" : undefined;
}

/** Whether filling `fieldId` writes the item's login username, directly or through a Linked field. */
export function loginFillsUsername(
  connection: Pick<VaultConnectionMetadata, "provider" | "items">,
  itemId: string,
  fieldId: string,
): boolean {
  if (connection.provider === "dummy") return fieldId === "username";
  if (connection.provider !== "bitwarden") return false;
  const field = connection.items
    .find((item) => item.id === itemId)
    ?.fields.find((entry) => entry.id === fieldId);
  return (field?.kind === "linked" ? field.linkedFieldId : fieldId) === "login.username";
}

/** Bundled synthetic values; the probe build is the only caller. */
export const dummyFieldSource: LoginFieldSource = async ({ connection, fieldId, code }) =>
  connection.provider === "dummy" ? resolveDummyField(fieldId, code ? { code } : {}) : undefined;

/** Dispatch by catalog provider. A provider without a source never receives a fallback. */
export function combineFieldSources(
  sources: Partial<Record<string, LoginFieldSource>>,
): LoginFieldSource {
  return async (request, scope) => {
    const source = Object.hasOwn(sources, request.connection.provider)
      ? sources[request.connection.provider]
      : undefined;
    return source ? source(request, scope) : undefined;
  };
}
