import { parseLoginRecipe, type LoginObservation, type ObservedCandidate } from "@pateat/contracts";
import { describe, expect, it } from "vitest";
import { addCompletion, addMovedCode } from "./assemble";

// The code page a login's tab moved to on another origin of its site (ADR 0022 amendment of
// 2026-12-25), in the shape of Docker's (#2423). Synthetic pages only.
const id = (value: string) => ({ by: "id" as const, value });
const app = "https://app.site.example";
const recipe = parseLoginRecipe({
  version: 1,
  id: "site-login",
  revision: 4,
  origin: "https://login.site.example",
  pageKind: "sign-in",
  slots: ["password"],
  steps: [
    { kind: "fill", path: "/auth/mfa", fields: [{ slot: "password", target: id("code") }] },
    { kind: "click", path: "/auth/mfa", target: id("verify"), purpose: "submit" },
  ],
  maxSubmissions: 1,
});
const candidate = (
  value: string,
  role: ObservedCandidate["role"],
  label: string,
  extra: Partial<ObservedCandidate> = {},
): ObservedCandidate => ({ id: `c-${value}`, role, target: id(value), label, ...extra });
const field = candidate("code", "text", "Authentication Code");
const verify = candidate("verify", "button", "Verify");
const mfa = (
  candidates: ObservedCandidate[] = [field, verify],
  origin = app,
): LoginObservation => ({
  version: 1,
  origin,
  path: "/auth/mfa",
  language: "en",
  headings: ["Two-Factor Authentication"],
  complete: true,
  candidates,
});
const named = { field: id("code"), target: id("verify") };

describe("addMovedCode", () => {
  it("keeps the page's field and button with its origin, in the next revision", () => {
    // The recipe's own steps use the same names on the same path of its own origin.
    const added = addMovedCode(recipe, mfa(), named);
    expect(added).toEqual({
      ok: true,
      recipe: {
        ...recipe,
        revision: 5,
        movedCodes: [{ origin: app, path: "/auth/mfa", ...named }],
      },
    });
  });

  it.each([
    ["another site", "https://app.elsewhere.example"],
    ["HTTP", "http://app.site.example"],
    ["the recipe's own origin", recipe.origin],
  ])("refuses a page of %s", (_name, origin) => {
    expect(addMovedCode(recipe, mfa(undefined, origin), named)).toEqual({
      ok: false,
      reason: "origin-mismatch",
    });
  });

  it.each<[string, ObservedCandidate[], string]>([
    ["shows no such field", [verify], "not-on-page"],
    ["shows no such button", [field], "not-on-page"],
    [
      "shows the button under another element",
      [field, { ...verify, overlaid: true }],
      "not-on-page",
    ],
    ["shows the field as a link", [{ ...field, role: "link" }, verify], "not-on-page"],
    [
      "asks for the email address there",
      [{ ...field, role: "email", label: "Email", autocomplete: "username" }, verify],
      "not-code-field",
    ],
  ])("refuses a page that %s", (_name, candidates, reason) => {
    expect(addMovedCode(recipe, mfa(candidates), named)).toEqual({ ok: false, reason });
  });

  it.each<[string, ObservedCandidate[], typeof named]>([
    [
      "input",
      [candidate("otp", "text", "Authentication Code"), verify],
      { ...named, field: id("otp") },
    ],
    ["button", [field, candidate("go", "button", "Continue")], { ...named, target: id("go") }],
  ])("names a page anew at its place once its old %s is gone", (_name, candidates, code) => {
    const first = addMovedCode(recipe, mfa(), named);
    if (!first.ok) throw new Error(first.reason);
    const other = { origin: app, path: "/auth/again", field: id("again") };
    const base = { ...first.recipe, movedCodes: [...first.recipe.movedCodes!, other] };
    expect(addMovedCode(base, mfa(candidates), code)).toEqual({
      ok: true,
      recipe: {
        ...base,
        revision: base.revision + 1,
        movedCodes: [{ origin: app, path: "/auth/mfa", ...code }, other],
      },
    });
  });

  it("names the button of a page kept without one, and keeps a button it has", () => {
    const first = addMovedCode(recipe, mfa([field]), { field: id("code") });
    if (!first.ok) throw new Error(first.reason);
    expect(first.recipe.movedCodes).toEqual([
      { origin: app, path: "/auth/mfa", field: id("code") },
    ]);
    const pressed = addMovedCode(first.recipe, mfa(), named);
    if (!pressed.ok) throw new Error(pressed.reason);
    expect(pressed.recipe).toEqual({
      ...first.recipe,
      revision: 6,
      movedCodes: [{ origin: app, path: "/auth/mfa", ...named }],
    });
    for (const base of [first.recipe, pressed.recipe])
      expect(addMovedCode(base, mfa(), { field: id("code") })).toEqual({
        ok: false,
        reason: "duplicate",
      });
  });

  it("keeps a page once, and no marker of its form", () => {
    const added = addMovedCode(recipe, mfa(), named);
    if (!added.ok) throw new Error(added.reason);
    expect(addMovedCode(added.recipe, mfa(), named)).toEqual({ ok: false, reason: "duplicate" });
    // The code's button never proves a sign-in on that page, and the reverse.
    expect(addCompletion(added.recipe, mfa(), id("verify"))).toMatchObject({ ok: false });
    const marked = { ...recipe, completion: [{ target: id("verify"), origin: app }] };
    expect(addMovedCode(marked, mfa(), named)).toEqual({ ok: false, reason: "step-target" });
  });
});
