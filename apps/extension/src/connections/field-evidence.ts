import type { PreparedBitwardenAccount } from "@pateat/bitwarden";
import { canonicalJson, parseInstant } from "@pateat/contracts";

type Cipher = PreparedBitwardenAccount["ciphers"][number];
export type ItemEvidence = { evidence: string; revisionDate?: string };

/** Prefixes evidence with the provider and its serialization, so a later format differs. */
const EVIDENCE_PREFIX = "bitwarden-v1:sha256:";

/**
 * The encrypted representation of one item's custom fields: the sealed `data` when the
 * cipher has one (it contains the custom fields), else its encrypted `fields`, with the key
 * and organization that decide how they decrypt.
 */
function cipherEvidence(cipher: Cipher): unknown {
  let sealed = false;
  if (cipher.data) {
    try {
      sealed = Object.hasOwn(JSON.parse(cipher.data), "format_version");
    } catch {
      return undefined;
    }
  }
  return {
    ...(sealed ? { data: cipher.data } : { fields: cipher.fields ?? [] }),
    key: cipher.key ?? null,
    organizationId: cipher.organizationId ?? null,
  };
}

/** ADR 0023 evidence for one admitted cipher. Cache only in the local extension. */
export async function cipherFieldEvidence(cipher: Cipher): Promise<ItemEvidence | undefined> {
  const material = cipherEvidence(cipher);
  if (material === undefined) return undefined;
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(canonicalJson(material)),
  );
  const hex = [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0"));
  const revisionDate =
    typeof cipher.revisionDate === "string" &&
    cipher.revisionDate.length <= 64 &&
    parseInstant(cipher.revisionDate) !== undefined
      ? cipher.revisionDate
      : undefined;
  return {
    evidence: `${EVIDENCE_PREFIX}${hex.join("")}`,
    ...(revisionDate === undefined ? {} : { revisionDate }),
  };
}
