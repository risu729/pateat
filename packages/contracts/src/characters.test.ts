import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { charactersMismatch, chosenCharacters } from "./login/characters";
import { fillOnlyStep } from "./login-attempt-steps";
import { type LoginStep, loginStepSchema } from "./login/targets";
import { isCodeField, loginObservationSchema, splitCodeInputs } from "./observation";

// Chosen characters of a secret (ADR 0091): the bounds the background holds, the recipe's
// fill field and the login page's mark. Synthetic values only.
describe("chosenCharacters", () => {
  it("gives the characters at the positions, counted from 1", () => {
    expect(chosenCharacters("correct-horse", [1, 2, 9])).toEqual(["c", "o", "h"]);
    expect(chosenCharacters("86420", [1, 3, 5])).toEqual(["8", "4", "0"]);
    expect(chosenCharacters("ab3d", [2, 4])).toEqual(["b", "d"]);
    expect(chosenCharacters("abcdefghijklmnopqrstuvwxyz", [3, 11, 19, 20])).toEqual([
      "c",
      "k",
      "s",
      "t",
    ]);
  });

  it("gives nothing when the positions break a bound", () => {
    const value = "correct-horse";
    for (const positions of [
      [1], // one
      [1, 2, 3, 4, 5], // five
      [2, 2, 8], // twice
      [8, 2, 1], // out of order
      [0, 2], // before the first
      [1, 21], // past the cap
      [1.5, 3], // not whole
    ])
      expect(chosenCharacters(value, positions)).toBeUndefined();
    // Past the value's end, or as many characters as it has.
    expect(chosenCharacters("86420", [1, 3, 6])).toBeUndefined();
    expect(chosenCharacters("864", [1, 2, 3])).toBeUndefined();
    expect(chosenCharacters("86", [1, 2])).toBeUndefined();
    expect(chosenCharacters("", [1, 2])).toBeUndefined();
  });

  it("counts code points and gives nothing for a character an input of one unit cannot take", () => {
    expect(chosenCharacters("é-pass", [1, 3])).toEqual(["é", "p"]);
    expect(chosenCharacters("a😀bcd", [1, 3])).toEqual(["a", "b"]);
    expect(chosenCharacters("a😀bcd", [2, 3])).toBeUndefined();
  });

  it("names what a value too short for the count lacks", () => {
    expect(charactersMismatch(undefined, 3)).toBe("missing-value");
    expect(charactersMismatch("", 3)).toBe("missing-value");
    expect(charactersMismatch("864", 3)).toBe("too-short");
    expect(charactersMismatch("8642", 3)).toBeUndefined();
  });
});

const fillStep = (field: Record<string, unknown>, step: Record<string, unknown> = {}) => ({
  kind: "fill",
  path: "/online-banking/servletcontroller",
  fields: [{ slot: "password", target: { by: "name", value: "pw1" }, ...field }],
  ...step,
});

describe("a chosen characters fill field", () => {
  const fill = (field: Record<string, unknown>, step: Record<string, unknown> = {}) =>
    v.safeParse(loginStepSchema, fillStep(field, step)).success;

  it("names 2 to 4 inputs", () => {
    for (const characters of [2, 3, 4]) expect(fill({ characters })).toBe(true);
    for (const characters of [0, 1, 5, 2.5, "3"]) expect(fill({ characters })).toBe(false);
  });

  it("names its first input by an attribute, never by text or a label", () => {
    for (const by of ["id", "name", "test-id", "data-test"])
      expect(fill({ characters: 3, target: { by, value: "pw1" } })).toBe(true);
    expect(fill({ characters: 3, target: { by: "label", value: "1st character" } })).toBe(false);
    expect(fill({ characters: 3, target: { by: "autocomplete", value: "current-password" } })).toBe(
      false,
    );
  });

  it("is never entered on a keypad, split or by an effectful fill", () => {
    expect(fill({ characters: 3, keypad: { by: "id", value: "pad" } })).toBe(false);
    expect(fill({ characters: 3, split: [4, 4] })).toBe(false);
    expect(fill({ characters: 3 }, { effect: "submit", event: "input" })).toBe(false);
  });

  it("is left out of a fill-only login, which never asks for the characters", () => {
    const step = v.parse(loginStepSchema, {
      ...fillStep({ characters: 3 }),
      fields: [
        { slot: "username", target: { by: "id", value: "user" } },
        { slot: "password", target: { by: "name", value: "pw1" }, characters: 3 },
      ],
    }) as LoginStep;
    expect(fillOnlyStep(step)).toEqual({
      ...step,
      fields: [step.kind === "fill" && step.fields[0]],
    });
    expect(fillOnlyStep(v.parse(loginStepSchema, fillStep({ characters: 3 })))).toBeUndefined();
  });
});

describe("a chosen character's mark on a login page", () => {
  const member = (at: number, extra: Record<string, unknown> = {}) => ({
    id: `c${at}`,
    role: "password",
    target: { by: "name", value: `pw${at}` },
    maxLength: 1,
    group: "f1",
    characters: { group: "k1", member: at, of: 3 },
    ...extra,
  });
  const page = (candidates: unknown[]) =>
    v.safeParse(loginObservationSchema, {
      version: 1,
      origin: "https://bank.example.test",
      path: "/online-banking/servletcontroller",
      language: "en",
      complete: true,
      candidates: [
        ...candidates,
        { id: "logon", role: "button", target: { by: "id", value: "logon" }, group: "f1" },
      ],
    });

  it("holds each input once, in order, in one form and of one kind", () => {
    expect(page([member(1), member(2), member(3)]).success).toBe(true);
    expect(page([member(1), member(2)]).success).toBe(false);
    expect(page([member(2), member(1), member(3)]).success).toBe(false);
    expect(page([member(1), member(2), member(3, { group: "f2" })]).success).toBe(false);
    expect(
      page([member(1), member(2), member(3, { role: "select", maxLength: undefined })]).success,
    ).toBe(false);
  });

  it("marks only password or tel inputs of one character, or selects, located by an attribute", () => {
    const all = (extra: Record<string, unknown>) =>
      page([1, 2, 3].map((at) => member(at, extra))).success;
    expect(all({ role: "tel" })).toBe(true);
    expect(all({ role: "select", maxLength: undefined })).toBe(true);
    expect(all({ role: "text" })).toBe(false);
    expect(all({ maxLength: 2 })).toBe(false);
    expect(all({ autocomplete: "one-time-code" })).toBe(false);
    expect(page([member(1, { characters: { group: "k1", member: 1, of: 5 } })]).success).toBe(
      false,
    );
  });

  it("is no code field and no digit of a split code", () => {
    // Four tel inputs of one character beside two more would make six code digits.
    const result = page([
      ...[1, 2, 3, 4].map((at) =>
        member(at, { role: "tel", characters: { group: "k1", member: at, of: 4 } }),
      ),
      ...[5, 6].map((at) => ({ ...member(at, { role: "tel" }), characters: undefined })),
    ]);
    expect(result.success).toBe(true);
    if (!result.success) return;
    const members = result.output.candidates.filter((candidate) => candidate.characters);
    expect(members).toHaveLength(4);
    expect(members.some((candidate) => isCodeField(candidate))).toBe(false);
    for (const candidate of result.output.candidates.filter((entry) => entry.role === "tel"))
      expect(splitCodeInputs(result.output, candidate)).toBeUndefined();
  });
});
