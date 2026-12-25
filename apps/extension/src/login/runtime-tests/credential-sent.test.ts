import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPasskeyCreateHandler } from "../../passkeys/create";
import { createSignIns } from "../../passkeys/sign-ins";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, sender, harness } = createRuntimeTestHarness(fake);

// Wise (2026-12-25): after a password login its page awaits `navigator.credentials.create` with
// `mediation: "conditional"` and only then moves on, so the login is not known to be signed in
// yet when the registration is checked (ADR 0007 amendment of 2026-12-25).
describe("a passkey registration the page starts before it moves on (ADR 0007)", () => {
  afterEach(() => {
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.badges = {};
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.pageUrl = `${origin}/signin`;
    fake.state.onExecute = undefined;
    fake.state.observed = ["unique", "missing"];
    fake.state.observedPath = "/signin";
    fake.state.present = undefined;
  });
  const attempts = () =>
    fake.state.storage["pateat.login-attempts.v5"] as { state: string }[] | undefined;

  it.each([
    ["conditional", { kind: "decline" }],
    [undefined, { kind: "delegate", reason: "modal" }],
  ])("answers one with mediation %s while the login still runs", async (mediation, expected) => {
    let stored: unknown;
    const signIns = createSignIns(
      { getValue: async () => stored, setValue: async (value) => void (stored = value) },
      () => {},
    );
    const passkeys = createPasskeyCreateHandler(
      {
        candidates: async () => ({
          candidates: [
            {
              connectionId: "local",
              itemId: "item",
              credentialId: "AQID",
              rpId: "login.example",
              userHandle: "dXNlcg",
              discoverable: true,
              counter: 0,
            },
          ],
          complete: true,
        }),
        sign: async () => {
          throw new Error("a create check never signs");
        },
      },
      { extensionId: "synthetic-extension", signIns },
    );
    const answers: unknown[] = [];
    const during: unknown[] = [];
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as { step: { kind: string } };
      const request = {
        version: 1,
        type: "passkey.create",
        operationId: crypto.randomUUID(),
        request: {
          rpId: "login.example",
          excludeCredentials: [{ type: "public-key", id: "AQID" }],
          ...(mediation === undefined ? {} : { mediation }),
        },
      };
      answers.push([step.kind, await passkeys.handle(request, sender())]);
      during.push(attempts()?.[0]?.state);
    };
    const h = harness(
      {},
      {
        credentialSent: (tabId, sentOrigin) =>
          void signIns.add(tabId, { origin: sentOrigin, sent: true }),
      },
    );
    expect(await h.hello(sender())).toEqual({ ok: true });
    await vi.waitFor(() => expect(attempts()).toMatchObject([{ state: "authenticated" }]));
    // Nothing was sent when the password was typed.
    expect(answers).toEqual([
      ["fill", { kind: "delegate", reason: mediation ? "not-signed-in" : "modal" }],
      ["click", expected],
    ]);
    expect(during).not.toContain("authenticated");
  });
});
