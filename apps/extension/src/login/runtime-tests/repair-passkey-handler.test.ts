import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe } from "@pateat/contracts";
import { createRecipeRepairs } from "../repair";
import type { LoginReport } from "../runtime/report";
import type { LoginGeneration } from "../runtime/deps";

const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, connectionId, itemId, sender, target, startsOf, uriMatch, harness } =
  createRuntimeTestHarness(fake);

/**
 * A generated recipe's stale start page that shows only a passkey button, sent so the
 * service adds the button as a `passkey` handler (ADR 0049 amendment of 2026-12-20).
 */
describe("a start page's passkey button learned as a handler (ADR 0049 amendment of 2026-12-20)", () => {
  afterEach(() => {
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.pageUrl = "https://login.example/signin";
    fake.state.observed = ["unique", "missing"];
    fake.state.observedPath = "/signin";
    fake.state.extracted = {};
    fake.state.loaded = true;
  });

  const generated = parseLoginRecipe({
    version: 1,
    id: "gen-synthetic",
    revision: 1,
    origin,
    pageKind: "sign-in",
    slots: ["username", "password"],
    steps: [
      {
        kind: "fill",
        path: "/signin",
        fields: [
          { slot: "username", target: target("user") },
          { slot: "password", target: target("password") },
        ],
      },
      { kind: "click", path: "/signin", target: target("login"), purpose: "submit" },
    ],
    maxSubmissions: 1,
  });
  const page = (path: string, candidates: unknown[], more: Record<string, unknown> = {}) => ({
    ok: true,
    observation: { version: 1, origin, path, language: "en", complete: true, candidates, ...more },
  });
  // Rakuten's /session/upgrade, 2026-12-20: the remembered account's address, a heading
  // that names the passkey and a button that reads only "Continue".
  const continueButton = {
    id: "c1",
    role: "button",
    target: { by: "text", value: "Continue" },
    label: "Continue",
  };
  const passkeyPage = page("/signin", [continueButton], {
    headings: ['Continue with "Passkey"'],
  });
  const listPage = page("/signin", [continueButton], { accounts: ["[email]"] });

  function setup(live: Partial<Parameters<typeof harness>[1]> = {}) {
    const generate = vi.fn<LoginGeneration["generate"]>(async (_request, sent) => {
      sent?.();
      return { outcome: "abstained", reason: "ambiguous" } as const;
    });
    const service = {
      available: vi.fn<LoginGeneration["available"]>(async () => true),
      generate,
      generateEntry: vi.fn<LoginGeneration["generateEntry"]>(async () => ({
        outcome: "abstained" as const,
        reason: "ambiguous" as const,
      })),
      judge: vi.fn<LoginGeneration["judge"]>(async () => ({ verdict: "unclear" }) as const),
      slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
    };
    const report = vi.fn<(report: LoginReport) => void>();
    const h = harness(
      { siteDefaults: [], bindings: [] },
      {
        allowedOrigins: [],
        uris: async () => ({ ok: true as const, data: uriMatch() }),
        username: true,
        custom: [],
        generation: service,
        repairs: createRecipeRepairs({
          read: async () => fake.state.storage["repairs"],
          write: async (value) => {
            fake.state.storage["repairs"] = value;
          },
        }),
        report,
        ...live,
      },
    );
    h.recipes.recipe.mockResolvedValue(generated);
    h.recipes.starts.mockResolvedValue(startsOf([generated.steps[0]!]));
    const listHello = (documentId: string) =>
      h.login.handle(
        {
          version: 1,
          type: "login.document.ready",
          token: "synthetic-token",
          shown: {
            path: "/signin",
            miss: { missing: [target("user"), target("password")], status: 200 },
            accounts: true,
          },
        },
        sender({ documentId }),
      );
    const repairLog = () =>
      report.mock.calls.map(([entry]) => entry).filter((entry) => entry.type === "repair");
    return { generate, listHello, repairLog };
  }
  const passkeyItems = () => vi.fn(async () => [{ connectionId, itemId }]);

  it("sends a page whose heading names a passkey for its step button, before its list", async () => {
    const { generate, listHello, repairLog } = setup({ passkeyItems: passkeyItems() });
    fake.state.extracted = { "passkey-heading": passkeyPage, accounts: listPage };
    await listHello("passkey");
    await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(1));
    expect(generate).toHaveBeenCalledWith(
      expect.objectContaining({
        observation: passkeyPage.observation,
        slots: [],
        passkeyOnly: true,
        repair: { recipeId: generated.id, revision: 1 },
      }),
      expect.any(Function),
    );
    expect(repairLog()[0]).toMatchObject({ outcome: "due" });
    expect(
      fake.state.messages
        .filter((entry) => entry.type === "login.extract")
        .map((entry) => (entry as { page?: string }).page),
    ).not.toContain("accounts");
  });

  it("sends the list as before when no matching item holds a passkey", async () => {
    const { generate, listHello } = setup();
    fake.state.extracted = { "passkey-heading": passkeyPage, accounts: listPage };
    await listHello("no-passkey");
    await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(1));
    expect(generate.mock.calls[0]![0]).not.toHaveProperty("passkeyOnly");
  });

  it("leaves a button that names a passkey beside a list to the list (ADR 0079)", async () => {
    const { generate, listHello } = setup({ passkeyItems: passkeyItems() });
    fake.state.extracted = {
      "passkey-heading": page("/signin", [
        {
          id: "c1",
          role: "button",
          target: { by: "id", value: "passkey" },
          label: "Sign in with a passkey",
        },
      ]),
      accounts: listPage,
    };
    await listHello("beside");
    await vi.waitFor(() => expect(generate).toHaveBeenCalledTimes(1));
    expect(generate.mock.calls[0]![0]).not.toHaveProperty("passkeyOnly");
  });
});
