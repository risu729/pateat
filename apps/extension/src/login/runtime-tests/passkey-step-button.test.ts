import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handlerStartSteps, parseLoginRecipe, type LoginStep } from "@pateat/contracts";
import { handlerReadiness } from "../wire";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { recipe, target, savedBinding, harness, sender } = createRuntimeTestHarness(fake);

/**
 * JAL's login path (2026-12-26): its page for the member number and its passkey page show the
 * same button (ADR 0049 amendment of 2026-12-26).
 */
describe("a passkey handler whose button a step clicks on the same path", () => {
  const button = { by: "text" as const, value: "ログイン" };
  const { completion, ...unlearned } = recipe;
  const learned = parseLoginRecipe({
    ...unlearned,
    completion,
    slots: ["username"],
    steps: [
      {
        kind: "fill",
        path: "/signin",
        fields: [{ slot: "username", target: target("number") }],
      },
      { kind: "click", path: "/signin", target: button, purpose: "advance" },
    ],
    handlers: [{ kind: "passkey", path: "/signin", target: button }],
  });
  afterEach(() => {
    vi.useRealTimers();
    for (const listener of fake.state.removed.splice(0)) listener(1);
    fake.state.awaitReply = undefined;
    fake.state.onExecute = undefined;
    fake.state.passkeyHeaded = new Set();
    fake.state.disabled = new Set();
    fake.state.unusable = new Set();
  });
  beforeEach(() => {
    vi.useFakeTimers();
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.pageUrl = "https://login.example/signin";
    fake.state.observedPath = "/signin";
    fake.state.extracted = {};
    fake.state.signs = undefined;
  });
  const status = () =>
    fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[] | undefined;
  const executes = () =>
    fake.state.messages.filter((entry) => entry.type === "login.execute") as unknown as {
      operation: { step: LoginStep };
      passkeyPage?: true;
    }[];
  /** The steps sent to the page, each with whether it is pressed only on the passkey's page. */
  const executed = () =>
    executes().map(({ operation: { step }, passkeyPage }) =>
      [step.kind, ...(passkeyPage ? ["passkey-page"] : [])].join(":"),
    );
  const numberPage = () => {
    fake.state.present = new Set(["number", button.value]);
    fake.state.unusable = new Set();
    fake.state.passkeyHeaded = new Set();
  };
  /** The number in a read-only field below the heading that names the passkey. */
  const passkeyPage = () => {
    fake.state.present = new Set(["number", button.value]);
    fake.state.unusable = new Set(["number"]);
    fake.state.passkeyHeaded = new Set([button.value]);
  };
  const signedIn = () => {
    fake.state.observedPath = "/home";
    fake.state.present = new Set(["authenticated"]);
  };
  function start(onPress: (press: number) => void, known = learned) {
    let presses = 0;
    fake.state.onExecute = async (message) => {
      if ((message["operation"] as { step: LoginStep }).step.kind === "click")
        onPress((presses += 1));
    };
    fake.state.awaitReply = (readiness) => {
      const { targets, stepButton } = readiness as unknown as {
        targets: { value: string }[];
        stepButton?: true;
      };
      return {
        ok: targets.every(
          ({ value }) =>
            fake.state.present!.has(value) &&
            !fake.state.unusable.has(value) &&
            (!stepButton || fake.state.passkeyHeaded.has(value)),
        ),
      };
    };
    const h = harness(
      {
        bindings: [
          {
            ...savedBinding,
            recipeId: known.id,
            slots: [{ slot: "username", field: "username" as const }],
          },
        ],
      },
      { username: true, passkeys: vi.fn(async () => ({ passkey: true, discoverable: true })) },
    );
    const catalog = h.store.handle.getMockImplementation()!;
    h.store.handle.mockImplementation(async () => {
      const response = await catalog();
      if (response.ok)
        response.catalog.connections[0]!.items[0]!.fields.push({
          id: "login.totp-code",
          label: "Verification code",
          name: null,
          kind: "otp",
        } as never);
      return response;
    });
    h.fields.mockImplementation(async ({ fieldId }) =>
      fieldId === "login.totp-code" ? "012345" : "synthetic-number",
    );
    h.recipes.recipe.mockResolvedValue(known);
    h.recipes.starts.mockResolvedValue([
      {
        path: "/signin",
        steps: [known.steps[0]!],
        handlers: handlerStartSteps(known).map(handlerReadiness),
      },
    ]);
    Object.assign(h.recipes, { handlers: vi.fn(async () => [known]) });
    const handlerHello = () =>
      h.login.handle(
        {
          version: 1,
          type: "login.document.ready",
          token: "synthetic-token",
          start: { path: "/signin", handler: "passkey" },
        },
        sender({}),
      );
    return { h, handlerHello };
  }

  it("starts a login on the passkey page, pressing only while it is that page", async () => {
    passkeyPage();
    const { handlerHello } = start(signedIn);
    expect(await handlerHello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]));
    expect(executed()).toEqual(["click:passkey-page"]);
    expect(status()![0]).toMatchObject({ handlers: [{ index: 0, start: 2 }], startStep: 2 });
  });

  it("starts nothing at the handler on the page for the number", async () => {
    numberPage();
    const { handlerHello } = start(signedIn);
    await handlerHello();
    expect(executed()).toEqual([]);
    expect(status() ?? []).toEqual([]);
  });

  it("types and sends the number, then presses the passkey page's button once", async () => {
    numberPage();
    // Both pages show in one document, on one path.
    const { h } = start((press) => (press === 1 ? passkeyPage() : signedIn()));
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
      timeout: 10_000,
    });
    expect(executed()).toEqual(["fill", "click", "click:passkey-page"]);
    expect(status()![0]).toMatchObject({ handlers: [{ index: 0, start: 2 }] });
  });

  it("presses nothing more on the number's page while the site takes the number", async () => {
    numberPage();
    // The page locks its field and keeps its button while it sends the number.
    const { h } = start(() => void (fake.state.unusable = new Set(["number"])));
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(executed()).toEqual(["fill", "click"]));
    await vi.advanceTimersByTimeAsync(5_000);
    expect(executed()).toEqual(["fill", "click"]);
    expect(status()![0]).toMatchObject({ handlers: [] });
    passkeyPage();
    fake.state.onExecute = async () => signedIn();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(executed()).toEqual(["fill", "click", "click:passkey-page"]);
  });

  it("types the code of the page that follows the passkey, with a button of its own", async () => {
    const send = target("send");
    const coded = parseLoginRecipe({
      ...learned,
      handlers: [
        ...learned.handlers!,
        { kind: "totp", path: "/signin", field: target("code"), target: send },
      ],
    });
    passkeyPage();
    const { handlerHello } = start((press) => {
      if (press > 1) return signedIn();
      fake.state.present = new Set(["code", send.value]);
      fake.state.unusable = new Set();
      fake.state.passkeyHeaded = new Set();
    }, coded);
    expect(await handlerHello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
      timeout: 10_000,
    });
    expect(executed()).toEqual(["click:passkey-page", "fill", "click"]);
  });

  it("leaves the number's page to the person when it shows again after the passkey", async () => {
    numberPage();
    const { h } = start((press) => (press === 1 ? passkeyPage() : numberPage()));
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(executed()).toHaveLength(3), { timeout: 10_000 });
    await vi.advanceTimersByTimeAsync(180_000);
    expect(executed()).toEqual(["fill", "click", "click:passkey-page"]);
    expect(status()![0]).toMatchObject({ state: "watching", outcome: "challenge" });
  });
});
