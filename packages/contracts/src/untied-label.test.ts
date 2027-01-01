import * as v from "valibot";
import { expect, it } from "vitest";
import { loginRecipeSchema } from "./login/route-schema";
import { loginTargetSchema, sameLoginTarget } from "./login/targets";

// A field named by a `<label>` that the page ties to no control (ADR 0037 amendment of
// 2027-01-01).
const tied = { by: "label", value: "部店" } as const;
const untied = { ...tied, untied: true } as const;
const id = (value: string) => ({ by: "id", value }) as const;

it("keeps in a recipe which kind of label names a field", () => {
  const fields = [
    { slot: "branch", target: untied },
    { slot: "username", target: tied },
    { slot: "password", target: id("pw") },
  ];
  const recipe = v.parse(loginRecipeSchema, {
    version: 1,
    id: "synthetic-untied",
    revision: 1,
    origin: "https://fund.example.test",
    pageKind: "sign-in",
    slots: ["branch", "username", "password"],
    steps: [
      { kind: "fill", path: "/signIn", effect: "prepare", fields },
      { kind: "click", path: "/signIn", target: id("go"), purpose: "submit" },
    ],
    maxSubmissions: 1,
  });
  expect(recipe.steps[0]).toMatchObject({ fields });
  expect(v.is(loginTargetSchema, { ...tied, untied: false })).toBe(false);
  expect(v.is(loginTargetSchema, { ...id("pw"), untied: true })).toBe(false);
});

it("tells a tied and an untied label with the same words apart", () => {
  expect(sameLoginTarget(tied, untied)).toBe(false);
  expect(sameLoginTarget(untied, tied)).toBe(false);
  expect(sameLoginTarget(untied, { ...untied })).toBe(true);
});
