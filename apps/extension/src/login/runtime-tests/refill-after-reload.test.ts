import { beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe } from "@pateat/contracts";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, target, savedBinding, sender, harness } = createRuntimeTestHarness(fake);

// platform.claude.com, 2026-12-25 09:22 UTC (#2400): the page was reloaded while Pateat typed
// the address, and the new page's empty form was left alone for 10 minutes.
describe("a page reloaded while its first step is filled (ADR 0022)", () => {
  const recipe = (slots: ("username" | "password")[], purpose = "submit") =>
    parseLoginRecipe({
      version: 1,
      id: savedBinding.recipeId,
      revision: 1,
      origin,
      pageKind: "sign-in",
      slots,
      steps: [
        {
          kind: "fill",
          path: "/signin",
          fields: slots.map((slot) => ({ slot, target: target(slot) })),
          effect: "prepare",
        },
        { kind: "click", path: "/signin", target: target("next"), purpose },
      ],
      maxSubmissions: 1,
      completion: [{ target: target("logout") }],
    });
  type Sent = {
    operation: { attemptId: string; operationId: string; step: { kind: string } };
  };
  const kinds = () =>
    fake.state.messages
      .filter((entry) => entry.type === "login.execute")
      .map((entry) => (entry as unknown as Sent).operation.step.kind);
  const attempts = () =>
    fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[] | undefined;
  /** The page goes away during each of the first `times` fills. */
  const reloads = (times: number) => {
    let left = times;
    fake.state.onExecute = async (message) => {
      const { step } = (message as unknown as Sent).operation;
      if (step.kind === "click") {
        fake.state.observedPath = "/home";
        fake.state.present = new Set(["logout"]);
      } else if (left > 0) {
        left -= 1;
        throw new Error(
          "A listener indicated an asynchronous response by returning true, but the message channel closed before a response was received",
        );
      }
    };
  };
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.badges = {};
    fake.state.messages = [];
    fake.state.siteAccount = { ok: false };
    fake.state.granted = true;
    fake.state.tabUrls = {};
    fake.state.incognito = new Set();
    fake.state.signs = undefined;
    fake.state.extracted = {};
    fake.state.observedPath = "/signin";
    fake.state.present = new Set(["username", "password", "next"]);
    fake.state.hiddenInputs = new Set();
    fake.state.awaited = { ok: true };
    fake.state.executeReply = undefined;
    fake.state.gone = new Set();
    fake.state.loaded = true;
  });
  async function start(slots: ("username" | "password")[], bindings: (typeof savedBinding)[] = []) {
    const h = harness({ bindings }, { username: true });
    h.recipes.recipe.mockResolvedValue(recipe(slots));
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(attempts()).toMatchObject([{ state: "reconciling" }]));
    return h;
  }

  it("types the account's name again in the new page and goes on", async () => {
    reloads(1);
    const h = await start(["username"]);
    expect(kinds()).toEqual(["fill"]);
    expect(await h.hello({ documentId: "reloaded" })).toEqual({ ok: true });
    await vi.waitFor(() => expect(attempts()).toMatchObject([{ state: "authenticated" }]), {
      timeout: 6_000,
    });
    expect(kinds()).toEqual(["fill", "fill", "click"]);
  });

  it("does so once, as the page may submit by itself", async () => {
    reloads(2);
    const h = await start(["username"]);
    await h.hello({ documentId: "reloaded" });
    await vi.waitFor(() => expect(kinds()).toEqual(["fill", "fill"]), { timeout: 6_000 });
    await vi.waitFor(() => expect(attempts()).toMatchObject([{ state: "reconciling" }]));
    await h.hello({ documentId: "reloaded-again" });
    await vi.waitFor(
      () => expect(attempts()).toMatchObject([{ outcome: "unknown-submit", settled: true }]),
      { timeout: 6_000 },
    );
    expect(kinds()).toEqual(["fill", "fill"]);
  });

  it("types nothing again in the same document", async () => {
    reloads(1);
    const h = await start(["username"]);
    await h.hello();
    await new Promise((resolve) => setTimeout(resolve, 1_000));
    expect(kinds()).toEqual(["fill"]);
    expect(attempts()).toMatchObject([{ outcome: "unknown-submit" }]);
  });

  it("types no password again", async () => {
    reloads(1);
    const h = await start(["username", "password"]);
    await h.hello({ documentId: "reloaded" });
    await vi.waitFor(() => expect(attempts()).toMatchObject([{ settled: true }]), {
      timeout: 6_000,
    });
    expect(kinds()).toEqual(["fill"]);
  });

  /** The new page leaves the login watched, with nothing more typed or pressed. */
  async function leavesAlone(h: Awaited<ReturnType<typeof start>>) {
    await h.hello({ documentId: "reloaded" });
    await vi.waitFor(
      () =>
        expect(attempts()).toMatchObject([
          { state: "reconciling", outcome: "unknown-submit", settled: true },
        ]),
      { timeout: 6_000 },
    );
    expect(kinds()).toEqual(["fill"]);
  }

  it("leaves a page alone that only keeps the username, as a password page's hidden one", async () => {
    reloads(1);
    const h = await start(["username"]);
    fake.state.hiddenInputs = new Set(["username"]);
    await leavesAlone(h);
  });

  it("types no other value again that a saved binding gave the username's place", async () => {
    reloads(1);
    const h = await start(
      ["username"],
      [{ ...savedBinding, slots: [{ slot: "username", field: "password" }] }],
    );
    await leavesAlone(h);
  });

  it("types nothing again once a software keyboard's key was pressed", async () => {
    reloads(1);
    const cut = fake.state.onExecute!;
    let h: ReturnType<typeof harness> | undefined;
    fake.state.onExecute = async (message, ...rest) => {
      const { attemptId, operationId } = (message as unknown as Sent).operation;
      expect(
        await h!.login.handle(
          {
            version: 1,
            type: "login.keypad.press",
            token: "synthetic-token",
            attemptId,
            operationId,
          },
          sender(),
        ),
      ).toEqual({ ok: true });
      return cut(message, ...rest);
    };
    h = harness({ bindings: [] }, { username: true });
    h.recipes.recipe.mockResolvedValue(recipe(["username"], "advance"));
    await h.hello();
    await vi.waitFor(() => expect(attempts()).toMatchObject([{ state: "reconciling" }]));
    await h.hello({ documentId: "reloaded" });
    await vi.waitFor(() => expect(attempts()).toMatchObject([{ settled: true }]), {
      timeout: 6_000,
    });
    expect(kinds()).toEqual(["fill"]);
  });
});
