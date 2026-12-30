import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LoginRecipe } from "@pateat/contracts";
import type { CodeWaits } from "../../service/code-waits";
import type { LoginGeneration } from "../runtime/deps";
import type { LoginReport } from "../runtime/report";
import { RemoteReadError } from "../vault";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { target, recipe, harness, sender } = createRuntimeTestHarness(fake);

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
    fake.state.typedCode = new Set();
    fake.state.codeSent = new Set();
    fake.state.appCode = new Set();
    fake.state.destinations = new Set(["next"]);
    fake.state.destinationOption = { ok: true, recipient: "unknown" };
    fake.state.signs = undefined;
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
      .map(
        (entry) =>
          entry as unknown as { operation: { step: Step }; codeChosen?: "login" | "person" },
      );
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
  const sign = (code: boolean) => () => ({
    password: false,
    code,
    captcha: false,
    invalid: false,
    alert: false,
    username: false,
  });
  const observation = (path: string, headings: string[], label: string, id: string) => ({
    version: 1,
    origin: "https://login.example",
    path,
    language: "ja",
    complete: true,
    headings,
    candidates: [{ id: "c1", role: "button", target: target(id), label }],
  });
  const describePage = (path: string, page: object) => {
    fake.state.extracted = { "signed-in": { ok: true, observation: page } };
    fake.state.pageUrl = `https://login.example${path}`;
  };
  /** The page that asks where, as the judge reads it. */
  const describeAddressPage = (at = "/address") => {
    describePage(
      at,
      observation("/address", ["ワンタイムパスワード送付用メールアドレス選択"], "次へ", "next"),
    );
    fake.state.signs = sign(false);
  };
  /** The page after it, which asks for the code. */
  const describeCodePage = (path = "/verify") => {
    describePage(path, {
      ...observation(path, ["ワンタイムパスワード入力"], "確認", "confirm"),
      candidates: [
        {
          id: "c1",
          role: "text",
          target: target("code"),
          label: "ワンタイムパスワード",
          autocomplete: "one-time-code",
        },
        { id: "c2", role: "button", target: target("confirm"), label: "確認" },
      ],
    });
    fake.state.signs = sign(true);
  };
  /** A fake paired service whose wait brings a code at once. */
  function codeWaits(came: "email" | "sms" = "email") {
    const clicksAtRegister: string[][] = [];
    return {
      clicksAtRegister,
      registerCodeWait: vi.fn<CodeWaits["registerCodeWait"]>(async ({ channel, kind }) => {
        clicksAtRegister.push(clicks());
        return {
          kind: "registered",
          handle: {
            id: `synthetic-wait-${clicksAtRegister.length}`,
            expires: Date.now() + 10 * 60_000,
            site: "login.example",
            channel,
            kind,
          },
        };
      }),
      awaitCodeWait: vi.fn<CodeWaits["awaitCodeWait"]>(async () => ({
        kind: "code",
        value: "482913",
        recipient: "person@example.com",
        sender: "bank.example",
        channel: came,
        via: "site",
      })),
      ackCodeWait: vi.fn<CodeWaits["ackCodeWait"]>(async () => undefined),
      removeCodeWait: vi.fn<CodeWaits["removeCodeWait"]>(async () => false),
      removeLeftoverCodeWaits: vi.fn<CodeWaits["removeLeftoverCodeWaits"]>(async () => []),
    };
  }
  interface Options {
    waits?: CodeWaits;
    after?: typeof pages;
    learned?: LoginRecipe;
    /** The item also holds an authenticator app's key. */
    totp?: boolean;
    judge?: LoginGeneration["judge"];
    /** The item has a username, which the vault reads so. */
    username?: () => Promise<string>;
    /** The person stops the wait in the popup before the page after the password is read. */
    early?: true;
  }
  const popup = {
    id: "synthetic-extension",
    url: "chrome-extension://synthetic-extension/popup.html",
  };
  const stop = { version: 1, type: "login.code-wait.stop", tabId: 1 };
  /** Runs the login until it is in `state`, with the pages its clicks lead to. */
  async function begin(
    state: string,
    { waits, after = pages, learned = bank, totp = false, judge, early, username }: Options = {},
  ) {
    const report = vi.fn<(report: LoginReport) => void>();
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as { step: Step };
      if (step.kind !== "click") return;
      show(after[step.target!.value]);
      if (early) expect(await h.login.handle(stop, popup)).toEqual({ ok: true });
    };
    const h = harness(
      {},
      {
        passkeys: vi.fn(async () => ({ passkey: false, discoverable: false })),
        report,
        ...(username ? { username: true } : {}),
        ...(waits ? { codeWaits: waits } : {}),
        ...(judge
          ? {
              generation: {
                available: vi.fn<LoginGeneration["available"]>(async () => true),
                generate: vi.fn<LoginGeneration["generate"]>(),
                generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
                judge: vi.fn(judge),
                slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
              },
            }
          : {}),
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
    if (username)
      h.fields.mockImplementation(async ({ fieldId }) =>
        fieldId === "login.username" ? username() : "synthetic-secret",
      );
    expect(await h.hello()).toEqual({ ok: true });
    const status = () =>
      (fake.state.storage["pateat.login-attempts.v5"] as { state: string }[] | undefined)?.[0];
    const reach = async (wanted: string) => {
      for (let spent = 0; status()?.state !== wanted && spent < 200_000; spent += 100)
        // eslint-disable-next-line no-await-in-loop
        await vi.advanceTimersByTimeAsync(100);
      expect(status()).toMatchObject({ state: wanted });
    };
    await reach(state);
    // Nothing more is pressed or typed there later.
    await vi.advanceTimersByTimeAsync(130_000);
    expect(status()).toMatchObject({ state });
    const handlers = () =>
      report.mock.calls.flatMap(([value]) =>
        value.type === "handler" ? [[value.kind, value.outcome]] : [],
      );
    return { h, handlers, reach, report, status };
  }
  const run = async (state: string, options?: Options) => (await begin(state, options)).handlers();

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
    expect(steps.flatMap((entry) => entry.codeChosen ?? [])).toEqual(["login", "login"]);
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

  // The first login of the site, whose wait stands before any page is known, so it takes either
  // channel until the judge learns the choice (ADR 0092 amendment of 2026-12-27).
  it.each([
    {
      came: "email",
      state: "authenticated",
      pressed: ["confirm"],
      end: ["arrived", "recipient-unknown"],
    },
    { came: "sms", state: "watching", pressed: [], end: ["ended", "unreadable"] },
  ] as const)(
    "types a code by email alone after it chose a mail address on a first login ($came)",
    async ({ came, state, pressed, end }) => {
      const waits = codeWaits(came);
      const { handlers: _handlers, ...none } = bank;
      const chosen = parseLoginRecipe({ ...none, revision: 2, handlers: [destination] });
      const judge: LoginGeneration["judge"] = async (...args) => {
        args[4]?.();
        const { path } = args[3] as { path: string };
        if (path !== "/address")
          return { verdict: "challenge", recipe: parseLoginRecipe({ ...bank, revision: 3 }) };
        // Its button leads to the code's page.
        const executes = fake.state.onExecute!;
        fake.state.onExecute = async (message, tabId) => {
          await executes(message, tabId);
          if (clicks().at(-1) === "next") describeCodePage();
        };
        return { verdict: "challenge", recipe: chosen };
      };
      describeAddressPage();
      const learned = parseLoginRecipe({ ...none, revision: 1 });
      const { report } = await begin(state, { waits, judge, learned });
      expect(waits.registerCodeWait).toHaveBeenCalledExactlyOnceWith(
        expect.objectContaining({ channel: "any", kind: "code" }),
      );
      expect(waits.awaitCodeWait).toHaveBeenCalledOnce();
      expect(clicks()).toEqual(["login", "next", ...pressed]);
      expect(
        report.mock.calls.flatMap(([value]) =>
          value.type === "code-wait" ? [[value.outcome, value.reason]] : [],
        ),
      ).toEqual([["registered", "first"], end]);
    },
  );

  // The page offers an address beside a phone, and the login chooses the address (amendment of
  // 2026-12-30).
  describe("the option of a page that offers an address or a phone", () => {
    const asked = () =>
      fake.state.messages.filter((entry) => entry.type === "login.destination.option");
    it("chooses it once its address can be the item's username", async () => {
      fake.state.destinationOption = { ok: true, channel: "email", recipient: "fits" };
      const waits = codeWaits();
      expect(
        await run("authenticated", { waits, username: async () => "person@example.com" }),
      ).toEqual([
        ["code-destination", "entered"],
        ["sent-code", "entered"],
      ]);
      expect(clicks()).toEqual(["login", "next", "confirm"]);
      const option = { path: "/address", target: target("next") };
      expect(asked()).toEqual([
        expect.objectContaining(option),
        expect.objectContaining({ ...option, username: "person@example.com" }),
      ]);
      expect(asked()[0]).not.toHaveProperty("username");
      // The page compares it again in the task of the press.
      expect(
        fake.state.messages.flatMap((entry) =>
          entry.type === "login.execute" ? [(entry as { destination?: object }).destination] : [],
        ),
      ).toEqual([
        undefined,
        undefined,
        { username: "person@example.com", channel: "email" },
        undefined,
        undefined,
      ]);
    });

    // The sender of a mail can be verified, that of a text message cannot, so the code of a
    // login that chose the mail is taken from a mail alone.
    describe("and takes the code from a mail alone", () => {
      const channels = (waits: ReturnType<typeof codeWaits>) =>
        waits.registerCodeWait.mock.calls.map(([wait]) => wait.channel);
      const typed = () =>
        fake.state.messages.flatMap((entry) =>
          ((entry as { values?: { slot: string; value: string }[] }).values ?? []).flatMap(
            ({ slot, value }) => (slot === "sent-code" ? [value] : []),
          ),
        );
      beforeEach(() => {
        fake.state.destinationOption = { ok: true, channel: "email", recipient: "unknown" };
      });

      it("replaces the wait for either channel before the press, and types no code of it", async () => {
        const waits = codeWaits();
        const brings = waits.awaitCodeWait.getMockImplementation()!;
        // The first holds a mail from before the choice.
        waits.awaitCodeWait.mockImplementation(async (handle, options) => ({
          ...(await brings(handle, options)),
          ...(handle.id === "synthetic-wait-1" ? { value: "111111" } : {}),
        }));
        const { status } = await begin("authenticated", { waits });
        expect(channels(waits)).toEqual(["any", "email"]);
        expect(waits.clicksAtRegister).toEqual([[], ["login"]]);
        expect(waits.removeCodeWait.mock.calls.map(([{ id }]) => id)).toEqual(["synthetic-wait-1"]);
        expect(waits.awaitCodeWait.mock.calls.map(([{ id }]) => id)).toEqual(["synthetic-wait-2"]);
        expect(typed()).toEqual(["482913"]);
        expect(status()).toMatchObject({ codeBy: "email" });
      });

      it("presses nothing when that wait cannot be registered", async () => {
        const waits = codeWaits();
        const register = waits.registerCodeWait.getMockImplementation()!;
        waits.registerCodeWait.mockImplementation(async (request) =>
          request.channel === "email" ? { kind: "failed", error: "refused" } : register(request),
        );
        const { handlers, status } = await begin("watching", { waits });
        expect(clicks()).toEqual(["login"]);
        expect(handlers()).toEqual([["code-destination", "no-code-wait"]]);
        expect(status()).not.toHaveProperty("codeBy");
      });

      it("does so on a first login, whose code page the judge learns after the choice", async () => {
        const waits = codeWaits();
        const { handlers: _handlers, ...none } = bank;
        const chosen = parseLoginRecipe({ ...none, revision: 2, handlers: [destination] });
        const judge: LoginGeneration["judge"] = async (...args) => {
          args[4]?.();
          const { path } = args[3] as { path: string };
          if (path !== "/address")
            return { verdict: "challenge", recipe: parseLoginRecipe({ ...bank, revision: 3 }) };
          const executes = fake.state.onExecute!;
          fake.state.onExecute = async (message, tabId) => {
            await executes(message, tabId);
            if (clicks().at(-1) === "next") describeCodePage();
          };
          return { verdict: "challenge", recipe: chosen };
        };
        describeAddressPage();
        const learned = parseLoginRecipe({ ...none, revision: 1 });
        await begin("authenticated", { waits, judge, learned });
        expect(channels(waits)).toEqual(["any", "email"]);
        expect(clicks()).toEqual(["login", "next", "confirm"]);
      });

      it.each(["sms", "email"] as const)(
        "takes either where the site sent the code without a choice (%s)",
        async (came) => {
          fake.state.codeSent = new Set(["code"]);
          const waits = codeWaits(came);
          const after = { ...pages, login: pages["next"]! };
          await begin("authenticated", { waits, after });
          expect(channels(waits)).toEqual(["any"]);
          expect(clicks()).toEqual(["login", "confirm"]);
        },
      );
    });

    it("gives the page no username that is no address", async () => {
      fake.state.destinationOption = { ok: true, channel: "email", recipient: "differs" };
      await run("authenticated", { waits: codeWaits(), username: async () => "synthetic-id" });
      expect(asked()).toHaveLength(1);
      expect(asked()[0]).not.toHaveProperty("username");
      expect(clicks()).toEqual(["login", "next", "confirm"]);
    });

    it("leaves an address that is not the item's username to the person, and keeps the wait", async () => {
      fake.state.destinationOption = { ok: true, channel: "email", recipient: "differs" };
      const waits = codeWaits();
      const { handlers, report } = await begin("reconciling", {
        waits,
        username: async () => "person@example.com",
      });
      expect(clicks()).toEqual(["login"]);
      expect(waits.removeCodeWait).not.toHaveBeenCalled();
      expect(handlers()).not.toContainEqual(["code-destination", "entered"]);
      expect(
        report.mock.calls.flatMap(([value]) =>
          value.type === "handler" && value.outcome === "not-shown" ? [value.why] : [],
        ),
      ).toContain("code-recipient");
    });

    // An address the page draws only later is compared in the task of the press.
    it("gives the press the username on a page that compares, though it shows no address yet", async () => {
      fake.state.destinationOption = { ok: true, channel: "email", recipient: "uncompared" };
      const username = async () => "person@example.com";
      await run("authenticated", { waits: codeWaits(), username });
      expect(clicks()).toEqual(["login", "next", "confirm"]);
      expect(
        fake.state.messages.flatMap((entry) =>
          entry.type === "login.execute"
            ? ((entry as { destination?: object }).destination ?? [])
            : [],
        ),
      ).toEqual([{ username: "person@example.com", channel: "email" }]);
    });

    // The password's fill, which compares the account too, had it.
    const lost = async () => {
      if (clicks().length > 0) throw new RemoteReadError(true);
      return "person@example.com";
    };
    it("reads no username for a page that compares none", async () => {
      fake.state.destinationOption = { ok: true, channel: "email", recipient: "unknown" };
      // The code that comes is still held to the username.
      await begin("watching", { waits: codeWaits(), username: lost });
      expect(asked()).toHaveLength(1);
      expect(clicks()).toEqual(["login", "next"]);
    });

    it("leaves the page to the person when a remote vault did not give the username", async () => {
      fake.state.destinationOption = { ok: true, channel: "email", recipient: "fits" };
      const { handlers } = await begin("reconciling", { waits: codeWaits(), username: lost });
      expect(asked().filter((entry) => "username" in entry)).toEqual([]);
      expect(handlers()).not.toContainEqual(["code-destination", "entered"]);
      expect(clicks()).toEqual(["login"]);
    });

    it("presses nothing on a page that offers no such option any more", async () => {
      fake.state.destinationOption = { ok: false };
      await begin("reconciling", { waits: codeWaits() });
      expect(clicks()).toEqual(["login"]);
    });

    // The judge read the page as one of phone numbers alone, and no code page is known yet.
    it("waits for a mail where the recipe names the other channel", async () => {
      fake.state.destinationOption = { ok: true, channel: "email", recipient: "unknown" };
      const waits = codeWaits();
      await begin("reconciling", {
        waits,
        learned: parseLoginRecipe({ ...bank, handlers: [{ ...destination, channel: "sms" }] }),
      });
      expect(clicks()).toEqual(["login", "next"]);
      expect(waits.registerCodeWait.mock.calls.map(([wait]) => wait.channel)).toEqual([
        "sms",
        "email",
      ]);
    });
  });

  // A page whose buttons are the ways to confirm the sign-in (amendment of 2026-12-30).
  describe("the button of a mailed code after a password", () => {
    const mail = { kind: "email-code" as const, path: "/address", target: target("next") };
    const app = { kind: "authenticator" as const, path: "/address", target: target("app") };
    const known = (...handlers: object[]) => parseLoginRecipe({ ...bank, handlers });
    const channels = (waits: ReturnType<typeof codeWaits>) =>
      waits.registerCodeWait.mock.calls.map(([wait]) => wait.channel);
    beforeEach(() => {
      fake.state.destinationOption = { ok: true, channel: "email", recipient: "fits" };
    });

    it("is pressed for a mail alone, and its code typed", async () => {
      const waits = codeWaits();
      const username = async () => "person@example.com";
      expect(
        await run("authenticated", { waits, learned: known(mail, sentCode), username }),
      ).toEqual([
        ["email-code", "entered"],
        ["sent-code", "entered"],
      ]);
      expect(clicks()).toEqual(["login", "next", "confirm"]);
      expect(channels(waits)).toEqual(["any", "email"]);
      expect(waits.clicksAtRegister).toEqual([[], ["login"]]);
      const press = fake.state.messages.find(
        (entry) => entry.type === "login.execute" && "emailCodeChoice" in entry,
      );
      expect(press).toMatchObject({
        emailCodeStrict: true,
        destination: { username: "person@example.com", channel: "email" },
      });
      expect(
        fake.state.messages.findLast((entry) => entry.type === "login.destination.option"),
      ).toMatchObject({ emailCodeChoice: true, username: "person@example.com" });
    });

    // The page shows more ways than one mail and one phone, or another's address.
    it.each<[string, () => void, string]>([
      ["other ways", () => (fake.state.unusable = new Set(["next"])), "code-destinations"],
      [
        "another address",
        () => (fake.state.destinationOption = { ok: true, channel: "email", recipient: "differs" }),
        "code-recipient",
      ],
    ])("is the person's beside %s, whose code is typed either way", async (_, change, why) => {
      change();
      const waits = codeWaits("sms");
      const { h, reach, report } = await begin("reconciling", {
        waits,
        learned: known(mail, sentCode),
        username: async () => "person@example.com",
      });
      expect(clicks()).toEqual(["login"]);
      expect(waits.removeCodeWait).not.toHaveBeenCalled();
      expect(
        report.mock.calls.flatMap(([value]) =>
          value.type === "handler" && value.outcome === "not-shown" ? [value.why] : [],
        ),
      ).toContain(why);
      show(pages["next"]);
      await h.hello({ documentId: "verify" }, false);
      await reach("authenticated");
      expect(channels(waits)).toEqual(["any"]);
      expect(clicks()).toEqual(["login", "confirm"]);
    });

    it("gives way to an authenticator app's button for an item that has its code", async () => {
      const shown = { ...pages, login: { path: "/address", present: ["next", "app"] } };
      await run("reconciling", {
        waits: codeWaits(),
        learned: known(mail, app, sentCode),
        totp: true,
        after: { ...shown, app: { path: "/app", present: ["unknown"] } },
      });
      expect(clicks()).toEqual(["login", "app"]);
    });

    it("is not pressed without a wait for the mail", async () => {
      expect(await run("watching", { learned: known(mail, sentCode) })).toEqual([
        ["email-code", "no-code-wait"],
      ]);
      expect(clicks()).toEqual(["login"]);
    });
  });

  // Two addresses or more: the choice is the person's, and the code after it is still typed
  // (owner, 2026-12-24).
  describe("after the person chose where the code goes", () => {
    /** The person pressed the page's own buttons: the code's page, in a new document. */
    const personChooses = async (h: Awaited<ReturnType<typeof begin>>["h"], path = "/verify") => {
      show({ path, present: ["code", "confirm"] });
      describeCodePage(path);
      await h.hello({ documentId: "verify" }, false);
    };
    beforeEach(() => {
      fake.state.destinations = new Set();
      describeAddressPage("/signin");
    });
    const challenge: LoginGeneration["judge"] = async (...args) => {
      args[4]?.();
      return { verdict: "challenge" };
    };

    it("types and submits the code on the page after it", async () => {
      const waits = codeWaits();
      const { h, handlers, reach } = await begin("watching", { waits, judge: challenge });
      expect(clicks()).toEqual(["login"]);
      expect(waits.awaitCodeWait).not.toHaveBeenCalled();
      expect(waits.removeCodeWait).not.toHaveBeenCalled();
      await personChooses(h);
      await reach("authenticated");
      expect(clicks()).toEqual(["login", "confirm"]);
      expect(handlers()).toEqual([
        ["code-destination", "not-shown"],
        ["sent-code", "entered"],
      ]);
      expect(executed().flatMap((entry) => entry.codeChosen ?? [])).toEqual(["person", "person"]);
      expect(waits.registerCodeWait).toHaveBeenCalledOnce();
      expect(waits.ackCodeWait).toHaveBeenCalledOnce();
    });

    it("types a text message's code where the recipe only knows a page that mails it", async () => {
      const waits = codeWaits("sms");
      const learned = parseLoginRecipe({ ...bank, handlers: [destination] });
      const known = parseLoginRecipe({ ...bank, revision: learned.revision + 1 });
      const { h, reach } = await begin("watching", { waits, judge: challenge, learned });
      // The one for a mail alone, from before the password, gave way before the person chose.
      expect(waits.registerCodeWait.mock.calls.map(([wait]) => wait.channel)).toEqual([
        "email",
        "any",
      ]);
      expect(waits.removeCodeWait.mock.calls.map(([{ id }]) => id)).toEqual(["synthetic-wait-1"]);
      h.recipes.recipe.mockResolvedValue(known);
      await personChooses(h);
      await reach("authenticated");
      expect(clicks()).toEqual(["login", "confirm"]);
    });

    it("does so on a first login, whose pages the judge learns", async () => {
      const waits = codeWaits();
      const { handlers: _handlers, ...none } = bank;
      const learned = parseLoginRecipe({ ...none, revision: 1 });
      const first = parseLoginRecipe({ ...bank, handlers: [destination], revision: 2 });
      const second = parseLoginRecipe({ ...bank, revision: 3 });
      const judge: LoginGeneration["judge"] = async (...args) => {
        args[4]?.();
        const { path } = args[3] as { path: string };
        return { verdict: "challenge", recipe: path === "/address" ? first : second };
      };
      const { h, reach } = await begin("watching", { waits, judge, learned });
      // Before the person chose: the code comes only after that.
      expect(waits.registerCodeWait).toHaveBeenCalledOnce();
      h.recipes.recipe.mockResolvedValue(first);
      await personChooses(h);
      await reach("authenticated");
      expect(clicks()).toEqual(["login", "confirm"]);
    });

    it("types nothing on a page that names an authenticator app", async () => {
      const waits = codeWaits();
      const { h } = await begin("watching", { waits, judge: challenge });
      fake.state.appCode = new Set(["code"]);
      await personChooses(h);
      await vi.advanceTimersByTimeAsync(130_000);
      expect(clicks()).toEqual(["login"]);
      expect(waits.awaitCodeWait).not.toHaveBeenCalled();
      expect(waits.removeCodeWait).toHaveBeenCalledOnce();
    });

    // Whatever leaves the code's page to the person, the wait ends on the service, so it
    // claims no later code of theirs.
    it.each<[string, Awaited<ReturnType<CodeWaits["awaitCodeWait"]>>]>([
      ["the wait expired", { status: "expired" }],
      ["the wait failed", { status: "failed", error: "too-many-requests" }],
    ])("ends the wait once the code's page was entered and %s", async (_, answer) => {
      const waits = codeWaits();
      waits.awaitCodeWait.mockResolvedValue(answer);
      const { h, handlers } = await begin("watching", { waits, judge: challenge });
      await personChooses(h);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(handlers()).toContainEqual(["sent-code", "entered"]);
      expect(waits.removeCodeWait).toHaveBeenCalledOnce();
      await h.hello({ documentId: "verify-again" }, false);
      await vi.advanceTimersByTimeAsync(130_000);
      expect(clicks()).toEqual(["login"]);
      expect(waits.registerCodeWait).toHaveBeenCalledOnce();
    });

    it("types nothing after the person typed a code there", async () => {
      const waits = codeWaits();
      const { h } = await begin("watching", { waits, judge: challenge });
      // Typed while the page settled, so the code's input is not empty.
      fake.state.unusable = new Set(["code"]);
      fake.state.typedCode = new Set(["code"]);
      await personChooses(h);
      await vi.advanceTimersByTimeAsync(30_000);
      expect(waits.removeCodeWait).toHaveBeenCalledOnce();
      // The site refused it and asks again.
      fake.state.unusable = new Set();
      fake.state.typedCode = new Set();
      await h.hello({ documentId: "verify-again" }, false);
      await vi.advanceTimersByTimeAsync(130_000);
      expect(clicks()).toEqual(["login"]);
      expect(waits.registerCodeWait).toHaveBeenCalledOnce();
    });

    // Without a judge the result settles as unknown rather than watched.
    it.each<["watching" | "reconciling", Options]>([
      ["watching", { judge: challenge }],
      ["reconciling", {}],
      ["watching", { judge: challenge, early: true }],
      ["reconciling", { early: true }],
    ])("registers no other wait once the person stopped it (%s, %o)", async (state, options) => {
      const { early } = options;
      const waits = codeWaits();
      const { h } = await begin(state, { waits, ...options });
      if (!early) expect(await h.login.handle(stop, popup)).toEqual({ ok: true });
      await h.hello({ documentId: "address-again" }, false);
      await vi.advanceTimersByTimeAsync(130_000);
      fake.state.codeSent = new Set(["code"]);
      await personChooses(h);
      await vi.advanceTimersByTimeAsync(130_000);
      expect(clicks()).toEqual(["login"]);
      expect(waits.registerCodeWait).toHaveBeenCalledOnce();
      expect(waits.removeCodeWait).toHaveBeenCalledOnce();
    });

    it("types nothing after a code the person sent before the page was read", async () => {
      // A watched page is read only once it settled; a settled login enters it at once.
      const waits = codeWaits();
      const { h } = await begin("watching", { waits, judge: challenge });
      await personChooses(h);
      await vi.advanceTimersByTimeAsync(500);
      const watch = fake.state.messages.find((entry) => entry.type === "login.sent-code.watch");
      expect(watch).toMatchObject({ path: "/verify" });
      expect(watch).not.toHaveProperty("target");
      const typed = { version: 1, type: "login.document.code-typed", token: "synthetic-token" };
      await h.login.handle(typed, sender({ documentId: "verify" }));
      expect(waits.removeCodeWait).toHaveBeenCalledOnce();
      // The site refused it, and asks again in a new document.
      await h.hello({ documentId: "verify-again" }, false);
      await vi.advanceTimersByTimeAsync(130_000);
      expect(clicks()).toEqual(["login"]);
      expect(waits.registerCodeWait).toHaveBeenCalledOnce();
    });

    it("types the code of a login whose result settled as unknown", async () => {
      const { h, reach } = await begin("reconciling", { waits: codeWaits() });
      await personChooses(h);
      await reach("authenticated");
      expect(clicks()).toEqual(["login", "confirm"]);
    });

    it("types it after the page that asks where was loaded again", async () => {
      const { h, reach } = await begin("watching", { waits: codeWaits(), judge: challenge });
      await h.hello({ documentId: "address-again" }, false);
      await vi.advanceTimersByTimeAsync(30_000);
      await personChooses(h);
      await reach("authenticated");
      expect(clicks()).toEqual(["login", "confirm"]);
    });

    it("types it where both pages share a path", async () => {
      const waits = codeWaits();
      const learned = parseLoginRecipe({
        ...bank,
        handlers: [destination, { ...sentCode, path: "/address" }],
      });
      const { h, reach } = await begin("watching", { waits, judge: challenge, learned });
      expect(waits.removeCodeWait).not.toHaveBeenCalled();
      await personChooses(h, "/address");
      await reach("authenticated");
      expect(clicks()).toEqual(["login", "confirm"]);
    });

    it("ends the wait with the tab", async () => {
      const waits = codeWaits();
      await begin("watching", { waits, judge: challenge });
      for (const listener of fake.state.removed) listener(1);
      await vi.advanceTimersByTimeAsync(1_000);
      expect(waits.removeCodeWait).toHaveBeenCalledOnce();
    });

    it("leaves the code to the person without a wait for it", async () => {
      const { h } = await begin("watching", { judge: challenge });
      await personChooses(h);
      await vi.advanceTimersByTimeAsync(130_000);
      expect(clicks()).toEqual(["login"]);
    });

    it("ends the wait of a page left to the person for another reason", async () => {
      const waits = codeWaits();
      fake.state.destinations = new Set(["next"]);
      fake.state.disabled = new Set();
      const after = { ...pages, login: { path: "/address", present: ["other"] } };
      const { h } = await begin("watching", { waits, judge: challenge, after });
      expect(waits.removeCodeWait).toHaveBeenCalledOnce();
      await personChooses(h);
      await vi.advanceTimersByTimeAsync(130_000);
      expect(clicks()).toEqual(["login"]);
    });
  });
});
