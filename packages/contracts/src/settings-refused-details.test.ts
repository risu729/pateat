import { describe, expect, it } from "vitest";
import * as v from "valibot";
import {
  addRefusedDetails,
  createDefaultSettings,
  isOnceDetail,
  localSettingsSchema,
  MAX_REFUSED_DETAIL_VALUES,
  newestRefusedDetails,
  refusedDetailKey,
  refusedDetailValueSchema,
  refusesDetail,
  signInDetailSchema,
  type RefusedDetailValue,
} from "./index";

// Synthetic IDs only.

const id = (last: number) => `80000000-0000-4000-8000-${String(last).padStart(12, "0")}`;
const refused = (
  field: RefusedDetailValue["source"]["field"] = 1,
  minute = 0,
  revisionDate: string | undefined = "2026-12-01T00:00:00.000Z",
): RefusedDetailValue => ({
  origin: "https://login.example",
  provider: "bitwarden",
  server: "cloud-us",
  userId: id(1),
  itemId: id(2),
  detail: "secret-answer",
  source: { itemId: id(2), field, ...(revisionDate === undefined ? {} : { revisionDate }) },
  refusedAt: new Date(Date.UTC(2026, 11, 30, 6, minute)).toISOString(),
});
const settings = (refusedDetailValues: unknown) => ({
  ...createDefaultSettings(),
  refusedDetailValues,
});

describe("refused values that a login sends once (ADR 0061 amendment of 2026-12-30)", () => {
  it("are an optional owner list that has no room for a value or a question", () => {
    expect(createDefaultSettings()).not.toHaveProperty("refusedDetailValues");
    expect(v.is(localSettingsSchema, settings([refused(), refused("identity.phone")]))).toBe(true);
    const { source } = refused();
    for (const entry of [
      { ...refused(), value: "synthetic" },
      { ...refused(), question: "synthetic" },
      { ...refused(), source: { ...source, field: { custom: "synthetic" } } },
      { ...refused(), source: { ...source, field: "login.password" } },
      { ...refused(), detail: "birth-date" },
    ])
      expect(v.is(refusedDetailValueSchema, entry)).toBe(false);
    expect(v.is(localSettingsSchema, settings([refused(1), refused(1, 5)]))).toBe(false);
    expect(signInDetailSchema.options.filter(isOnceDetail)).toEqual([
      "phone-number",
      "secret-answer",
    ]);
  });

  it("refuse the field while its item is unchanged", () => {
    const list = [refused()];
    expect(refusesDetail(undefined, refused())).toBe(false);
    expect(refusesDetail(list, refused())).toBe(true);
    // The same instant, written otherwise.
    expect(refusesDetail(list, refused(1, 0, "2026-12-01T00:00:00Z"))).toBe(true);
    expect(refusesDetail(list, refused(1, 0, "2026-12-02T00:00:00.000Z"))).toBe(false);
    expect(refusesDetail(list, refused(2))).toBe(false);
    expect(refusesDetail(list, { ...refused(), detail: "phone-number" })).toBe(false);
    expect(refusesDetail(list, { ...refused(), origin: "https://other.example" })).toBe(false);
    expect(refusesDetail([refused(1, 0, undefined)], refused())).toBe(true);
  });

  it("hold one entry per field, the newest, and drop the oldest past the limit", () => {
    const again = refused(1, 5, "2026-12-02T00:00:00.000Z");
    expect(addRefusedDetails([refused(1), refused(2)], [again])).toEqual([refused(2), again]);
    const full = Array.from({ length: MAX_REFUSED_DETAIL_VALUES }, (_, at) => refused(at, at));
    expect(v.is(localSettingsSchema, settings(full))).toBe(true);
    expect(v.is(localSettingsSchema, settings([...full, refused(999)]))).toBe(false);
    const next = addRefusedDetails(full, [refused(999, 900)]);
    expect(next).toHaveLength(MAX_REFUSED_DETAIL_VALUES);
    expect(next.map((entry) => entry.source.field)).not.toContain(0);
    // Two devices that cut the same entries, in another order, keep the same ones.
    const tied = Array.from({ length: MAX_REFUSED_DETAIL_VALUES + 1 }, (_, at) => refused(at));
    const kept = (entries: RefusedDetailValue[]) =>
      new Set(newestRefusedDetails(entries).map(refusedDetailKey));
    expect(kept(tied)).toEqual(kept([...tied].reverse()));
  });
});
