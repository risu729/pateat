import * as v from "valibot";
import type { TrustedRecord } from "../storage";

// When each card item was last filled on this device (ADR 0035 amendment of 2026-12-11,
// "order by last use"), so the popup lists the card last used first, as the
// official extension's `lastUsedDate` does. Device data, not a setting: never synced or
// sent, and it holds no card value or name.

/** The device's last card fills, in `storage.local` for trusted contexts only. */
export const CARD_USES_KEY = "pateat.card-uses.v1";
/** Card items whose last fill is kept at most; the one filled longest ago goes first. */
export const CARD_USES_LIMIT = 200;

const id = v.pipe(v.string(), v.minLength(1), v.maxLength(128));
const entrySchema = v.strictObject({
  connectionId: id,
  itemId: id,
  at: v.pipe(v.number(), v.integer(), v.minValue(0)),
});
type CardUse = v.InferOutput<typeof entrySchema>;

/**
 * The device's last successful card fill per item (vault connection and item ID). A read
 * waits for the writes started before it; a damaged entry is dropped, the others kept.
 */
export function createCardUses(record: TrustedRecord<CardUse[]>) {
  let writes: Promise<unknown> = Promise.resolve();
  const readStored = async (): Promise<CardUse[]> => {
    const value: unknown = await record.read().catch(() => undefined);
    return Array.isArray(value)
      ? value.flatMap((entry) => {
          const parsed = v.safeParse(entrySchema, entry);
          return parsed.success ? [parsed.output] : [];
        })
      : [];
  };
  const read = async (): Promise<CardUse[]> => {
    await writes;
    return readStored();
  };
  return {
    /** Each item's last fill, by `JSON.stringify([connectionId, itemId])`. */
    async all(): Promise<Map<string, number>> {
      return new Map(
        (await read()).map((entry) => [
          JSON.stringify([entry.connectionId, entry.itemId]),
          entry.at,
        ]),
      );
    },
    /** Records a successful fill of the item now. */
    note(connectionId: string, itemId: string, at: number): Promise<void> {
      const next = writes.then(async () => {
        const kept = (await readStored()).filter(
          (entry) => entry.connectionId !== connectionId || entry.itemId !== itemId,
        );
        const entries = [{ connectionId, itemId, at }, ...kept]
          .toSorted((a, b) => b.at - a.at)
          .slice(0, CARD_USES_LIMIT);
        return record.write(entries);
      });
      writes = next.catch(() => undefined);
      return next;
    },
  };
}
export type CardUses = ReturnType<typeof createCardUses>;
