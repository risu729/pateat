import { describe, expect, it } from "vitest";
import {
  parseLoginRecipe,
  SENT_CODE_HANDLER_SLOT,
  TOTP_HANDLER_SLOT,
  type LoginAttemptMetadata,
  type LoginStep,
} from "@pateat/contracts";
import type { Execution } from "./types";
import { undeliveredFill } from "./undelivered-fill";

const origin = "https://login.example";
const operationId = "90000000-0000-4000-8000-000000000001";
const STARTED = 1_000;
const target = (value: string) => ({ by: "name" as const, value });
const fill = (slots: string[], effect: "prepare" | "advance" = "prepare"): LoginStep => ({
  kind: "fill",
  path: "/signin",
  fields: slots.map((slot) => ({ slot, target: target(slot) })),
  effect,
  ...(effect === "advance" ? { event: "input" as const } : {}),
});
const press: LoginStep = {
  kind: "click",
  path: "/signin",
  target: target("next"),
  purpose: "submit",
};

/** A login whose fill at `stepIndex` has its intent on record and was not sent yet. */
function filling(
  steps: LoginStep[],
  {
    metadata: record,
    delivered = false,
    code,
  }: {
    metadata?: Partial<LoginAttemptMetadata>;
    delivered?: boolean;
    code?: "totp" | "sent-code";
  } = {},
) {
  const recipe = parseLoginRecipe({
    version: 1,
    id: "synthetic-signin",
    revision: 1,
    origin,
    pageKind: "sign-in",
    slots: [
      ...new Set(steps.flatMap((s) => (s.kind === "fill" ? s.fields.map((f) => f.slot) : []))),
    ],
    steps,
    maxSubmissions: 2,
    completion: [{ target: target("logout") }],
    ...(code
      ? {
          handlers: [
            {
              kind: code,
              path: "/code",
              field: target("code"),
              target: target("verify"),
              ...(code === "sent-code" ? { channel: "email" } : {}),
            },
          ],
        }
      : {}),
  });
  const metadata: LoginAttemptMetadata = {
    version: 1,
    id: "80000000-0000-4000-8000-000000000002",
    recipeId: recipe.id,
    recipeRevision: 1,
    policyRevision: 1,
    account: {
      origin,
      connectionId: "50000000-0000-4000-8000-000000000001",
      itemId: "80000000-0000-4000-8000-000000000001",
    },
    route: "password",
    variant: 0,
    facts: { password: true, totp: true, passkey: false, discoverablePasskey: false },
    handlers: [],
    document: { origin, tabId: 1, frameId: 0, documentId: "document" },
    state: "executing",
    stepIndex: 0,
    stepCount: steps.length,
    submissions: 0,
    maxSubmissions: 2,
    retries: 0,
    maxRetries: 2,
    usedOperationIds: [operationId],
    operationId,
    operationKind: "fill",
    operationEffect: "prepare",
    mutationIntent: true,
    timing: { since: STARTED, serviceMs: 0, networkMs: 0, personMs: 0, pageMs: 0 },
    ...record,
  };
  const step = code
    ? { ...fill([code === "totp" ? TOTP_HANDLER_SLOT : SENT_CODE_HANDLER_SLOT]), path: "/code" }
    : steps[metadata.stepIndex]!;
  const run = { metadata, recipe, delivered, operation: { operationId, step } };
  return { run: run as unknown as Execution, metadata };
}

/** The tab's latest own sign-in step of the person, if any. */
const rt = (at?: number) => ({
  personSteps: new Map(
    at === undefined ? [] : [[`1 ${origin}`, { documentId: "any", path: "/signin", at }]],
  ),
});

/** A login at the fill of a code page that follows its password. */
const codePage = (code: "totp" | "sent-code"): Parameters<typeof filling> => [
  [fill(["password"]), press],
  { code, metadata: { handlers: [{ index: 0, start: 2 }], stepIndex: 2, stepCount: 4 } },
];

describe("a fill whose page went away before it was sent (ADR 0022)", () => {
  it.each([[["username"]], [["username", "password"]]])("tries %j again", (slots) => {
    const { run, metadata } = filling([fill(slots), press]);
    expect(undeliveredFill(rt(), run, metadata)).toMatchObject({
      state: "retryable",
      stepIndex: 0,
    });
  });

  it.each<[string, Parameters<typeof filling>]>([
    ["was sent", [[fill(["password"]), press], { delivered: true }]],
    ["has no retry left", [[fill(["password"]), press], { metadata: { retries: 2 } }]],
    ["also takes a one-time code", [[fill(["password", "totp"]), press]]],
    [
      "follows one on its page",
      [[fill(["username"]), fill(["password"]), press], { metadata: { stepIndex: 1 } }],
    ],
    ["types an app's code on its own page", codePage("totp")],
    ["types a sent code on its own page", codePage("sent-code")],
    [
      "moves the page on",
      [
        [
          fill(["username"], "advance"),
          { ...fill(["password"]), path: "/password" },
          { ...press, path: "/password" },
        ],
        { metadata: { operationEffect: "advance" } },
      ],
    ],
  ])("leaves the login as it was when the fill %s", (_name, args) => {
    const { run, metadata } = filling(...args);
    expect(undeliveredFill(rt(), run, metadata)).toBe(metadata);
  });

  it("leaves the login as it was once the person sent a form during it", () => {
    const { run, metadata } = filling([fill(["password"]), press]);
    expect(undeliveredFill(rt(STARTED), run, metadata)).toBe(metadata);
    expect(undeliveredFill(rt(STARTED - 1), run, metadata)).toMatchObject({ state: "retryable" });
  });

  it("leaves the login of a frame as it was, whose forms no one reports", () => {
    const { run, metadata } = filling([fill(["password"]), press], {
      metadata: { document: { origin, tabId: 1, frameId: 3, documentId: "document" } },
    });
    expect(undeliveredFill(rt(), run, metadata)).toBe(metadata);
  });

  it("leaves the login as it was without its own run", () => {
    const { run, metadata } = filling([fill(["password"]), press]);
    expect(undeliveredFill(rt(), undefined, metadata)).toBe(metadata);
    const other = { ...metadata, id: "80000000-0000-4000-8000-000000000003" };
    expect(undeliveredFill(rt(), run, other)).toBe(other);
  });
});
