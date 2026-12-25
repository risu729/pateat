import { describe, expect, it } from "vitest";
import { createAttemptMetadata, transitionLoginAttempt } from "../../src/login-attempt";
import type { LoginAttemptEvent } from "../../src/login-attempt/events";
import type { LoginAttemptMetadata } from "../../src/login-attempt/metadata";
import type { LoginAttemptTestContext } from "./context";

/** A new document that shows the first step again whose fill it cut off (ADR 0022). */
export function registerRefill({
  document,
  recipe,
  facts,
  noTimeBefore,
}: Pick<LoginAttemptTestContext, "document" | "recipe" | "facts" | "noTimeBefore">): void {
  describe("a first step filled again after a reload (ADR 0022)", () => {
    const reloaded = { ...document, documentId: "document-two" };
    const refill: LoginAttemptEvent = { type: "REFILL", document: reloaded };
    const run = (from: LoginAttemptMetadata, ...events: LoginAttemptEvent[]) =>
      events.reduce((metadata, event) => transitionLoginAttempt(metadata, event), from);
    const ready = run(
      createAttemptMetadata({
        timing: noTimeBefore,
        id: "attempt-one",
        recipe,
        policyRevision: 3,
        account: { origin: document.origin, connectionId: "demo-personal", itemId: "primary" },
        choice: { route: "password", variant: 0 },
        facts,
        document,
      }),
      { type: "RESOLVE" },
    );
    const filling = (from: LoginAttemptMetadata, operationId: string) =>
      run(
        from,
        { type: "PREPARE", operationId, kind: "fill", effect: "prepare" },
        { type: "MUTATION_INTENT", operationId },
      );
    const moved: LoginAttemptEvent = { type: "NAVIGATED", document: reloaded };

    it("goes back to its step, once", () => {
      const cut = run(filling(ready, "fill-one"), moved);
      expect(cut).toMatchObject({ state: "reconciling", outcome: "unknown-submit" });
      const again = run(cut, refill);
      expect(again).toMatchObject({
        state: "ready",
        stepIndex: 0,
        submissions: 0,
        refilled: true,
        document: reloaded,
      });
      expect(again.operationId).toBeUndefined();
      expect(again.outcome).toBeUndefined();
      const twice = run(filling(again, "fill-two"), moved);
      expect(run(twice, refill)).toEqual(twice);
    });

    it("stays where it is once anything may have been submitted", () => {
      const clicked = run(
        filling(ready, "fill-one"),
        { type: "OPERATION_OK", operationId: "fill-one" },
        { type: "PREPARE", operationId: "click-one", kind: "click" },
        { type: "SUBMIT_INTENT", operationId: "click-one" },
        moved,
      );
      expect(clicked).toMatchObject({ state: "reconciling", submissions: 1 });
      expect(run(clicked, refill)).toEqual(clicked);
    });

    it("stays where it is once its result settled", () => {
      const settled = run(filling(ready, "fill-one"), moved, {
        type: "OBSERVED",
        result: "unknown",
        document: reloaded,
      });
      expect(settled).toMatchObject({ settled: true });
      expect(run(settled, refill)).toEqual(settled);
    });
  });
}
