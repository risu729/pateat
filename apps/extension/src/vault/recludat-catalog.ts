import * as v from "valibot";
import {
  admitBitwardenUriMatchContext,
  maxTargetUrlLength,
  vaultDisplayLabel,
  vaultFieldName,
  type BitwardenUriMatchContext,
} from "@risu729/recludat-provider/metadata";
import {
  customFieldReviewSchema,
  localSettingsSchema,
  siteAccess,
  vaultServerSchema,
  type VaultCatalog,
  type VaultItemMetadata,
} from "@pateat/contracts";

const uuid = v.pipe(
  v.string(),
  v.uuid(),
  v.check((id) => id === id.toLowerCase()),
);
const identifier = v.pipe(v.string(), v.minLength(1), v.maxLength(128));
const text = v.pipe(v.string(), v.maxLength(1_048_576));
const index = v.pipe(v.number(), v.safeInteger(), v.minValue(0));

export const accountSchema = v.strictObject({
  connectionId: identifier,
  server: vaultServerSchema,
  userId: uuid,
});
export type RecludatAccount = v.InferOutput<typeof accountSchema>;
export const quarantinedItemIdsSchema = v.pipe(v.array(uuid), v.maxLength(10_000));

/** From the managed extension host. It checks the browser's sender and effective origin,
 * policy sync, attempt, lock state and current page before reporting ready. */
const contextSchema = v.strictObject({
  ready: v.boolean(),
  incognito: v.boolean(),
  // Explicit null means there is no login in progress. Losing an attempt lookup
  // must not silently turn an item-specific request into an account search.
  attempt: v.nullable(
    v.strictObject({
      id: identifier,
      connectionId: identifier,
      itemId: uuid,
      snapshotId: uuid,
    }),
  ),
  tabId: index,
  frameId: index,
  documentId: identifier,
  topDocumentId: identifier,
  url: v.pipe(v.string(), v.maxLength(maxTargetUrlLength)),
  topUrl: v.pipe(v.string(), v.maxLength(maxTargetUrlLength)),
  destination: v.pipe(v.string(), v.maxLength(8192)),
  settings: localSettingsSchema,
  quarantinedItemIds: quarantinedItemIdsSchema,
});
export type RecludatContext = v.InferOutput<typeof contextSchema>;

export function admitContext(raw: unknown): RecludatContext {
  const ctx = v.parse(contextSchema, raw);
  if (
    !ctx.ready ||
    siteAccess(ctx.settings, ctx.url) !== "allowed" ||
    siteAccess(ctx.settings, ctx.topUrl) !== "allowed" ||
    new URL(ctx.url).origin !== ctx.destination ||
    (ctx.frameId === 0
      ? ctx.url !== ctx.topUrl || ctx.documentId !== ctx.topDocumentId
      : ctx.documentId === ctx.topDocumentId)
  )
    throw new Error("unavailable");
  return ctx;
}

// Recludat sends metadata for the entire connection, including non-login and inactive
// items. Strict shapes keep unexpected values, tokens and key material out of the adapter.
const credentialSchema = v.strictObject({
  credentialId: text,
  keyType: text,
  keyAlgorithm: text,
  keyCurve: text,
  rpId: text,
  userHandle: v.nullable(text),
  userName: v.nullable(text),
  counter: text,
  discoverable: text,
});
/** A card's own fields that Recludat reads, and the only one of an identity. */
const ownFields = {
  3: [
    "card.cardholderName",
    "card.expMonth",
    "card.expYear",
    "card.code",
    "card.brand",
    "card.number",
  ],
  4: ["identity.phone"],
} as const;
const itemSchema = v.strictObject({
  id: uuid,
  name: text,
  type: v.picklist([1, 2, 3, 4]),
  folder: v.nullable(uuid),
  collections: v.pipe(v.array(uuid), v.maxLength(1000)),
  inactive: v.boolean(),
  reprompt: v.boolean(),
  evidence: v.optional(customFieldReviewSchema.entries.evidence),
  revisionDate: v.optional(customFieldReviewSchema.entries.revisionDate),
  username: v.boolean(),
  password: v.boolean(),
  totp: v.boolean(),
  fields: v.pipe(
    v.array(
      v.pipe(
        v.strictObject({
          name: v.nullable(text),
          type: v.picklist([0, 1, 2, 3]),
          linkedId: v.nullable(index),
          code: v.boolean(),
        }),
        v.check(({ code, type }) => !code || type === 0 || type === 1),
      ),
    ),
    v.maxLength(1000),
  ),
  uris: v.pipe(
    v.array(
      v.strictObject({
        uri: v.nullable(text),
        match: v.nullable(index),
      }),
    ),
    v.maxLength(1000),
  ),
  credentials: v.pipe(v.array(credentialSchema), v.maxLength(1000)),
  /** Which of `ownFields` hold a value, on a card or an identity only. */
  filled: v.optional(v.array(v.picklist([...ownFields[3], ...ownFields[4]]))),
});
export type RecludatItem = v.InferOutput<typeof itemSchema>;
export const catalogSchema = v.strictObject({
  connectionId: identifier,
  userId: uuid,
  snapshotId: uuid,
  keyGeneration: uuid,
  items: v.pipe(
    v.array(itemSchema),
    v.maxLength(10_000),
    v.check((items) => new Set(items.map((item) => item.id)).size === items.length),
  ),
  uriContext: v.custom<BitwardenUriMatchContext>(
    (value) => admitBitwardenUriMatchContext(value) !== undefined,
  ),
});
export type RecludatCatalog = v.InferOutput<typeof catalogSchema>;
export type RecludatSnapshot = Omit<RecludatCatalog, "items" | "uriContext">;

type Field = VaultItemMetadata["fields"][number];
function itemFields(item: RecludatItem, snapshotId: string): Field[] {
  const builtIn = (id: string, label: string, kind: Field["kind"], present: boolean): Field => ({
    id,
    label,
    name: null,
    kind,
    ...(!present ? { empty: true as const } : {}),
  });
  const fields = [
    // The local catalog counts notes when deciding whether *all* fields are
    // excluded. Keep that signal even though this backend cannot read notes.
    builtIn("notes", "Notes", "text", true),
  ];
  if (item.type === 1)
    fields.push(
      builtIn("login.username", "Username", "text", item.username),
      builtIn("login.password", "Password", "hidden", item.password),
      builtIn("login.totp-code", "Verification code", "otp", item.totp),
    );
  if (item.type === 3 || item.type === 4)
    for (const id of ownFields[item.type])
      fields.push(
        builtIn(id, id.slice(id.indexOf(".") + 1), "text", item.filled?.includes(id) === true),
      );
  for (const [ordinal, field] of item.fields.entries()) {
    const kind = (["text", "hidden", "boolean", "linked"] as const)[field.type];
    const linked =
      field.linkedId === 100
        ? "login.username"
        : field.linkedId === 101
          ? "login.password"
          : undefined;
    fields.push({
      id: `custom.${snapshotId}.${ordinal}`,
      label: vaultDisplayLabel(field.name, `Custom field ${ordinal + 1}`),
      name: vaultFieldName(field.name),
      kind,
      ...(kind === "linked" && linked ? { linkedFieldId: linked } : {}),
      ...(field.code ? { totpSeed: true as const } : {}),
    });
  }
  return fields;
}

/** No inference of a connection from an email, site or response. The injected client
 * is bound to the configured server by the trusted host before being supplied here. */
export function admitCatalog(
  raw: unknown,
  account: RecludatAccount,
  ctx: Pick<RecludatContext, "attempt" | "quarantinedItemIds">,
) {
  const { items, uriContext, ...snapshot } = v.parse(catalogSchema, raw);
  if (
    snapshot.connectionId !== account.connectionId ||
    snapshot.userId !== account.userId ||
    (ctx.attempt !== null &&
      (ctx.attempt.connectionId !== snapshot.connectionId ||
        ctx.attempt.snapshotId !== snapshot.snapshotId))
  )
    throw new Error("unavailable");
  const logins = items.filter((item) => item.type === 1 && !item.inactive);
  // Without `filled` nothing tells an empty field from one that gives a value, so a card or
  // an identity of a Recludat that does not send it is left out, as a secure note always is.
  const details = items.filter(
    (item) => (item.type === 3 || item.type === 4) && !item.inactive && item.filled !== undefined,
  );
  const catalog: VaultCatalog = {
    connections: [
      {
        id: account.connectionId,
        label: account.connectionId,
        provider: "bitwarden",
        server: account.server,
        userId: account.userId,
        snapshotId: snapshot.snapshotId,
        state: "ready",
        groups: [],
        quarantinedItemIds: ctx.quarantinedItemIds,
        items: [...logins, ...details].map((item) => ({
          id: item.id,
          label: vaultDisplayLabel(item.name, item.id),
          allowedOrigins: [],
          groupIds: [...new Set([...item.collections, ...(item.folder ? [item.folder] : [])])],
          // The managed backend never asks for a login's master password. Retain the local
          // policy for item and field exclusions, including required custom field reviews.
          // Nobody can type it there, so a card or an identity that asks for it gives nothing.
          ...(item.type !== 1 && item.reprompt ? { reprompt: true as const } : {}),
          ...(item.evidence ? { evidence: item.evidence } : {}),
          ...(item.revisionDate ? { revisionDate: item.revisionDate } : {}),
          fields: itemFields(item, snapshot.snapshotId),
        })),
      },
    ],
  };
  return { logins, details, uriContext, snapshot, catalog };
}
export type AdmittedCatalog = ReturnType<typeof admitCatalog>;

/** Resolve account policies and defaults against the entire set, even when
 * different connections contain the same item ID. */
export function combineCatalogs(sources: readonly AdmittedCatalog[]) {
  const catalog: VaultCatalog = {
    connections: sources.flatMap((entry) => entry.catalog.connections),
  };
  const byId = new Map(sources.map((entry) => [entry.snapshot.connectionId, entry]));
  if (byId.size !== sources.length) throw new Error("unavailable");
  return { catalog, byId };
}
export type AdmittedCatalogs = ReturnType<typeof combineCatalogs>;
