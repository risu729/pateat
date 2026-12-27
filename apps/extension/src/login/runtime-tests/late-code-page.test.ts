import { describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LoginRecipe } from "@pateat/contracts";
import type { LoginGeneration } from "../runtime/deps";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { codeStartFixture } = await import("./code-start-fixture");
const {
  origin,
  target,
  sender,
  recipe,
  sentHandler,
  totpHandler,
  passkeyHandler,
  withCode,
  executed,
  start,
  until,
  status,
} = codeStartFixture(fake);

// A site that answers the sign-in press after the result's three seconds, in the same document
// and at the same path: the login settled as unknown beside the form, and the code page drawn
// then is read as the tab's next page (ADR 0027 amendment of 2026-12-27, #1670).

const codeSigns = {
  password: false,
  code: true,
  captcha: false,
  invalid: false,
  alert: false,
  username: false,
};

/** Signs in, and has the form still show until the result settled. */
async function settled(
  known: LoginRecipe,
  generation?: LoginGeneration,
  live = {},
  failed = false,
) {
  fake.state.pageUrl = `${origin}/signin`;
  fake.state.observedPath = "/signin";
  fake.state.present = new Set(["user", "password", "login"]);
  fake.state.signs = { ...codeSigns, password: true, code: false };
  fake.state.appCode = new Set();
  fake.state.typedCode = new Set();
  fake.state.refusedCode = new Set();
  fake.state.codeDigest = "a1a1a1a1a1a1a1a1";
  fake.state.awaitReply = undefined;
  fake.state.awaited = { ok: true };
  fake.state.onExecute = undefined;
  if (failed)
    fake.state.onExecute = async (message) => {
      const { step } = (message as unknown as { operation: { step: { kind: string } } }).operation;
      if (step.kind === "click") fake.state.present!.add("rejected");
    };
  const { h } = start([known], { ...(generation ? { generation } : {}), ...live });
  expect(await h.hello()).toEqual({ ok: true });
  await until(() => status()[0]?.["settled"] === true);
  return h;
}

/** The code page the site then draws, reported by the document. */
async function shows(
  h: Awaited<ReturnType<typeof settled>>,
  code: "sent" | "app",
  more: string[] = [],
) {
  fake.state.present = new Set(["code", "confirm", ...more]);
  fake.state.signs = codeSigns;
  fake.state.codeSent = new Set(code === "sent" ? ["code"] : []);
  if (code === "app") fake.state.appCode = new Set(["code"]);
  fake.state.codeDigest = "b2b2b2b2b2b2b2b2";
  await h.login.handle(
    {
      version: 1,
      type: "login.document.code-changed",
      token: "synthetic-token",
      digest: fake.state.codeDigest,
    },
    sender(),
  );
}

describe("a code page drawn in place after the result settled", () => {
  it.each([
    ["sent", { ...sentHandler, path: "/signin" }, "sent-code:482913"],
    ["app", { ...totpHandler, path: "/signin" }, "totp:012345"],
  ] as const)(
    "types the %s code with a known handler",
    async (code, handler, typed) => {
      vi.useFakeTimers();
      const h = await settled(withCode([handler]));
      await vi.advanceTimersByTimeAsync(5_000);
      await shows(h, code);
      await until(() => executed().includes(typed));
      await until(() => executed().at(-1) === "click:confirm");
      expect(executed().filter((step) => step === typed)).toHaveLength(1);
      expect(executed().filter((step) => step === "click:login")).toHaveLength(1);
    },
    20_000,
  );

  it("presses nothing else beside it, and types nothing over the person's code", async () => {
    vi.useFakeTimers();
    const h = await settled(
      withCode([
        { ...totpHandler, path: "/signin" },
        { ...passkeyHandler, path: "/signin" },
      ]),
      undefined,
      { passkeys: vi.fn(async () => ({ passkey: true, discoverable: true })) },
    );
    const before = executed();
    fake.state.typedCode = new Set(["code"]);
    await shows(h, "app", ["Verify"]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(executed()).toEqual(before);
  }, 20_000);

  it("does not go on with a plan that has a step left", async () => {
    vi.useFakeTimers();
    const h = await settled(
      parseLoginRecipe({
        ...recipe,
        slots: ["password", "totp"],
        steps: [
          ...recipe.steps,
          {
            kind: "fill",
            path: "/verify",
            fields: [{ slot: "totp", target: target("code") }],
          },
          { kind: "click", path: "/verify", target: target("confirm"), purpose: "submit" },
        ],
        maxSubmissions: 2,
      }),
    );
    const before = executed();
    await shows(h, "app");
    fake.state.observedPath = "/verify";
    await vi.advanceTimersByTimeAsync(60_000);
    expect(executed()).toEqual(before);
  }, 20_000);

  it("is not looked for once the site showed a failure", async () => {
    vi.useFakeTimers();
    const h = await settled(
      withCode([{ ...totpHandler, path: "/signin" }], { rejection: target("rejected") }),
      undefined,
      {},
      true,
    );
    expect(status()[0]).toMatchObject({ failureShown: true });
    const before = executed();
    await shows(h, "app");
    await vi.advanceTimersByTimeAsync(60_000);
    expect(executed()).toEqual(before);
  }, 20_000);

  it("has an unknown one judged and types with the handler it learns", async () => {
    vi.useFakeTimers();
    const judge = vi.fn<LoginGeneration["judge"]>(async (...args) => {
      args[4]?.();
      return {
        verdict: "challenge",
        recipe: withCode([{ ...sentHandler, path: "/signin" }], { revision: recipe.revision + 1 }),
      };
    });
    fake.state.extracted = {
      "signed-in": {
        ok: true,
        observation: {
          version: 1,
          origin,
          path: "/signin",
          language: "en",
          complete: true,
          headings: ["Check your inbox"],
          nearCode: ["We sent a code to your email."],
          candidates: [
            { id: "c1", role: "text", target: target("code"), autocomplete: "one-time-code" },
            { id: "c2", role: "button", target: target("confirm") },
          ],
        },
      },
    };
    const h = await settled(recipe, {
      available: vi.fn<LoginGeneration["available"]>(async () => true),
      generate: vi.fn<LoginGeneration["generate"]>(),
      generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
      judge,
      slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
    });
    expect(judge).not.toHaveBeenCalled();
    await shows(h, "sent");
    await until(() => executed().at(-1) === "click:confirm");
    expect(judge).toHaveBeenCalledTimes(1);
    expect(executed()).toContain("sent-code:482913");
    expect(executed().filter((step) => step === "click:login")).toHaveLength(1);
  }, 20_000);
});
