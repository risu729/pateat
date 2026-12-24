import { describe, expect, it, vi } from "vitest";
import type { LoginAttemptMetadata, LoginOperation, LoginRecipe } from "@pateat/contracts";
vi.mock("wxt/browser", () => ({ browser: {} }));
const { mayPressKeys } = await import("./steps");

// Which fills may press the keys of a software keyboard the recipe does not name (ADR 0067
// amendment of 2026-12-24).
describe("mayPressKeys", () => {
  const target = { by: "id", value: "synthetic" } as const;
  const fields = [{ slot: "password", target }];
  const fill = { kind: "fill", effect: "prepare", path: "/signin", fields } as const;
  const click = { kind: "click", purpose: "submit", path: "/signin", target } as const;
  const may = (step: object, metadata: object = {}, handlers: object[] = []) =>
    mayPressKeys(
      { steps: [fill, click], handlers } as unknown as LoginRecipe,
      {
        route: "password",
        stepIndex: 0,
        handlers: [],
        ...metadata,
      } as unknown as LoginAttemptMetadata,
      { step, stepIndex: 0 } as unknown as LoginOperation,
    );

  it("lets a login's own preparing fill", () => {
    expect(may(fill)).toBe(true);
  });

  it.each([
    ["a fill-only login", fill, { fillOnly: true }],
    ["a fill the person asked for", fill, { signInFill: true }],
    ["a fill that submits", { ...fill, effect: "submit" }, {}],
    ["a click", click, {}],
  ])("does not let %s", (_, step, metadata) => {
    expect(may(step, metadata)).toBe(false);
  });

  it("does not let a code's fill", () => {
    const code = { kind: "totp", path: "/signin", field: target, submit: target };
    const entered = { handlers: [{ index: 0, stepIndex: 0 }] };
    expect(may(fill, entered, [code])).toBe(false);
  });
});
