import type { VaultSyncRecords } from "./auto-sync";
import type {
  BitwardenProfile,
  BitwardenResult,
  BitwardenTransport,
  LocalVaultMetadata,
} from "@risu729/recludat-provider";
import type { CryptoHost } from "../crypto/host";
import type { VaultFailureDetail } from "../vault/record";
import type { LocalVaultManager } from "../vault/manager";
import type { LocalVaultHandle } from "../vault/manager-types";
import type { DurableVaultStore } from "../vault/storage";
import type { ProviderSessions, ProviderSessionState } from "./sessions";
import type { VaultEntry, VaultErrorCode, VaultResult } from "../vault/record";
import type { VaultCatalog } from "@pateat/contracts";

/** Connection configuration contains no password, provider token or vault value. */
export type BitwardenConnectionConfiguration = {
  profile: BitwardenProfile;
  label: string;
  email: string;
  deviceIdentifier: string;
};
export interface ConnectionRegistry {
  list(): Promise<BitwardenConnectionConfiguration[]>;
  get(connectionId: string): Promise<BitwardenConnectionConfiguration | undefined>;
  /** Profiles are immutable for an existing ID. A different account needs a new connection. */
  put(configuration: BitwardenConnectionConfiguration): Promise<void>;
  /** Removes one configuration; an absent ID is already removed. */
  remove(connectionId: string): Promise<void>;
}
export type SetupBegin =
  | {
      kind: "new";
      environment: BitwardenProfile["environment"];
      label: string;
      email: string;
      password: string;
      enabled: boolean;
    }
  | { kind: "existing"; connectionId: string; password: string };
export type SetupContinuation = {
  flowId: string;
  twoFactor?: { provider: 0 | 1; code: string };
  newDeviceOtp?: string;
};
export type SetupReply =
  | { ok: true; kind: "disabled"; connectionId: string }
  | { ok: true; kind: "locked"; connectionId: string }
  | { ok: true; kind: "unlocked"; connectionId: string }
  | { ok: true; kind: "forgotten"; connectionId: string }
  | { ok: true; kind: "deleted"; connectionId: string }
  | {
      ok: true;
      kind: "status";
      connections: {
        connectionId: string;
        label: string;
        email: string;
        environment: BitwardenProfile["environment"];
        /** Whether the key is on disk, so the vault unlocks by itself after a restart. */
        autoUnlock: "enabled" | "disabled" | "unknown";
        /** `locked`: unlock offline with the master password; `disabled`: logged out. */
        state: "configured" | "ready" | "locked" | "disabled" | "review-required" | "unavailable";
        /** Sync sign-in, independent of offline unlock. Never contains a token. */
        providerSession: ProviderSessionState | "unavailable";
        snapshotId?: string;
        /** Local `Date.now()` the vault was last known to match Bitwarden: the open
         * snapshot's acceptance, or a later automatic check that found no change. */
        syncedAt?: number;
        /** The last automatic check, when it failed: when it was sent, its error code and
         * the decryption check that refused the data, if one did. */
        syncFailure?: { at: number; code: string; check?: string };
        /** Up to 100 received items that the account mapper or strict decryption refused,
         * which are not used: their IDs and the check that refused each (ADR 0006). */
        unusableItems?: { itemId: string; check?: string }[];
        /** How many received items were refused, which may be more than are listed. */
        unusableItemCount?: number;
        /** Up to 100 items used without the fields that did not decrypt, with up to 20 of
         * those fields' paths each and how many more there are (ADR 0006). */
        partialItems?: { itemId: string; fields: string[]; moreFieldCount?: number }[];
        /** How many items are used without some fields, which may be more than are listed. */
        partialItemCount?: number;
      }[];
    }
  | {
      ok: true;
      kind: "ready";
      connectionId: string;
      snapshotId: string;
      policyReviewItemIds: string[];
    }
  | {
      ok: true;
      kind: "mfa-required";
      flowId: string;
      providers: (0 | 1)[];
      /** Local `Date.now()` at which the sign-in stops waiting for its code. */
      expiresAt: number;
      /** The server refused the code just sent; the sign-in still waits for another. */
      invalidCode?: true;
    }
  /** The server's answer to sending an email two-step code; the sign-in keeps waiting. */
  | {
      ok: true;
      kind: "email-code";
      flowId: string;
      result: "sent" | "rate-limited" | "unavailable" | "refused" | "failed";
    }
  /** The sign-in still waits for its code; the answer to the settings page's heartbeat. */
  | { ok: true; kind: "waiting"; flowId: string }
  | {
      ok: true;
      kind: "new-device-verification-required";
      flowId: string;
      invalidOtp: boolean;
      /** Local `Date.now()` at which the sign-in stops waiting for its code. */
      expiresAt: number;
    }
  | {
      ok: true;
      kind: "interaction-required";
      reason: "sso" | "protocol-compatibility" | "unsupported-challenge";
    }
  | { ok: true; kind: "cancelled" }
  | {
      ok: false;
      error: {
        code:
          | VaultErrorCode
          | "provider-permission-required"
          | "setup-expired"
          | "setup-unavailable"
          | "authentication-rejected"
          | "setup-reauthentication-required"
          | "revision-conflict";
        /**
         * On account-mismatch, which consistency check failed; on crypto-failed, which strict
         * decryption check refused an item. Never a value.
         */
        check?: VaultFailureDetail["check"];
        /** On crypto-failed for a received item: its ID, for the diagnostic log. */
        item?: string;
        /** With `item`: the item's server revision date in milliseconds. */
        revised?: number;
      };
    };
export interface ConnectionPolicy {
  /**
   * The items custom-field review blocks in an open vault's snapshot; `undefined` when the
   * vault is not open, which this never does.
   */
  quarantined?(connectionId: string, snapshotId: string): Promise<string[] | undefined>;
  /** Items with custom-field exclusions or review history, whose fields a sync compares. */
  protectedItems?(connectionId: string): Promise<string[]>;
  review?(input: {
    connectionId: string;
    itemId: string;
    snapshotId: string;
    expectedRevision: number;
    excludedFieldIds: string[];
  }): Promise<{ policyReviewItemIds: string[] }>;
  /**
   * Records the add form's policy choice when a new connection is registered, before its
   * first sign-in. A later sign-in that completes the setup, such as "Sign in again" after
   * the first attempt failed or expired, then keeps that choice.
   */
  register(connectionId: string, enabled: boolean): Promise<void>;
  /** Drops a deleted connection's add-form choice that no sign-in has applied yet. */
  forget?(connectionId: string): Promise<void>;
  /** Reconcile after durable cache acceptance; an unmatched binding never authorizes release. */
  adopt(input: {
    previous: VaultEntry | null;
    next: VaultEntry;
    catalog: VaultCatalog["connections"][number];
    /** Items whose decrypted custom fields the crypto host found equal in both snapshots. */
    sameCustomFields?: string[];
    /** Set for an automatic check (ADR 0025), which a later conflicting save names. */
    automatic?: true;
  }): Promise<{ policyReviewItemIds: string[] }>;
}
export type ConnectionSetupDependencies = {
  host: Pick<CryptoHost, "deriveAuthentication">;
  transportFor(profile: BitwardenProfile): BitwardenResult<BitwardenTransport>;
  permissions: { contains(profile: BitwardenProfile): Promise<boolean> };
  vaultFor(profile: BitwardenProfile): {
    manager: Pick<
      LocalVaultManager,
      | "accept"
      | "restore"
      | "disableAutoUnlock"
      | "status"
      | "dispose"
      | "remove"
      | "unlock"
      | "lockVault"
      | "keyFor"
    > & {
      lock?(): Promise<void>;
      catalog(
        handle: LocalVaultHandle,
        signal?: AbortSignal,
      ): Promise<VaultResult<LocalVaultMetadata>>;
    };
    store: DurableVaultStore;
  };
  registry: ConnectionRegistry;
  policy: ConnectionPolicy;
  sessions: Pick<ProviderSessions, "status" | "retain" | "acquire" | "forget" | "discard">;
  /** Revision dates of applied syncs, so an automatic check can skip an unchanged vault. */
  revisions?: Pick<
    VaultSyncRecords,
    "read" | "revision" | "setRevision" | "forgetFailure" | "clear"
  >;
  nowMs?: () => number;
  randomId?: () => string;
};
