import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LoginStep } from "@pateat/contracts";
import type { LoginGeneration } from "../runtime/deps";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, connectionId, itemId, otherItemId, target, recipe, harness } =
  createRuntimeTestHarness(fake);

/**
 * ADR 0034 amendment of 2026-12-26; the pages follow Amazon's: its page after the user name asks
 * for the passkey while it loads and disables the button that would ask for it.
 */
describe("a passkey button whose page asks by itself", () => {
  afterEach(() => {
    vi.useRealTimers();
    for (const listener of fake.state.removed.splice(0)) listener(1);
    fake.state.awaitReply = undefined;
    fake.state.onExecute = undefined;
    fake.state.executeReply = undefined;
    fake.state.disabled = new Set();
  });
  beforeEach(() => {
    vi.useFakeTimers();
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.pageUrl = "https://login.example/signin";
    fake.state.observedPath = "/signin";
    fake.state.present = new Set(["password", "login"]);
    fake.state.unusable = new Set();
    fake.state.unobservable = new Set();
    fake.state.extracted = {};
    fake.state.signs = undefined;
    fake.state.tabUrls = {};
  });
  const key = target("use-passkey");
  const known = parseLoginRecipe({
    ...recipe,
    completion: [{ target: target("logout") }],
    handlers: [{ kind: "passkey", path: "/claim", target: key }],
  });
  const own = { connectionId, itemId };
  const status = () =>
    (fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[] | undefined)?.[0];
  const presses = (button: string = key.value) =>
    fake.state.messages.filter((entry) => {
      const step = (entry as unknown as { operation?: { step: LoginStep } }).operation?.step;
      return entry.type === "login.execute" && step?.kind === "click" && "value" in step.target
        ? step.target.value === button
        : false;
    }).length;
  const waiting = () =>
    fake.state.messages.some(
      (entry) =>
        entry.type === "login.await" && JSON.stringify(entry).includes(JSON.stringify(key.value)),
    );
  const until = async (check: () => boolean) => {
    for (let spent = 0; !check(); spent += 50) {
      if (spent > 60_000) throw new Error("Condition not reached in fake time");
      // eslint-disable-next-line no-await-in-loop
      await vi.advanceTimersByTimeAsync(50);
    }
  };
  const service = () => ({
    available: vi.fn<LoginGeneration["available"]>(async () => true),
    generate: vi.fn<LoginGeneration["generate"]>(),
    generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
    judge: vi.fn<LoginGeneration["judge"]>(async () => ({ verdict: "unclear" })),
    slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
  });
  /** A login that sent the user name, on the page that keeps its passkey button disabled. */
  async function onClaim(
    options: { before?: (h: ReturnType<typeof harness>) => void; recipe?: typeof known } = {},
  ) {
    const generation = service();
    let shown = false;
    // The button shows until the login waits for it, and the wait ends when the test enables it or its time runs out.
    fake.state.awaitReply = async () => {
      if (fake.state.observedPath !== "/claim") return { ok: true };
      if (!shown) fake.state.disabled = new Set([key.value]);
      shown = true;
      const end = Date.now() + 5_000;
      while (Date.now() < end) {
        if (!fake.state.disabled.has(key.value)) return { ok: true };
        // eslint-disable-next-line no-await-in-loop
        await new Promise((resolve) => setTimeout(resolve, 50));
      }
      return { ok: false, reason: "timeout", miss: "not-clickable" };
    };
    const h = harness(
      {},
      { passkeys: vi.fn(async () => ({ passkey: true, discoverable: false })), generation },
    );
    h.recipes.recipe.mockResolvedValue(options.recipe ?? known);
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as { step: LoginStep };
      if (step.kind !== "click" || fake.state.observedPath === "/claim") return;
      fake.state.observedPath = "/claim";
      fake.state.present = new Set([key.value]);
      options.before?.(h);
    };
    expect(await h.hello()).toEqual({ ok: true });
    return { h, generation };
  }
  const answer = (
    h: ReturnType<typeof harness>,
    item: { connectionId: string; itemId: string } = own,
    documentId = "synthetic-document",
  ) => h.login.passkeyAnswered(1, origin, "login.example", item, { incognito: false, documentId });
  const nextPage = async (h: ReturnType<typeof harness>) => {
    fake.state.observedPath = "/mfa";
    fake.state.present = new Set(["code"]);
    fake.state.disabled = new Set();
    fake.state.extracted = {
      "signed-in": {
        ok: true,
        observation: {
          version: 1,
          origin,
          path: "/mfa",
          language: "en",
          complete: true,
          candidates: [{ id: "c1", role: "button", target: target("send"), label: "Sign in" }],
        },
      },
    };
    await h.hello({ documentId: "mfa-document", url: `${origin}/mfa` }, false);
  };

  it("counts the answer as the press, and reads the page that follows", async () => {
    const { h, generation } = await onClaim();
    await until(waiting);
    answer(h);
    await nextPage(h);
    await until(() => generation.judge.mock.calls.length > 0);
    expect(presses()).toBe(0);
    expect(status()).toMatchObject({ operationKind: "click", operationEffect: "submit" });
  });

  it("goes on where the site signs in without a new page", async () => {
    const { h } = await onClaim();
    await until(waiting);
    answer(h);
    await vi.advanceTimersByTimeAsync(300);
    fake.state.observedPath = "/home";
    fake.state.present = new Set(["logout"]);
    await until(() => status()?.["state"] === "authenticated");
    expect(presses()).toBe(0);
  });

  it("never presses the button the page shows again after the answer", async () => {
    const { h } = await onClaim();
    await until(waiting);
    answer(h);
    fake.state.disabled = new Set();
    await vi.advanceTimersByTimeAsync(180_000);
    expect(presses()).toBe(0);
    expect(status()).toMatchObject({ outcome: "challenge" });
  });

  it("presses nothing where the answer came before the login got to the button", async () => {
    await onClaim({ before: (running) => answer(running) });
    fake.state.disabled = new Set();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(presses()).toBe(0);
    fake.state.observedPath = "/home";
    fake.state.present = new Set(["logout"]);
    await until(() => status()?.["state"] === "authenticated");
  });

  it("sends no press that was only recorded when the answer came", async () => {
    const { h } = await onClaim();
    await until(waiting);
    // The vault is read once more before the press, and the answer comes meanwhile.
    const check = h.store.handle.getMockImplementation()!;
    h.store.handle.mockImplementation(async () => {
      if (status()?.["state"] === "submit-intent" && presses() === 0) answer(h);
      return check();
    });
    fake.state.disabled = new Set();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(presses()).toBe(0);
    expect(status()).toMatchObject({ operationKind: "click", operationEffect: "submit" });
    fake.state.observedPath = "/home";
    fake.state.present = new Set(["logout"]);
    await until(() => status()?.["state"] === "authenticated");
    expect(presses()).toBe(0);
  });

  it("knows a recorded press as made where the page leaves at once", async () => {
    const { h, generation } = await onClaim();
    await until(waiting);
    const check = h.store.handle.getMockImplementation()!;
    let left = false;
    h.store.handle.mockImplementation(async () => {
      if (status()?.["state"] === "submit-intent" && !left) {
        left = true;
        h.login.passkeyRequested(1, origin);
        answer(h);
        fake.state.observedPath = "/home";
        fake.state.present = new Set();
        fake.state.signs = {
          password: false,
          code: false,
          captcha: false,
          invalid: false,
          alert: false,
          username: true,
        };
        await h.hello({ documentId: "home-document", url: `${origin}/home` }, false);
      }
      return check();
    });
    fake.state.disabled = new Set();
    await until(() => left);
    await vi.advanceTimersByTimeAsync(30_000);
    expect(presses()).toBe(0);
    expect(status()).toMatchObject({ state: "authenticated" });
    expect(generation.judge).not.toHaveBeenCalled();
  });

  it("sends no press again after a CAPTCHA the page answered its request under", async () => {
    const quiet = { password: false, code: false, invalid: false, alert: false };
    const { h } = await onClaim();
    await until(waiting);
    fake.state.onExecute = async () => {
      fake.state.executeReply = { ok: false, reason: "captcha" };
      fake.state.signs = { ...quiet, captcha: true, captchaUnsolved: true };
      fake.state.observed = ["unique"];
    };
    fake.state.disabled = new Set();
    await until(() => presses() === 1);
    await vi.advanceTimersByTimeAsync(30_000);
    answer(h);
    fake.state.executeReply = undefined;
    fake.state.signs = { ...quiet, captcha: false };
    await until(() => status()?.["captchaPressed"] === true);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(presses()).toBe(1);
    expect(status()).toMatchObject({ operationKind: "click", operationEffect: "submit" });
  });

  it.each(["after the press", "after the person's press under a CAPTCHA"])(
    "presses the second passkey button of a document answered %s",
    async (when) => {
      const captcha = when.includes("CAPTCHA");
      const second = target("use-security-key");
      const { h } = await onClaim({
        recipe: parseLoginRecipe({
          ...recipe,
          completion: [{ target: target("logout") }],
          handlers: [
            { kind: "passkey", path: "/claim", target: key },
            { kind: "passkey", path: "/verify", target: second },
          ],
        }),
      });
      await until(waiting);
      const quiet = { password: false, code: false, invalid: false, alert: false };
      const goOn = () => {
        answer(h);
        fake.state.observedPath = "/verify";
        fake.state.present = new Set([second.value]);
      };
      fake.state.onExecute = async () => {
        if (fake.state.observedPath !== "/claim") return;
        if (!captcha) return goOn();
        fake.state.executeReply = { ok: false, reason: "captcha" };
        fake.state.signs = { ...quiet, captcha: true, captchaUnsolved: true };
      };
      fake.state.disabled = new Set();
      await until(() => presses() === 1);
      if (captcha) {
        await vi.advanceTimersByTimeAsync(30_000);
        fake.state.executeReply = undefined;
        goOn();
        fake.state.signs = { ...quiet, captcha: false };
      }
      await until(() => presses(second.value) === 1);
      expect(presses()).toBe(1);
    },
  );

  it.each([
    ["with another item", { connectionId, itemId: otherItemId }, "synthetic-document"],
    ["on another document", own, "previous-document"],
  ])("still presses the button after an answer %s", async (_name, item, documentId) => {
    const { h } = await onClaim();
    await until(waiting);
    answer(h, item, documentId);
    fake.state.disabled = new Set();
    await until(() => presses() === 1);
  });
});
