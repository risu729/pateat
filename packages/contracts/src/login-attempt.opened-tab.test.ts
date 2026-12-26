import { describe, expect, it } from "vitest";
import {
  createAttemptMetadata,
  parseAttemptMetadata,
  recoverLoginAttempt,
  transitionLoginAttempt,
} from "./login-attempt";
import { mayEndInOpenedTab } from "./login-attempt/policy";
import type { LoginAttemptMetadata } from "./login-attempt/metadata";
import type { LoginDocument } from "./login/account";
import type { LoginRecipe } from "./login/route-schema";

// A site may show its signed-in page in a tab the login's tab opened and leave the login's
// own page as it is: that page then completes the login (ADR 0022 amendment of 2026-12-26).

const form: LoginDocument = {
  origin: "https://trade.example",
  tabId: 4,
  frameId: 0,
  documentId: "form",
};
const id = (value: string) => ({ by: "id" as const, value });
const recipe: LoginRecipe = {
  version: 1,
  id: "synthetic-trade",
  revision: 2,
  origin: form.origin,
  pageKind: "sign-in",
  slots: ["username", "password"],
  steps: [
    {
      kind: "fill",
      effect: "prepare",
      path: "/signin",
      fields: [{ slot: "username", target: id("user") }],
    },
    { kind: "click", path: "/signin", target: id("next"), purpose: "advance" },
    {
      kind: "fill",
      effect: "prepare",
      path: "/signin",
      fields: [{ slot: "password", target: id("password") }],
    },
    { kind: "click", path: "/signin", target: id("login"), purpose: "submit" },
  ],
  maxSubmissions: 2,
};
const proved = { type: "OBSERVED", result: "authenticated", openedTab: true } as const;
type Start = Partial<Parameters<typeof createAttemptMetadata>[0]>;

/** The login after `events`, sent one after another. */
function login(events: Record<string, unknown>[], start: Start = {}): LoginAttemptMetadata {
  let attempt = createAttemptMetadata({
    timing: { since: 0, serviceMs: 0, networkMs: 0, personMs: 0, pageMs: 0 },
    id: "attempt-trade",
    recipe,
    policyRevision: 1,
    account: { origin: form.origin, connectionId: "demo-personal", itemId: "primary" },
    choice: { route: "password", variant: 0 },
    facts: { password: true, totp: false, passkey: false, discoverablePasskey: false },
    document: form,
    ...start,
  });
  for (const event of [{ type: "RESOLVE" }, ...events])
    attempt = transitionLoginAttempt(attempt, event);
  return attempt;
}
const filled = (operationId: string) => [
  { type: "PREPARE", operationId, kind: "fill" },
  { type: "MUTATION_INTENT", operationId },
  { type: "OPERATION_OK", operationId },
];
const pressing = (operationId: string, effect: "advance" | "submit") => [
  { type: "PREPARE", operationId, kind: "click", effect },
  { type: "SUBMIT_INTENT", operationId },
];
const advanced = [
  ...filled("user"),
  ...pressing("next", "advance"),
  { type: "SUBMITTED", operationId: "next" },
];
const went = [...advanced, { type: "OBSERVED", result: "continue" }];
const intended = [...went, ...filled("password"), ...pressing("login", "submit")];
const submitted = [...intended, { type: "SUBMITTED", operationId: "login" }];

describe("a login that a tab its own tab opened proves", () => {
  it.each([
    ["awaits its result", []],
    ["settled as unknown", [{ type: "OBSERVED", result: "unknown" }]],
    ["is watched after a challenge", [{ type: "OBSERVED", result: "challenge" }]],
    ["was read again by a restarted worker", [{ type: "INTERRUPTED" }]],
  ])("completes while it %s, on its own page's document", (_case, events) => {
    const attempt = login([...submitted, ...events]);
    expect(mayEndInOpenedTab(attempt)).toBe(true);
    const ended = transitionLoginAttempt(attempt, proved);
    expect(ended).toMatchObject({
      state: "authenticated",
      outcome: "authenticated",
      openedTab: true,
      document: form,
    });
    expect(ended.watch).toBeUndefined();
    expect(recoverLoginAttempt(ended)).toEqual(ended);
    expect(mayEndInOpenedTab(ended)).toBe(false);
  });

  it("completes once a press that may have opened the tab was delivered", () => {
    const attempt = login(intended);
    // The tab may announce itself first; the login takes the result after the delivery.
    expect(mayEndInOpenedTab(attempt)).toBe(true);
    expect(transitionLoginAttempt(attempt, proved)).toEqual(attempt);
    expect(transitionLoginAttempt(recoverLoginAttempt(attempt), proved)).toMatchObject({
      openedTab: true,
    });
  });

  it.each([
    ["before it pressed anything", login(filled("user"))],
    ["after its identifier's Next alone", login(advanced)],
    ["at the step after Next", login(went)],
    ["once its password is only filled", login([...went, ...filled("password")])],
    ["once it only fills", login([], { fillOnly: true })],
    [
      "once its own page showed a failure",
      login([...submitted, { type: "OBSERVED", result: "failure" }]),
    ],
    [
      "in a frame",
      login(submitted, { document: { ...form, frameId: 3 }, pageOrigin: "https://portal.example" }),
    ],
    [
      "once it ended",
      login([...submitted, { type: "OBSERVED", result: "unknown" }, { type: "WATCH_ENDED" }]),
    ],
  ])("does not complete %s", (_case, attempt) => {
    expect(mayEndInOpenedTab(attempt)).toBe(false);
    expect(transitionLoginAttempt(attempt, proved)).toEqual(attempt);
  });

  it.each([
    ["fills a page and leaves the press to the person", { signInFill: true }],
    ["handed its account to an identity provider", { ssoHandoff: true }],
    [
      "is an identity provider's own, in an SSO flow",
      { ssoChild: { parentId: "p", attemptId: "a" } },
    ],
    ["is an SSO flow's", { route: "sso" }],
  ] satisfies [string, Partial<LoginAttemptMetadata>][])(
    "does not count one that %s",
    (_case, of) => {
      const attempt = login(submitted);
      expect(mayEndInOpenedTab(attempt)).toBe(true);
      expect(mayEndInOpenedTab({ ...attempt, ...of })).toBe(false);
    },
  );

  it("completes at the stop of an item without a password only after a passkey answer", () => {
    const stopped = {
      facts: { password: false, totp: false, passkey: true, discoverablePasskey: false },
      stopAt: 2,
      identifierStop: true,
    };
    const waiting = login(went, stopped);
    expect(mayEndInOpenedTab(waiting)).toBe(false);
    expect(transitionLoginAttempt(waiting, proved)).toEqual(waiting);
    const answered = login([...went, { type: "STOP_ANSWERED", operationId: "key" }], stopped);
    expect(transitionLoginAttempt(answered, proved)).toMatchObject({ openedTab: true });
  });

  it("is only a proof, and never one of the login's own documents", () => {
    const attempt = login(submitted);
    for (const event of [
      { ...proved, result: "unknown" },
      { ...proved, unconfirmed: true },
      { ...proved, document: form },
    ])
      expect(() => transitionLoginAttempt(attempt, event)).toThrow();
    expect(() => parseAttemptMetadata({ ...attempt, openedTab: true })).toThrow();
  });
});
