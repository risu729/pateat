import { resolveRpId } from "@risu729/recludat-provider/webauthn";
import * as v from "valibot";
import {
  getItemEligibility,
  siteDefaultConnection,
  type VaultItemMetadata,
} from "@pateat/contracts";
import type { LocalFieldValue } from "@risu729/recludat-provider";
import { matchLoginUris } from "../crypto/uri-candidates";
import type { RegexRunner } from "../crypto/regex";
import { needsRelatedOrigins } from "../passkeys/related-origins";
import { findLiveSiteCandidates } from "./site-candidates";
import type { AdmittedCatalogs, RecludatContext } from "./recludat-catalog";

export type FieldIntent = { kind: "field"; slot: string; code: boolean };
type FieldGrant = { kind: "field"; slot: string; expected: LocalFieldValue["kind"] };

/** A linked field needs both grants. A custom index is meaningful only in the
 * snapshot that supplied it. Withhold the raw value of a seed in every slot. */
function fieldGrant(
  item: VaultItemMetadata,
  fieldIds: string[],
  intent: FieldIntent,
  snapshotId: string,
): FieldGrant | undefined {
  const field = item.fields.find((entry) => entry.id === intent.slot);
  if (!field || field.id === "notes" || !fieldIds.includes(field.id)) return undefined;
  const target =
    field.kind === "linked" ? item.fields.find((entry) => entry.id === field.linkedFieldId) : field;
  if (!target || target.empty || !fieldIds.includes(target.id)) return undefined;
  const code = target.kind === "otp" || target.totpSeed === true;
  if (code !== intent.code || target.kind === "unsupported") return undefined;
  return {
    kind: "field",
    slot: target.id.replace(`custom.${snapshotId}.`, "custom."),
    expected: code ? "otp" : target.kind === "boolean" ? "boolean" : "text",
  };
}

/** The username grants of the items with a passkey for an RP ID, which need no saved URI. */
export function passkeyUsernames(
  { byId, catalog }: AdmittedCatalogs,
  { settings, destination }: RecludatContext,
  rpId: string,
) {
  // The passkey runtime admits another site's RP ID only when that RP lists the page.
  if (!resolveRpId(destination, rpId).ok && !needsRelatedOrigins(destination, rpId))
    throw new Error("unavailable");
  const intent: FieldIntent = { kind: "field", slot: "login.username", code: false };
  const entries = [...byId.values()].flatMap(({ snapshot, logins }) =>
    logins.flatMap(({ id, credentials }) => {
      if (!credentials.some((credential) => credential.rpId === rpId)) return [];
      const { connectionId, snapshotId } = snapshot;
      const use = getItemEligibility(settings, catalog, connectionId, id);
      if (!use.eligible) return [];
      return [{ connectionId, id, grant: fieldGrant(use.item, use.fieldIds, intent, snapshotId) }];
    }),
  );
  return { entries };
}

export async function fieldChoices(
  { byId, catalog }: AdmittedCatalogs,
  ctx: RecludatContext,
  intent: FieldIntent,
  regex: RegexRunner,
) {
  const { settings } = ctx;
  async function candidates(url: string) {
    const found = await findLiveSiteCandidates({
      settings,
      catalog,
      url,
      match: (id) => {
        const { snapshot, uriContext, logins } = byId.get(id)!;
        const uris = new Map(logins.map((item) => [item.id, item.uris]));
        return matchLoginUris(snapshot, url, uriContext, uris, regex);
      },
    });
    if (!found.ok || found.unavailableConnections.length || found.incompleteItems.length)
      throw new Error("unavailable");
    return found.candidates;
  }
  const page = await candidates(ctx.url);
  const key = ({ connectionId, itemId }: { connectionId: string; itemId: string }) =>
    JSON.stringify([connectionId, itemId]);
  const top = ctx.frameId === 0 ? undefined : new Set((await candidates(ctx.topUrl)).map(key));
  const entries = page
    .filter(
      (entry) => (!ctx.attempt || key(entry) === key(ctx.attempt)) && (!top || top.has(key(entry))),
    )
    .map(({ connectionId, itemId, snapshotId }) => {
      const grant = getItemEligibility(settings, catalog, connectionId, itemId);
      if (!grant.eligible) throw new Error("unavailable");
      // Keep the account visible when just this field is missing or excluded.
      // Dropping it could make the wrong account appear to be the only match.
      return {
        connectionId,
        id: itemId,
        label: grant.item.label,
        grant: fieldGrant(grant.item, grant.fieldIds, intent, snapshotId),
      };
    });
  if (ctx.attempt) return { entries, preferred: entries[0] };
  const saved = settings.siteDefaults.find((entry) => entry.origin === ctx.destination);
  if (!saved) return { entries, preferred: entries.length === 1 ? entries[0] : undefined };
  const resolved = siteDefaultConnection(saved, catalog);
  const preferred = resolved.ok
    ? entries.find(
        (entry) => entry.connectionId === resolved.connectionId && entry.id === saved.itemId,
      )
    : undefined;
  return { entries, preferred };
}

const positive = v.pipe(v.number(), v.safeInteger(), v.minValue(1));
const resultSchema = v.variant("kind", [
  v.strictObject({
    kind: v.literal("text"),
    value: v.pipe(v.string(), v.minLength(1), v.maxLength(1_048_576)),
  }),
  v.strictObject({ kind: v.literal("boolean"), checked: v.boolean() }),
  v.strictObject({
    kind: v.literal("otp"),
    value: v.pipe(v.string(), v.regex(/^(?:[0-9]{1,10}|[23456789BCDFGHJKMNPQRTVWXY]{5})$/u)),
    validUntilMs: positive,
    period: v.pipe(positive, v.maxValue(0xffff_ffff)),
  }),
]);

export function admitField(raw: unknown, grant: FieldGrant, now: number): LocalFieldValue {
  const value = v.parse(resultSchema, raw);
  if (value.kind !== grant.expected) throw new Error("unavailable");
  if (value.kind === "otp") {
    const period = value.period * 1000;
    if (
      !Number.isSafeInteger(now) ||
      now < 0 ||
      value.validUntilMs !== (Math.floor(now / period) + 1) * period
    )
      throw new Error("unavailable");
  }
  return value;
}
