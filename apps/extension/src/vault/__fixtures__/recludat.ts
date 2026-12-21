import { createDefaultSettings } from "@pateat/contracts";
import { createPasskeyAssertion } from "../../passkeys/assertion";
import { toBase64Url } from "../../passkeys/encoding";
import { signAssertion } from "../../passkeys/signature";
import type { RecludatContext, RecludatItem } from "../recludat";
import { setAccountPolicy } from "./policy";

export const connectionId = "synthetic";
export const userId = "11111111-1111-4111-8111-111111111111";
export const snapshotId = "22222222-2222-4222-8222-222222222222";
export const keyGeneration = "33333333-3333-4333-8333-333333333333";
export const itemId = "44444444-4444-4444-8444-444444444444";
export const secondId = "55555555-5555-4555-8555-555555555555";
export const stamp = { connectionId, userId, snapshotId, keyGeneration };
export const server = "cloud-us";
export const account = { provider: "bitwarden" as const, server, userId };
export const connection = { ...account, label: "Synthetic account" };
export const rpId = "synthetic.example.test";
export const origin = "https://" + rpId;
export const url = origin + "/login";

const challenge = toBase64Url(new Uint8Array(32).fill(7));
export const request = { rpId, challenge, allowCredentials: [], userVerification: "required" };
export const credentialId = "EjRWeBI0QjSCNBI0VniavA";
const userHandle = "c3ludGhldGljLXVzZXI";
export const passkey = {
  credentialId: "12345678-1234-4234-8234-123456789abc",
  keyType: "public-key",
  keyAlgorithm: "ECDSA",
  keyCurve: "P-256",
  rpId,
  userHandle: userHandle + "=",
  userName: "synthetic user",
  counter: "0",
  discoverable: "true",
};

export function login(changes: Partial<RecludatItem> = {}): RecludatItem {
  return {
    id: itemId,
    name: "First",
    type: 1,
    folder: null,
    collections: [],
    inactive: false,
    reprompt: true,
    username: true,
    password: true,
    totp: true,
    uris: [{ uri: url, match: null }],
    fields: [
      { name: "PIN", type: 1, linkedId: null, code: false },
      { name: "Code", type: 0, linkedId: null, code: true },
      { name: "Keep", type: 2, linkedId: null, code: false },
      { name: "Linked", type: 3, linkedId: 101, code: false },
    ],
    credentials: [passkey],
    ...changes,
  };
}

export function managedContext(): RecludatContext {
  const settings = setAccountPolicy(createDefaultSettings({ connections: [] }), connection);
  settings.repromptSites.push({ hostname: rpId, includeSubdomains: false });
  return {
    url,
    topUrl: url,
    destination: origin,
    incognito: false,
    attempt: null,
    tabId: 7,
    frameId: 0,
    documentId: "document-a",
    topDocumentId: "document-a",
    settings,
    quarantinedItemIds: [],
    ready: true,
  };
}

// The synthetic service signs with a throwaway WebCrypto key. Pateat checks
// what the reply is bound to. The site's verifier holds the public key.
export async function signed(
  input: { origin?: string; rpId?: string; challenge?: Uint8Array<ArrayBuffer> } = {},
) {
  const key = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, false, [
    "sign",
    "verify",
  ]);
  const domain = input.rpId ?? rpId;
  const result = await createPasskeyAssertion(
    {
      origin: input.origin ?? origin,
      rpId: domain,
      challenge: input.challenge ?? new Uint8Array(32).fill(7),
      allowCredentialIds: [],
      userVerified: true,
    },
    { credentialId, rpId: domain, userHandle, counter: 0, discoverable: true },
    (auth, hash) => signAssertion(key.privateKey, auth, hash),
  );
  return { kind: "assertion", ...result };
}
