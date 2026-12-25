import * as v from "valibot";
import { describe, expect, it } from "vitest";
import {
  attemptUsesCode,
  continuesRecipe,
  extendsRecipe,
  loginRecipeDocumentSchema,
  loginRecipeSchema,
  MAX_MOVED_CODES,
  movedCodeAt,
  parseLoginRecipe,
  storedLayoutRecipe,
  storedLoginRecipeSchema,
} from "./index";

// Code pages on other origins of a recipe's site (ADR 0022 amendment of 2026-12-25).
const id = (value: string) => ({ by: "id" as const, value });
const origin = "https://login.site.example";
const app = "https://app.site.example";
const page = (changes: Record<string, unknown> = {}) => ({
  origin: app,
  path: "/auth/mfa",
  field: { by: "name", value: "code" },
  target: { by: "text", value: "Verify" },
  ...changes,
});
const steps = [
  { kind: "fill", path: "/login", fields: [{ slot: "password", target: id("password") }] },
  { kind: "click", path: "/login", target: id("go"), purpose: "submit" },
];
const recipe = (movedCodes?: unknown[], changes: Record<string, unknown> = {}) => ({
  version: 1,
  id: "site-login",
  revision: 1,
  origin,
  pageKind: "sign-in",
  slots: ["password"],
  steps,
  maxSubmissions: 1,
  ...(movedCodes ? { movedCodes } : {}),
  ...changes,
});
const accepts = (movedCodes: unknown[]) => v.is(loginRecipeSchema, recipe(movedCodes));

describe("a recipe's code pages on other origins", () => {
  it("are found by their origin and path together", () => {
    const parsed = parseLoginRecipe(recipe([page(), page({ path: "/other", target: undefined })]));
    expect(movedCodeAt(parsed, app, "/auth/mfa")).toEqual(page());
    expect(movedCodeAt(parsed, app, "/other")).toBeDefined();
    expect(movedCodeAt(parsed, origin, "/auth/mfa")).toBeUndefined();
    expect(movedCodeAt(parsed, app, "/login")).toBeUndefined();
    expect(movedCodeAt(parseLoginRecipe(recipe()), app, "/auth/mfa")).toBeUndefined();
  });

  it.each<[string, unknown[]]>([
    ["HTTP", [page({ origin: "http://app.site.example" })]],
    ["localhost over HTTP", [page({ origin: "http://localhost:3000" })]],
    ["the recipe's own origin", [page({ origin })]],
    ["the same page twice", [page(), page({ field: id("other") })]],
    ["no page", []],
    [
      "more pages than a route holds",
      Array.from({ length: MAX_MOVED_CODES + 1 }, (_, index) => page({ path: `/mfa/${index}` })),
    ],
    ["a field that is its button", [page({ field: id("code"), target: id("code") })]],
    [
      "a field named by a sign-in form",
      [page({ field: { by: "password-form-field", value: "text" } })],
    ],
    ["another member", [page({ kind: "totp" })]],
  ])("are refused for %s", (_name, movedCodes) => {
    expect(accepts([page()])).toBe(true);
    expect(accepts(movedCodes)).toBe(false);
  });

  it("are refused for the recipe's own origin in a layout too", () => {
    const { version, id: recipeId, revision, origin: at, ...route } = recipe();
    const document = (movedCodes: unknown[]) => ({
      version,
      id: recipeId,
      revision,
      origin: at,
      layouts: [{ ...route, key: "1000", createdAt: 1000, movedCodes }],
    });
    expect(v.is(loginRecipeDocumentSchema, document([page({ origin })]))).toBe(false);
    const stored = v.parse(storedLoginRecipeSchema, document([page()]));
    // A login that runs the layout reads its pages.
    expect(storedLayoutRecipe(stored, "1000")).toMatchObject({ movedCodes: [page()] });
  });

  it("keep their places, and only grow, for a login that runs", () => {
    const next = (movedCodes?: unknown[]) => parseLoginRecipe(recipe(movedCodes, { revision: 2 }));
    const none = parseLoginRecipe(recipe());
    const one = parseLoginRecipe(recipe([page()]));
    const second = page({ path: "/auth/again" });
    expect(extendsRecipe(none, next([page()]))).toBe(true);
    expect(extendsRecipe(one, next([page(), second]))).toBe(true);
    expect(extendsRecipe(one, next([second, page()]))).toBe(false);
    expect(extendsRecipe(one, next())).toBe(false);
    expect(continuesRecipe(one, next())).toBe(false);
    // A page that changed is named anew at its place, which no step a login ran refers to.
    const renamed = page({ field: id("otp"), target: undefined });
    expect(extendsRecipe(one, next([renamed, second]))).toBe(true);
    expect(extendsRecipe(one, next([page({ origin: "https://my.site.example" })]))).toBe(false);
    const advancing = (movedCodes: unknown[], more: unknown[] = []) =>
      parseLoginRecipe(
        recipe(movedCodes, {
          revision: more.length ? 2 : 1,
          slots: more.length ? ["username", "password"] : ["username"],
          steps: [
            { kind: "fill", path: "/login", fields: [{ slot: "username", target: id("user") }] },
            { kind: "click", path: "/login", target: id("next"), purpose: "advance" },
            ...more,
          ],
          maxSubmissions: more.length ? 2 : 1,
        }),
      );
    const later = steps.map((step) => ({ ...step, path: "/password" }));
    expect(continuesRecipe(advancing([page()]), advancing([renamed], later))).toBe(true);
    expect(continuesRecipe(advancing([page()]), advancing([second], later))).toBe(false);
  });

  it("count as the login's one code once a page may have typed it", () => {
    const login = { route: "password" as const, variant: 0, handlers: [] };
    const parsed = parseLoginRecipe(recipe([page()]));
    expect(attemptUsesCode(parsed, login)).toBe(false);
    expect(attemptUsesCode(parsed, { ...login, codeTyped: true })).toBe(true);
  });
});
