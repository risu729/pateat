import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { codeWaitPlainValueSchema, codeWaitRequestSchema } from "./code-waits";
import { createAttemptMetadata } from "./login-attempt";
import { parseLoginRecipe } from "./login/account";
import { loginRecipeSchema, sentRouteSteps } from "./login/route-schema";
import {
  handlerSteps,
  recipeHasRoute,
  routeFillTargets,
  routePaths,
  routeSlots,
  routeSteps,
  sentRouteFits,
} from "./login/routes";

// The `sent` route and the `link` handler (ADR 0092, delivery 8). Synthetic recipes only.

const email = { by: "id", value: "email" } as const;
const send = { by: "id", value: "continue" } as const;
const recipe = {
  version: 1,
  id: "synthetic-sent",
  revision: 1,
  origin: "https://login.example",
  pageKind: "sign-in",
  slots: ["username"],
  steps: [
    { kind: "fill", path: "/signin", fields: [{ slot: "username", target: email }] },
    { kind: "click", path: "/signin", target: send, purpose: "advance" },
  ],
  sent: { path: "/signin", target: send },
  handlers: [{ kind: "link", path: "/check-email" }],
  maxSubmissions: 2,
} as const;
const issues = (value: unknown) =>
  v.safeParse(loginRecipeSchema, value).issues?.map((issue) => issue.message) ?? [];

describe("the sent route (ADR 0092, delivery 8)", () => {
  it("types the username its first variant types on the start page, then presses the button", () => {
    const parsed = parseLoginRecipe(recipe);
    const steps = [
      {
        kind: "fill",
        path: "/signin",
        fields: [{ slot: "username", target: email }],
        effect: "prepare",
      },
      { kind: "click", path: "/signin", target: send, purpose: "submit" },
    ];
    expect(sentRouteSteps(parsed)).toEqual(steps);
    expect(routeSteps(parsed, { route: "sent" })).toEqual(steps);
    expect(routeSlots(parsed, { route: "sent" })).toEqual(["username"]);
    expect(routeFillTargets(parsed, "sent")).toEqual([email]);
    expect(routePaths(parsed, "sent")).toEqual(["/signin"]);
    expect(recipeHasRoute(parsed, "sent")).toBe(true);
    expect(handlerSteps(parsed.handlers![0]!)).toEqual([]);
  });

  it("types only the username, before the first effect, never with a keypad", () => {
    const password = { by: "id", value: "password" } as const;
    expect(
      sentRouteSteps({
        ...recipe,
        steps: [
          {
            kind: "fill",
            path: "/signin",
            fields: [
              { slot: "username", target: email },
              { slot: "password", target: password },
            ],
          },
          { kind: "click", path: "/signin", target: send, purpose: "submit" },
        ],
      }),
    ).toEqual([
      {
        kind: "fill",
        path: "/signin",
        fields: [{ slot: "username", target: email }],
        effect: "prepare",
      },
      { kind: "click", path: "/signin", target: send, purpose: "submit" },
    ]);
    expect(
      sentRouteSteps({
        ...recipe,
        steps: [
          { kind: "click", path: "/signin", target: send, purpose: "advance" },
          { kind: "fill", path: "/signin", fields: [{ slot: "username", target: email }] },
        ],
      }),
    ).toEqual([]);
    expect(sentRouteSteps({ ...recipe, sent: undefined })).toEqual([]);
  });

  it("refuses a sent route off the start path, without a username, or on a field", () => {
    expect(issues(recipe)).toEqual([]);
    expect(issues({ ...recipe, sent: { path: "/other", target: send } })).toContain(
      "The sent route must start on the start path and type the username there",
    );
    expect(
      issues({
        ...recipe,
        slots: ["account"],
        steps: [
          { kind: "fill", path: "/signin", fields: [{ slot: "account", target: email }] },
          recipe.steps[1],
        ],
      }),
    ).toContain("The sent route must start on the start path and type the username there");
    const onField =
      "Sent target is a fill, handler, completion, rejection, passkey or account switch target, or a link page has no sent route";
    expect(issues({ ...recipe, sent: { path: "/signin", target: email } })).toContain(onField);
    expect(issues({ ...recipe, rejection: send })).toContain(onField);
    // A link page follows only the sent route's press.
    expect(issues({ ...recipe, sent: undefined })).toContain(onField);
  });

  it("fits an item with a username and neither a password nor any passkey", () => {
    const parsed = parseLoginRecipe(recipe);
    const none = { password: false, passkey: false };
    expect(sentRouteFits(parsed, none, true)).toBe(true);
    expect(sentRouteFits(parsed, none, false)).toBe(false);
    expect(sentRouteFits(parsed, { ...none, password: true }, true)).toBe(false);
    expect(sentRouteFits(parsed, { ...none, passkey: true }, true)).toBe(false);
    const { sent: _sent, handlers: _handlers, ...plain } = recipe;
    expect(sentRouteFits(parseLoginRecipe(plain), none, true)).toBe(false);
  });

  it("starts a login with no variant, in the top page only", () => {
    const input = {
      id: "synthetic-attempt",
      recipe: parseLoginRecipe(recipe),
      policyRevision: 1,
      account: { origin: "https://login.example", connectionId: "c", itemId: "i" },
      choice: { route: "sent" } as const,
      facts: { password: false, passkey: false, discoverablePasskey: false, totp: false },
      document: {
        tabId: 1,
        frameId: 0,
        documentId: "synthetic-document",
        origin: "https://login.example",
      },
      timing: { since: 0, serviceMs: 0, networkMs: 0, personMs: 0, pageMs: 0 },
    };
    const metadata = createAttemptMetadata(input);
    expect(metadata).toMatchObject({ route: "sent", stepIndex: 0, stepCount: 2 });
    expect(metadata.variant).toBeUndefined();
    expect(() =>
      createAttemptMetadata({ ...input, document: { ...input.document, frameId: 3 } }),
    ).toThrow();
    expect(() => createAttemptMetadata({ ...input, fillOnly: true })).toThrow();
  });
});

describe("a wait for a code or a link (ADR 0092, delivery 8)", () => {
  const source = {
    recipient: "person@example.com",
    sender: "mail.login.example",
    channel: "email",
    via: "site",
  } as const;

  it("carries one code, one link or both, never neither", () => {
    expect(
      v.is(codeWaitPlainValueSchema, {
        kind: "any",
        value: null,
        url: "https://login.example/l",
        ...source,
      }),
    ).toBe(true);
    expect(
      v.is(codeWaitPlainValueSchema, { kind: "any", value: "1234", url: null, ...source }),
    ).toBe(true);
    expect(v.is(codeWaitPlainValueSchema, { kind: "any", value: null, url: null, ...source })).toBe(
      false,
    );
  });

  it("is registered as any kind, with no code length", () => {
    const request = {
      site: "login.example",
      title: "Sign in",
      channel: "email",
      kind: "any",
      publicKey: { kty: "EC", crv: "P-256", x: "A".repeat(43), y: "B".repeat(43) },
    };
    expect(v.is(codeWaitRequestSchema, request)).toBe(true);
    expect(v.is(codeWaitRequestSchema, { ...request, codeLength: 6 })).toBe(false);
  });
});
