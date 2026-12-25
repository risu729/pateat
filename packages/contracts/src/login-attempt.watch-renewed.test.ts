import { describe, expect, it } from "vitest";
import {
  createAttemptMetadata,
  recoverLoginAttempt,
  renewWatch,
  transitionLoginAttempt,
  watchRenewable,
} from "./login-attempt";
import type { LoginAttemptMetadata } from "./login-attempt/metadata";
import type { LoginDocument } from "./login/account";
import type { LoginRecipe } from "./login/route-schema";

// A watch that runs out while the tab still shows the page that stopped the login may start
// once more on the page after it, as when a robot check took the person longer (ADR 0027
// amendment of 2026-12-25).

const form: LoginDocument = {
  origin: "https://air.example",
  tabId: 4,
  frameId: 0,
  documentId: "form",
};
const check = { ...form, documentId: "robot-check" };
const after = { ...form, documentId: "after" };
const id = (value: string) => ({ by: "id" as const, value });
const recipe: LoginRecipe = {
  version: 1,
  id: "synthetic-air",
  revision: 2,
  origin: form.origin,
  pageKind: "sign-in",
  slots: ["password"],
  steps: [
    {
      kind: "fill",
      effect: "prepare",
      path: "/signin",
      fields: [{ slot: "password", target: id("password") }],
    },
    { kind: "click", path: "/signin", target: id("login"), purpose: "submit" },
  ],
  maxSubmissions: 1,
};
const began = 1_000_000;
const over = began + 600_000;

/** A submitted login whose result is read in the robot check's document at `began`. */
function stopped(result: "challenge" | "unknown", timing = 0): LoginAttemptMetadata {
  let attempt = createAttemptMetadata({
    timing: { since: timing, serviceMs: 0, networkMs: 0, personMs: 0, pageMs: 0 },
    id: "attempt-late",
    recipe,
    policyRevision: 1,
    account: { origin: form.origin, connectionId: "demo-personal", itemId: "primary" },
    choice: { route: "password", variant: 0 },
    facts: { password: true, totp: true, passkey: false, discoverablePasskey: false },
    document: form,
  });
  const send = (event: Record<string, unknown>) => {
    attempt = transitionLoginAttempt(attempt, event, began);
  };
  send({ type: "RESOLVE" });
  send({ type: "PREPARE", operationId: "fill", kind: "fill" });
  send({ type: "MUTATION_INTENT", operationId: "fill" });
  send({ type: "OPERATION_OK", operationId: "fill" });
  send({ type: "PREPARE", operationId: "click", kind: "click", effect: "submit" });
  send({ type: "SUBMIT_INTENT", operationId: "click" });
  send({ type: "SUBMITTED", operationId: "click" });
  send({ type: "NAVIGATED", document: check });
  send({ type: "OBSERVED", result, document: check });
  return attempt;
}
const ranOut = (attempt: LoginAttemptMetadata) =>
  transitionLoginAttempt(attempt, { type: "WATCH_ENDED" }, over);

describe("a watch that ran out on the page that stopped the login", () => {
  it.each([
    ["challenge", "challenge", { state: "watching" }],
    ["unknown", "unknown-submit", { state: "reconciling", settled: true }],
  ] as const)("starts once more where it stopped: %s", (result, outcome, resumed) => {
    const ended = ranOut(stopped(result));
    expect(ended).toMatchObject({
      state: "blocked",
      outcome,
      lapsedWatch: { since: began, pages: 0 },
    });
    // A restarted worker keeps it.
    expect(recoverLoginAttempt(ended)).toEqual(ended);
    const now = over + 120_000;
    const renewed = renewWatch(ended, now);
    expect(renewed).toMatchObject({
      ...resumed,
      outcome,
      submissions: 1,
      watch: { since: now, documentId: check.documentId, pages: 0, last: true },
    });
    expect(renewed.lapsedWatch).toBeUndefined();
    // What it waits for again is the person's; the time between the watches is no one's.
    expect(renewed.timing).toMatchObject({ personMs: 600_000, personSince: now });
    // The second watch is the last, also when no page could follow the login.
    const unfollowed = transitionLoginAttempt(renewed, { type: "WATCH_ENDED" }, now + 600_000);
    expect(unfollowed).toMatchObject({ state: "blocked", outcome });
    expect(watchRenewable(unfollowed)).toBe(false);
    const followed = transitionLoginAttempt(renewed, { type: "NAVIGATED", document: after }, now);
    expect(followed.watch).toEqual(renewed.watch);
    const last = transitionLoginAttempt(followed, { type: "WATCH_ENDED" }, now + 600_000);
    expect(last).toMatchObject({ state: "blocked", outcome });
    expect(watchRenewable(last)).toBe(false);
    expect(renewWatch(last, now + 700_000)).toEqual(last);
  });

  it("keeps the pages the first watch already sent to be judged", () => {
    const judged = transitionLoginAttempt(
      stopped("challenge"),
      { type: "JUDGING", operationId: "click" },
      began,
    );
    expect(judged.watch?.pages).toBe(1);
    expect(renewWatch(ranOut(judged), over).watch?.pages).toBe(1);
  });

  it("does not start again after the tab had gone on, was abandoned or saw a failure", () => {
    const watching = stopped("challenge");
    const moved = transitionLoginAttempt(watching, { type: "NAVIGATED", document: after }, began);
    const abandoned = transitionLoginAttempt(
      watching,
      { type: "WATCH_ENDED", abandoned: true },
      over,
    );
    for (const ended of [ranOut(moved), abandoned]) {
      expect(ended.lapsedWatch).toBeUndefined();
      expect(renewWatch(ended, over)).toEqual(ended);
    }
    const failed = { ...ranOut(watching), failureShown: true as const };
    expect(renewWatch(failed, over)).toEqual(failed);
    // A login that still runs stays as it is.
    expect(renewWatch(watching, over)).toEqual(watching);
  });

  it("belongs to an ended login alone", () => {
    expect(() =>
      recoverLoginAttempt({ ...stopped("challenge"), lapsedWatch: { since: began, pages: 0 } }),
    ).toThrow("only an ended one");
  });
});
