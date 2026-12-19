import { describe, expect, it } from "vitest";
import { click, fill, walk } from "./__fixtures__/login-orders";
import { createAttemptMetadata } from "./login-attempt";
import { parseAttemptMetadata } from "./login-attempt/metadata";
import { attemptPlan } from "./login-attempt/operations";
import { handlerStartSteps } from "./login/routes";
import { parseLoginRecipe } from "./login/account";

// Logins that start apart from a plain one: on a chooser's list (ADR 0028), only filling
// while the tab asks for an account (ADR 0021 D), in a frame (ADR 0022), and after an
// account switch, and at a passkey handler its page shows alone (ADR 0049).

const recipe = {
  id: "synthetic-starts",
  slots: ["username", "password"],
  steps: [fill("username"), click("next", "advance"), fill("password"), click("login", "submit")],
  maxSubmissions: 2,
};

describe("keeps an attempt's limits in every order of events", () => {
  it("on a chooser's list", { timeout: 120_000 }, () => {
    const { states, types, failures } = walk(recipe, { chooser: "entry", focused: true });
    expect(failures).toEqual([]);
    expect(states).toBeGreaterThan(6500);
    expect(types).toContain("NOT_LISTED");
  });

  it("only filling", { timeout: 120_000 }, () => {
    const { states, failures } = walk(recipe, { fillOnly: true, focused: true });
    expect(failures).toEqual([]);
    expect(states).toBeGreaterThan(500);
  });

  it("in a frame", { timeout: 120_000 }, () => {
    const { states, failures } = walk(recipe, { frame: true, focused: true });
    expect(failures).toEqual([]);
    expect(states).toBeGreaterThan(4000);
  });

  it("after an account switch", { timeout: 120_000 }, () => {
    const { states, types, failures } = walk(recipe, { accountSwitched: true, focused: true });
    expect(failures).toEqual([]);
    expect(states).toBeGreaterThan(6500);
    expect(types).toContain("WRONG_ACCOUNT");
  });
});

describe("a login that starts at a passkey handler (ADR 0049 amendment of 2026-12-19)", () => {
  const verify = { by: "text" as const, value: "Verify" };
  const handled = {
    ...recipe,
    handlers: [
      { kind: "totp" as const, path: "/login", field: { by: "id" as const, value: "code" } },
      { kind: "passkey" as const, path: "/login", target: verify },
    ],
  };
  const facts = { password: true, totp: false, passkey: true, discoverablePasskey: false };

  it("keeps an attempt's limits in every order of events", { timeout: 120_000 }, () => {
    const { states, types, failures } = walk(handled, { facts, startHandler: 1, focused: true });
    expect(failures).toEqual([]);
    expect(states).toBeGreaterThan(9000);
    for (const type of ["SUBMITTED", "WRONG_ACCOUNT"]) expect(types).toContain(type);
  });

  it("plans only the handler's press after the variant's steps it never runs", () => {
    const parsed = parseLoginRecipe({
      version: 1,
      revision: 1,
      origin: "https://login.example",
      pageKind: "sign-in",
      ...handled,
    });
    // Only `passkey` handlers start a login; a code handler never does.
    expect(handlerStartSteps(parsed).map(({ handler }) => handler)).toEqual([1]);
    const metadata = createAttemptMetadata({
      timing: { since: 0, serviceMs: 0, networkMs: 0, personMs: 0, pageMs: 0 },
      id: "attempt-one",
      recipe: parsed,
      policyRevision: 1,
      account: { origin: parsed.origin, connectionId: "connection-one", itemId: "item-one" },
      choice: { route: "password", variant: 0 },
      facts,
      document: { origin: parsed.origin, tabId: 1, frameId: 0, documentId: "document-one" },
      startHandler: 1,
    });
    expect(metadata).toMatchObject({
      handlers: [{ index: 1, start: 4 }],
      startStep: 4,
      startHandler: 1,
      stepIndex: 4,
      stepCount: 5,
    });
    expect(attemptPlan(parsed, metadata)?.[4]?.step).toMatchObject({
      kind: "click",
      target: verify,
    });
    // The recorded handler is the one the attempt entered at its start step.
    expect(parseAttemptMetadata(metadata)).toEqual(metadata);
    expect(() => parseAttemptMetadata({ ...metadata, startHandler: 0 })).toThrow(
      "one at a handler enters it there",
    );
    // Never a login that stops early or switches route.
    expect(() =>
      createAttemptMetadata({
        timing: { since: 0, serviceMs: 0, networkMs: 0, personMs: 0, pageMs: 0 },
        id: "attempt-two",
        recipe: parsed,
        policyRevision: 1,
        account: { origin: parsed.origin, connectionId: "connection-one", itemId: "item-one" },
        choice: { route: "password", variant: 0 },
        facts,
        document: { origin: parsed.origin, tabId: 1, frameId: 0, documentId: "document-one" },
        startHandler: 0,
      }),
    ).toThrow();
  });
});
