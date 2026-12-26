import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LoginAttemptMetadata, type LoginStep } from "@pateat/contracts";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { clicksAfterCode } = await import("../runtime/steps");
const { harness, recipe, savedBinding, target } = createRuntimeTestHarness(fake);

const { completion: _unlearned, ...unlearned } = recipe;
/** A start page that asks for the password and the authenticator app's code in one form. */
const both = parseLoginRecipe({
  ...unlearned,
  completion: [{ target: target("logout") }],
  slots: ["password", "totp"],
  steps: [
    {
      kind: "fill",
      path: "/signin",
      fields: [
        { slot: "password", target: target("password") },
        { slot: "totp", target: target("start-code") },
      ],
    },
    recipe.steps[1]!,
  ],
});
const bindings = [
  {
    ...savedBinding,
    recipeId: both.id,
    slots: [
      { slot: "password", field: "password" as const },
      { slot: "totp", field: "totp" as const },
    ],
  },
];

describe("a one-time code typed in one form with the password (ADR 0027)", () => {
  afterEach(() => {
    vi.restoreAllMocks();
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.messages = [];
    fake.state.observedPath = "/signin";
    fake.state.present = new Set(["password", "start-code", "login"]);
    fake.state.awaited = { ok: true };
    fake.state.onExecute = undefined;
  });
  const attempts = () =>
    fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[] | undefined;
  const kinds = () =>
    fake.state.messages.flatMap((message) =>
      message.type === "login.execute"
        ? [(message as unknown as { operation: { step: LoginStep } }).operation.step.kind]
        : [],
    );
  function start() {
    const h = harness(
      { bindings },
      { passkeys: async () => ({ passkey: false, discoverable: false }) },
    );
    const original = h.store.handle.getMockImplementation()!;
    h.store.handle.mockImplementation(async () => {
      const response = await original();
      if (response.ok)
        response.catalog.connections[0]!.items[0]!.fields.push({
          id: "login.totp-code",
          label: "Verification code",
          name: null,
          kind: "otp",
        });
      return response;
    });
    h.fields.mockResolvedValue("012345");
    h.recipes.recipe.mockResolvedValue(both);
    return h;
  }

  it("signs in", async () => {
    fake.state.onExecute = async (message) => {
      if ((message as unknown as { operation: { step: LoginStep } }).operation.step.kind === "fill")
        return;
      fake.state.observedPath = "/home";
      fake.state.present = new Set(["logout"]);
    };
    expect(await start().hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(attempts()).toMatchObject([{ state: "authenticated" }]), {
      timeout: 6_000,
    });
    expect(kinds()).toEqual(["fill", "click"]);
  });

  it("takes no click on another page for the one that sends the code", async () => {
    expect(await start().hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(attempts()).toHaveLength(1));
    const metadata = attempts()![0] as unknown as LoginAttemptMetadata;
    const [fill, click] = both.steps;
    const elsewhere = { ...click!, path: "/later" } as LoginStep;
    expect(clicksAfterCode(both, metadata, 1)).toBe(true);
    expect(clicksAfterCode({ ...both, steps: [fill!, elsewhere] }, metadata, 1)).toBe(false);
  });

  it("ends the login without a new try when the button never came", async () => {
    fake.state.onExecute = async () => {
      fake.state.present = new Set(["password", "start-code"]);
      fake.state.awaited = { ok: false, reason: "timeout" };
    };
    expect(await start().hello()).toEqual({ ok: true });
    await vi.waitFor(
      () =>
        expect(attempts()).toMatchObject([
          { state: "blocked", outcome: "retry-limit", stepIndex: 1, retries: 0 },
        ]),
      { timeout: 6_000 },
    );
    expect(kinds()).toEqual(["fill"]);
  });

  it("sends no click once the last check before it took over 15 seconds", async () => {
    const now = Date.now.bind(Date);
    let offset = 0;
    vi.spyOn(Date, "now").mockImplementation(() => now() + offset);
    const h = start();
    const answer = h.store.handle.getMockImplementation()!;
    let checks = 0;
    h.store.handle.mockImplementation(async () => {
      // The second check after the click's intent is the last one before it is sent.
      if (attempts()?.[0]?.["state"] === "submit-intent" && attempts()![0]!["stepIndex"] === 1) {
        checks += 1;
        if (checks === 2) offset = 16_000;
      }
      return answer();
    });
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(checks).toBeGreaterThanOrEqual(2), { timeout: 6_000 });
    await vi.waitFor(() => expect(attempts()).toMatchObject([{ state: "reconciling" }]));
    expect(kinds()).toEqual(["fill"]);
  });
});
