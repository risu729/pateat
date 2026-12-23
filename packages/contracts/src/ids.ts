import { v5, v7 } from "uuid";

/**
 * A new UUIDv7 for an ID Pateat creates: D1 rows, login attempts, revisions and message
 * correlation IDs. UUIDv7 sorts by creation time, so IDs list and index in insertion order.
 * Secrets such as device tokens use random bytes, and IDs that must converge across
 * devices (generated recipe IDs) are derived from their content instead.
 */
export function newId(): string {
  return v7();
}

const DERIVED_IDS = "0197f0c4-5c1e-7a52-9d3b-6f0e2b8a4c71";

/** The same UUID for the same `name`, for a row that simultaneous requests must create once. */
export function derivedId(name: string): string {
  return v5(name, DERIVED_IDS);
}
