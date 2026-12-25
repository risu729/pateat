import * as v from "valibot";
import { expect, it } from "vitest";
import { recipeGenerationRequestSchema } from "./generation";

it("takes signsInElsewhere only on a first page of an item without a password (ADR 0035)", () => {
  const username = { id: "username", kind: "identifier", description: "account username" };
  const password = { id: "password", kind: "secret", description: "account password" };
  const first = {
    version: 1,
    observation: {
      version: 1,
      origin: "https://example.test",
      path: "/verify",
      language: "en",
      complete: true,
      candidates: [
        { id: "second", role: "password", target: { by: "id", value: "second" }, label: "Second" },
        { id: "go", role: "button", target: { by: "id", value: "go" }, label: "Verify" },
      ],
    },
    slots: [username],
    signedIn: false,
    signsInElsewhere: true,
  };
  const accepts = (value: unknown) => v.is(recipeGenerationRequestSchema, value);
  expect(accepts(first)).toBe(true);
  const { signedIn: _signedIn, ...later } = first;
  const base = { recipeId: "gen-1", revision: 1 };
  for (const refused of [
    { ...first, slots: [username, password] },
    { ...first, repair: base },
    { ...later, base, branch: "1000" },
    { ...first, signsInElsewhere: false },
  ]) {
    expect(accepts(refused)).toBe(false);
    // Only the flag has it refused.
    const { signsInElsewhere: _flag, ...unflagged } = refused;
    expect(accepts(unflagged)).toBe(true);
  }
});
