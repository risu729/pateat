import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LoginRecipe } from "@pateat/contracts";
import type { CodeWaits } from "../../service/code-waits";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { target, recipe, harness } = createRuntimeTestHarness(fake);

// The page that asks where to send a one-time code (ADR 0092 amendment of 2026-12-24), as
// ゆうちょダイレクト shows it after the password (issue #2256): the login chooses its one
// address once it has a wait for the code, and types the code on the page after it, which
// does not say it was sent.
describe("choosing where a sign-in's code goes (ADR 0092)", () => {
  afterEach(() => {
    vi.useRealTimers();
    fake.state.destinations = new Set();
    for (const listener of fake.state.removed.splice(0))
      for (const tabId of [1, 2]) listener(tabId);
  });
  beforeEach(() => {
    vi.useFakeTimers();
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.pageUrl = "https://login.example/signin";
    fake.state.onExecute = undefined;
    fake.state.observed = ["unique", "missing"];
    fake.state.observedPath = "/signin";
    fake.state.present = new Set(["password", "login"]);
    fake.state.unusable = new Set();
    fake.state.codeSent = new Set();
    fake.state.appCode = new Set();
    fake.state.destinations = new Set(["next"]);
    fake.state.disabled = new Set();
    fake.state.awaited = { ok: true };
    fake.state.executeReply = undefined;
    fake.state.gone = new Set();
    fake.state.extracted = {};
  });
  const { completion: _unlearned, ...unlearned } = recipe;
  const destination = {
    kind: "code-destination" as const,
    path: "/address",
    target: target("next"),
    channel: "email" as const,
  };
  const sentCode = {
    kind: "sent-code" as const,
    path: "/verify",
    field: target("code"),
    target: target("confirm"),
    channel: "email" as const,
  };
  const bank = parseLoginRecipe({
    ...unlearned,
    completion: [{ target: target("logout") }],
    handlers: [destination, sentCode],
  });
  type Step = { kind: string; target?: { value: string }; sendsCode?: true };
  const executed = () =>
    fake.state.messages
      .filter((entry) => entry.type === "login.execute")
      .map((entry) => entry as unknown as { operation: { step: Step }; codeChosen?: true });
  const clicks = () =>
    executed().flatMap(({ operation: { step } }) =>
      step.kind === "click" ? [step.target!.value] : [],
    );
  const pages: Record<string, { path: string; present: string[] }> = {
    login: { path: "/address", present: ["next"] },
    next: { path: "/verify", present: ["code", "confirm"] },
    confirm: { path: "/home", present: ["logout"] },
  };
  const show = (page: { path: string; present: string[] } | undefined) => {
    if (!page) return;
    fake.state.observedPath = page.path;
    fake.state.present = new Set(page.present);
  };
  /** A fake paired service whose wait brings a code at once. */
  function codeWaits() {
    const clicksAtRegister: string[][] = [];
    return {
      clicksAtRegister,
      registerCodeWait: vi.fn<CodeWaits["registerCodeWait"]>(async () => {
        clicksAtRegister.push(clicks());
        return {
          kind: "registered",
          handle: {
            id: "synthetic-wait",
            expires: Date.now() + 10 * 60_000,
            site: "login.example",
            channel: "email",
            kind: "code",
          },
        };
      }),
      awaitCodeWait: vi.fn<CodeWaits["awaitCodeWait"]>(async () => ({
        kind: "code",
        value: "482913",
        recipient: "person@example.com",
        sender: "bank.example",
        channel: "email",
        via: "site",
      })),
      ackCodeWait: vi.fn<CodeWaits["ackCodeWait"]>(async () => undefined),
      removeCodeWait: vi.fn<CodeWaits["removeCodeWait"]>(async () => false),
      removeLeftoverCodeWaits: vi.fn<CodeWaits["removeLeftoverCodeWaits"]>(async () => undefined),
    };
  }
  /** Runs the login until it is in `state`, with the pages its clicks lead to. */
  async function run(
    state: string,
    {
      waits,
      after = pages,
      learned = bank,
      totp = false,
    }: {
      waits?: CodeWaits;
      after?: typeof pages;
      learned?: LoginRecipe;
      /** The item also holds an authenticator app's key. */
      totp?: boolean;
    } = {},
  ) {
    const report = vi.fn<(report: LoginReport) => void>();
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as { step: Step };
      if (step.kind === "click") show(after[step.target!.value]);
    };
    const h = harness(
      {},
      {
        passkeys: vi.fn(async () => ({ passkey: false, discoverable: false })),
        report,
        ...(waits ? { codeWaits: waits } : {}),
      },
    );
    h.recipes.recipe.mockResolvedValue(learned);
    if (totp) {
      const original = h.store.handle.getMockImplementation()!;
      h.store.handle.mockImplementation(async () => {
        const response = await original();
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
        fieldId === "login.totp-code" ? "012345" : "synthetic-secret",
      );
    }
    expect(await h.hello()).toEqual({ ok: true });
    const status = () =>
      (fake.state.storage["pateat.login-attempts.v5"] as { state: string }[] | undefined)?.[0];
    for (let spent = 0; status()?.state !== state && spent < 200_000; spent += 100)
      // eslint-disable-next-line no-await-in-loop
      await vi.advanceTimersByTimeAsync(100);
    expect(status()).toMatchObject({ state });
    // Nothing more is pressed or typed there later.
    await vi.advanceTimersByTimeAsync(130_000);
    expect(status()).toMatchObject({ state });
    return report.mock.calls.flatMap(([value]) =>
      value.type === "handler" ? [[value.kind, value.outcome]] : [],
    );
  }

  it("presses the button once the login has its wait, and types the code of the next page", async () => {
    const waits = codeWaits();
    expect(await run("authenticated", { waits })).toEqual([
      ["code-destination", "entered"],
      ["sent-code", "entered"],
    ]);
    // One wait, registered before the password was sent.
    expect(waits.clicksAtRegister).toEqual([[]]);
    expect(clicks()).toEqual(["login", "next", "confirm"]);
    const steps = executed();
    expect(steps.filter(({ operation: { step } }) => step.sendsCode).length).toBe(1);
    // The page after it need not say the code was sent.
    expect(steps.filter((entry) => entry.codeChosen).length).toBe(1);
  });

  // One input takes an authenticator app's code on some logins and a sent one on others.
  const { channel: _channel, ...both } = sentCode;
  const either = parseLoginRecipe({
    ...bank,
    handlers: [{ ...both, kind: "totp" }, destination, sentCode],
  });

  it("types the code it had sent, never the item's authenticator code, on the page after it", async () => {
    expect(await run("authenticated", { waits: codeWaits(), learned: either, totp: true })).toEqual(
      [
        ["code-destination", "entered"],
        ["sent-code", "entered"],
      ],
    );
    expect(clicks()).toEqual(["login", "next", "confirm"]);
  });

  it("takes a code page it reached without the choice as any login's", async () => {
    // The site asked for no address this time, and the page does not say a code was sent.
    const after = { ...pages, login: pages["next"]! };
    await run("reconciling", { waits: codeWaits(), after });
    expect(clicks()).toEqual(["login"]);
    expect(executed().some((entry) => entry.codeChosen)).toBe(false);
  });

  it("types no code on a page after it that names an authenticator app", async () => {
    fake.state.appCode = new Set(["code"]);
    await run("reconciling", { waits: codeWaits() });
    expect(clicks()).toEqual(["login", "next"]);
  });

  it("types no code on a page that does not say it was sent, without the choice", async () => {
    await run("reconciling", {
      waits: codeWaits(),
      learned: parseLoginRecipe({ ...bank, handlers: [{ ...sentCode, path: "/address" }] }),
      after: { login: { path: "/address", present: ["code", "confirm"] } },
    });
    expect(clicks()).toEqual(["login"]);
  });

  it("leaves a page that offers no single address to the person", async () => {
    fake.state.destinations = new Set();
    await run("reconciling", { waits: codeWaits() });
    expect(clicks()).toEqual(["login"]);
  });

  it("makes the site send no code without a wait for it", async () => {
    expect(await run("watching")).toEqual([["code-destination", "no-code-wait"]]);
    expect(clicks()).toEqual(["login"]);
  });

  it("presses the button once, though the page shows again", async () => {
    await run("watching", { waits: codeWaits(), after: { login: pages["login"]! } });
    expect(clicks()).toEqual(["login", "next"]);
  });

  it("asks one site for one code: a second page that asks where is the person's", async () => {
    const second = { ...destination, path: "/phone", target: target("more") };
    fake.state.destinations = new Set(["next", "more"]);
    expect(
      await run("watching", {
        waits: codeWaits(),
        learned: parseLoginRecipe({ ...bank, handlers: [destination, second] }),
        after: { ...pages, next: { path: "/phone", present: ["more"] } },
      }),
    ).toEqual([
      ["code-destination", "entered"],
      ["code-destination", "code-used"],
    ]);
    expect(clicks()).toEqual(["login", "next"]);
  });
});
