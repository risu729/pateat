import { describe, expect, it } from "vitest";
import { click, fill, walk } from "./__fixtures__/login-orders";
import { createAttemptMetadata } from "./login-attempt";
import { parseAttemptMetadata } from "./login-attempt/metadata";
import { attemptPlan } from "./login-attempt/operations";
import { handlerStartSteps } from "./login/routes";
import { parseLoginRecipe } from "./login/account";

// Logins that start apart from a plain one: on a chooser's list (ADR 0028), only filling
// while the tab asks for an account (ADR 0021 D), in a frame (ADR 0022), and after an
// account switch, and at a passkey or code handler its page shows alone (ADR 0049).

const recipe = {
  id: "synthetic-starts",
  slots: ["username", "password"],
  steps: [fill("username"), click("next", "advance"), fill("password"), click("login", "submit")],
  maxSubmissions: 2,
};

describe("keeps an attempt's limits in every order of events", () => {
  it("on a chooser's list", { timeout: 300_000 }, () => {
    const { states, types, failures } = walk(recipe, { chooser: "entry", focused: true });
    expect(failures).toEqual([]);
    expect(states).toBeGreaterThan(6500);
    expect(types).toContain("NOT_LISTED");
  });

  it("only filling", { timeout: 300_000 }, () => {
    const { states, failures } = walk(recipe, { fillOnly: true, focused: true });
    expect(failures).toEqual([]);
    expect(states).toBeGreaterThan(500);
  });

  it("in a frame", { timeout: 300_000 }, () => {
    const { states, failures } = walk(recipe, { frame: true, focused: true });
    expect(failures).toEqual([]);
    expect(states).toBeGreaterThan(4000);
  });

  it("after an account switch", { timeout: 300_000 }, () => {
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

  it("keeps an attempt's limits in every order of events", { timeout: 300_000 }, () => {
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
    expect(handlerStartSteps(parsed).map(({ handler, kind }) => [handler, kind])).toEqual([
      [0, "totp"],
      [1, "passkey"],
    ]);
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
    // Never a login that stops early.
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
        startHandler: 1,
        stopAt: 2,
      }),
    ).toThrow("Only a password login without a stop starts at a handler");
  });
});

describe("a login that starts at a code handler (ADR 0049 amendment of 2026-12-24)", () => {
  const id = (value: string) => ({ by: "id" as const, value });
  const code = { kind: "totp" as const, path: "/login", field: id("code") };
  const facts = { password: true, totp: true, passkey: false, discoverablePasskey: false };
  const parse = (handlers: unknown[], parts: Record<string, unknown> = {}) =>
    parseLoginRecipe({
      version: 1,
      revision: 1,
      origin: "https://login.example",
      pageKind: "sign-in",
      ...recipe,
      ...parts,
      handlers,
    });
  const attempt = (parsed: ReturnType<typeof parse>, startHandler: number) =>
    createAttemptMetadata({
      timing: { since: 0, serviceMs: 0, networkMs: 0, personMs: 0, pageMs: 0 },
      id: "attempt-one",
      recipe: parsed,
      policyRevision: 1,
      account: { origin: parsed.origin, connectionId: "connection-one", itemId: "item-one" },
      choice: { route: "password", variant: 0 },
      facts,
      document: { origin: parsed.origin, tabId: 1, frameId: 0, documentId: "document-one" },
      startHandler,
    });

  it.each([
    ["with its button", { ...code, target: id("go") }],
    ["whose fill submits", code],
  ])(
    "keeps an attempt's limits in every order of events, at a totp handler %s",
    { timeout: 300_000 },
    (_, handler) => {
      const { states, types, failures } = walk(
        { ...recipe, handlers: [handler] },
        { facts, startHandler: 0, focused: true },
      );
      expect(failures).toEqual([]);
      expect(states).toBeGreaterThan(1800);
      for (const type of ["MUTATION_INTENT", "VALUE_REJECTED", "WRONG_ACCOUNT"])
        expect(types).toContain(type);
    },
  );

  it("offers passkey, totp and sent-code handlers with their first step and button", () => {
    const starts = handlerStartSteps(
      parse(
        [
          { kind: "authenticator", path: "/login", target: id("use-app") },
          { ...code, target: id("go") },
          { kind: "password", path: "/login", target: id("use-password") },
          { kind: "passkey", path: "/login", target: id("verify") },
          { kind: "sent-code", path: "/sent", field: id("mailed"), channel: "email" },
          {
            kind: "detail",
            path: "/detail",
            fields: [{ detail: "member-id", target: id("member") }],
            target: id("go"),
          },
          { kind: "link", path: "/link" },
        ],
        { sent: { path: "/login", target: id("next") } },
      ),
    );
    expect(starts).toMatchObject([
      {
        handler: 1,
        kind: "totp",
        step: { kind: "fill", path: "/login", fields: [{ target: id("code") }] },
        button: id("go"),
      },
      { handler: 3, kind: "passkey", step: { kind: "click", target: id("verify") } },
      {
        handler: 4,
        kind: "sent-code",
        step: { kind: "fill", path: "/sent", fields: [{ slot: "sent-code" }] },
      },
    ]);
    // Only a code handler that names one has a button beside its first step.
    expect(starts.map((start) => "button" in start)).toEqual([true, false, false]);
  });

  it("marks a passkey handler whose button a step clicks on the same path", () => {
    const marked = (path: string, button: string) =>
      handlerStartSteps(parse([{ kind: "passkey", path, target: id(button) }])).map(
        (start) => start.stepButton,
      );
    const { path, target } = parse([code]).steps.find((step) => step.kind === "click")!;
    expect(marked(path, target.value)).toEqual([true]);
    expect(marked(path, "verify")).toEqual([undefined]);
    // The step's own page is another one.
    expect(marked("/elsewhere", target.value)).toEqual([undefined]);
  });

  it("offers none for a recipe without a password route", () => {
    // The start records the password route's plan, which such a recipe lacks.
    const button = id("use-passkey");
    const passkeyOnly = parse([{ ...code, target: id("go") }], {
      slots: [],
      steps: [{ kind: "click", path: "/login", target: button, purpose: "submit" }],
      maxSubmissions: 1,
      passkeyOnly: true,
      passkey: { path: "/login", target: button },
    });
    expect(handlerStartSteps(passkeyOnly)).toEqual([]);
  });

  it("plans the code's fill and its button after the variant's steps it never runs", () => {
    const parsed = parse([{ ...code, target: id("go") }]);
    const metadata = attempt(parsed, 0);
    expect(metadata).toMatchObject({
      handlers: [{ index: 0, start: 4 }],
      startStep: 4,
      startHandler: 0,
      stepIndex: 4,
      stepCount: 6,
    });
    expect(attemptPlan(parsed, metadata)?.slice(4)).toMatchObject([
      { handler: 0, step: { kind: "fill", effect: "prepare", fields: [{ target: id("code") }] } },
      { handler: 0, step: { kind: "click", purpose: "submit", target: id("go") } },
    ]);
    expect(parseAttemptMetadata(metadata)).toEqual(metadata);
  });

  it("plans one fill that submits for a handler without a button", () => {
    const parsed = parse([code]);
    const metadata = attempt(parsed, 0);
    expect(metadata).toMatchObject({ startStep: 4, startHandler: 0, stepIndex: 4, stepCount: 5 });
    expect(attemptPlan(parsed, metadata)?.slice(4)).toMatchObject([
      { handler: 0, step: { kind: "fill", effect: "submit", fields: [{ target: id("code") }] } },
    ]);
  });

  it("refuses an authenticator handler, which only leads to a code", () => {
    const parsed = parse([{ kind: "authenticator", path: "/login", target: id("use-app") }]);
    expect(() => attempt(parsed, 0)).toThrow(
      "Only a password login without a stop starts at a handler",
    );
  });
});
