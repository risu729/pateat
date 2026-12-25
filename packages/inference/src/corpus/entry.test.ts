import { loginObservationSchema } from "@pateat/contracts";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { validateEntry } from "../plan/entry";
import { entryCorpus } from "./entry";

describe("synthetic sign-in entry corpus (ADR 0031)", () => {
  it("parses, covers both languages and both answers, and names entries the checks accept", () => {
    expect(new Set(entryCorpus.map((entry) => entry.id)).size).toBe(entryCorpus.length);
    expect(new Set(entryCorpus.map((entry) => entry.locale))).toEqual(new Set(["ja", "en"]));
    for (const { id, observation, slots, request, expected } of entryCorpus) {
      const page = v.parse(loginObservationSchema, observation);
      expect(slots, id).toEqual([]);
      expect(request, id).toEqual({ entry: true });
      if (expected.kind === "entry") expect(validateEntry(page, expected.entry).ok, id).toBe(true);
    }
    // Pages with controls that look like an entry and are none.
    const abstained = entryCorpus.filter((entry) => entry.expected.kind === "abstain");
    expect(abstained.length).toBeGreaterThanOrEqual(6);
  });
});
