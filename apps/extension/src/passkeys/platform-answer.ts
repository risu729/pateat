import { resolveRpId } from "@risu729/recludat-provider/webauthn";
import { isPasskeyBrowserSite, type LocalSettings } from "@pateat/contracts";
import { senderOrigin, type Sender } from "./runtime-shared";

/**
 * Whether Pateat takes passkey requests of the sender's site, for the page script that tells
 * sites of a platform authenticator (ADR 0007 amendment of 2026-12-30). It reads the settings
 * and which vaults this device uses, never what a vault holds and without opening one, so
 * neither the answer nor its timing tells the site whether there is a passkey for it.
 *
 * Where `defaultUnset` is true (the relogin guard, or a site that asks every time), the answer
 * stays true: the request of a running login is still answered, though without a chooser a
 * press outside a login then goes to the browser.
 */
export async function answersPasskeys(
  sender: Sender,
  options: {
    extensionId: string;
    /** Whether the settings are synced, without which Pateat uses no vault item. */
    ready: () => Promise<boolean>;
    settings: () => Promise<LocalSettings>;
    /** Whether "Always for this site" was chosen for the origin and is not written yet. */
    leaving: (origin: string) => boolean;
    /** Whether the settings let this device use a vault of its own, open or locked. */
    vaultInUse: (settings: LocalSettings) => Promise<boolean>;
    /** Whether this build can ask the person, as a paused site's requests need. */
    chooser: boolean;
    /** The login runtime's: `paused` for a site whose requests only a person's choice answers. */
    defaultUnset: (
      origin: string,
      incognito: boolean,
      settings: LocalSettings,
    ) => Promise<boolean | "paused">;
  },
): Promise<boolean> {
  const origin = senderOrigin(sender, options.extensionId);
  // Admission hands on every request of a host that is no valid domain, such as an IP address.
  if (!origin || !resolveRpId(origin).ok || !(await options.ready())) return false;
  const settings = await options.settings();
  if (options.leaving(origin) || isPasskeyBrowserSite(settings, origin)) return false;
  if (!(await options.vaultInUse(settings))) return false;
  const incognito = sender.tab?.incognito === true;
  // The chooser never opens from an incognito window (ADR 0021).
  return (
    (options.chooser && !incognito) ||
    (await options.defaultUnset(origin, incognito, settings)) !== "paused"
  );
}
