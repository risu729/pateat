import { normalizeBitwardenProfile, type BitwardenProfile } from "@risu729/recludat-provider";
import {
  createVaultDatabase,
  PROVIDER_SESSIONS_STORE,
  RECORDS_STORE,
  runVaultTransaction,
} from "../vault/database";
import { vaultFailure, type VaultResult } from "../vault/record";
import {
  admitProviderSession,
  sameProviderSession,
  type ProviderSessionEntry,
} from "./session-record";

/** Cache authority captured by one operation. It is compared, never stored in the session. */
export type CacheGuard = { cacheRevision: string };
export interface ProviderSessionStore {
  read(): Promise<VaultResult<ProviderSessionEntry | null>>;
  /** Replace or delete (next = null) the session when its revision and, if given,
   * the active vault record revision both match in one native transaction. A stored
   * session that fails admission matches only expectedRevision = null. */
  compareAndSwap(
    expectedRevision: string | null,
    next: ProviderSessionEntry | null,
    guard?: CacheGuard,
  ): Promise<VaultResult<{ revision: string | null }>>;
  close(): void;
}

export function createIndexedDbProviderSessionStore(options: {
  profile: BitwardenProfile;
  databaseName?: string;
  timeoutMs?: number;
}): ProviderSessionStore {
  const normalized = normalizeBitwardenProfile(structuredClone(options.profile));
  const profile = normalized.ok ? normalized.data : undefined;
  const database = createVaultDatabase(options);
  const open = () => (profile ? database.open() : Promise.reject(new Error()));
  return {
    async read() {
      if (!profile) return vaultFailure("invalid-profile");
      try {
        return await runVaultTransaction<ProviderSessionEntry | null>(
          await open(),
          PROVIDER_SESSIONS_STORE,
          "readonly",
          database.timeout,
          async (stores, set, abort) => {
            const stored: unknown = await stores(PROVIDER_SESSIONS_STORE).get(profile.connectionId);
            if (stored === undefined) {
              set({ ok: true, data: null });
              return;
            }
            const admitted = admitProviderSession(stored, profile);
            if (!admitted.ok) {
              abort(admitted.error.code);
              return;
            }
            set(admitted);
          },
        );
      } catch {
        return vaultFailure("storage-failed");
      }
    },
    async compareAndSwap(expectedRevision, next, guard) {
      if (!profile) return vaultFailure("invalid-profile");
      let admitted: ProviderSessionEntry | null = null;
      if (next) {
        const checked = admitProviderSession(next, profile);
        if (!checked.ok) return checked;
        if (checked.data.revision === expectedRevision) return vaultFailure("invalid-cache-record");
        admitted = checked.data;
      }
      try {
        return await runVaultTransaction<{ revision: string | null }>(
          await open(),
          [RECORDS_STORE, PROVIDER_SESSIONS_STORE],
          "readwrite",
          database.timeout,
          async (stores, set, abort) => {
            const sessions = stores(PROVIDER_SESSIONS_STORE);
            const current: unknown = await sessions.get(profile.connectionId);
            // A stored session that fails admission is never reused. It has no trusted
            // revision, so only an expected-null delete or replace may overwrite it.
            const old = current === undefined ? null : admitProviderSession(current, profile);
            const oldRevision = old === null ? null : old.ok ? old.data.revision : undefined;
            if (oldRevision === undefined && expectedRevision !== null) {
              abort("invalid-cache-record");
              return;
            }
            if (oldRevision !== undefined && oldRevision !== expectedRevision) {
              abort("storage-conflict");
              return;
            }
            if (guard) {
              // The vault record is read raw: only its authority, not its encrypted contents.
              const record = (await stores(RECORDS_STORE).get(profile.connectionId)) as
                | { revision?: unknown; state?: unknown }
                | undefined;
              // A locked vault keeps its sign-in (ADR 0075); a logged-out one does not.
              if (
                (record?.state !== "active" && record?.state !== "locked") ||
                record.revision !== guard.cacheRevision
              ) {
                abort("storage-conflict");
                return;
              }
            }
            // Both requests are queued before either is awaited; the read-back sees the write.
            const [, readback] = await Promise.all([
              admitted
                ? sessions.put(admitted, profile.connectionId)
                : sessions.delete(profile.connectionId),
              sessions.get(profile.connectionId),
            ]);
            if (admitted ? !sameProviderSession(readback, admitted) : readback !== undefined) {
              abort("storage-uncertain");
              return;
            }
            set({ ok: true, data: { revision: admitted?.revision ?? null } });
          },
        );
      } catch {
        return vaultFailure("storage-failed");
      }
    },
    close() {
      database.close();
    },
  };
}
