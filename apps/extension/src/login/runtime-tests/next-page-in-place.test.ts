import { describe, expect, it, vi } from "vitest";
import type { LoginRecipe } from "@pateat/contracts";
import type { LoginGeneration } from "../runtime/deps";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { codeStartFixture } = await import("./code-start-fixture");
const {
  origin,
  target,
  sentHandler,
  totpHandler,
  passkeyHandler,
  withCode,
  executes,
  executed,
  codePage,
  popup,
  uriMatch,
  shows,
  start,
  until,
  status,
} = codeStartFixture(fake);

// A site that shows its next sign-in page in the same document, at another path and with the
// same button (ADR 0027 amendment of 2026-12-27, #1670): ChatGPT's page for a mailed code and
// its page for the authenticator app's both have an input named "code" and a "Continue".

const appPath = "/mfa/app";
const appHandler = { ...totpHandler, path: appPath };
const codeSigns = {
  password: false,
  code: true,
  captcha: false,
  invalid: false,
  alert: false,
  username: false,
};

const confirmButton = { id: "c2", role: "button", target: target("confirm") };
const codeInput = {
  id: "c1",
  role: "text",
  target: target("code"),
  autocomplete: "one-time-code",
  inputMode: "numeric",
};
/** The page as it describes itself for the judge. */
const described = (page: Record<string, unknown>) => ({
  ok: true,
  observation: { version: 1, origin, path: appPath, language: "en", complete: true, ...page },
});
const appPage = described({
  headings: ["Check your authenticator app"],
  nearCode: ["Enter the code from your authenticator app."],
  candidates: [codeInput, confirmButton],
});

/**
 * The press of the code page at `/verify` leads in place to the app's page, set up by
 * `changes`, and the press there to the signed-in page.
 */
function leadsToApp(changes: () => void = () => undefined) {
  shows("/verify", codePage);
  fake.state.appCode = new Set();
  fake.state.typedCode = new Set();
  fake.state.refusedCode = new Set();
  fake.state.onExecute = async (message) => {
    const { step } = (message as unknown as { operation: { step: { kind: string } } }).operation;
    if (step.kind !== "click") return;
    if (fake.state.observedPath === appPath) {
      fake.state.observedPath = "/home";
      fake.state.present = new Set(["authenticated"]);
      fake.state.signs = { ...codeSigns, code: false };
      return;
    }
    fake.state.observedPath = appPath;
    fake.state.codeSent = new Set();
    fake.state.appCode = new Set(["code"]);
    fake.state.signs = codeSigns;
    fake.state.extracted = { "signed-in": appPage };
    changes();
  };
}

function judging(learned?: LoginRecipe) {
  const judge = vi.fn<LoginGeneration["judge"]>(async (...args) => {
    args[4]?.();
    return learned ? { verdict: "challenge", recipe: learned } : { verdict: "unclear" };
  });
  const generation: LoginGeneration = {
    available: vi.fn<LoginGeneration["available"]>(async () => true),
    generate: vi.fn<LoginGeneration["generate"]>(),
    generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
    judge,
    slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
  };
  return { judge, generation };
}

const state = () => status()[0]?.["state"];

describe("the next sign-in page in the same document, with the same button", () => {
  it("has an unknown page judged within seconds and types with the handler it learns", async () => {
    vi.useFakeTimers();
    leadsToApp();
    const known = withCode([sentHandler]);
    const { judge, generation } = judging(
      withCode([sentHandler, appHandler], { revision: known.revision + 1 }),
    );
    const { handlerHello } = start([known], { generation });
    expect(await handlerHello()).toEqual({ ok: true });
    await until(() => executes().length === 2);
    const pressed = Date.now();
    await until(() => state() === "authenticated");
    // The button of a code's page is otherwise held for two minutes while it shows.
    expect(Date.now() - pressed).toBeLessThan(30_000);
    expect(judge).toHaveBeenCalledTimes(1);
    expect(executed()).toEqual([
      "sent-code:482913",
      "click:confirm",
      "totp:012345",
      "click:confirm",
    ]);
  }, 20_000);

  it("runs a known page's handler without the judge", async () => {
    vi.useFakeTimers();
    leadsToApp();
    const { judge, generation } = judging();
    const { handlerHello } = start([withCode([sentHandler, appHandler])], { generation });
    expect(await handlerHello()).toEqual({ ok: true });
    await until(() => state() === "authenticated");
    expect(judge).not.toHaveBeenCalled();
    expect(executed()).toEqual([
      "sent-code:482913",
      "click:confirm",
      "totp:012345",
      "click:confirm",
    ]);
  }, 20_000);

  it("types the app's code on a page that does not name the app and refuses nothing", async () => {
    vi.useFakeTimers();
    leadsToApp(() => (fake.state.appCode = new Set()));
    const { handlerHello } = start([withCode([sentHandler, appHandler])]);
    expect(await handlerHello()).toEqual({ ok: true });
    await until(() => state() === "authenticated");
    expect(executed()).toContain("totp:012345");
  }, 20_000);

  it.each([
    ["names the app", ["code"]],
    ["does not name it", []],
  ])(
    "sends no app's code after a refusal whose message closed, on a page that %s",
    async (_, named) => {
      vi.useFakeTimers();
      leadsToApp(() => {
        fake.state.appCode = new Set(named);
        fake.state.refusedCode = new Set(["code"]);
      });
      const { handlerHello } = start([withCode([sentHandler, appHandler])]);
      expect(await handlerHello()).toEqual({ ok: true });
      await until(() => executes().length === 2);
      await vi.advanceTimersByTimeAsync(3_000);
      fake.state.refusedCode = new Set();
      await until(() => state() === "watching", 150_000);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(executes()).toHaveLength(2);
    },
    20_000,
  );

  it("sends no app's code to another input of a page that refuses the sent one", async () => {
    vi.useFakeTimers();
    leadsToApp(() => {
      fake.state.present = new Set(["app-code", "confirm"]);
      fake.state.appCode = new Set();
      fake.state.refusedCode = new Set(["app-code"]);
    });
    const { handlerHello } = start([
      withCode([sentHandler, { ...appHandler, field: target("app-code") }]),
    ]);
    expect(await handlerHello()).toEqual({ ok: true });
    await until(() => executes().length === 2);
    await vi.advanceTimersByTimeAsync(1_000);
    // The message closes by itself.
    fake.state.refusedCode = new Set();
    await vi.advanceTimersByTimeAsync(140_000);
    expect(executes()).toHaveLength(2);
  }, 20_000);

  it("reads a next page without the button as before, whatever words it shows", async () => {
    vi.useFakeTimers();
    leadsToApp(() => {
      fake.state.present = new Set(["code", "next"]);
      fake.state.refusedCode = new Set(["code"]);
    });
    const { handlerHello } = start([
      withCode([sentHandler, { ...appHandler, target: target("next") }]),
    ]);
    expect(await handlerHello()).toEqual({ ok: true });
    await until(() => state() === "authenticated");
    expect(executed()).toContain("totp:012345");
  }, 20_000);

  it("goes on when the next page has no code input at all", async () => {
    vi.useFakeTimers();
    leadsToApp(() => {
      fake.state.present = new Set(["confirm"]);
      fake.state.signs = { ...codeSigns, code: false };
      fake.state.extracted = {
        "signed-in": described({ headings: ["One more step"], candidates: [confirmButton] }),
      };
    });
    const { judge, generation } = judging();
    const { handlerHello } = start([withCode([sentHandler])], { generation });
    expect(await handlerHello()).toEqual({ ok: true });
    await until(() => executes().length === 2);
    const pressed = Date.now();
    await until(() => judge.mock.calls.length === 1);
    expect(Date.now() - pressed).toBeLessThan(30_000);
  }, 20_000);

  it.each([
    ["still holds the typed code", () => (fake.state.typedCode = new Set(["code"]))],
    ["says the code was refused", () => (fake.state.refusedCode = new Set(["code"]))],
  ])(
    "holds a page at another path that %s",
    async (_, change) => {
      vi.useFakeTimers();
      leadsToApp(change);
      const { judge, generation } = judging();
      const { handlerHello } = start([withCode([sentHandler])], { generation });
      expect(await handlerHello()).toEqual({ ok: true });
      await until(() => executes().length === 2);
      await vi.advanceTimersByTimeAsync(100_000);
      expect(state()).toBe("awaiting-result");
      expect(judge).not.toHaveBeenCalled();
      await until(() => state() === "watching");
      expect(executes()).toHaveLength(2);
    },
    20_000,
  );

  describe("at the same address, with another input", () => {
    const nextApp = { ...appHandler, path: "/verify", field: target("app-code") };
    const nextPage = described({
      path: "/verify",
      headings: ["Check your authenticator app"],
      nearCode: ["Enter the code from your authenticator app."],
      candidates: [{ ...codeInput, target: target("app-code") }, confirmButton],
    });
    /** The press at `/verify` leads to a page there with these elements and signs. */
    const redraws = (shown: string[], nextCode: "empty" | "refused" | undefined) => {
      fake.state.hiddenInputs = new Set();
      leadsToApp(() => {
        fake.state.observedPath = "/verify";
        fake.state.present = new Set(shown);
        fake.state.appCode = new Set(["app-code"]);
        fake.state.signs = { ...codeSigns, ...(nextCode ? { nextCode } : {}) };
        fake.state.extracted = { "signed-in": nextPage };
      });
    };

    it.each([
      ["gone", ["app-code", "confirm"]],
      ["hidden", ["code", "app-code", "confirm"]],
    ])(
      "judges and fills the next code's page once the sent code's input is %s",
      async (_, shown) => {
        vi.useFakeTimers();
        redraws(shown, "empty");
        const lead = fake.state.onExecute!;
        let presses = 0;
        fake.state.onExecute = async (message, tabId) => {
          const { step } = (message as unknown as { operation: { step: { kind: string } } })
            .operation;
          if (step.kind !== "click") return;
          presses += 1;
          // The app's page is at the same path, whose press leads on.
          if (presses === 2) fake.state.observedPath = appPath;
          await lead(message, tabId);
          if (presses === 1) fake.state.hiddenInputs = new Set(["code"]);
        };
        const known = withCode([sentHandler]);
        const { judge, generation } = judging(
          withCode([sentHandler, nextApp], { revision: known.revision + 1 }),
        );
        const { handlerHello } = start([known], { generation });
        expect(await handlerHello()).toEqual({ ok: true });
        await until(() => executes().length === 2);
        const pressed = Date.now();
        await until(() => state() === "authenticated");
        expect(Date.now() - pressed).toBeLessThan(30_000);
        expect(judge).toHaveBeenCalledTimes(1);
        expect(executed()).toEqual([
          "sent-code:482913",
          "click:confirm",
          "totp:012345",
          "click:confirm",
        ]);
      },
      20_000,
    );

    it("fills the next code's page once the old button and its standing words are gone", async () => {
      vi.useFakeTimers();
      redraws(["app-code", "confirm"], "refused");
      const { handlerHello } = start([
        withCode([sentHandler, { ...nextApp, target: target("next") }]),
      ]);
      expect(await handlerHello()).toEqual({ ok: true });
      await until(() => executes().length === 2);
      await vi.advanceTimersByTimeAsync(3_000);
      fake.state.present = new Set(["app-code", "next"]);
      fake.state.signs = { ...codeSigns, nextCode: "empty" };
      await until(() => executed().includes("totp:012345"), 30_000);
    }, 20_000);

    it.each([
      ["still shows the input that took the code", ["code", "app-code", "confirm"], "empty"],
      ["says the code was refused, also once that closed", ["app-code", "confirm"], "refused"],
      ["shows no empty input for a code", ["confirm"], undefined],
    ] as const)(
      "holds a page that %s",
      async (_, shown, nextCode) => {
        vi.useFakeTimers();
        redraws([...shown], nextCode);
        const { judge, generation } = judging();
        const { handlerHello } = start([withCode([sentHandler, nextApp])], { generation });
        expect(await handlerHello()).toEqual({ ok: true });
        await until(() => executes().length === 2);
        await vi.advanceTimersByTimeAsync(3_000);
        if (nextCode === "refused") fake.state.signs = { ...codeSigns, nextCode: "empty" };
        await vi.advanceTimersByTimeAsync(97_000);
        expect(state()).toBe("awaiting-result");
        expect(judge).not.toHaveBeenCalled();
        expect(executes()).toHaveLength(2);
      },
      20_000,
    );
  });

  // Standing words, as "Didn't get it? Try again", beside the input the site empties.
  it("types the app's code in the same input after words that only looked like a refusal", async () => {
    vi.useFakeTimers();
    leadsToApp(() => {
      fake.state.observedPath = "/verify";
      fake.state.appCode = new Set();
      fake.state.refusedCode = new Set(["code"]);
    });
    const { handlerHello } = start([withCode([sentHandler, { ...appHandler, path: "/verify" }])]);
    expect(await handlerHello()).toEqual({ ok: true });
    await until(() => executes().length === 2);
    await vi.advanceTimersByTimeAsync(3_000);
    fake.state.refusedCode = new Set();
    fake.state.appCode = new Set(["code"]);
    await until(() => executed().includes("totp:012345"), 30_000);
  }, 20_000);

  it("holds a page drawn again without its input after such words", async () => {
    vi.useFakeTimers();
    leadsToApp(() => {
      fake.state.observedPath = "/verify";
      fake.state.refusedCode = new Set(["code"]);
    });
    const { judge, generation } = judging();
    const { handlerHello } = start([withCode([sentHandler])], { generation });
    expect(await handlerHello()).toEqual({ ok: true });
    await until(() => executes().length === 2);
    await vi.advanceTimersByTimeAsync(3_000);
    fake.state.refusedCode = new Set();
    fake.state.present = new Set(["app-code", "confirm"]);
    fake.state.signs = { ...codeSigns, nextCode: "empty" };
    await vi.advanceTimersByTimeAsync(97_000);
    expect(state()).toBe("awaiting-result");
    expect(judge).not.toHaveBeenCalled();
  }, 20_000);

  it("says in the popup that a login runs, not that its page changed", async () => {
    vi.useFakeTimers();
    leadsToApp(() => (fake.state.typedCode = new Set(["code"])));
    const { handlerHello, h } = start([withCode([sentHandler])], {
      uris: async () => ({ ok: true, data: uriMatch() }),
    });
    expect(await handlerHello()).toEqual({ ok: true });
    await until(() => executes().length === 2);
    // The site changed the address in place, which the running login's page does not announce.
    fake.state.pageUrl = `${origin}${appPath}`;
    expect(await h.login.handle({ version: 1, type: "login.manual.get", tabId: 1 }, popup)).toEqual(
      expect.objectContaining({ ok: true, targets: [], reason: "login-running" }),
    );
  }, 20_000);

  it("holds the page of a passkey's button, whose request may still be answered", async () => {
    vi.useFakeTimers();
    shows("/verify", ["Verify"], { Verify: { path: appPath, shown: ["Verify"] } });
    const { judge, generation } = judging();
    const { handlerHello } = start([withCode([passkeyHandler])], { generation });
    expect(await handlerHello("passkey")).toEqual({ ok: true });
    await until(() => executes().length === 1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(state()).toBe("awaiting-result");
    expect(judge).not.toHaveBeenCalled();
  }, 20_000);
});
