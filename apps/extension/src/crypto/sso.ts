import { toBase64Url } from "@risu729/recludat-provider/webauthn";
import type { LocalCryptoSession } from "@risu729/recludat-provider";
import type { HostSessionRef } from "./wire";
import {
  ssoIdpAnswer,
  ssoItemMethods,
  usernameProof,
  validUsername,
  type SsoItemField,
} from "./sso-item";
import type { SsoSourceInput, SsoCandidateInput, SsoMethods, SsoCandidates } from "./sso-wire";

export type SsoWorkerState = {
  ref: HostSessionRef;
  session: LocalCryptoSession;
  ciphers: Map<string, unknown>;
  loginUsernames: Map<string, string>;
  loginUris: Map<string, { uri: string | null; match: number | null }[]>;
  unreadableFields: Map<string, Set<string>>;
  uriContext?: { defaultMatch: number | "unavailable" };
};
async function encryptedEvidence(cipher: unknown) {
  return toBase64Url(
    new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(JSON.stringify(cipher ?? null)),
      ),
    ),
  );
}
/** A request decrypts its source once. No custom-field value is retained in Worker state. */
export async function describeSsoMethods(
  state: SsoWorkerState,
  input: SsoSourceInput,
  key: CryptoKey,
): Promise<SsoMethods> {
  const itemId = input.itemId.toLowerCase();
  const cipher = state.ciphers.get(itemId);
  const base = {
    itemId,
    snapshotId: state.ref.snapshotId,
    sourceEvidence: await encryptedEvidence(cipher),
  };
  const refused = (
    reason: Extract<SsoMethods["result"], { status: "refused" }>["reason"],
  ): SsoMethods => ({ ...base, result: { status: "refused", reason } });
  if (!cipher) return refused("item-unavailable");
  const decrypted = await state.session.decryptCipher({
    connectionId: state.ref.connectionId,
    cipher,
  });
  if (
    !decrypted.ok ||
    decrypted.data.type !== 1 ||
    decrypted.data.deletedDate ||
    decrypted.data.archivedDate
  )
    return refused("item-unavailable");
  // A repaired encrypted item may have lost even a field name. Its unreadable custom
  // fields cannot safely establish that the preferred SSO method is absent.
  if ([...(state.unreadableFields.get(itemId) ?? [])].some((id) => id.startsWith("custom.")))
    return refused("field-unreadable");
  const result = await ssoItemMethods(
    {
      snapshotId: state.ref.snapshotId,
      fields: (decrypted.data.fields ?? []) as SsoItemField[],
      unreadable: state.unreadableFields.get(itemId) ?? new Set(),
      hasPassword: Boolean(decrypted.data.login?.password),
      username: decrypted.data.login?.username,
    },
    new Set(input.allowedFieldIds),
    key,
  );
  return { ...base, result };
}

/** Whether the stored cipher holds a passkey; reading the passkeys themselves is not needed. */
function storesPasskey(cipher: unknown) {
  const credentials = (cipher as { login?: { fido2Credentials?: unknown } } | null)?.login
    ?.fido2Credentials;
  return Array.isArray(credentials) && credentials.length > 0;
}

/** Eligibility is supplied by the trusted caller; the result is candidate evidence, not a release grant. */
export async function findSsoCandidates(
  state: SsoWorkerState,
  input: SsoCandidateInput,
  key: CryptoKey,
): Promise<SsoCandidates> {
  const candidates: SsoCandidates["candidates"] = [];
  for (const item of input.candidates) {
    const itemId = item.itemId.toLowerCase();
    if (!item.allowedFieldIds.includes("login.username")) continue;
    if (!state.ciphers.has(itemId) || state.unreadableFields.get(itemId)?.has("login.username")) {
      candidates.push({ itemId, origins: [], unavailable: "item-unavailable" });
      continue;
    }
    const username = state.loginUsernames.get(itemId);
    if (!username) continue;
    // oxlint-disable-next-line no-await-in-loop -- each native Worker has one execution lane
    if ((await usernameProof(username, key)) !== input.usernameProof) continue;
    const cipher = state.ciphers.get(itemId);
    // The existing username cache is truncated for display. Confirm a matching proof
    // against the full current username before it can identify a credential account.
    // oxlint-disable-next-line no-await-in-loop -- no decrypted target is retained
    const decrypted = await state.session.decryptCipher({
      connectionId: state.ref.connectionId,
      cipher,
    });
    if (
      !decrypted.ok ||
      decrypted.data.type !== 1 ||
      decrypted.data.deletedDate ||
      decrypted.data.archivedDate
    ) {
      candidates.push({ itemId, origins: [], unavailable: "item-unavailable" });
      continue;
    }
    const fullUsername = decrypted.data.login?.username;
    if (!fullUsername || fullUsername.length > 1024 || !validUsername(fullUsername)) {
      candidates.push({ itemId, origins: [], unavailable: "username-missing" });
      continue;
    }
    // oxlint-disable-next-line no-await-in-loop -- verify the complete value after the cache shortlist
    if ((await usernameProof(fullUsername, key)) !== input.usernameProof) continue;
    candidates.push({
      itemId,
      ...ssoIdpAnswer(
        {
          snapshotId: state.ref.snapshotId,
          fields: (decrypted.data.fields ?? []) as SsoItemField[],
          unreadable: state.unreadableFields.get(itemId) ?? new Set(),
          ownCredential:
            Boolean(decrypted.data.login?.password) ||
            (decrypted.data.login?.fido2Credentials?.length ?? 0) > 0 ||
            storesPasskey(cipher),
          uris: state.loginUris.get(itemId),
          defaultMatch: state.uriContext?.defaultMatch,
        },
        new Set(item.allowedFieldIds),
      ),
    });
  }
  return { snapshotId: state.ref.snapshotId, candidates };
}
