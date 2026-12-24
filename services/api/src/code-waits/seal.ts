import type { CodeWaitCandidate, CodeWaitPlainValue, SealedCodeWaitValue } from "@pateat/contracts";

// ECIES to the wait's own P-256 key (ADR 0092): the object keeps a code or link only
// encrypted, because a SQLite-backed Durable Object can be restored to an earlier point.

const ECDH = { name: "ECDH", namedCurve: "P-256" } as const;
const INFO = new TextEncoder().encode("pateat code-wait v1");

type PublicJwk = { kty: "EC"; crv: "P-256"; x: string; y: string };

const base64url = (bytes: ArrayBuffer | Uint8Array) =>
  new Uint8Array(bytes).toBase64({ alphabet: "base64url", omitPadding: true });
const fromBase64url = (text: string) => Uint8Array.fromBase64(text, { alphabet: "base64url" });

/** Imports a wait's public key; throws for a point that is not on the curve. */
export function importWaitKey(jwk: PublicJwk): Promise<CryptoKey> {
  const { kty, crv, x, y } = jwk;
  return crypto.subtle.importKey("jwk", { kty, crv, x, y }, ECDH, true, []);
}

async function aesKey(privateKey: CryptoKey, publicKey: CryptoKey, waitId: string) {
  // A variable, not a literal: workerd's generated types name the field `$public`.
  const ecdh = { name: "ECDH", public: publicKey };
  const shared = await crypto.subtle.deriveBits(ecdh, privateKey, 256);
  const material = await crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);
  return crypto.subtle.deriveKey(
    { name: "HKDF", hash: "SHA-256", salt: new TextEncoder().encode(waitId), info: INFO },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt", "decrypt"],
  );
}

/** Encrypts `value` to the wait's public key with a fresh ephemeral key. */
export async function sealValue(
  recipient: PublicJwk,
  waitId: string,
  value: CodeWaitPlainValue | CodeWaitCandidate,
): Promise<SealedCodeWaitValue> {
  const ephemeral = (await crypto.subtle.generateKey(ECDH, true, ["deriveBits"])) as CryptoKeyPair;
  const key = await aesKey(ephemeral.privateKey, await importWaitKey(recipient), waitId);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(JSON.stringify(value)),
  );
  const { x, y } = (await crypto.subtle.exportKey("jwk", ephemeral.publicKey)) as JsonWebKey;
  return {
    epk: { kty: "EC", crv: "P-256", x: x ?? "", y: y ?? "" },
    iv: base64url(iv),
    ciphertext: base64url(ciphertext),
  };
}

/** The extension's side of `sealValue`, for tests; the extension's own is `openCodeWaitValue`. */
export async function openValue(
  privateKey: CryptoKey,
  waitId: string,
  sealed: SealedCodeWaitValue,
): Promise<CodeWaitPlainValue> {
  const key = await aesKey(privateKey, await importWaitKey(sealed.epk), waitId);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: fromBase64url(sealed.iv) },
    key,
    fromBase64url(sealed.ciphertext),
  );
  return JSON.parse(new TextDecoder().decode(plain)) as CodeWaitPlainValue;
}
