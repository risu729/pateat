// Seeds a running synthetic Vaultwarden server through its client API, encrypting like an
// official client with the pinned SDK. Synthetic accounts and items only.
// Request shapes follow Vaultwarden 1.38.0 (d9c15a57f626348db121e48341e2a4c6b56b5547):
// src/api/identity.rs and core/accounts.rs (registration), core/ciphers.rs (items) and
// core/two_factor/authenticator.rs and email.rs (two-step methods).
import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  randomUUID,
  type KeyObject,
} from "node:crypto";
import * as v from "valibot";

import { derivePasswordAuthentication, generateLocalTotp } from "@risu729/recludat-provider";
import { nodeSdk } from "../../apps/extension/test/bitwarden/node-sdk";
import { readTwoStepCode } from "./mailpit";

const { ManagedSettingsClient, PasswordManagerClient, PublicKeyEncryptionAlgorithm, PureCrypto } =
  nodeSdk;

/**
 * The client version the seeder announces. Vaultwarden 1.38.0 refuses every sign-in without one
 * and a V2 account's below 2026.10.1, as the official server does.
 */
const clientVersion = "2026.10.1";
/** The SDK's own registration uses these PBKDF2 iterations, so the V1 one does too. */
const kdfIterations = 600_000;

export interface SeededAccount {
  readonly baseUrl: string;
  readonly email: string;
  readonly password: string;
  readonly userId: string;
  /** The server-authorization hash Vaultwarden checks for protected actions. */
  readonly masterPasswordHash: string;
  /** The seeder's own bearer token, from a sign-in made before any two-step method. */
  readonly accessToken: string;
  /** The account's user key, which encrypts every seeded item. */
  readonly userKey: Uint8Array;
}

export interface SyntheticPasskey {
  readonly rpId: string;
  readonly userName: string;
  /** The P-256 key it signs with, for a test that checks the signature; a new one otherwise. */
  readonly privateKey?: KeyObject;
  /**
   * Keys added to the stored credential as they are. Vaultwarden returns them unchanged; the
   * official CLI 2026.10.0's `bw import` stores `response: null` (ADR 0059).
   */
  readonly extraKeys?: Readonly<Record<string, unknown>>;
}

export interface SyntheticLogin {
  readonly name: string;
  readonly username?: string;
  readonly password?: string;
  /**
   * Bitwarden URI match modes: null default, 0 base domain, 1 host, 2 starts with, 3 exact,
   * 4 regular expression, 5 never.
   */
  readonly uris?: readonly { uri: string; match?: 0 | 1 | 2 | 3 | 4 | 5 | null }[];
  /** A base32 secret or `otpauth://` URI. */
  readonly totp?: string;
  readonly passkey?: SyntheticPasskey;
}

const tokenSchema = v.object({ access_token: v.string() });
const claimsSchema = v.object({ sub: v.pipe(v.string(), v.uuid()) });
const idSchema = v.object({ id: v.pipe(v.string(), v.uuid()) });
const authenticatorSchema = v.object({
  enabled: v.boolean(),
  key: v.pipe(v.string(), v.regex(/^[A-Z2-7]{32}$/)),
});
// Vaultwarden 1.37.5+ answers the settings reads with the method's state and a token that the
// following change must send back (`userVerificationToken`; its release notes: needed by the
// web vault 2026.7.1+ to turn two-step methods on or off).
const verificationTokenSchema = v.pipe(v.string(), v.minLength(1));
const authenticatorAnswerSchema = v.object({
  authenticator: authenticatorSchema,
  userVerificationToken: verificationTokenSchema,
});
const emailAnswerSchema = v.object({
  email: v.object({ enabled: v.boolean(), email: v.nullable(v.string()) }),
  userVerificationToken: verificationTokenSchema,
});

async function call(
  baseUrl: string,
  path: string,
  request: { method: "POST" | "PUT"; json?: unknown; form?: URLSearchParams; token?: string },
) {
  const response = await fetch(`${baseUrl}${path}`, {
    method: request.method,
    headers: {
      Accept: "application/json",
      "Bitwarden-Client-Version": clientVersion,
      "Content-Type": request.form ? "application/x-www-form-urlencoded" : "application/json",
      ...(request.token ? { Authorization: `Bearer ${request.token}` } : {}),
    },
    body: request.form ? request.form.toString() : JSON.stringify(request.json),
    signal: AbortSignal.timeout(15_000),
  });
  const text = await response.text();
  if (!response.ok) throw new Error(`Vaultwarden answered ${response.status} for ${path}: ${text}`);
  return text ? (JSON.parse(text) as unknown) : null;
}

async function masterPasswordHash(email: string, password: string) {
  const result = await derivePasswordAuthentication(
    {
      connectionId: "vaultwarden-seed",
      email,
      password,
      prelogin: {
        mode: "legacy",
        response: { kdf: 0, kdfIterations, kdfMemory: null, kdfParallelism: null },
      },
    },
    nodeSdk,
  );
  if (!result.ok) throw new Error(`Password hash failed: ${result.error.code}`);
  return result.data.masterPasswordHash;
}

/** An account's registration, once the server has given its verification token. */
interface Registration {
  readonly baseUrl: string;
  readonly email: string;
  readonly password: string;
  readonly verification: string;
}

/**
 * Registers a V1 account (an AES-256-CBC-HMAC user key and an RSA key pair), as every account
 * made on Vaultwarden before 1.38.0 is, and answers its user key.
 */
async function registerV1(input: Registration) {
  const { baseUrl, email, password, verification } = input;
  const userKey = PureCrypto.make_user_key_aes256_cbc_hmac();
  const privateKey = PureCrypto.make_public_key_encryption_private_key(
    PublicKeyEncryptionAlgorithm.RsaOaepSha1,
  );
  const publicKey = PureCrypto.derive_public_key_encryption_public_key(privateKey).toBase64();
  const encryptedPrivateKey = PureCrypto.wrap_public_key_encryption_private_key(
    privateKey,
    userKey,
  );
  privateKey.fill(0);
  const kdf = { kdfType: 0, iterations: kdfIterations };
  await call(baseUrl, "/identity/accounts/register/finish", {
    method: "POST",
    json: {
      email,
      emailVerificationToken: verification,
      masterPasswordAuthentication: {
        kdf,
        salt: email,
        masterPasswordAuthenticationHash: await masterPasswordHash(email, password),
      },
      masterPasswordUnlock: {
        kdf,
        salt: email,
        masterKeyWrappedUserKey: PureCrypto.encrypt_user_key_with_master_password(
          userKey,
          password,
          email,
          { pBKDF2: { iterations: kdfIterations } },
        ),
      },
      userAsymmetricKeys: { publicKey, encryptedPrivateKey },
    },
  });
  return userKey;
}

/**
 * Registers a V2 account (an XAES-256-GCM user key, a signature key pair and a signed
 * security state) with the SDK's own registration, which makes the keys and posts them, and
 * answers its user key.
 */
async function registerV2(input: Registration) {
  const { baseUrl, email, password, verification } = input;
  using client = new PasswordManagerClient(
    { get_access_token: async () => undefined },
    {
      identityUrl: `${baseUrl}/identity`,
      apiUrl: `${baseUrl}/api`,
      deviceType: "ChromeBrowser",
      deviceIdentifier: randomUUID(),
      bitwardenClientVersion: clientVersion,
    },
    new ManagedSettingsClient(),
  );
  const registered = await client.auth().registration().post_keys_for_user_password_registration({
    email,
    salt: email,
    master_password: password,
    email_verification_token: verification,
  });
  return Uint8Array.fromBase64(registered.user_key);
}

/**
 * Registers a synthetic account and signs in once for the seeder's own token. It is a V2 account
 * unless `accountVersion` says otherwise, as the web vault of Vaultwarden 1.38.0 makes them.
 */
export async function registerAccount(
  baseUrl: string,
  input: { email: string; password: string; accountVersion?: "v1" | "v2" },
): Promise<SeededAccount> {
  const email = input.email.trim().toLowerCase();
  const { password } = input;
  // With SIGNUPS_VERIFY off the server answers with the verification token instead of mailing it.
  const verification = v.parse(
    v.string(),
    await call(baseUrl, "/identity/accounts/register/send-verification-email", {
      method: "POST",
      json: { email, name: "Synthetic Vaultwarden user" },
    }),
  );
  const register = input.accountVersion === "v1" ? registerV1 : registerV2;
  const userKey = await register({ baseUrl, email, password, verification });
  const hash = await masterPasswordHash(email, password);

  const token = v.parse(
    tokenSchema,
    await call(baseUrl, "/identity/connect/token", {
      method: "POST",
      form: new URLSearchParams({
        grant_type: "password",
        username: email,
        password: hash,
        scope: "api offline_access",
        client_id: "web",
        deviceType: "9",
        deviceIdentifier: randomUUID(),
        deviceName: "pateat-vaultwarden-seed",
      }),
    }),
  );
  const payload = token.access_token.split(".")[1] ?? "";
  const claims = v.parse(
    claimsSchema,
    JSON.parse(Buffer.from(payload, "base64url").toString("utf8")) as unknown,
  );
  return Object.freeze({
    baseUrl,
    email,
    password,
    userId: claims.sub,
    masterPasswordHash: hash,
    accessToken: token.access_token,
    userKey,
  });
}

function encrypt(account: SeededAccount, value: string) {
  return PureCrypto.symmetric_encrypt_string(value, account.userKey);
}

function passkeyCredential(account: SeededAccount, passkey: SyntheticPasskey) {
  const privateKey =
    passkey.privateKey ?? generateKeyPairSync("ec", { namedCurve: "P-256" }).privateKey;
  const keyValue = privateKey.export({ format: "der", type: "pkcs8" }).toString("base64url");
  const text = {
    credentialId: randomUUID(),
    keyType: "public-key",
    keyAlgorithm: "ECDSA",
    keyCurve: "P-256",
    keyValue,
    rpId: passkey.rpId,
    userHandle: randomBytes(16).toString("base64url"),
    userName: passkey.userName,
    counter: "0",
    rpName: passkey.rpId,
    userDisplayName: passkey.userName,
    discoverable: "true",
  };
  return {
    ...Object.fromEntries(
      Object.entries(text).map(([name, value]) => [name, encrypt(account, value)]),
    ),
    creationDate: new Date().toISOString(),
    ...passkey.extraKeys,
  };
}

/** The encrypted personal login item an official client sends. */
function encryptedLogin(account: SeededAccount, item: SyntheticLogin) {
  const optional = (value: string | undefined) =>
    value === undefined ? null : encrypt(account, value);
  const login = {
    username: optional(item.username),
    password: optional(item.password),
    passwordRevisionDate: null,
    // Official clients store each URI with a checksum of its SHA-256 digest.
    uris:
      item.uris?.map(({ uri, match = null }) => ({
        uri: encrypt(account, uri),
        uriChecksum: encrypt(account, createHash("sha256").update(uri).digest("base64")),
        match,
      })) ?? null,
    totp: optional(item.totp),
    autofillOnPageLoad: null,
    fido2Credentials: item.passkey ? [passkeyCredential(account, item.passkey)] : null,
  };
  return {
    type: 1,
    name: encrypt(account, item.name),
    notes: null,
    folderId: null,
    organizationId: null,
    key: null,
    encryptedFor: account.userId,
    favorite: false,
    reprompt: 0,
    fields: null,
    passwordHistory: null,
    login,
  };
}

/** Stores a personal login item and answers its ID. */
export async function addLogin(account: SeededAccount, item: SyntheticLogin): Promise<string> {
  const created = await call(account.baseUrl, "/api/ciphers", {
    method: "POST",
    token: account.accessToken,
    json: encryptedLogin(account, item),
  });
  return v.parse(idSchema, created).id;
}

/** Replaces a stored login item, as another device's edit does. */
export async function replaceLogin(account: SeededAccount, id: string, item: SyntheticLogin) {
  await call(account.baseUrl, `/api/ciphers/${id}`, {
    method: "PUT",
    token: account.accessToken,
    json: encryptedLogin(account, item),
  });
}

/**
 * The item `bw import` (official CLI 2026.10.0) made from a passkey export: its credential
 * holds `"response": null`, a key Pateat does not read (ADR 0059 decision 2).
 */
export function addImportedPasskeyLogin(
  account: SeededAccount,
  item: { name: string; username: string; password: string; uri: string; rpId: string },
) {
  return addLogin(account, {
    name: item.name,
    username: item.username,
    password: item.password,
    uris: [{ uri: item.uri }],
    passkey: { rpId: item.rpId, userName: item.username, extraKeys: { response: null } },
  });
}

/**
 * The authenticator code for `secret` at `nowMs`. Vaultwarden accepts one step either side and
 * never the same step twice, so right after `enableAuthenticator` sign in with the next step's
 * code (`Date.now() + 30_000`), and wait a step before reusing a step.
 */
export function authenticatorCode(secret: string, nowMs = Date.now()) {
  const code = generateLocalTotp(secret, { nowMs: () => nowMs });
  if (!code.ok) throw new Error(`TOTP failed: ${code.error.code}`);
  return code.data.value;
}

/** Turns on authenticator-app two-step and answers its base32 secret. */
export async function enableAuthenticator(account: SeededAccount): Promise<{ secret: string }> {
  const { baseUrl, masterPasswordHash: hash, accessToken } = account;
  const generated = v.parse(
    authenticatorAnswerSchema,
    await call(baseUrl, "/api/two-factor/get-authenticator", {
      method: "POST",
      token: accessToken,
      json: { masterPasswordHash: hash },
    }),
  );
  const { key } = generated.authenticator;
  if (generated.authenticator.enabled) throw new Error("Authenticator two-step is already on");
  const enabled = v.parse(
    v.object({ authenticator: authenticatorSchema }),
    await call(baseUrl, "/api/two-factor/authenticator", {
      method: "PUT",
      token: accessToken,
      json: {
        key,
        token: authenticatorCode(key),
        userVerificationToken: generated.userVerificationToken,
      },
    }),
  );
  if (!enabled.authenticator.enabled) throw new Error("Authenticator two-step did not turn on");
  return { secret: key };
}

async function readEmailTwoStep(account: SeededAccount) {
  const { baseUrl, masterPasswordHash: hash, accessToken } = account;
  return v.parse(
    emailAnswerSchema,
    await call(baseUrl, "/api/two-factor/get-email", {
      method: "POST",
      token: accessToken,
      json: { masterPasswordHash: hash },
    }),
  );
}

/**
 * Turns on email two-step for the account's own address, reading the confirmation code from
 * Mailpit. Sign-in codes then come from `readTwoStepCode` after the client asks for one.
 */
export async function enableEmailTwoStep(account: SeededAccount, mailpitUrl: string) {
  const { baseUrl, email, accessToken } = account;
  const before = await readEmailTwoStep(account);
  if (before.email.enabled) throw new Error("Email two-step is already on");
  const { userVerificationToken } = before;
  await call(baseUrl, "/api/two-factor/send-email", {
    method: "POST",
    token: accessToken,
    json: { email, userVerificationToken },
  });
  const token = await readTwoStepCode(mailpitUrl, email);
  // The change answers `{}`; read the state back instead.
  await call(baseUrl, "/api/two-factor/email", {
    method: "PUT",
    token: accessToken,
    json: { email, token, userVerificationToken },
  });
  const after = await readEmailTwoStep(account);
  if (!after.email.enabled || after.email.email !== email)
    throw new Error("Email two-step did not turn on");
}
