import {
  builtInLoginSlots,
  loginObservationSchema,
  type LoginObservation,
  type ObservedCandidate,
} from "@pateat/contracts";
import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { buildFieldQuestions } from "./decision";
import { generationInstructions } from "./generation";
import { slotAcceptsOn, validatePagePlan } from "./plan";
import { checkPlanValues } from "./values";

// Chosen characters of a secret (ADR 0091): a synthetic page laid out as Santander
// International's step 2, which asks three characters of the Log on Password and three of
// the Security Code, and synthetic values.
const member = (stem: string, group: string, at: number, label?: string): ObservedCandidate => ({
  id: `${stem}${at}`,
  role: "password",
  target: { by: "id", value: `C1__QUE_${stem}${at}` },
  label: label ?? `${stem} Seeds`,
  maxLength: 1,
  autocomplete: "off",
  group: "f1",
  characters: { group, member: at, of: 3 },
});
const observation: LoginObservation = v.parse(loginObservationSchema, {
  version: 1,
  origin: "https://bank.example.test",
  path: "/online-banking/servletcontroller",
  language: "en",
  complete: true,
  candidates: [
    member("MW", "k1", 1, "Please enter the indicated characters from your Log on Password"),
    member("MW", "k1", 2),
    member("MW", "k1", 3),
    member("PIN", "k2", 1, "Please enter the indicated characters from your Security Code"),
    member("PIN", "k2", 2),
    member("PIN", "k2", 3),
    {
      id: "cancel",
      role: "button",
      target: { by: "id", value: "cancel" },
      label: "Cancel",
      group: "f1",
    },
    {
      id: "logon",
      role: "button",
      target: { by: "id", value: "logon" },
      label: "Log on",
      group: "f1",
    },
  ],
});
const code = { id: "security-code", kind: "hidden", description: "Security Code" } as const;
const slots = [builtInLoginSlots.password, code];
const plan = (password = "MW1", securityCode = "PIN1") => ({
  fields: [
    { slot: "password", candidate: password },
    { slot: "security-code", candidate: securityCode },
  ],
  action: { candidate: "logon", purpose: "submit" as const },
});

describe("a secret's chosen characters plan", () => {
  it("fills each group's first input with how many it has, then submits", () => {
    const validated = validatePagePlan(observation, slots, plan());
    expect(validated.ok && validated.plan.steps).toEqual([
      {
        kind: "fill",
        path: "/online-banking/servletcontroller",
        effect: "prepare",
        fields: [
          { slot: "password", target: { by: "id", value: "C1__QUE_MW1" }, characters: 3 },
          { slot: "security-code", target: { by: "id", value: "C1__QUE_PIN1" }, characters: 3 },
        ],
      },
      {
        kind: "click",
        path: "/online-banking/servletcontroller",
        target: { by: "id", value: "logon" },
        purpose: "submit",
      },
    ]);
  });

  it("takes only a password or Hidden slot, and only in a group's first input", () => {
    for (const candidate of ["MW2", "MW3", "PIN2"])
      expect(validatePagePlan(observation, slots, plan(candidate)).ok).toBe(false);
    const first = observation.candidates[0]!;
    expect(slotAcceptsOn(observation, "secret", first)).toBe(true);
    expect(slotAcceptsOn(observation, "hidden", first)).toBe(true);
    expect(slotAcceptsOn(observation, "secret", observation.candidates[1]!)).toBe(false);
    for (const kind of ["identifier", "one-time-code"] as const)
      expect(slotAcceptsOn(observation, kind, first)).toBe(false);
  });

  it("checks only that each value has more characters than the page asks", () => {
    const values = (password: string, securityCode: string) =>
      new Map([
        ["password", password],
        ["security-code", securityCode],
      ]);
    const { fields } = plan();
    expect(checkPlanValues(observation, { fields }, values("correct-horse", "86420"))).toEqual({
      ok: true,
    });
    expect(checkPlanValues(observation, { fields }, values("correct-horse", "864"))).toEqual({
      ok: false,
      slot: "security-code",
      reason: "too-short",
    });
    expect(checkPlanValues(observation, { fields }, values("", "86420"))).toEqual({
      ok: false,
      slot: "password",
      reason: "missing-value",
    });
  });

  it("asks Claude to map the secret the label names to the first input", () => {
    expect(generationInstructions).toContain("map the password or hidden slot");
  });
});

describe("a secret's chosen characters questions", () => {
  it("shows each group's first input as taking characters and asks nothing of the others", () => {
    const built = buildFieldQuestions(observation, slots)!;
    expect(Object.keys(built.form).filter((id) => id.startsWith("el:"))).toEqual([
      "el:MW1",
      "el:PIN1",
    ]);
    const element = (built.form["el:MW1"]!.instructions as { element: Record<string, unknown> })
      .element;
    expect(element["characters"]).toContain("the first of 3 inputs");
    expect(built.state.elements.find((entry) => entry.id === "PIN2")).toMatchObject({
      characters: "input 2 of 3 for characters of one secret",
    });
  });
});
