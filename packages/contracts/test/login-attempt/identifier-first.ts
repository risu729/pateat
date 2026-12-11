import { describe, expect, it } from "vitest";
import {
  attemptFillRoute,
  attemptPlan,
  nextLoginOperation,
} from "../../src/login-attempt/operations";
import { createAttemptMetadata, transitionLoginAttempt } from "../../src/login-attempt";
import type { LoginAttemptEvent } from "../../src/login-attempt/events";
import type { LoginRecipe } from "../../src/login/route-schema";
import type { LoginStep } from "../../src/login/targets";
import { identifierFirstSteps } from "../../src/login/routes";
import type { LoginAttemptTestContext } from "./context";

/**
 * A passkey button the page keeps disabled until the account identifier is typed, beside a
 * button that goes on to the password (ADR 0027 amendment of 2026-12-11): the `passkey`
 * login types the identifier with the recipe's leading fills, then clicks the button.
 */
export function registerIdentifierFirst({
  document,
  recipe,
  noTimeBefore,
}: Pick<LoginAttemptTestContext, "document" | "recipe" | "noTimeBefore">): void {
  describe("a passkey button that waits for the identifier (ADR 0027)", () => {
    const top = { ...document, frameId: 0 };
    const id = (value: string) => ({ by: "id" as const, value });
    const identifier: LoginStep = {
      kind: "fill",
      effect: "prepare",
      path: "/login",
      fields: [{ slot: "username", target: id("account") }],
    };
    const choosePassword: LoginStep = {
      kind: "click",
      path: "/login",
      target: id("password-choice"),
      purpose: "advance",
    };
    const button: LoginRecipe = {
      ...recipe,
      slots: ["username"],
      steps: [identifier, choosePassword],
      passkey: { path: "/login", target: id("passkey") },
    };
    it("counts the leading fills of the account on the button's path", () => {
      expect(identifierFirstSteps(button)).toBe(1);
      const twice = { ...button, steps: [identifier, identifier, choosePassword] };
      expect(identifierFirstSteps(twice)).toBe(2);
    });
    it.each<[string, Partial<LoginRecipe>]>([
      ["has no passkey button", { passkey: undefined }],
      ["is passkey-only", { passkeyOnly: true }],
      ["starts with a click", { steps: [choosePassword, identifier] }],
      [
        "fills the password",
        {
          slots: ["username", "password"],
          steps: [
            {
              ...identifier,
              fields: [...identifier.fields, { slot: "password", target: id("password") }],
            } as LoginStep,
            choosePassword,
          ],
        },
      ],
      [
        "fills a code",
        {
          steps: [
            { ...identifier, fields: [{ slot: "totp", target: id("code") }] } as LoginStep,
            choosePassword,
          ],
        },
      ],
      ["fills on another path", { steps: [{ ...identifier, path: "/other" }, choosePassword] }],
      ["submits with its fill", { steps: [{ ...identifier, effect: "submit" } as LoginStep] }],
      [
        "has alternatives",
        { alternatives: [{ slots: ["username"], steps: [identifier, choosePassword] }] },
      ],
    ])("counts none on a recipe that %s", (_label, change) => {
      expect(identifierFirstSteps({ ...button, ...change } as LoginRecipe)).toBe(0);
    });

    const started = (change: Partial<Parameters<typeof createAttemptMetadata>[0]> = {}) =>
      transitionLoginAttempt(
        createAttemptMetadata({
          timing: noTimeBefore,
          id: "attempt-identifier-first",
          recipe: button,
          policyRevision: 3,
          account: { origin: document.origin, connectionId: "demo-personal", itemId: "primary" },
          choice: { route: "passkey" },
          facts: { password: true, totp: false, passkey: true, discoverablePasskey: true },
          document: top,
          ...change,
        }),
        { type: "RESOLVE" },
      );
    const event = (change: Record<string, unknown> = {}) =>
      ({ type: "IDENTIFIER_FIRST", steps: 1, document: top, ...change }) as LoginAttemptEvent;

    it("types the identifier, then clicks the button, on the passkey route", () => {
      const before = started();
      expect(attemptFillRoute(before)).toEqual({ route: "passkey" });
      const after = transitionLoginAttempt(before, event());
      expect(after).toMatchObject({
        state: "ready",
        route: "passkey",
        identifierFirst: 1,
        stepIndex: 0,
        stepCount: 2,
        submissions: 0,
        maxSubmissions: before.maxSubmissions,
      });
      // The fills read the password route's binding.
      expect(attemptFillRoute(after)).toEqual({ route: "password", variant: 0 });
      expect(attemptPlan(button, after)?.map((entry) => entry.step)).toEqual([
        identifier,
        { kind: "click", path: "/login", target: id("passkey"), purpose: "submit" },
      ]);
      const fill = nextLoginOperation(after, button, top, "fill-one");
      expect(fill?.step).toEqual(identifier);
      // The fill prepares: nothing is submitted until the button's click.
      let attempt = transitionLoginAttempt(after, {
        type: "PREPARE",
        operationId: "fill-one",
        kind: "fill",
        effect: "prepare",
      });
      attempt = transitionLoginAttempt(attempt, {
        type: "MUTATION_INTENT",
        operationId: "fill-one",
      });
      attempt = transitionLoginAttempt(attempt, { type: "OPERATION_OK", operationId: "fill-one" });
      expect(attempt).toMatchObject({ state: "ready", stepIndex: 1, submissions: 0 });
      expect(nextLoginOperation(attempt, button, top, "click-one")?.step).toMatchObject({
        kind: "click",
        target: id("passkey"),
      });
      attempt = transitionLoginAttempt(attempt, {
        type: "PREPARE",
        operationId: "click-one",
        kind: "click",
      });
      attempt = transitionLoginAttempt(attempt, {
        type: "SUBMIT_INTENT",
        operationId: "click-one",
      });
      expect(attempt).toMatchObject({ state: "submit-intent", submissions: 1 });
      // It is taken once.
      expect(transitionLoginAttempt(attempt, event())).toEqual(attempt);
    });
    it("runs nothing on a recipe whose steps no longer start with the identifier", () => {
      const after = transitionLoginAttempt(started(), event());
      const changed = { ...button, steps: [choosePassword] };
      expect(attemptPlan(changed, after)).toBeUndefined();
      expect(nextLoginOperation(after, changed, top, "fill-one")).toBeUndefined();
    });
    it("drops the identifier's fills when the login goes back to the password route", () => {
      const after = transitionLoginAttempt(started({ fallback: 0 }), event());
      const back = transitionLoginAttempt(after, { type: "ROUTE", route: "password", steps: 2 });
      expect(back).toMatchObject({ route: "password", stepIndex: 0, stepCount: 2 });
      expect(back.identifierFirst).toBeUndefined();
    });
    it("is no valid record off the passkey route or in a frame", () => {
      const after = transitionLoginAttempt(started(), event());
      expect(() =>
        transitionLoginAttempt({ ...after, route: "password", variant: 0 }, { type: "RESOLVE" }),
      ).toThrow(/identifier before its button/);
      expect(() => transitionLoginAttempt({ ...after, stepCount: 1 }, { type: "RESOLVE" })).toThrow(
        /identifier before its button/,
      );
    });
    it.each<[string, Record<string, unknown>]>([
      ["on the password route", { route: "password", variant: 0 }],
      ["past the button's step", { stepIndex: 1, stepCount: 2 }],
      [
        "with a step in flight",
        { operationId: "fill-one", operationKind: "fill", usedOperationIds: ["fill-one"] },
      ],
      ["while a step waits to be tried again", { retryRequired: true }],
      ["after a submission", { submissions: 1 }],
      ["after a handler", { handlers: [{ index: 0, start: 1 }], stepCount: 2 }],
      ["on a chooser's list", { chooser: { click: "passkey" } }],
      ["that only fills", { fillOnly: true }],
      ["once the result settled as unknown", { settled: true }],
    ])("is refused %s", (_label, change) => {
      const before = { ...started(), ...change } as ReturnType<typeof started>;
      expect(transitionLoginAttempt(before, event())).not.toHaveProperty("identifierFirst");
    });
    it.each<[string, () => ReturnType<typeof started>, Record<string, unknown>]>([
      ["in another tab", () => started(), { document: { ...top, tabId: 8 } }],
      ["in a frame", () => started({ document }), { document }],
    ])("is refused %s", (_label, attempt, change) => {
      const before = attempt();
      expect(transitionLoginAttempt(before, event(change))).toEqual(before);
    });
  });
}
