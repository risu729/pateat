import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe } from "@pateat/contracts";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, target, recipe, savedBinding, harness } = createRuntimeTestHarness(fake);

describe("a button that goes on to an authenticator app's code (ADR 0081)", () => {
  afterEach(() => {
    vi.useRealTimers();
    for (const listener of fake.state.removed.splice(0))
      for (const tabId of [1, 2]) listener(tabId);
  });
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.badges = {};
    fake.state.reconnects = [];
    fake.state.onReconnect = undefined;
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.pageUrl = "https://login.example/signin";
    fake.state.onExecute = undefined;
    fake.state.tabUrls = {};
    fake.state.incognito = new Set();
    fake.state.observed = ["unique", "missing"];
    fake.state.observedPath = "/signin";
    fake.state.present = new Set(["password", "login"]);
    fake.state.unusable = new Set();
    fake.state.unobservable = new Set();
    fake.state.disabled = new Set();
    fake.state.awaited = { ok: true };
    fake.state.onAwait = undefined;
    fake.state.executeReply = undefined;
    fake.state.switchReply = { ok: true };
    fake.state.chosen = { ok: true, click: "entry" };
    fake.state.gone = new Set();
    fake.state.extracted = {};
    fake.state.signs = undefined;
    fake.state.cardHints = undefined;
    fake.state.question = undefined;
  });
  const { completion: _unlearned, ...unlearned } = recipe;
  const home = [{ target: target("logout") }];
  const observation = (path: string, candidates: unknown[]) => ({
    ok: true,
    observation: { version: 1, origin, path, language: "en", complete: true, candidates },
  });
  const homePage = observation("/home", [
    { id: "c1", role: "button", target: target("logout"), label: "Sign out" },
  ]);
  const status = () =>
    fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[] | undefined;
  const executed = () =>
    fake.state.messages
      .filter((entry) => entry.type === "login.execute")
      .map(
        (entry) =>
          (
            entry as unknown as {
              operation: { step: { kind: string; target?: { value: string } } };
            }
          ).operation.step,
      );
  const clicks = (value: string) =>
    executed().filter((step) => step.kind === "click" && step.target?.value === value).length;
  const onClick = (
    pages: Record<string, { path: string; present: string[]; extracted?: unknown } | "hang">,
  ) => {
    fake.state.onExecute = async (message) => {
      const step = (message["operation"] as { step: { kind: string; target?: { value: string } } })
        .step;
      if (step.kind !== "click" || !step.target) return;
      const next = pages[step.target.value];
      if (next === "hang") return new Promise<void>(() => undefined);
      if (!next) return;
      fake.state.observedPath = next.path;
      fake.state.present = new Set(next.present);
      if (next.extracted) fake.state.extracted = { "signed-in": next.extracted };
    };
  };
  const toHome = { path: "/home", present: ["logout"], extracted: homePage };
  const editFields = (
    h: ReturnType<typeof harness>,
    edit: (fields: Record<string, unknown>[]) => Record<string, unknown>[],
  ) => {
    const original = h.store.handle.getMockImplementation()!;
    h.store.handle.mockImplementation(async () => {
      const response = await original();
      if (response.ok) {
        const item = response.catalog.connections[0]!.items[0]!;
        item.fields = edit(item.fields as never) as never;
      }
      return response;
    });
  };
  // A page after the password that asks how to confirm the sign-in, then the code page on
  // the same path (ADR 0081).
  describe("the authenticator handler", () => {
    const app = { by: "text" as const, value: "Use code from authenticator" };
    const appHandler = { kind: "authenticator" as const, path: "/two-factor", target: app };
    const codeHandler = {
      kind: "totp" as const,
      path: "/two-factor",
      field: target("app-code"),
      target: target("verify"),
    };
    const chosen = parseLoginRecipe({
      ...unlearned,
      completion: home,
      handlers: [appHandler, codeHandler],
    });
    const toChooser = {
      path: "/two-factor",
      present: ["Use code from authenticator", "Text me a code"],
    };
    const toCode = { path: "/two-factor", present: ["app-code", "verify"] };
    const noPasskey = vi.fn(async () => ({ passkey: false, discoverable: false }));
    const withTotp = (h: ReturnType<typeof harness>) =>
      editFields(h, (fields) => [
        ...fields,
        { id: "login.totp-code", label: "Verification code", name: null, kind: "otp" },
      ]);
    const codes = (h: ReturnType<typeof harness>) =>
      h.fields.mockImplementation(async ({ fieldId }) =>
        fieldId === "login.totp-code" ? "012345" : "synthetic-secret",
      );
    const codeFills = () =>
      fake.state.messages.filter(
        (entry) =>
          entry.type === "login.execute" && entry.values?.some((value) => value.slot === "totp"),
      );
    const handlerReports = (report: ReturnType<typeof vi.fn<(report: LoginReport) => void>>) =>
      report.mock.calls.flatMap(([value]) =>
        value.type === "handler" ? [[value.handler, value.kind, value.outcome, value.steps]] : [],
      );
    const choiceClicks = () =>
      fake.state.messages.filter(
        (entry) =>
          entry.type === "login.execute" &&
          (entry as unknown as { authenticatorChoice?: boolean }).authenticatorChoice === true,
      );

    it("presses the button after the password, then types the code on the page it shows", async () => {
      onClick({
        login: toChooser,
        "Use code from authenticator": toCode,
        verify: toHome,
      });
      const report = vi.fn<(report: LoginReport) => void>();
      const h = harness({}, { passkeys: noPasskey, report });
      withTotp(h);
      codes(h);
      h.recipes.recipe.mockResolvedValue(chosen);
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
        timeout: 6_000,
      });
      expect(clicks("Use code from authenticator")).toBe(1);
      expect(clicks("Text me a code")).toBe(0);
      expect(codeFills()).toHaveLength(1);
      expect(clicks("verify")).toBe(1);
      // Its text is checked when it is entered and again in the click's own task.
      expect(fake.state.messages).toContainEqual(
        expect.objectContaining({
          type: "login.observe",
          targets: expect.arrayContaining([app]),
          require: expect.arrayContaining(["authenticator-choice"]),
        }),
      );
      expect(choiceClicks()).toHaveLength(1);
      expect(handlerReports(report)).toEqual([
        [0, "authenticator", "entered", 1],
        [1, "totp", "entered", 2],
      ]);
    }, 10_000);

    it.each([
      ["presses", true],
      ["never presses", false],
    ])(
      "%s it on the passkey route as Pateat's passkey answer went back or not (owner, 2026-11-08)",
      async (_label, answers) => {
        const button = target("passkey");
        const routed = parseLoginRecipe({
          ...chosen,
          passkey: { path: "/signin", target: button },
        });
        fake.state.present = new Set(["password", "login", "passkey"]);
        const report = vi.fn<(report: LoginReport) => void>();
        const h = harness(
          {},
          { passkeys: vi.fn(async () => ({ passkey: true, discoverable: true })), report },
        );
        withTotp(h);
        codes(h);
        h.recipes.recipe.mockResolvedValue(routed);
        onClick({ "Use code from authenticator": toCode, verify: toHome });
        const others = fake.state.onExecute!;
        fake.state.onExecute = async (message, tabId) => {
          const step = (message["operation"] as { step: { target?: { value: string } } }).step;
          if (step.target?.value !== button.value) return others(message, tabId);
          fake.state.observedPath = toChooser.path;
          fake.state.present = new Set(toChooser.present);
          // The site asked for the passkey, and Pateat answered it or not.
          h.login.passkeyRequested(1, origin);
          await new Promise((resolve) => setTimeout(resolve, 2));
          if (answers) h.login.passkeyAnswered(1, origin, "login.example");
        };
        expect(await h.hello()).toEqual({ ok: true });
        if (!answers) {
          // Before the answer the button could skip the passkey: the page settles unproven.
          await vi.waitFor(() => expect(status()![0]).toMatchObject({ settled: true }), {
            timeout: 8_000,
          });
          expect(clicks("Use code from authenticator")).toBe(0);
          return;
        }
        await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
          timeout: 6_000,
        });
        expect(status()![0]).toMatchObject({ route: "passkey" });
        expect(clicks("Use code from authenticator")).toBe(1);
        expect(codeFills()).toHaveLength(1);
        expect(handlerReports(report).map((entry) => entry.slice(0, 3))).toEqual([
          [0, "authenticator", "entered"],
          [1, "totp", "entered"],
        ]);
      },
      12_000,
    );

    it("leaves the choice to the person for an item without a TOTP code", async () => {
      onClick({ login: toChooser, "Use code from authenticator": toCode });
      const report = vi.fn<(report: LoginReport) => void>();
      const h = harness({}, { passkeys: noPasskey, report });
      h.recipes.recipe.mockResolvedValue(chosen);
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(
        () => expect(handlerReports(report)).toEqual([[0, "authenticator", "missing-fact", 1]]),
        { timeout: 6_000 },
      );
      expect(clicks("Use code from authenticator")).toBe(0);
      expect(codeFills()).toEqual([]);
    }, 10_000);

    it("presses the code field's handler when the page already shows it", async () => {
      onClick({
        login: {
          path: "/two-factor",
          present: ["app-code", "verify", "Use code from authenticator"],
        },
        verify: toHome,
      });
      const report = vi.fn<(report: LoginReport) => void>();
      const h = harness({}, { passkeys: noPasskey, report });
      withTotp(h);
      codes(h);
      h.recipes.recipe.mockResolvedValue(chosen);
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
        timeout: 6_000,
      });
      expect(clicks("Use code from authenticator")).toBe(0);
      expect(codeFills()).toHaveLength(1);
      expect(handlerReports(report)).toEqual([[1, "totp", "entered", 2]]);
    }, 10_000);

    it("never presses it again when the choice shows again after the code", async () => {
      // The code is refused and the site shows the choice again (`shown-again`).
      onClick({ login: toChooser, "Use code from authenticator": toCode, verify: toChooser });
      const report = vi.fn<(report: LoginReport) => void>();
      const h = harness({}, { passkeys: noPasskey, report });
      withTotp(h);
      codes(h);
      h.recipes.recipe.mockResolvedValue(chosen);
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(
        () => expect(handlerReports(report).at(-1)).toEqual([0, "authenticator", "shown-again", 1]),
        { timeout: 6_000 },
      );
      expect(clicks("Use code from authenticator")).toBe(1);
      expect(codeFills()).toHaveLength(1);
    }, 10_000);

    it("is never pressed by a login whose route types a code of its own", async () => {
      // The route fills the code on a later page itself, so the login already types one
      // (`code-used`) and leaves the choice to the person.
      const routeCoded = parseLoginRecipe({
        ...unlearned,
        completion: home,
        slots: [...unlearned.slots, "totp"],
        steps: [
          ...unlearned.steps,
          {
            kind: "fill",
            path: "/two-factor/code",
            fields: [{ slot: "totp", target: target("route-code") }],
          },
          {
            kind: "click",
            path: "/two-factor/code",
            target: target("route-verify"),
            purpose: "submit",
          },
        ],
        handlers: [appHandler],
        maxSubmissions: 2,
      });
      onClick({ login: toChooser, "Use code from authenticator": toCode });
      const bindings = [
        {
          ...savedBinding,
          slots: [
            { slot: "password", field: "password" as const },
            { slot: "totp", field: "totp" as const },
          ],
        },
      ];
      const report = vi.fn<(report: LoginReport) => void>();
      const h = harness({ bindings }, { passkeys: noPasskey, report, username: true });
      withTotp(h);
      codes(h);
      h.recipes.recipe.mockResolvedValue(routeCoded);
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(
        () => expect(handlerReports(report)).toEqual([[0, "authenticator", "code-used", 1]]),
        { timeout: 6_000 },
      );
      expect(clicks("Use code from authenticator")).toBe(0);
      expect(codeFills()).toEqual([]);
    }, 10_000);

    it("asks whether a route's own code input that names itself one still shows", async () => {
      // The site refuses the code and shows its page again. The input is no sign-in field, so
      // the page is asked for it as a sign of a code (ADR 0029 amendment of 2026-12-25).
      const routeCoded = parseLoginRecipe({
        ...unlearned,
        completion: home,
        slots: [...unlearned.slots, "totp"],
        steps: [
          ...unlearned.steps,
          {
            kind: "fill",
            path: "/two-factor/code",
            fields: [{ slot: "totp", target: target("route-code") }],
          },
          {
            kind: "click",
            path: "/two-factor/code",
            target: target("route-verify"),
            purpose: "submit",
          },
        ],
        maxSubmissions: 2,
      });
      const codePage = { path: "/two-factor/code", present: ["route-code", "route-verify"] };
      onClick({ login: codePage, "route-verify": codePage });
      fake.state.codeNamed = new Set(["route-code"]);
      const bindings = [
        {
          ...savedBinding,
          slots: [
            { slot: "password", field: "password" as const },
            { slot: "totp", field: "totp" as const },
          ],
        },
      ];
      const h = harness({ bindings }, { passkeys: noPasskey, username: true });
      withTotp(h);
      codes(h);
      h.recipes.recipe.mockResolvedValue(routeCoded);
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(
        () => {
          const asked = fake.state.messages.filter((entry) => entry.type === "login.state");
          expect(asked.at(-1)).toMatchObject({
            swapped: [target("password"), target("route-code")],
          });
        },
        { timeout: 6_000 },
      );
      expect(clicks("route-verify")).toBe(1);
      fake.state.codeNamed = new Set();
    }, 10_000);
  });
});
