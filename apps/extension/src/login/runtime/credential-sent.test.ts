import { describe, expect, it, vi } from "vitest";
import {
  attemptPlan,
  parseLoginRecipe,
  type LoginOperation,
  type LoginRecipe,
} from "@pateat/contracts";
import { noteCredentialSent } from "./credential-sent";
import type { Runtime } from "./state";
import type { Execution } from "./types";

const origin = "https://login.example";
const target = (value: string) => ({ by: "id" as const, value });
const recipe = parseLoginRecipe({
  version: 1,
  id: "synthetic-signin",
  revision: 1,
  origin,
  pageKind: "sign-in",
  slots: ["username", "password"],
  steps: [
    { kind: "fill", path: "/signin", fields: [{ slot: "username", target: target("email") }] },
    { kind: "click", path: "/signin", target: target("next"), purpose: "advance" },
    { kind: "fill", path: "/password", fields: [{ slot: "password", target: target("password") }] },
    { kind: "click", path: "/password", target: target("login"), purpose: "submit" },
  ],
  passkey: { path: "/signin", target: target("use-passkey") },
  handlers: [
    { kind: "totp", path: "/code", field: target("code"), target: target("verify") },
    { kind: "passkey", path: "/webauthn", target: target("use-key") },
  ],
  maxSubmissions: 2,
});
const pinPad = parseLoginRecipe({
  version: 1,
  id: "synthetic-pin",
  revision: 1,
  origin,
  pageKind: "sign-in",
  slots: ["password"],
  steps: [
    {
      kind: "fill",
      path: "/signin",
      fields: [{ slot: "password", target: target("pin"), keypad: target("keys") }],
    },
    { kind: "click", path: "/signin", target: target("login"), purpose: "submit" },
  ],
  maxSubmissions: 1,
});
const mailed = parseLoginRecipe({
  version: 1,
  id: "synthetic-mailed",
  revision: 1,
  origin,
  pageKind: "sign-in",
  slots: ["username"],
  steps: [
    { kind: "fill", path: "/signin", fields: [{ slot: "username", target: target("email") }] },
    { kind: "click", path: "/signin", target: target("continue"), purpose: "submit" },
  ],
  sent: { path: "/signin", target: target("continue") },
  handlers: [
    {
      kind: "sent-code",
      path: "/code",
      field: target("code"),
      target: target("verify"),
      channel: "email",
    },
  ],
  maxSubmissions: 1,
});
const TOTP = { index: 0, start: 4 };
const PASSKEY = { index: 1, start: 4 };

/** What `credentialSent` was told for the plan's step at `stepIndex`. */
function told(
  stepIndex: number,
  metadata: Record<string, unknown> = {},
  {
    used = recipe,
    throws = false,
    press,
  }: { used?: LoginRecipe; throws?: boolean; press?: { stepIndex: number } } = {},
) {
  const credentialSent = vi.fn<(tabId: number, origin: string) => void>(() => {
    if (throws) throw new Error("storage unavailable");
  });
  const run = {
    recipe: used,
    metadata: { id: "attempt", route: "password", handlers: [], account: { origin }, ...metadata },
    live: { document: { tabId: 7, origin } },
  } as unknown as Execution;
  const step = attemptPlan(used, run.metadata)?.[stepIndex]?.step;
  if (!step) throw new Error(`No step ${stepIndex}`);
  const rt = { options: { credentialSent } } as unknown as Runtime;
  noteCredentialSent(rt, run, { stepIndex, step } as LoginOperation, press);
  return credentialSent.mock.calls;
}

describe("a step that may send a credential (ADR 0007 amendment of 2026-12-25)", () => {
  it.each<[string, number, Record<string, unknown>, Parameters<typeof told>[2]]>([
    ["the password's submit", 3, {}, {}],
    [
      "the submit of an identity provider's own login",
      3,
      { ssoChild: { attemptId: "attempt" } },
      {},
    ],
    ["a code its page may submit by itself", 4, { handlers: [TOTP] }, {}],
    ["the code's submit", 5, { handlers: [TOTP] }, {}],
    ["the code's submit on the passkey route", 2, passkeyThenCode(), {}],
    [
      "the mailed code's submit on the `sent` route",
      3,
      { route: "sent", handlers: [{ index: 0, start: 2 }] },
      { used: mailed },
    ],
    ["a PIN pad that may submit at its last digit", 0, {}, { used: pinPad }],
    ["a fill that presses a keypad its recipe does not name", 2, {}, { press: { stepIndex: 2 } }],
  ])("tells of %s", (_name, stepIndex, metadata, options) => {
    expect(told(stepIndex, metadata, options)).toEqual([[7, origin]]);
  });

  it("tells of a step that only goes on once the password is in", () => {
    const advance = parseLoginRecipe({
      ...recipe,
      passkey: undefined,
      handlers: undefined,
      steps: [
        { kind: "fill", path: "/signin", fields: [{ slot: "password", target: target("pw") }] },
        { kind: "click", path: "/signin", target: target("next"), purpose: "advance" },
        { kind: "click", path: "/trust", target: target("trust"), purpose: "submit" },
      ],
      slots: ["password"],
    });
    expect(told(1, {}, { used: advance })).toEqual([[7, origin]]);
  });

  it.each<[string, number, Record<string, unknown>, Parameters<typeof told>[2]]>([
    ["a fill that only prepares", 0, {}, {}],
    ["the password's fill", 2, {}, {}],
    ["the identifier's Next", 1, {}, {}],
    ["the passkey button, whose answer is recorded itself", 0, { route: "passkey" }, {}],
    ["a passkey handler's button", 4, { handlers: [PASSKEY] }, {}],
    ["the address a `sent` route submits", 1, { route: "sent" }, { used: mailed }],
    ["a login that only fills", 0, { fillOnly: true }, { used: pinPad }],
    ["a sign-in page that is only filled", 0, { signInFill: true }, { used: pinPad }],
  ])("does not tell of %s", (_name, stepIndex, metadata, options) => {
    expect(told(stepIndex, metadata, options)).toEqual([]);
  });

  it("tells of the top page's origin too for a frame's login", () => {
    expect(told(3, { pageOrigin: "https://portal.example" })).toEqual([
      [7, origin],
      [7, "https://portal.example"],
    ]);
  });

  it("never lets a failing listener stop the step", () => {
    expect(() => told(3, {}, { throws: true })).not.toThrow();
  });
});

/** The passkey button, then the code's fill and submit. */
function passkeyThenCode() {
  return { route: "passkey", handlers: [{ index: 0, start: 1 }] };
}
