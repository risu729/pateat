import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { CODE_SENT_GRACE_MS, codeWaitPlainValueSchema, codeWaitRequestSchema } from "./code-waits";
import { createAttemptMetadata } from "./login-attempt";
import { recipeCompletionRequestSchema } from "./generation";
import { parseLoginRecipe } from "./login/account";
import { loginRecipeSchema, sentRouteSteps } from "./login/route-schema";
import {
  extendsRecipe,
  handlerSteps,
  heldRouteMissing,
  identifierLeadsToPassword,
  identifierOnlyButton,
  recipeHasRoute,
  sentButtonLeadsOn,
  routeFillTargets,
  routePaths,
  routeSlots,
  routeSteps,
  sentRouteFits,
  typesUsernameAlone,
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
/** The same page with a button that signs in, so nothing says yet that it sends one. */
const { sent: _sent, handlers: _handlers, ...unsent } = recipe;
const plain = {
  ...unsent,
  steps: [recipe.steps[0], { ...recipe.steps[1], purpose: "submit" }],
} as const;
/** The judge request of the page its press left. */
const judged = {
  version: 1,
  revision: 1,
  route: "sent",
  branch: "1000",
  observation: {
    version: 1,
    origin: "https://login.example",
    path: "/signin",
    language: "en",
    complete: true,
    candidates: [{ id: "c1", role: "button", target: { by: "id", value: "resend" } }],
  },
  slots: [],
};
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
    expect(sentRouteFits(parseLoginRecipe(plain), none, true)).toBe(false);
  });

  it("is no route when its button is clicked with another step after it", () => {
    const password = { by: "id", value: "password" } as const;
    // An identifier-first page: Continue leads to the password page.
    const identifierFirst = parseLoginRecipe({
      ...recipe,
      slots: ["username", "password"],
      steps: [
        ...recipe.steps,
        { kind: "fill", path: "/password", fields: [{ slot: "password", target: password }] },
        {
          kind: "click",
          path: "/password",
          target: { by: "id", value: "login" },
          purpose: "submit",
        },
      ],
      handlers: undefined,
      maxSubmissions: 2,
    });
    expect(sentButtonLeadsOn(identifierFirst)).toBe(true);
    expect(recipeHasRoute(identifierFirst, "sent")).toBe(false);
    const none = { password: false, passkey: false };
    expect(sentRouteFits(identifierFirst, none, true)).toBe(false);
    // The email-only page's Continue ends the route.
    expect(sentButtonLeadsOn(parseLoginRecipe(recipe))).toBe(false);
    expect(sentRouteFits(parseLoginRecipe(recipe), none, true)).toBe(true);
  });

  it("is the route a recipe lacks for an item it fits, on a start page typing the username", () => {
    const lacking = parseLoginRecipe(plain);
    const none = { password: false, passkey: false, discoverablePasskey: false };
    expect(heldRouteMissing(lacking, none, true, true)).toBe("sent");
    expect(heldRouteMissing(lacking, none, false, true)).toBe("sent");
    // An item's first login there binds the username, so the repair that learns the
    // button can start (ADR 0092 amendment of 2026-12-11).
    expect(routeSlots(lacking, { route: "sent" })).toEqual(["username"]);
    // Not without a username, with a password or any passkey, or a passkey search that
    // failed (unknown), nor for a recipe that has the route.
    expect(heldRouteMissing(lacking, none, true, false)).toBeUndefined();
    // (A password on this recipe, which fills none, lacks the password route instead.)
    expect(heldRouteMissing(lacking, { ...none, password: true }, true, true)).toBe("password");
    expect(heldRouteMissing(lacking, { ...none, passkey: true }, true, true)).toBeUndefined();
    expect(
      heldRouteMissing(lacking, { password: false, discoverablePasskey: false }, true, true),
    ).toBeUndefined();
    expect(heldRouteMissing(parseLoginRecipe(recipe), none, true, true)).toBeUndefined();
    // Nor for a start page that types no username before its first effect.
    const noUsername = parseLoginRecipe({
      ...plain,
      slots: ["account"],
      steps: [
        { kind: "fill", path: "/signin", fields: [{ slot: "account", target: email }] },
        recipe.steps[1],
      ],
    });
    expect(heldRouteMissing(noUsername, none, true, true)).toBeUndefined();
    // Nor for an identifier-first page, whose Continue leads to the password page.
    const identifierFirst = parseLoginRecipe({
      ...plain,
      slots: ["username", "password"],
      steps: [
        ...recipe.steps,
        {
          kind: "fill",
          path: "/password",
          fields: [{ slot: "password", target: { by: "id", value: "password" } }],
        },
        {
          kind: "click",
          path: "/password",
          target: { by: "id", value: "login" },
          purpose: "submit",
        },
      ],
    });
    expect(heldRouteMissing(identifierFirst, none, true, true)).toBeUndefined();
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

  it("takes a code sent before it for 30 seconds at most", () => {
    const accepts = (sentWithinMs: unknown) =>
      v.is(codeWaitRequestSchema, {
        site: "login.example",
        title: "",
        channel: "any",
        kind: "code",
        publicKey: { kty: "EC", crv: "P-256", x: "A".repeat(43), y: "B".repeat(43) },
        sentWithinMs,
      });
    for (const within of [undefined, 1, CODE_SENT_GRACE_MS]) expect(accepts(within)).toBe(true);
    for (const within of [0, -1, 1.5, CODE_SENT_GRACE_MS + 1, "1", null])
      expect(accepts(within)).toBe(false);
  });
});

describe("a judged page after the address alone was submitted (ADR 0029, 2026-12-24)", () => {
  const accepts = (request: object) =>
    v.is(recipeCompletionRequestSchema, { ...judged, ...request });

  it("is marked only as true, and only on the sent route, also with `rejudge`", () => {
    expect(accepts({})).toBe(true);
    expect(accepts({ addressOnly: true })).toBe(true);
    expect(accepts({ addressOnly: true, rejudge: true, partial: true })).toBe(true);
    for (const addressOnly of [false, "true"]) expect(accepts({ addressOnly })).toBe(false);
    for (const route of ["password", "passkey"]) {
      expect(accepts({ route })).toBe(true);
      expect(accepts({ route, addressOnly: true })).toBe(false);
    }
  });
});

describe("a first page that asks for the username alone (ADR 0092, 2026-12-25)", () => {
  // As V Point's `/tm/pc/login/STKIp0002010.do`: a number and 「次へ」.
  const page = unsent;
  const numberFirst = parseLoginRecipe(page);
  const facts = { password: false, passkey: false };
  const more = (value: object) => parseLoginRecipe({ ...page, ...value });
  const field = (slot: string, id: string, path = "/signin") => ({
    kind: "fill",
    path,
    fields: [{ slot, target: { by: "id", value: id } }],
  });

  it("offers the sent route with its Continue, typing and pressing the same", () => {
    expect(identifierOnlyButton(numberFirst)).toEqual(recipe.sent);
    expect(recipeHasRoute(numberFirst, "sent")).toBe(true);
    expect(routeSteps(numberFirst, { route: "sent" })).toEqual(
      routeSteps(parseLoginRecipe(recipe), { route: "sent" }),
    );
    expect(routePaths(numberFirst, "sent")).toEqual(["/signin"]);
    expect(routeFillTargets(numberFirst, "sent")).toEqual([email]);
    expect(sentRouteFits(numberFirst, facts, true)).toBe(true);
    expect(sentRouteFits(numberFirst, facts, false)).toBe(false);
    expect(sentRouteFits(numberFirst, { ...facts, password: true }, true)).toBe(false);
    expect(sentRouteFits(numberFirst, { ...facts, passkey: true }, true)).toBe(false);
    expect(
      heldRouteMissing(numberFirst, { ...facts, discoverablePasskey: false }, true, true),
    ).toBeUndefined();
  });

  it.each<[string, object]>([
    [
      "goes on to a password page",
      {
        slots: ["username", "password"],
        steps: [...page.steps, field("password", "password", "/password")],
      },
    ],
    [
      "types the password on the first page",
      { slots: ["username", "password"], steps: [field("password", "password"), ...page.steps] },
    ],
    [
      "types another detail there",
      {
        slots: ["username", "custom-1"],
        steps: [page.steps[0], field("custom-1", "branch"), page.steps[1]],
      },
    ],
    [
      "signs in with its button",
      { steps: [page.steps[0], { ...page.steps[1], purpose: "submit" }] },
    ],
  ])("offers none where the recipe %s", (_, value) => {
    const other = more(value);
    expect(identifierOnlyButton(other)).toBeUndefined();
    expect(recipeHasRoute(other, "sent")).toBe(false);
  });

  it("says when the password route types the username alone, for its link page", () => {
    expect(typesUsernameAlone(numberFirst)).toBe(true);
    expect(typesUsernameAlone(parseLoginRecipe(recipe))).toBe(true);
    expect(typesUsernameAlone(parseLoginRecipe(plain))).toBe(true);
    const password = field("password", "password", "/password");
    const button = { kind: "password", path: "/how", target: { by: "id", value: "use-password" } };
    for (const other of [
      { slots: ["username", "password"], steps: [...page.steps, password] },
      { slots: ["username", "password"], steps: [field("password", "password"), ...page.steps] },
      {
        slots: ["username", "custom-1"],
        steps: [page.steps[0], field("custom-1", "branch"), page.steps[1]],
      },
      { handlers: [button] },
    ])
      expect(typesUsernameAlone(more(other)), JSON.stringify(other)).toBe(false);
    expect(typesUsernameAlone({ ...numberFirst, passkeyOnly: true })).toBe(false);
    const alternatives = [{ slots: ["username"], steps: numberFirst.steps }];
    expect(typesUsernameAlone({ ...numberFirst, alternatives })).toBe(false);
    expect(typesUsernameAlone({ steps: numberFirst.steps.slice(1) })).toBe(false);
  });

  it("starts no login where the next page is known to offer a password", () => {
    const known = more({
      handlers: [{ kind: "password", path: "/how", target: { by: "id", value: "use-password" } }],
    });
    // A login already running on the route keeps it.
    expect(recipeHasRoute(known, "sent")).toBe(true);
    expect(identifierLeadsToPassword(known)).toBe(true);
    expect(sentRouteFits(known, facts, true)).toBe(false);
    expect(identifierLeadsToPassword(numberFirst)).toBe(false);
  });

  it("takes a revision that learned that its Continue sends a link as an extension", () => {
    const linked = parseLoginRecipe({ ...recipe, revision: 2 });
    expect(extendsRecipe(numberFirst, linked)).toBe(true);
    const magic = { path: "/signin", target: { by: "id", value: "magic" } } as const;
    const other = parseLoginRecipe({ ...recipe, revision: 2, sent: magic });
    expect(extendsRecipe(numberFirst, other)).toBe(false);
  });
});
