import * as v from "valibot";
import { describe, expect, it } from "vitest";
import {
  loginLogoutRecipeSchema,
  loginEntryRecipeSchema,
  recipeDocumentSchema,
} from "./login/document-schema";
import { loginRecipeSchema } from "./login/route-schema";

// Where a recipe names a split code's boxes (`code-boxes`, ADR 0027 amendment of
// 2026-12-25): the code field of a `totp` or `sent-code` handler, and nothing else.
// Synthetic recipes only.
const id = (value: string) => ({ by: "id", value }) as const;
const boxes = { by: "code-boxes", value: "5" } as const;
type Target = ReturnType<typeof id> | typeof boxes;
const only = "Only a code handler's field is named as a split code's boxes";

const account = {
  kind: "fill",
  path: "/login",
  fields: [{ slot: "username", target: id("account") }],
  effect: "prepare",
} as const;
const go = { kind: "click", path: "/login", target: id("go"), purpose: "submit" } as const;
const body = {
  pageKind: "sign-in",
  slots: ["username"],
  steps: [account, go] as unknown[],
  maxSubmissions: 1,
};
const base = { version: 1, id: "synthetic", revision: 1, origin: "https://login.example.test" };
const recipe = { ...base, ...body };
const sentCode = (field: Target) => ({ kind: "sent-code", path: "/code", field, channel: "email" });
const issues = (value: unknown) =>
  v.safeParse(loginRecipeSchema, value).issues?.map((issue) => issue.message) ?? [];

describe("a split code's boxes in a recipe", () => {
  it("names a stored layout's code field, but no other element of it", () => {
    const document = (layout: object) => ({
      ...base,
      layouts: [{ key: "1000", createdAt: 1000, ...body, ...layout }],
    });
    const parses = (value: unknown) => v.is(recipeDocumentSchema, value);
    expect(parses(document({ handlers: [sentCode(boxes)] }))).toBe(true);
    expect(parses(document({ handlers: [{ ...sentCode(id("code")), target: boxes }] }))).toBe(
      false,
    );
    expect(parses(document({ completion: [{ target: boxes }] }))).toBe(false);
  });

  // Each holds with an ordinary locator, so the boxes alone refuse it.
  it.each<[string, (target: Target) => object]>([
    ["a click step", (target) => ({ steps: [account, { ...go, target }] })],
    [
      "a wait step",
      (target) => ({
        steps: [
          { kind: "wait", path: "/login", target, present: true, timeoutMs: 1000 },
          account,
          go,
        ],
      }),
    ],
    [
      "an alternative's fill",
      (target) => ({
        alternatives: [
          {
            slots: ["email"],
            steps: [{ ...account, fields: [{ slot: "email", target }] }, go],
          },
        ],
      }),
    ],
    ["the `sent` route's button", (target) => ({ sent: { path: "/login", target } })],
    [
      "a `totp` handler's button",
      (target) => ({ handlers: [{ kind: "totp", path: "/code", field: id("code"), target }] }),
    ],
    [
      "an `authenticator` handler",
      (target) => ({ handlers: [{ kind: "authenticator", path: "/way", target }] }),
    ],
    [
      "a `code-destination` handler",
      (target) => ({
        handlers: [{ kind: "code-destination", path: "/way", target, channel: "email" }],
      }),
    ],
    [
      "a `detail` handler's input",
      (target) => ({
        handlers: [
          {
            kind: "detail",
            path: "/pin",
            fields: [{ detail: "pin", target }],
            target: id("next"),
          },
        ],
      }),
    ],
  ])("never name %s", (_label, member) => {
    expect(issues({ ...recipe, ...member(id("other")) })).toEqual([]);
    expect(issues({ ...recipe, ...member(boxes) })).toContain(only);
  });

  it("never name a link that opens the login page or a logout's click", () => {
    const entry = (target: Target) => ({ ...base, entry: { path: "/", target } });
    const logout = (target: Target) => ({
      ...base,
      logout: {
        path: "/account",
        targets: [{ kind: "click", path: "/account", target, purpose: "logout" }],
      },
    });
    for (const [schema, value] of [
      [loginEntryRecipeSchema, entry],
      [loginLogoutRecipeSchema, logout],
    ] as const) {
      expect(v.is(schema, value(id("other")))).toBe(true);
      expect(v.is(schema, value(boxes))).toBe(false);
    }
  });

  it("never name an SSO button or its signed-in marker", () => {
    const sso = (entry: Target, marker: Target) => ({
      ...base,
      sso: {
        path: "/login",
        layouts: [
          {
            key: "1000",
            createdAt: 1000,
            entries: [{ label: "Example", target: entry }],
            completion: [{ target: marker }],
          },
        ],
      },
    });
    expect(v.is(recipeDocumentSchema, sso(id("sso"), id("account")))).toBe(true);
    expect(v.is(recipeDocumentSchema, sso(boxes, id("account")))).toBe(false);
    expect(v.is(recipeDocumentSchema, sso(id("sso"), boxes))).toBe(false);
  });
});
