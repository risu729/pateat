import type { LocalSettings } from "@pateat/contracts";
import { INITIAL_PASSKEY_POLICY, type PasskeyPolicy } from "@risu729/recludat-provider/webauthn";

/** Settings that cannot be read follow the ceremony rather than claim more than chosen. */
const UNREADABLE_PASSKEY_POLICY: PasskeyPolicy = Object.freeze({
  presence: "activation",
  verification: "never",
});

/**
 * The policy in the current settings (`passkeyPolicy`, synced with the profile): absent
 * means the initial policy; settings that cannot be read give the ceremony's. Never throws.
 */
export async function readPasskeyPolicy(
  read: () => Promise<Pick<LocalSettings, "passkeyPolicy">>,
): Promise<PasskeyPolicy> {
  try {
    return (await read()).passkeyPolicy ?? INITIAL_PASSKEY_POLICY;
  } catch {
    return UNREADABLE_PASSKEY_POLICY;
  }
}
