import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { recipeCompletionRequestSchema } from "./generation";

describe("the judge request of a code page that opened directly (ADR 0049)", () => {
  const request = {
    version: 1,
    revision: 2,
    route: "password",
    branch: "1000",
    observation: {
      version: 1,
      origin: "https://login.example",
      path: "/verify",
      language: "en",
      complete: true,
      candidates: [
        { id: "c1", role: "button", target: { by: "id", value: "confirm" }, label: "Send" },
      ],
    },
    slots: [],
    direct: true,
  };

  it("says so only as true", () => {
    expect(v.is(recipeCompletionRequestSchema, request)).toBe(true);
    expect(v.is(recipeCompletionRequestSchema, { ...request, partial: true })).toBe(true);
    for (const direct of [false, "true"])
      expect(v.is(recipeCompletionRequestSchema, { ...request, direct })).toBe(false);
  });

  it.each([
    { route: "passkey" },
    { route: "sent" },
    { route: "sent", addressOnly: true },
    { branch: "1000:account" },
    { stop: true },
    { beside: true },
    { rejudge: true },
  ])("is no other page of a login, nor a chooser's: %j", (other) => {
    expect(v.is(recipeCompletionRequestSchema, { ...request, ...other })).toBe(false);
    // Without the flag each is a request of its own.
    const { direct: _direct, ...usual } = request;
    expect(v.is(recipeCompletionRequestSchema, { ...usual, ...other })).toBe(true);
  });
});
