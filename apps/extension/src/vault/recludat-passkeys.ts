import {
  createPasskeyAssertion,
  type PasskeyAssertion,
  fromBase64Url,
  INITIAL_PASSKEY_POLICY,
  type PasskeyPolicy,
  admitGetRequest,
  type AdmittedGetRequest,
  type BridgedGetRequest,
  matchingPasskeys,
} from "@risu729/recludat-provider/webauthn";
import * as v from "valibot";
import {
  mapLocalPasskeyCredentials,
  type LocalPasskeyCredential,
} from "@risu729/recludat-provider/metadata";
import { isPasskeyBrowserSite } from "@pateat/contracts";
import { selectPasskey } from "../passkeys/select";
import { derToP1363 } from "../passkeys/signature";
import { findVaultPasskeys, type VaultPasskeyCandidate } from "../passkeys/vault";
import type { PasskeyMatches } from "../crypto/passkey";
import type { AdmittedCatalog, AdmittedCatalogs, RecludatContext } from "./recludat-catalog";

export type AssertionIntent = {
  kind: "assertion";
  request: BridgedGetRequest;
  userActivation: boolean;
  /** An RP ID of another site, whose list the passkey runtime has read (ADR 0084). */
  relatedRpId?: string | undefined;
};
export interface RecludatAssertion {
  origin: string;
  request: BridgedGetRequest;
  userActivation: boolean;
  policy: PasskeyPolicy;
  credentialId: string;
  relatedRpId?: string;
}
type AssertionGrant = {
  kind: "assertion";
  input: RecludatAssertion;
  admitted: AdmittedGetRequest;
  credential: VaultPasskeyCandidate;
};

/** The stored passkeys of one connection for an RP ID, as the local vault finds them. */
export function passkeyMatches({ logins, snapshot }: AdmittedCatalog, rpId: string) {
  const { connectionId, userId, snapshotId } = snapshot;
  const candidates: LocalPasskeyCredential[] = [];
  const unavailableItemIds: string[] = [];
  for (const item of logins) {
    if (!item.credentials.some((credential) => credential.rpId === rpId)) continue;
    const mapped = mapLocalPasskeyCredentials({
      connectionId,
      userId,
      snapshotId,
      itemId: item.id,
      credentials: item.credentials,
    });
    if (mapped.ok) candidates.push(...mapped.data);
    else unavailableItemIds.push(item.id);
  }
  const data: PasskeyMatches = {
    connectionId,
    userId,
    snapshotId,
    rpId,
    candidates,
    unavailableItemIds,
  };
  return { ok: true as const, data };
}

export async function assertionChoices(
  { byId, catalog }: AdmittedCatalogs,
  ctx: RecludatContext,
  intent: AssertionIntent,
) {
  const { destination: origin, settings } = ctx;
  if (ctx.frameId !== 0 || isPasskeyBrowserSite(settings, origin)) throw new Error("unavailable");
  const { request, userActivation } = intent;
  const related = intent.relatedRpId === undefined ? {} : { relatedRpId: intent.relatedRpId };
  const policy = settings.passkeyPolicy ?? INITIAL_PASSKEY_POLICY;
  // A conditional request comes only once its login, or the page, has named the account.
  const admission = admitGetRequest({
    origin,
    request,
    userActivation,
    policy,
    conditional: true,
    ...related,
  });
  if (admission.kind !== "claim" || (admission.request.immediate && ctx.incognito))
    throw new Error("unavailable");
  const { rpId } = admission.request;
  // A passkey may have no saved URI. Use the local RP search and policy even then.
  const found = await findVaultPasskeys({
    origin,
    rpId,
    // An existing login must either use its chosen item or stop. In particular
    // the origin's default cannot supply another account's credential.
    ...(ctx.attempt ? { only: ctx.attempt } : {}),
    saved: { version: 1, ok: true, snapshot: { version: 1, revision: 0, settings }, catalog },
    find: async (connectionId) => passkeyMatches(byId.get(connectionId)!, rpId),
  });
  if (!found?.complete) throw new Error("unavailable");
  // Select before filtering, as the local runtime does. An unsupported alternative
  // cannot veto a valid default or turn the remaining credential into a sole match.
  const selected = selectPasskey(admission.request, found);
  const usable = matchingPasskeys(admission.request, found.candidates).filter(
    (credential) => credential.counter === 0,
  );
  if (
    selected.kind === "delegate" &&
    selected.reason !== "no-credential" &&
    (selected.reason !== "ambiguous-credential" || usable.length < 2)
  )
    throw new Error("unavailable");
  const entries = usable.map((credential) => {
    const grant: AssertionGrant = {
      kind: "assertion",
      input: {
        origin,
        request,
        userActivation,
        policy,
        credentialId: credential.credentialId,
        ...related,
      },
      credential,
      admitted: admission.request,
    };
    return {
      connectionId: credential.connectionId,
      id: credential.itemId,
      label: credential.display?.item ?? credential.itemId,
      grant,
    };
  });
  const preferred =
    selected.kind === "credential"
      ? entries.find((entry) => entry.grant.credential === selected.credential)
      : undefined;
  return { entries, preferred };
}

const bounded = (size: number) => v.pipe(v.string(), v.maxLength(size));
const replySchema = v.strictObject({
  kind: v.literal("assertion"),
  credentialId: bounded(1364),
  clientDataJSON: bounded(16_384),
  authenticatorData: bounded(50),
  signature: bounded(96),
  userHandle: v.nullable(bounded(86)),
});

/** Bind the reply to Pateat's own serialized challenge, origin, flags and credential.
 * The relying party verifies the signature against its registered public key. */
export async function admitAssertion(
  raw: unknown,
  grant: AssertionGrant,
): Promise<PasskeyAssertion & { kind: "assertion" }> {
  const reply = v.parse(replySchema, raw);
  const signature = fromBase64Url(reply.signature);
  if (!signature || !derToP1363(signature)) throw new Error("unavailable");
  const expected = await createPasskeyAssertion(grant.admitted, grant.credential, () =>
    Promise.resolve(signature),
  );
  if (
    reply.credentialId !== expected.credentialId ||
    reply.userHandle !== expected.userHandle ||
    reply.clientDataJSON !== expected.clientDataJSON ||
    reply.authenticatorData !== expected.authenticatorData
  )
    throw new Error("unavailable");
  return reply;
}
