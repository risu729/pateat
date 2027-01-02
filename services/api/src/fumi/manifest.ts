// Pateat's owner manifest for fumi (fumi's docs/plugins.md, `fumi-offer-v1`): the match
// rule and the offer fields Pateat asks fumi's owner to adopt, published by
// `FumiOffer.manifest()` as exact bytes and their SHA-256. Adoption is the fumi owner's
// step; once adopted, fumi reads this once an hour, at minute 41 (risu729/fumi#945), and
// pins new bytes by itself only when their `version` is above the pinned one (fumi's ADR
// 0015), so every change to the manifest raises `version`; the test "gives every published
// manifest its own version" holds each version's SHA-256. Until fumi has read a new
// manifest, up to an hour after its deploy, offers still come under the previous one, so a
// change must keep taking those (or ask fumi to read the manifests at once).

/** The plugin ID fumi's adoption and every owner request name. */
export const FUMI_PLUGIN_ID = "pateat";

/**
 * The manifest. `channel` is its only match input, so fumi evaluates it for SMS too (fumi
 * ADR 0014), and it matches every mail and SMS. fumi offers Pateat a source whose `signIn`
 * holds a code or a link and, since 2026-12-30 (risu729/fumi#750), also a mail under 15
 * minutes old whose subject names a one-time code though fumi found neither: both lists are
 * then empty, no wait takes it, and the answer is `not_applicable`. The offer fields are the
 * ones the match reads, nothing more: `channel`; `signIn`, the code and links; `authenticatedDomain`, the mail's verified
 * domain; `to`, the recipient the device compares with the item; `from`, an SMS's sender;
 * `subject` and `text`, which the SMS check and the model check read.
 */
export const fumiManifest = {
  schemaVersion: 1,
  pluginId: FUMI_PLUGIN_ID,
  version: "1",
  protocol: "fumi-offer-v1",
  mode: "exclusive",
  inputFields: ["channel"],
  offerInputFields: ["channel", "signIn", "authenticatedDomain", "to", "from", "subject", "text"],
  capabilities: ["offer"],
  match: 'channel == "mail" || channel == "sms"',
} as const;

/** The manifest's published bytes. */
export const fumiManifestJson = JSON.stringify(fumiManifest);

/** The publication `FumiOffer.manifest()` answers: the bytes and their SHA-256 in hex. */
export const fumiManifestPublication = () => publicationOf(fumiManifestJson);

/** What an owner entrypoint's `manifest()` answers for the manifest's bytes. */
export async function publicationOf(json: string): Promise<{ json: string; sha256: string }> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(json));
  return { json, sha256: new Uint8Array(digest).toHex() };
}
