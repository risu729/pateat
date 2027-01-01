import { describe, expect, it } from "vitest";
import {
  attemptFillRoute,
  attemptPlan,
  nextLoginOperation,
} from "../../src/login-attempt/operations";
import {
  createAttemptMetadata,
  recoverLoginAttempt,
  transitionLoginAttempt,
} from "../../src/login-attempt";
import { loginAttemptMachine } from "../../src/login-attempt/machine";
import type { LoginAttemptEvent } from "../../src/login-attempt/events";
import type { LoginRecipe } from "../../src/login/route-schema";
import type { LoginStep } from "../../src/login/targets";
import { identifierFirstFills, identifierFirstSteps } from "../../src/login/routes";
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
    it("leaves the password out of a step that fills it beside the account", () => {
      const branch = { slot: "branch", target: id("branch") };
      const password = { slot: "password", target: id("password") };
      const both = {
        ...identifier,
        fields: [branch, { slot: "username", target: id("account") }, password],
      } as LoginStep;
      const whole = {
        ...button,
        slots: ["branch", "username", "password"],
        steps: [both, identifier, choosePassword],
      } as LoginRecipe;
      // No fill after the one that left the password out.
      expect(identifierFirstFills(whole)).toEqual([
        { ...identifier, fields: [branch, { slot: "username", target: id("account") }] },
      ]);
      const attempt = transitionLoginAttempt(started({ recipe: whole }), event());
      expect(nextLoginOperation(attempt, whole, top, "fill-one")?.step).toEqual(
        identifierFirstFills(whole)[0],
      );
      // After a fill of the account alone, such a step is left to the password route.
      expect(identifierFirstFills({ ...whole, steps: [identifier, both, choosePassword] })).toEqual(
        [identifier],
      );
      // A field typed by an on-screen keypad or by single characters is no plain identifier.
      const keypad = { ...both, fields: [{ ...branch, keypad: {} }, password] };
      expect(identifierFirstFills({ ...whole, steps: [keypad] } as never)).toEqual([]);
    });
    it.each<[string, Partial<LoginRecipe>]>([
      ["has no passkey button", { passkey: undefined }],
      ["is passkey-only", { passkeyOnly: true }],
      ["starts with a click", { steps: [choosePassword, identifier] }],
      [
        "fills the password alone",
        {
          slots: ["password"],
          steps: [
            {
              ...identifier,
              fields: [{ slot: "password", target: id("password") }],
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
    /** The identifier typed, then the button's click taken by the page. */
    const typedThenClicked = (attempt = transitionLoginAttempt(started(), event())) => {
      for (const [operationId, kind] of [
        ["fill-one", "fill"],
        ["click-one", "click"],
      ] as const) {
        attempt = transitionLoginAttempt(attempt, {
          type: "PREPARE",
          operationId,
          kind,
          ...(kind === "fill" ? { effect: "prepare" as const } : {}),
        });
        if (kind === "fill") {
          attempt = transitionLoginAttempt(attempt, { type: "MUTATION_INTENT", operationId });
          attempt = transitionLoginAttempt(attempt, { type: "OPERATION_OK", operationId });
        } else {
          attempt = transitionLoginAttempt(attempt, { type: "SUBMIT_INTENT", operationId });
          attempt = transitionLoginAttempt(attempt, { type: "SUBMITTED", operationId });
        }
      }
      return attempt;
    };
    it("keeps the identifier's fills and its step through a worker restart", () => {
      const typed = transitionLoginAttempt(started(), event());
      const filled = transitionLoginAttempt(
        transitionLoginAttempt(
          transitionLoginAttempt(typed, {
            type: "PREPARE",
            operationId: "fill-one",
            kind: "fill",
            effect: "prepare",
          }),
          { type: "MUTATION_INTENT", operationId: "fill-one" },
        ),
        { type: "OPERATION_OK", operationId: "fill-one" },
      );
      for (const [before, stepIndex] of [
        [typed, 0],
        [filled, 1],
      ] as const) {
        const restored = recoverLoginAttempt(JSON.parse(JSON.stringify(before)));
        expect(restored).toMatchObject({
          state: "reconciling",
          route: "passkey",
          identifierFirst: 1,
          stepIndex,
          stepCount: 2,
          submissions: 0,
        });
        // The page still shows the step: it goes on with that step, the identifier's fill
        // or the button's click, and never types the identifier first again.
        const resumed = transitionLoginAttempt(restored, {
          type: "OBSERVED",
          result: "continue",
          document: top,
        });
        expect(resumed).toMatchObject({ state: "ready", identifierFirst: 1, stepIndex });
        expect(nextLoginOperation(resumed, button, top, "after-restart")?.step).toEqual(
          attemptPlan(button, before)![stepIndex]!.step,
        );
        expect(transitionLoginAttempt(resumed, event())).toEqual(resumed);
      }
      // A click in flight when the worker stopped is settled, never pressed again.
      const clicked = recoverLoginAttempt(JSON.parse(JSON.stringify(typedThenClicked())));
      expect(clicked).toMatchObject({ identifierFirst: 1, stepIndex: 1, submissions: 1 });
      expect(clicked.state).not.toBe("ready");
    });
    describe("then a layout that asks for the account after the button (ADR 0060)", () => {
      const form: LoginRecipe = { ...button, layout: "1000" };
      const step: LoginRecipe = {
        ...recipe,
        layout: "2000",
        slots: ["username"],
        steps: [
          { ...identifier, fields: [{ slot: "username", target: id("member") }] },
          { kind: "click", path: "/login", target: id("continue"), purpose: "advance" },
        ],
        completion: undefined,
      };
      const layoutEvent = {
        type: "IDENTIFIER_LAYOUT",
        layout: "2000",
        recipeRevision: step.revision,
        steps: 2,
        maxSubmissions: 1,
        document: top,
      } as const;
      it("takes the layout after the identifier and the click, dropping the identifier's fills", () => {
        const typed = transitionLoginAttempt(started({ recipe: form }), event());
        const clicked = typedThenClicked(typed);
        expect(clicked).toMatchObject({
          state: "awaiting-result",
          route: "passkey",
          identifierFirst: 1,
          stepIndex: 1,
          stepCount: 2,
          operationKind: "click",
          submissions: 1,
        });
        const after = transitionLoginAttempt(clicked, layoutEvent);
        expect(after).toMatchObject({
          state: "ready",
          route: "password",
          variant: 0,
          layout: "2000",
          stepIndex: 0,
          stepCount: 2,
          stopAt: 2,
          passkeyButton: true,
          passkeyLeft: true,
          submissions: 1,
          maxSubmissions: 3,
        });
        expect(after.identifierFirst).toBeUndefined();
        expect(attemptPlan(step, after)?.map((entry) => entry.step)).toEqual(step.steps);
      });
      it("is refused before the button's click", () => {
        const typed = transitionLoginAttempt(started({ recipe: form }), event());
        let filled = transitionLoginAttempt(typed, {
          type: "PREPARE",
          operationId: "fill-one",
          kind: "fill",
          effect: "prepare",
        });
        filled = transitionLoginAttempt(filled, {
          type: "MUTATION_INTENT",
          operationId: "fill-one",
        });
        for (const before of [typed, filled])
          expect(transitionLoginAttempt(before, layoutEvent)).toEqual(before);
      });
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
    /** The machine's own guard of the event, which the refusals below must fail. */
    const guard = (context: ReturnType<typeof started>, change: Record<string, unknown> = {}) =>
      (
        loginAttemptMachine.implementations.guards as unknown as Record<
          string,
          (input: { context: unknown; event: unknown }) => boolean
        >
      )["canTypeIdentifierFirst"]!({ context, event: event(change) });
    it("passes the guard on the passkey route's only step, in the tab's page", () => {
      expect(started().state).toBe("ready");
      expect(guard(started())).toBe(true);
    });
    // Each state is the started login one fact apart, still `ready` and a valid record, so
    // only that fact fails the guard.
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
      expect(before.state).toBe("ready");
      expect(guard(before)).toBe(false);
      expect(transitionLoginAttempt(before, event())).not.toHaveProperty("identifierFirst");
    });
    /** The button's click, prepared, intended and then taken by the page. */
    const clicking = () =>
      transitionLoginAttempt(started(), {
        type: "PREPARE",
        operationId: "click-one",
        kind: "click",
      });
    const intended = () =>
      transitionLoginAttempt(clicking(), { type: "SUBMIT_INTENT", operationId: "click-one" });
    const submitted = () =>
      transitionLoginAttempt(intended(), { type: "SUBMITTED", operationId: "click-one" });
    /** The button's wait ran out, as on a button that stays disabled. */
    const failed = () =>
      transitionLoginAttempt(started(), { type: "FAILED", reason: "structural-mismatch" });
    // The same refusals reached by the events that lead there, not by editing a record.
    it.each<[string, () => ReturnType<typeof started>]>([
      ["while the button's click is prepared", clicking],
      ["once the click is intended", intended],
      ["while the click's result is awaited", submitted],
      [
        "once the click's result settled as unknown",
        () =>
          transitionLoginAttempt(submitted(), {
            type: "OBSERVED",
            result: "unknown",
            document: top,
          }),
      ],
      [
        "once the login went back to the password route",
        () =>
          transitionLoginAttempt(started({ fallback: 0 }), {
            type: "ROUTE",
            route: "password",
            steps: 2,
          }),
      ],
      ["while the button's step waits to be tried again", () => failed()],
    ])("is refused %s", (_label, reach) => {
      const before = reach();
      expect(before).not.toEqual(started());
      expect(transitionLoginAttempt(before, event())).toEqual(before);
      // A state the event reaches at all fails the guard itself.
      if (before.state === "ready") expect(guard(before)).toBe(false);
    });
    it("is taken after a retry of the button's step, before anything went out", () => {
      expect(failed()).toMatchObject({ state: "retryable", retryRequired: true });
      const retried = transitionLoginAttempt(failed(), { type: "RETRY" });
      expect(retried).toMatchObject({ state: "ready", stepIndex: 0, stepCount: 1, submissions: 0 });
      expect(guard(retried)).toBe(true);
      expect(transitionLoginAttempt(retried, event())).toMatchObject({ identifierFirst: 1 });
    });
    it.each<[string, () => ReturnType<typeof started>, Record<string, unknown>]>([
      ["in another tab", () => started(), { document: { ...top, tabId: 8 } }],
      ["in a frame", () => started({ document }), { document }],
    ])("is refused %s", (_label, attempt, change) => {
      const before = attempt();
      expect(guard(before, change)).toBe(false);
      expect(transitionLoginAttempt(before, event(change))).toEqual(before);
    });
  });
}
