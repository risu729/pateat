import { describe, expect, it, vi } from "vitest";
import { createPasskeyRuntime, type PasskeySource } from "./runtime";
import type { PasskeyRuntimeOptions, ReverificationDecision } from "./runtime-shared";
import type { PasskeyCandidate } from "./select";

// A passkey asked again after the login of its tab (ADR 0035 amendment of 2026-12-30), and a
// managed browser's request that Pateat does not answer (ADR 0093).
const extensionId = "synthetic-extension";
const origin = "https://my.example.com";
const item = { connectionId: "personal", itemId: "login-item" };
const sender = {
  id: extensionId,
  tab: { id: 7 },
  frameId: 0,
  documentId: "details",
  documentLifecycle: "active",
  origin,
  url: `${origin}/details`,
};
const page = {
  path: "/details",
  signs: { amount: "none", titles: [], words: [], offers: [], controls: false },
};
const get = (ids: string[] = ["AAAA"], overrides: Record<string, unknown> = {}) => ({
  version: 1,
  type: "passkey.get",
  operationId: crypto.randomUUID(),
  request: {
    challenge: "AAECAwQFBgcICQoLDA0ODw",
    rpId: "example.com",
    allowCredentials: ids.map((id) => ({ type: "public-key", id })),
  },
  userActivation: true,
  focused: true,
  page,
  ...overrides,
});
const stored = { rpId: "example.com", userHandle: "dXNlcg", discoverable: true, counter: 0 };
type Options = PasskeyRuntimeOptions<PasskeyCandidate>;

function runtime(
  options: Partial<Options> & {
    decision?: ReverificationDecision;
    held?: PasskeyCandidate[];
    complete?: boolean;
    sign?: PasskeySource["sign"];
  } = {},
) {
  const { decision, held, complete = true, sign, ...rest } = options;
  const report = vi.fn();
  const answered = vi.fn();
  const chooser = { choose: vi.fn() };
  const source = {
    candidates: vi.fn<PasskeySource["candidates"]>(async () => ({
      candidates: held ?? [{ ...stored, credentialId: "AAAA" }],
      complete,
    })),
    sign: vi.fn(
      sign ?? (async () => Uint8Array.of(0x30, 0x06, 0x02, 0x01, 0x01, 0x02, 0x01, 0x01)),
    ),
  };
  const decide = vi.fn<NonNullable<Options["decideReverification"]>>(
    async () => decision ?? { item, still: async () => true },
  );
  const passkeys = createPasskeyRuntime(source, {
    extensionId,
    report,
    answered,
    chooser,
    reverification: async () => true,
    decideReverification: decide,
    ...rest,
  });
  return { passkeys, report, answered, chooser, source, decide };
}
const reported = (report: ReturnType<typeof vi.fn>, entry: Record<string, unknown>) =>
  vi.waitFor(() => expect(report).toHaveBeenCalledWith(expect.objectContaining(entry)));

describe("a passkey asked again after the login (ADR 0035, 2026-12-30)", () => {
  it("is answered with the passkey of the login's item, looked up in that item alone", async () => {
    const { passkeys, report, answered, chooser, source, decide } = runtime();
    expect(await passkeys.handle(get(), sender)).toMatchObject({
      kind: "assertion",
      assertion: expect.objectContaining({ credentialId: "AAAA" }),
    });
    expect(decide).toHaveBeenCalledWith(
      expect.objectContaining({
        tabId: 7,
        origin,
        documentId: "details",
        userActivation: true,
        page,
      }),
    );
    expect(source.candidates.mock.calls.map((call) => call[3])).toEqual([item]);
    expect(chooser.choose).not.toHaveBeenCalled();
    // The person pressed, so the relogin guard does not count it as Pateat's own sign-in.
    expect(answered.mock.calls[0]?.[4]).not.toHaveProperty("silent");
    await reported(report, { outcome: "assertion", reverification: true });
  });
  it("is told apart from a login's own answer", async () => {
    const { passkeys, report, decide } = runtime({
      reverification: async () => false,
      loginAccount: () => item,
    });
    expect(await passkeys.handle(get(), sender)).toMatchObject({ kind: "assertion" });
    expect(decide).not.toHaveBeenCalled();
    await reported(report, { outcome: "assertion" });
    expect(report.mock.calls[0]?.[0]).not.toHaveProperty("reverification");
  });
  it.each(["confirm-fill", "confirm-account", "confirm-money", "confirm-money-before"])(
    "is handed on as %s, reading no vault",
    async (reason) => {
      const { passkeys, report, source } = runtime({ decision: { reason } });
      expect(await passkeys.handle(get(), sender)).toEqual({ kind: "delegate", reason });
      expect(source.candidates).not.toHaveBeenCalled();
      await reported(report, { outcome: "delegate", reason, reverification: true });
    },
  );
  it("is handed on when it names other credentials, or several of the item", async () => {
    const other = runtime();
    expect(await other.passkeys.handle(get(["BBBB"]), sender)).toEqual({
      kind: "delegate",
      reason: "no-credential",
    });
    // A saved default does not decide either.
    const several = runtime({
      held: [
        { ...stored, credentialId: "AAAA", preferred: true },
        { ...stored, credentialId: "BBBB" },
      ],
    });
    expect(await several.passkeys.handle(get(["AAAA", "BBBB"]), sender)).toEqual({
      kind: "delegate",
      reason: "ambiguous-credential",
    });
    const unread = runtime({ complete: false });
    expect(await unread.passkeys.handle(get(), sender)).toEqual({
      kind: "delegate",
      reason: "vault-incomplete",
    });
    const reprompt = runtime({ held: [{ ...stored, credentialId: "AAAA", reprompt: true }] });
    expect(await reprompt.passkeys.handle(get(), sender)).toEqual({
      kind: "delegate",
      reason: "master-password-reprompt",
    });
    for (const { source, chooser } of [other, several, unread, reprompt]) {
      expect(source.sign).not.toHaveBeenCalled();
      expect(chooser.choose).not.toHaveBeenCalled();
    }
  });
  it("does not leave once the page or the login changed while it signed", async () => {
    const still = vi.fn(async () => false);
    const { passkeys, answered, source } = runtime({ decision: { item, still } });
    expect(await passkeys.handle(get(), sender)).toEqual({
      kind: "delegate",
      reason: "page-moved",
    });
    expect(source.sign).toHaveBeenCalledTimes(1);
    expect(still).toHaveBeenCalledTimes(1);
    expect(answered).not.toHaveBeenCalled();
  });
  it("follows the setting of pages after the login, before the lookup and around the signature", async () => {
    const off = runtime({ pagePermission: async () => "confirm-off" });
    expect(await off.passkeys.handle(get(), sender)).toEqual({
      kind: "delegate",
      reason: "confirm-off",
    });
    expect(off.decide).not.toHaveBeenCalled();
    const asked = vi.fn<NonNullable<Options["pagePermission"]>>(async () => undefined);
    const on = runtime({ pagePermission: asked });
    expect(await on.passkeys.handle(get(), sender)).toMatchObject({ kind: "assertion" });
    expect(asked).toHaveBeenCalledTimes(3);
    for (const [input] of asked.mock.calls) expect(input).toMatchObject({ reverification: true });
  });
  it("answers no request of a hostname left to the browser", async () => {
    const { passkeys, source } = runtime({ browserSite: async () => true });
    expect(await passkeys.handle(get(), sender)).toEqual({
      kind: "delegate",
      reason: "browser-site",
    });
    expect(source.sign).not.toHaveBeenCalled();
  });
});

describe("a request a managed browser does not answer (ADR 0093, 2026-12-30)", () => {
  it("is refused at once, with why in the log", async () => {
    const { passkeys, report } = runtime({
      refuseUnanswered: true,
      decision: { reason: "confirm-money" },
    });
    expect(await passkeys.handle(get(), sender)).toEqual({ kind: "not-allowed" });
    await reported(report, { outcome: "not-allowed", reason: "confirm-money" });
    const signIn = runtime({ refuseUnanswered: true, reverification: async () => false, held: [] });
    expect(await signIn.passkeys.handle(get(), sender)).toEqual({ kind: "not-allowed" });
    await reported(signIn.report, { outcome: "not-allowed", reason: "no-credential" });
  });
  it("is answered as ever when Pateat can", async () => {
    const { passkeys } = runtime({ refuseUnanswered: true });
    expect(await passkeys.handle(get(), sender)).toMatchObject({ kind: "assertion" });
  });
  it("is refused too once changed settings end it, but not when the page does", async () => {
    const waiting = () => runtime({ refuseUnanswered: true, sign: () => new Promise(() => {}) });
    const changed = waiting();
    const first = changed.passkeys.handle(get(), sender);
    await vi.waitFor(() => expect(changed.source.sign).toHaveBeenCalled());
    changed.passkeys.settingsChanged();
    expect(await first).toEqual({ kind: "not-allowed" });
    const left = waiting();
    const message = get();
    const second = left.passkeys.handle(message, sender);
    await vi.waitFor(() => expect(left.source.sign).toHaveBeenCalled());
    const { operationId } = message;
    await left.passkeys.handle({ version: 1, type: "passkey.cancel", operationId }, sender);
    expect(await second).toEqual({ kind: "cancelled" });
  });
  it("still leaves a conditional request to the browser, which shows nothing for it", async () => {
    const { passkeys } = runtime({
      refuseUnanswered: true,
      conditional: async () => ({ kind: "delegate", reason: "no-login" }),
    });
    const message = get([]);
    const conditional = { ...message, request: { ...message.request, mediation: "conditional" } };
    expect(await passkeys.handle(conditional, sender)).toEqual({
      kind: "delegate",
      reason: "no-login",
    });
  });
});
