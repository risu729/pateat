import * as v from "valibot";
import {
  detailLinkSchema,
  instantSchema,
  parseInstant,
  type DetailLink,
} from "./schema-primitives";
import type { DetailOwner } from "./detail-link-identity";

// The vault fields whose value a site refused after a login sent it without the person's
// confirmation (ADR 0061 amendment of 2026-12-30): a synced owner list, so that no other
// device sends the value again, a browser started for one task included.

/** The details a login sends from a field that no link names, once per value. */
export const onceDetailSchema = v.picklist(["phone-number", "secret-answer"]);
export type OnceDetail = v.InferOutput<typeof onceDetailSchema>;
export const isOnceDetail = (detail: DetailLink["detail"]): detail is OnceDetail =>
  v.is(onceDetailSchema, detail);

const { origin, provider, server, userId, itemId } = detailLinkSchema.entries;
/**
 * One refused value. It says which field gave it and which revision the field's item had, never
 * the value, a digest of it, or a custom field's name, which for an answer is the question. A
 * custom field is named by its place among the item's custom fields: any change of them gives
 * the item another revision, and the entry then counts no more.
 */
export const refusedDetailValueSchema = v.strictObject({
  origin,
  provider,
  server,
  userId,
  /** The login item. */
  itemId,
  detail: onceDetailSchema,
  source: v.strictObject({
    itemId,
    field: v.union([
      v.literal("identity.phone"),
      v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(999)),
    ]),
    /** Absent when the provider gives none: the entry then counts until the person picks. */
    revisionDate: v.optional(instantSchema),
  }),
  refusedAt: instantSchema,
});
export type RefusedDetailValue = v.InferOutput<typeof refusedDetailValueSchema>;

/**
 * At most this many entries, about 25 KB of the settings a device may send; past it the oldest
 * refusal goes.
 */
export const MAX_REFUSED_DETAIL_VALUES = 50;

const ownerKey = (entry: DetailOwner) => [
  entry.origin,
  entry.provider,
  entry.server,
  entry.userId,
  entry.itemId,
];

/** One entry per login item, site, detail and field: a new refusal replaces the last one. */
export const refusedDetailKey = (
  entry: DetailOwner & Pick<RefusedDetailValue, "detail" | "source">,
): string =>
  JSON.stringify([...ownerKey(entry), entry.detail, entry.source.itemId, entry.source.field]);

export const refusedDetailValuesSchema = v.pipe(
  v.array(refusedDetailValueSchema),
  v.maxLength(MAX_REFUSED_DETAIL_VALUES),
  v.check(
    (entries) => new Set(entries.map(refusedDetailKey)).size === entries.length,
    "Duplicate refused details",
  ),
);

/**
 * `entries` cut to `MAX_REFUSED_DETAIL_VALUES` by dropping the oldest refusals, in their order.
 * Of two refused at the same instant the one with the smaller key goes first, so every device
 * keeps the same ones.
 */
export function newestRefusedDetails(entries: readonly RefusedDetailValue[]): RefusedDetailValue[] {
  if (entries.length <= MAX_REFUSED_DETAIL_VALUES) return [...entries];
  const at = (entry: RefusedDetailValue) => parseInstant(entry.refusedAt) ?? -1n;
  // Sorted on a copy: packages that read the contracts compile without ES2023's toSorted.
  const oldestFirst = [...entries].sort((left, right) => {
    const [a, b] = [at(left), at(right)];
    if (a !== b) return a < b ? -1 : 1;
    return refusedDetailKey(left) < refusedDetailKey(right) ? -1 : 1;
  });
  const dropped = new Set(oldestFirst.slice(0, entries.length - MAX_REFUSED_DETAIL_VALUES));
  return entries.filter((entry) => !dropped.has(entry));
}

/** The list with `added` in it, each in place of an earlier refusal of the same field. */
export function addRefusedDetails(
  list: readonly RefusedDetailValue[],
  added: readonly RefusedDetailValue[],
): RefusedDetailValue[] {
  const keys = new Set(added.map(refusedDetailKey));
  return newestRefusedDetails([
    ...list.filter((entry) => !keys.has(refusedDetailKey(entry))),
    ...added,
  ]);
}

/**
 * Whether the list refuses the value that `entry`'s field holds now: the same field of the same
 * item, unchanged since. An item without a revision date counts as unchanged.
 */
export function refusesDetail(
  list: readonly RefusedDetailValue[] | undefined,
  entry: DetailOwner & Pick<RefusedDetailValue, "detail" | "source">,
): boolean {
  const key = refusedDetailKey(entry);
  const revision = (date: string | undefined) =>
    date === undefined ? undefined : parseInstant(date);
  return (list ?? []).some((known) => {
    if (refusedDetailKey(known) !== key) return false;
    const [then, now] = [revision(known.source.revisionDate), revision(entry.source.revisionDate)];
    return then === undefined || now === undefined || then === now;
  });
}
