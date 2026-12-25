import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  parseLoginRecipe,
  type LoginHandler,
  type LoginRecipe,
  type LoginTarget,
} from "@pateat/contracts";
import type { CodeWaits } from "../../service/code-waits";
import type { LoginGeneration } from "../runtime/deps";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, target, startsOf, savedBinding, harness } = createRuntimeTestHarness(fake);

// V Point's login from its number to its mailed code (ADR 0092 amendment of 2026-12-25): the
// page after the number asks how to confirm the person, the one after it sends the code, and
// the last asks for it. The item holds the number and neither a password nor a passkey.
// Synthetic pages, item and service only.
describe("a login without a password that has its code sent by email", () => {
  afterEach(() => {
    vi.useRealTimers();
    fake.state.destinations = new Set();
    fake.state.codeSent = new Set();
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });
  const mail: LoginHandler = { kind: "email-code", path: "/method", target: target("by-mail") };
  const send: LoginHandler = {
    kind: "code-destination",
    path: "/send",
    target: target("send"),
    channel: "email",
  };
  const code: LoginHandler = {
    kind: "sent-code",
    path: "/code",
    field: target("code"),
    target: target("confirm"),
    channel: "email",
  };
  type Page = { path: string; present: string[]; buttons: string[] };
  const method: Page = { path: "/method", present: ["by-mail", "by-phone"], buttons: ["by-mail"] };
  const sending: Page = { path: "/send", present: ["send"], buttons: ["send"] };
  const asking: Page = { path: "/code", present: ["code", "confirm"], buttons: ["confirm"] };
  const home: Page = { path: "/home", present: ["logout"], buttons: ["logout"] };
  const pages: Record<string, Page> = {
    next: method,
    "by-mail": sending,
    send: asking,
    confirm: home,
  };
  const show = ({ path, present, buttons }: Page) => {
    fake.state.pageUrl = `${origin}${path}`;
    fake.state.observedPath = path;
    fake.state.present = new Set(present);
    fake.state.extracted = {
      "signed-in": {
        ok: true,
        observation: {
          version: 1,
          origin,
          path,
          language: "ja",
          complete: true,
          candidates: [
            ...(present.includes("code")
              ? [
                  {
                    id: "c9",
                    role: "text",
                    target: target("code"),
                    label: "認証コード",
                    autocomplete: "one-time-code",
                  },
                ]
              : []),
            ...buttons.map((name, at) => ({
              id: `c${at + 1}`,
              role: "button",
              target: target(name),
              label: name,
            })),
          ],
        },
      },
    };
  };
  beforeEach(() => {
    vi.useFakeTimers();
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.badges = {};
    fake.state.messages = [];
    fake.state.siteAccount = { ok: false };
    fake.state.granted = true;
    fake.state.tabUrls = {};
    fake.state.incognito = new Set();
    fake.state.observed = ["unique", "missing"];
    fake.state.unusable = new Set();
    fake.state.disabled = new Set();
    fake.state.typedCode = new Set();
    fake.state.appCode = new Set();
    fake.state.codeSent = new Set();
    fake.state.destinations = new Set(["send"]);
    fake.state.signs = undefined;
    fake.state.awaited = { ok: true };
    fake.state.executeReply = undefined;
    fake.state.gone = new Set();
    fake.state.loaded = true;
    show({ path: "/number", present: ["number", "next"], buttons: ["next"] });
    fake.state.extracted = {};
  });
  const recipeWith = (handlers: LoginHandler[] = [], revision = 1) =>
    parseLoginRecipe({
      version: 1,
      id: savedBinding.recipeId,
      revision,
      origin,
      pageKind: "sign-in",
      slots: ["username"],
      steps: [
        {
          kind: "fill",
          path: "/number",
          fields: [{ slot: "username", target: target("number") }],
          effect: "prepare",
        },
        { kind: "click", path: "/number", target: target("next"), purpose: "advance" },
      ],
      maxSubmissions: 1,
      completion: [{ target: target("logout") }],
      ...(handlers.length ? { handlers } : {}),
    });
  type Sent = {
    operation: { step: { kind: string; target?: LoginTarget; sendsCode?: true } };
    emailCodeChoice?: true;
    codeChosen?: string;
    values?: { slot: string; value: string }[];
  };
  const executed = () =>
    fake.state.messages
      .filter((entry) => entry.type === "login.execute")
      .map((entry) => entry as unknown as Sent);
  const clicks = () =>
    executed().flatMap(({ operation: { step } }) =>
      step.kind === "click" ? [(step.target as { value: string }).value] : [],
    );
  interface Options {
    learned?: LoginRecipe;
    after?: Record<string, Page>;
    judge?: LoginGeneration["judge"];
    waits?: false;
  }
  async function signIn({ learned, after = pages, judge, waits }: Options = {}) {
    const report = vi.fn<(report: LoginReport) => void>();
    const clicksAtRegister: string[][] = [];
    const codeWaits: CodeWaits = {
      registerCodeWait: vi.fn<CodeWaits["registerCodeWait"]>(async (request) => {
        clicksAtRegister.push(clicks());
        return {
          kind: "registered",
          handle: {
            id: "synthetic-wait",
            expires: Date.now() + 10 * 60_000,
            site: "login.example",
            channel: request.channel,
            kind: request.kind,
          },
        };
      }),
      awaitCodeWait: vi.fn<CodeWaits["awaitCodeWait"]>(async () => ({
        kind: "code",
        value: "482913",
        recipient: "person@example.com",
        sender: "points.example",
        channel: "email",
        via: "site",
      })),
      ackCodeWait: vi.fn<CodeWaits["ackCodeWait"]>(async () => undefined),
      removeCodeWait: vi.fn<CodeWaits["removeCodeWait"]>(async () => false),
      removeLeftoverCodeWaits: vi.fn<CodeWaits["removeLeftoverCodeWaits"]>(async () => undefined),
    };
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as Sent["operation"];
      const page = step.kind === "click" && after[(step.target as { value: string }).value];
      if (page) show(page);
    };
    const judged = vi.fn<LoginGeneration["judge"]>(
      judge ?? (async () => ({ verdict: "challenge" })),
    );
    const h = harness(
      { bindings: [] },
      {
        username: true,
        password: "empty" as const,
        passkeys: vi.fn(async () => ({ passkey: false, discoverable: false })),
        ...(waits === false ? {} : { codeWaits }),
        report,
        urls: true,
        generation: {
          available: vi.fn<LoginGeneration["available"]>(async () => true),
          generate: vi.fn<LoginGeneration["generate"]>(),
          generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
          judge: judged,
          slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
        },
      },
    );
    const recipe = learned ?? recipeWith([mail, send, code], 4);
    h.recipes.recipe.mockResolvedValue(recipe);
    h.recipes.starts.mockImplementation(async (at: string) =>
      at === origin ? startsOf([recipe.steps[0]!]) : [],
    );
    h.fields.mockImplementation(async () => "0000000000000000");
    expect(await h.hello()).toEqual({ ok: true });
    await vi.advanceTimersByTimeAsync(130_000);
    const status = () =>
      (fake.state.storage["pateat.login-attempts.v5"] as { state: string }[] | undefined)?.[0]
        ?.state;
    const handlers = () =>
      report.mock.calls.flatMap(([value]) =>
        value.type === "handler" ? [[value.kind, value.outcome]] : [],
      );
    return { h, status, handlers, clicksAtRegister, judged };
  }

  it("chooses the mail, has the code sent and types it", async () => {
    const { status, handlers, clicksAtRegister } = await signIn();
    expect(clicks()).toEqual(["next", "by-mail", "send", "confirm"]);
    expect(handlers()).toEqual([
      ["email-code", "entered"],
      ["code-destination", "entered"],
      ["sent-code", "entered"],
    ]);
    expect(status()).toBe("authenticated");
    // One wait, registered before the number was sent.
    expect(clicksAtRegister).toEqual([[]]);
    const steps = executed();
    expect(steps.map((entry) => entry.emailCodeChoice === true)).toEqual([
      false,
      false,
      true,
      false,
      false,
      false,
    ]);
    expect(steps.filter(({ operation: { step } }) => step.sendsCode)).toHaveLength(1);
    // The page after it need not say the code was sent.
    expect(steps.flatMap((entry) => entry.codeChosen ?? [])).toEqual(["login", "login"]);
  });

  it("does so on a first login, whose pages the judge learns one by one", async () => {
    let recipe = recipeWith();
    const learns: Record<string, LoginHandler> = { "/method": mail, "/send": send, "/code": code };
    const judge: LoginGeneration["judge"] = async (...args) => {
      args[4]?.();
      const handler = learns[(args[3] as { path: string }).path]!;
      recipe = recipeWith([...(recipe.handlers ?? []), handler], recipe.revision + 1);
      return { verdict: "challenge", recipe };
    };
    const { status, judged } = await signIn({ learned: recipe, judge });
    expect(clicks()).toEqual(["next", "by-mail", "send", "confirm"]);
    expect(judged).toHaveBeenCalledTimes(3);
    expect(status()).toBe("authenticated");
  });

  it("types the code where the choice of the mail already sent it", async () => {
    const { status, handlers } = await signIn({ after: { ...pages, "by-mail": asking } });
    expect(clicks()).toEqual(["next", "by-mail", "confirm"]);
    expect(handlers()).toEqual([
      ["email-code", "entered"],
      ["sent-code", "entered"],
    ]);
    expect(status()).toBe("authenticated");
  });

  it("takes the person's own choice after it as the person's", async () => {
    fake.state.destinations = new Set();
    const { h, status } = await signIn();
    expect(clicks()).toEqual(["next", "by-mail"]);
    show(asking);
    fake.state.signs = () => ({
      password: false,
      code: true,
      captcha: false,
      invalid: false,
      alert: false,
      username: false,
    });
    await h.hello({ documentId: "asking" }, false);
    await vi.advanceTimersByTimeAsync(130_000);
    expect(clicks()).toEqual(["next", "by-mail", "confirm"]);
    expect(executed().flatMap((entry) => entry.codeChosen ?? [])).toEqual(["person", "person"]);
    expect(status()).toBe("authenticated");
  });

  it("chooses the mail once, though its page shows again", async () => {
    const { status } = await signIn({ after: { ...pages, "by-mail": method } });
    expect(clicks()).toEqual(["next", "by-mail"]);
    expect(status()).not.toBe("authenticated");
  });

  it("chooses nothing where the page no longer offers a mailed code", async () => {
    fake.state.unusable = new Set(["by-mail"]);
    await signIn();
    expect(clicks()).toEqual(["next"]);
  });

  it("chooses nothing without a wait for the code", async () => {
    const { handlers } = await signIn({ waits: false });
    expect(clicks()).toEqual(["next"]);
    expect(handlers()).toEqual([["email-code", "no-code-wait"]]);
  });
});
