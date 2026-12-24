import { createRequire } from "node:module";
import type { LocalCryptoSdk } from "@risu729/recludat-provider";

// The local Vaultwarden seeder also creates synthetic accounts. Keep these additional
// methods test-only and resolve the exact SDK the installed provider uses.
type SeedCrypto = {
  encrypt_user_key_with_master_password(
    key: Uint8Array,
    password: string,
    email: string,
    kdf: { pBKDF2: { iterations: number } },
  ): string;
  make_public_key_encryption_private_key(algorithm: 0): Uint8Array;
  wrap_public_key_encryption_private_key(privateKey: Uint8Array, wrappingKey: Uint8Array): string;
  symmetric_encrypt_string(plain: string, key: Uint8Array): string;
};
// The SDK's own registration makes a V2 account's keys and posts them to the server.
type SeedClient = Disposable & {
  auth(): {
    registration(): {
      post_keys_for_user_password_registration(request: {
        email: string;
        salt: string;
        master_password: string;
        email_verification_token: string;
      }): Promise<{ readonly user_key: string }>;
    };
  };
};

const provider = createRequire(import.meta.url).resolve("@risu729/recludat-provider/package.json");
export const nodeSdk = createRequire(provider)(
  "@bitwarden/sdk-internal/node/bitwarden_wasm_internal.js",
) as LocalCryptoSdk & {
  readonly PureCrypto: SeedCrypto;
  readonly PublicKeyEncryptionAlgorithm: { readonly RsaOaepSha1: 0 };
  readonly ManagedSettingsClient: new () => object;
  readonly PasswordManagerClient: new (
    tokenProvider: { get_access_token(): Promise<string | undefined> },
    settings: {
      identityUrl: string;
      apiUrl: string;
      deviceType: "ChromeBrowser";
      deviceIdentifier: string;
      bitwardenClientVersion: string;
    },
    managedSettings: object,
  ) => SeedClient;
};
