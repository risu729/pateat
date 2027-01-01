import { describe, expect, it, vi } from "vitest";
import {
  attemptPlan,
  parseLoginRecipe,
  type LoginOperation,
  type LoginRecipe,
} from "@pateat/contracts";
import {
  noteChoicesSent,
  noteCredentialSent,
  notePersonSubmitted,
  noteSigningIn,
} from "./credential-sent";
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

type NoteOptions = { used?: LoginRecipe; throws?: boolean; press?: { stepIndex: number } };

/** Notes the plan's step at `stepIndex` with the runtime's `options`. */
function note(
  options: Partial<Runtime["options"]>,
  stepIndex: number,
  metadata: Record<string, unknown> = {},
  { used = recipe, press }: NoteOptions = {},
) {
  const run = {
    recipe: used,
    metadata: { id: "attempt", route: "password", handlers: [], account: { origin }, ...metadata },
    live: { document: { tabId: 7, origin } },
  } as unknown as Execution;
  const step = attemptPlan(used, run.metadata)?.[stepIndex]?.step;
  if (!step) throw new Error(`No step ${stepIndex}`);
  const rt = { options } as unknown as Runtime;
  noteCredentialSent(rt, run, { stepIndex, step } as LoginOperation, press);
}

/** What `credentialSent` was told for the plan's step at `stepIndex`. */
function told(
  stepIndex: number,
  metadata: Record<string, unknown> = {},
  options: NoteOptions = {},
) {
  const credentialSent = vi.fn<(tabId: number, origin: string) => void>(() => {
    if (options.throws) throw new Error("storage unavailable");
  });
  note({ credentialSent }, stepIndex, metadata, options);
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

describe("a login that may be signing in (ADR 0095)", () => {
  type SigningIn = NonNullable<Runtime["options"]["signingIn"]>;

  it("tells of the login's origin and then its page's, once, before the step", () => {
    const calls: unknown[] = [];
    note(
      {
        signingIn: (login, origins) => void calls.push(["signing-in", login, [...origins]]),
        credentialSent: (_tabId, sent) => void calls.push(["sent", sent]),
      },
      3,
      { pageOrigin: "https://portal.example" },
    );
    expect(calls).toEqual([
      ["signing-in", "attempt", [origin, "https://portal.example"]],
      ["sent", origin],
      ["sent", "https://portal.example"],
    ]);
  });

  it("tells once of a page that is the login's own", () => {
    const signingIn = vi.fn<SigningIn>();
    note({ signingIn }, 3, { pageOrigin: origin });
    note({ signingIn }, 3);
    expect(signingIn.mock.calls).toEqual([
      ["attempt", [origin]],
      ["attempt", [origin]],
    ]);
  });

  it.each<[string, number, Record<string, unknown>, NoteOptions]>([
    ["a fill that only prepares", 0, {}, {}],
    ["the identifier's Next", 1, {}, {}],
    ["a passkey handler's button", 4, { handlers: [PASSKEY] }, {}],
    ["a login that only fills", 0, { fillOnly: true }, { used: pinPad }],
  ])("does not tell of %s", (_name, stepIndex, metadata, options) => {
    const signingIn = vi.fn<SigningIn>();
    note({ signingIn }, stepIndex, metadata, options);
    expect(signingIn).not.toHaveBeenCalled();
  });

  it("never lets a failing listener stop the step or the other listener", () => {
    const signingIn = vi.fn<SigningIn>(() => {
      throw new Error("synthetic");
    });
    const credentialSent = vi.fn<(tabId: number, origin: string) => void>();
    expect(() => note({ signingIn, credentialSent }, 3)).not.toThrow();
    expect(credentialSent.mock.calls).toEqual([[7, origin]]);
    const rt = { options: { signingIn } } as unknown as Runtime;
    expect(() => noteSigningIn(rt, "attempt", [origin])).not.toThrow();
    expect(signingIn).toHaveBeenCalledTimes(2);
  });

  const page = { tabId: 7, frameId: 0, documentId: "document-1", origin };
  /** What the person's submit on `document` tells of a login with this metadata on `page`. */
  function submitted(metadata: Record<string, unknown>, document: Partial<typeof page> = {}) {
    const signingIn = vi.fn<SigningIn>();
    const run = {
      metadata: { id: "attempt", account: { origin }, ...metadata },
      live: { document: page },
    };
    const rt = {
      options: { signingIn },
      attempts: new Map([[7, run]]),
    } as unknown as Runtime;
    notePersonSubmitted(rt, { ...page, ...document });
    return signingIn.mock.calls;
  }

  it("tells as the person submits what Pateat filled for them", () => {
    expect(submitted({ fillOnly: true })).toEqual([["attempt", [origin]]]);
    expect(submitted({ signInFill: true, pageOrigin: "https://portal.example" })).toEqual([
      ["attempt", [origin, "https://portal.example"]],
    ]);
  });

  it("does not tell of a submit of a login that submits itself, or on another page", () => {
    expect(submitted({})).toEqual([]);
    expect(submitted({ fillOnly: true }, { documentId: "document-2" })).toEqual([]);
    expect(submitted({ fillOnly: true }, { tabId: 8 })).toEqual([]);
  });

  it("tells of the pictures that a mail named, once they are sent", () => {
    const signingIn = vi.fn<SigningIn>();
    const credentialSent = vi.fn<(tabId: number, origin: string) => void>();
    const pageMoney = { loginActed: vi.fn(async () => {}) };
    const pageReach = { loginActed: vi.fn(async () => {}) };
    const rt = {
      options: { signingIn, credentialSent, pageMoney, pageReach },
    } as unknown as Runtime;
    const login = { id: "attempt", account: { origin }, pageOrigin: "https://portal.example" };
    noteChoicesSent(rt, login as never, page, "/choose");
    expect(signingIn.mock.calls).toEqual([["attempt", [origin, "https://portal.example"]]]);
    expect(credentialSent.mock.calls).toEqual([
      [7, origin],
      [7, "https://portal.example"],
    ]);
    expect(pageMoney.loginActed).toHaveBeenCalledExactlyOnceWith(7, "attempt", true);
    expect(pageReach.loginActed).toHaveBeenCalledExactlyOnceWith(7, {
      documentId: "document-1",
      path: "/choose",
    });
  });

  it("does nothing without a listener", () => {
    expect(() => note({}, 3)).not.toThrow();
    expect(() =>
      noteSigningIn({ options: {} } as unknown as Runtime, "attempt", [origin]),
    ).not.toThrow();
  });
});

/** The passkey button, then the code's fill and submit. */
function passkeyThenCode() {
  return { route: "passkey", handlers: [{ index: 0, start: 1 }] };
}
