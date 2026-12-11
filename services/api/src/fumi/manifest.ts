// Pateat's owner manifest for fumi (fumi's docs/plugins.md, `fumi-offer-v1`): the match
// rule and the offer fields Pateat asks fumi's owner to adopt, published by
// `FumiOffer.manifest()` as exact bytes and their SHA-256, which fumi's
// `GET /api/admin/routing/owner-manifest/pateat` reads, checks and pins. Adoption is the
// fumi owner's step; nothing here grants a field.

/** The plugin ID fumi's adoption and every owner request name. */
export const FUMI_PLUGIN_ID = "pateat";

/**
 * The manifest. `channel` is its only match input, so fumi evaluates it for SMS too (fumi
 * ADR 0014), and it matches every mail and SMS: fumi offers Pateat a source only when
 * `signIn` holds a code or a link. The offer fields are the ones the match reads, nothing
 * more: `channel`; `signIn`, the code and links; `authenticatedDomain`, the mail's verified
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
export async function fumiManifestPublication(): Promise<{ json: string; sha256: string }> {
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(fumiManifestJson));
  return { json: fumiManifestJson, sha256: new Uint8Array(digest).toHex() };
}
