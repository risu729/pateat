import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  attemptPlan,
  createAttemptMetadata,
  createDefaultSettings,
  nextLoginOperation,
  transitionLoginAttempt,
  type LoginAttemptMetadata,
  type LoginRecipe,
  type SettingsResponse,
} from "@pateat/contracts";
import type { Execution, LiveDocument } from "../runtime/types";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
const io = vi.hoisted(() => ({
  getItem: vi.fn(),
  setItem: vi.fn(),
  getItems: vi.fn(),
  setItems: vi.fn(),
}));
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.mock("wxt/utils/storage", () => ({ storage: io }));
const { createRuntimeState } = await import("../runtime/state");
const { fallBack } = await import("../runtime/passkey");
const { identifierSecret } = await import("../runtime/identifier-first");
const { createLoginBadge, memoryBadgeStorage } = await import("../badge");

const rp = "https://rp.example.test";
const itemId = "a0000000-0000-4000-8000-000000000001";
const account = { origin: rp, connectionId: "rp-vault", itemId };
const id = (value: string) => ({ by: "id" as const, value });
// A passkey button kept disabled until the account is typed, beside a button that goes on
// to the password (ADR 0027 amendment of 2026-12-11). Synthetic values only.
const recipe: LoginRecipe = {
  version: 1,
  id: "synthetic-rp",
  revision: 1,
  origin: rp,
  pageKind: "sign-in",
  slots: ["username"],
  steps: [
    {
      kind: "fill",
      effect: "prepare",
      path: "/signin",
      fields: [{ slot: "username", target: id("account") }],
    },
    { kind: "click", path: "/signin", target: id("password-choice"), purpose: "advance" },
  ],
  passkey: { path: "/signin", target: id("passkey") },
  maxSubmissions: 1,
};
/** The item's fields as the catalog lists them: no value is ever read here. */
const connection = {
  provider: "bitwarden",
  items: [
    {
      id: itemId,
      fields: [
        { id: "login.username", label: "Username", name: null, kind: "text" },
        { id: "login.password", label: "Password", name: null, kind: "hidden" },
        { id: "login.totp-code", label: "TOTP", name: null, kind: "otp" },
      ],
    },
  ],
} as unknown as Parameters<typeof identifierSecret>[2];

/** A `passkey` login, with its password variant, that typed its identifier first. */
function harness(steps: (metadata: LoginAttemptMetadata) => LoginAttemptMetadata = (m) => m) {
  const saved: Extract<SettingsResponse, { ok: true }> = {
    version: 1,
    ok: true,
    snapshot: { version: 1, revision: 3, settings: createDefaultSettings() },
    catalog: { connections: [] },
  };
  const fields = vi.fn(async () => "Synthetic value");
  const report = vi.fn();
  const rt = createRuntimeState(
    { handle: vi.fn(async () => structuredClone(saved)), update: vi.fn() },
    {
      fields,
      report,
      badge: createLoginBadge({ setBadge: vi.fn(), storage: memoryBadgeStorage() }),
    },
  );
  rt.attemptRecords.write = vi.fn(async () => undefined);
  const live: LiveDocument = {
    document: { origin: rp, tabId: 7, frameId: 0, documentId: "rp-document" },
    token: "rp-token",
    url: rp + "/signin",
    path: "/signin",
    seenAt: Date.now(),
    timing: { since: Date.now(), serviceMs: 0, networkMs: 0, personMs: 0 },
  };
  const typed = transitionLoginAttempt(
    transitionLoginAttempt(
      createAttemptMetadata({
        id: "rp-identifier-first",
        timing: { ...live.timing, pageMs: 0 },
        recipe,
        policyRevision: 3,
        account,
        choice: { route: "passkey" },
        fallback: 0,
        facts: { password: true, totp: false, passkey: true, discoverablePasskey: true },
        document: live.document,
      }),
      { type: "RESOLVE" },
    ),
    { type: "IDENTIFIER_FIRST", steps: 1, document: live.document },
  );
  const run: Execution = { metadata: steps(typed), recipe, live, running: false };
  rt.documents.set("7:0", live);
  rt.attempts.set(7, run);
  return { rt, run, live, fields, report };
}
const executed = () => fake.state.messages.filter((entry) => entry.type === "login.execute");
beforeEach(() => {
  io.getItem.mockReset().mockResolvedValue(null);
  io.setItem.mockReset().mockResolvedValue(undefined);
  io.getItems.mockReset().mockResolvedValue([]);
  io.setItems.mockReset().mockResolvedValue(undefined);
  fake.state.storage = {};
  fake.state.session = {};
  fake.state.messages = [];
});

describe("a passkey login that typed its identifier first (ADR 0027)", () => {
  it("drops the identifier's fills and goes on with the password route after a failed answer", async () => {
    const h = harness();
    expect(h.run.metadata).toMatchObject({ route: "passkey", identifierFirst: 1, stepCount: 2 });
    await fallBack(h.rt, h.run, "answer-failed");
    expect(h.run.metadata).toMatchObject({
      state: "ready",
      route: "password",
      variant: 0,
      passkeyLeft: true,
      stepIndex: 0,
      stepCount: 2,
      submissions: 0,
    });
    expect(h.run.metadata.identifierFirst).toBeUndefined();
    // Its plan is the password route's own steps, never the passkey button.
    expect(attemptPlan(recipe, h.run.metadata)?.map((entry) => entry.step)).toEqual(recipe.steps);
    expect(
      nextLoginOperation(h.run.metadata, recipe, h.live.document, "password-fill")?.step,
    ).toEqual(recipe.steps[0]);
    expect(h.report).toHaveBeenCalledWith(
      expect.objectContaining({ type: "attempt", route: "password", routeChange: "answer-failed" }),
    );
    // Nothing is filled or read by the fallback itself.
    expect(executed()).toEqual([]);
    expect(h.fields).not.toHaveBeenCalled();
  });
  it.each([
    ["the password slot", "password", "login.username"],
    ["the item's password", "username", "login.password"],
    ["a TOTP code", "totp", "login.totp-code"],
  ])(
    "refuses %s in the identifier's fill before its value is read",
    async (_label, slot, fieldId) => {
      const h = harness();
      expect(await identifierSecret(h.rt, h.run, connection, 0, { slot, fieldId })).toBe(true);
      expect(h.run.metadata).toMatchObject({ state: "blocked", outcome: "policy-changed" });
      expect(h.report).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "attempt",
          outcome: "policy-changed",
          cause: "plan",
          reason: "identifier-secret",
        }),
      );
      expect(h.fields).not.toHaveBeenCalled();
    },
  );
  it("lets the identifier itself through", async () => {
    const h = harness();
    const before = h.run.metadata;
    expect(
      await identifierSecret(h.rt, h.run, connection, 0, {
        slot: "username",
        fieldId: "login.username",
      }),
    ).toBe(false);
    expect(h.run.metadata).toBe(before);
  });
  it("never refuses a TOTP handler's code after the button's click", async () => {
    const h = harness((typed) => {
      const { document } = typed;
      let attempt = typed;
      // The identifier's fill, then the button's click, after which the page asks for a code.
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
        attempt = transitionLoginAttempt(attempt, {
          type: kind === "fill" ? "MUTATION_INTENT" : "SUBMIT_INTENT",
          operationId,
        });
        attempt = transitionLoginAttempt(attempt, {
          type: kind === "fill" ? "OPERATION_OK" : "SUBMITTED",
          operationId,
        });
      }
      return transitionLoginAttempt(attempt, {
        type: "HANDLER",
        handler: 0,
        steps: 1,
        effects: 1,
        document,
      });
    });
    const handler = h.run.metadata;
    expect(handler).toMatchObject({
      state: "ready",
      route: "passkey",
      identifierFirst: 1,
      stepIndex: 2,
      handlers: [{ index: 0, start: 2 }],
    });
    expect(
      await identifierSecret(h.rt, h.run, connection, handler.stepIndex, {
        slot: "totp",
        fieldId: "login.totp-code",
      }),
    ).toBe(false);
    expect(h.run.metadata).toBe(handler);
    expect(h.report).not.toHaveBeenCalled();
  });
});
