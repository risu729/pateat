import { describe, expect, it, vi } from "vitest";
import { WATCH_SETTLE_MS } from "../runtime/constants";
import { HELD_CLICK_WAIT_MS } from "../wire";
import type { StepMessage } from "./code-start-fixture";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { codeStartFixture } = await import("./code-start-fixture");
const {
  origin,
  target,
  setPause,
  sentHandler,
  totpHandler,
  withCode,
  executes,
  executed,
  refusals,
  codePage,
  holds,
  popup,
  shows,
  start,
  settled,
  until,
  inTab,
  pass,
  status,
} = codeStartFixture(fake);

// How a login that started at a code page ends, and what its site's hold does then (ADR
// 0049 amendment of 2026-12-24).

describe("a code the site refuses at a login's start (ADR 0049 amendment of 2026-12-24)", () => {
  /** The code page shows again after the press, with `shown` as before it. */
  const refuses = (shown: string[]) =>
    shows("/verify", shown, { confirm: { path: "/verify", shown } });

  it.each(["sent-code", "totp"])(
    "is not answered again by itself at a %s handler",
    async (kind) => {
      refuses(codePage);
      const run = start([withCode([kind === "totp" ? totpHandler : sentHandler])]);
      expect(await run.handlerHello(kind, inTab(1, "first"))).toEqual({ ok: true });
      await vi.waitFor(() => expect(executes()).toHaveLength(2));
      // The same tab's next page, the page after it, and another tab show the code page.
      await run.handlerHello(kind, inTab(1, "again"));
      await settled({ state: "watching", outcome: "challenge" });
      await run.handlerHello(kind, inTab(1, "again-2"));
      await run.handlerHello(kind, inTab(2, "elsewhere"));
      expect(refusals(run.reports)).toContain("not-started handler-held");
      expect(executes()).toHaveLength(2);
      expect(run.waits.awaitCodeWait).toHaveBeenCalledTimes(kind === "totp" ? 0 : 1);
      expect(status()).toMatchObject([{ state: "watching", submissions: 1 }]);
    },
    20_000,
  );

  describe("on a page that shows the recipe's signed-in marker all the while (#2063)", () => {
    const marked = [...codePage, "authenticated"];
    const used = withCode([sentHandler]);
    const begin = async () => {
      const run = start([used]);
      run.h.recipes.routes.mockResolvedValue([used]);
      expect(await run.handlerHello("sent-code", inTab(1, "first"))).toEqual({ ok: true });
      return run;
    };

    /** The press of the button loads a new page, so the document itself never answers. */
    const pressLeaves = (next?: () => void) => {
      const pressed = fake.state.onExecute!;
      fake.state.onExecute = async (message, tabId) => {
        await pressed(message, tabId);
        if ((message as unknown as StepMessage).operation.step.kind !== "click") return;
        next?.();
        fake.state.gone.add("first");
        throw new Error("Could not establish connection. Receiving end does not exist.");
      };
    };

    it("goes on, types the code and signs in once the code page is gone", async () => {
      shows("/verify", marked);
      await begin();
      await settled({ state: "authenticated" });
      expect(executed()).toEqual(["sent-code:482913", "click:confirm"]);
    }, 20_000);

    it("does not end signed in while the code page stays in place", async () => {
      vi.useFakeTimers();
      refuses(marked);
      await begin();
      await until(() => executes().length === 2);
      // Left unjudged while the button shows, as the site may still check the code.
      await vi.advanceTimersByTimeAsync(HELD_CLICK_WAIT_MS / 2);
      expect(status()).toMatchObject([{ state: "awaiting-result" }]);
      await until(() => status()[0]?.["state"] !== "awaiting-result");
      expect(status()).toMatchObject([{ state: "watching", outcome: "challenge" }]);
    }, 20_000);

    it("does not end signed in while a loader shows in place of the code page", async () => {
      vi.useFakeTimers();
      // The press hides the form for a while, and the marker shows alone in the loaded page.
      shows("/verify", marked, { confirm: { path: "/verify", shown: ["authenticated"] } });
      await begin();
      await until(() => executes().length === 2);
      await vi.advanceTimersByTimeAsync(2_000);
      expect(["awaiting-result", "reconciling"]).toContain(status()[0]?.["state"]);
      fake.state.present = new Set(marked);
      await until(() => status()[0]?.["state"] === "watching");
      expect(status()).toMatchObject([{ outcome: "challenge", submissions: 1 }]);
      expect(executes()).toHaveLength(2);
    }, 20_000);

    it("does not answer the refused code again on the tab's next page", async () => {
      vi.useFakeTimers();
      refuses(marked);
      const run = await begin();
      await until(() => executes().length === 2);
      await run.handlerHello("sent-code", inTab(1, "again"));
      await until(() => status()[0]?.["state"] === "watching");
      await vi.advanceTimersByTimeAsync(5_000);
      expect(status()).toMatchObject([{ state: "watching", outcome: "challenge" }]);
      expect(executed()).toEqual(["sent-code:482913", "click:confirm"]);
    }, 20_000);

    it.each([
      ["the site refused its code", ["sent-code:482913", "click:confirm"]],
      ["its wait for the mail expired", []],
    ])(
      "stays the person's on every reload after %s",
      async (_, sent) => {
        vi.useFakeTimers();
        refuses(marked);
        const run = start([used]);
        run.h.recipes.routes.mockResolvedValue([used]);
        if (!sent.length) run.waits.awaitCodeWait.mockResolvedValue({ status: "expired" });
        expect(await run.handlerHello("sent-code", inTab(1, "first"))).toEqual({ ok: true });
        await until(() => status()[0]?.["state"] === "watching");
        expect(status()).toMatchObject([{ outcome: "challenge", submissions: sent.length / 2 }]);
        const [held] = holds();
        expect(held).toMatchObject({ site: "login.example", left: "watched" });
        for (const reload of ["reloaded", "reloaded-2"]) {
          // eslint-disable-next-line no-await-in-loop
          await run.handlerHello("sent-code", inTab(1, reload));
          // The reload is read until the watch's bound.
          // eslint-disable-next-line no-await-in-loop
          await vi.advanceTimersByTimeAsync(WATCH_SETTLE_MS + 1_000);
          expect(status()).toMatchObject([
            { state: "watching", outcome: "challenge", document: { documentId: reload } },
          ]);
          expect(holds()).toEqual([held]);
          expect(executed()).toEqual(sent);
        }
        expect(run.waits.registerCodeWait).toHaveBeenCalledOnce();
      },
      20_000,
    );

    describe("as its next document loads", () => {
      /** A login whose press led to a document still loading, with its marker alone shown. */
      async function loading() {
        vi.useFakeTimers();
        shows("/verify", marked, { confirm: { path: "/verify", shown: ["authenticated"] } });
        pressLeaves(() => {
          fake.state.loaded = false;
        });
        const run = await begin();
        await until(() => executes().length === 2);
        await run.h.hello(inTab(1, "next"), false);
        await vi.advanceTimersByTimeAsync(1_000);
        expect(status()).toMatchObject([
          { state: "reconciling", document: { documentId: "next" } },
        ]);
        expect(holds()).toHaveLength(1);
      }

      it("signs in once it loaded without the code's field", async () => {
        await loading();
        fake.state.loaded = true;
        await until(() => status()[0]?.["state"] !== "reconciling");
        expect(status()).toMatchObject([{ state: "authenticated" }]);
        expect(status()[0]).not.toHaveProperty("unconfirmed");
        expect(holds()).toHaveLength(1);
      }, 20_000);

      it("is left to the person once it loaded with the code's field", async () => {
        await loading();
        fake.state.present = new Set(marked);
        fake.state.loaded = true;
        await until(() => status()[0]?.["state"] !== "reconciling");
        expect(status()).toMatchObject([{ state: "watching", outcome: "challenge" }]);
        expect(holds()).toHaveLength(1);
        expect(executes()).toHaveLength(2);
      }, 20_000);

      it("signs in a watched login only once a later document loaded", async () => {
        vi.useFakeTimers();
        refuses(marked);
        const run = await begin();
        await until(() => status()[0]?.["state"] === "watching");
        shows("/verify", ["authenticated"]);
        fake.state.loaded = false;
        await run.h.hello(inTab(1, "next"), false);
        await vi.advanceTimersByTimeAsync(1_000);
        expect(status()).toMatchObject([{ state: "watching", document: { documentId: "next" } }]);
        fake.state.loaded = true;
        await until(() => status()[0]?.["state"] === "authenticated");
        expect(holds()).toHaveLength(1);
      }, 20_000);
    });

    it("does not end signed in when the code page loads again", async () => {
      refuses(marked);
      const run = start([used]);
      run.h.recipes.routes.mockResolvedValue([used]);
      pressLeaves();
      expect(await run.handlerHello("sent-code", inTab(1, "first"))).toEqual({ ok: true });
      await vi.waitFor(() => expect(executes()).toHaveLength(2));
      await run.handlerHello("sent-code", inTab(1, "again"));
      await vi.waitFor(
        () => expect(["watching", "authenticated", "blocked"]).toContain(status()[0]?.["state"]),
        { timeout: 10_000 },
      );
      expect(status()).toMatchObject([{ state: "watching", outcome: "challenge" }]);
      expect(executes()).toHaveLength(2);
    }, 20_000);

    it.each([
      ["with its field", []],
      ["with several such fields", ["code"]],
    ])(
      "does not end signed in when another path asks again %s",
      async (_, ambiguous) => {
        shows("/verify", marked, { confirm: { path: "/verify/retry", shown: marked } });
        const run = await begin();
        await vi.waitFor(() => expect(executes()).toHaveLength(2));
        fake.state.ambiguous = new Set(ambiguous);
        fake.state.pageUrl = `${origin}/verify/retry`;
        await run.h.hello(inTab(1, "retry"), false);
        // It settles as unknown and is watched (ADR 0027), or signs in.
        await until(
          () => status()[0]?.["settled"] === true || status()[0]?.["state"] === "authenticated",
        );
        fake.state.ambiguous = new Set();
        expect(status()).toMatchObject([{ settled: true, watch: { documentId: "retry" } }]);
        expect(holds()).toMatchObject([{ site: "login.example", left: "watched" }]);
        // The code page opened again, in the tab and in another, is the person's.
        shows("/verify", marked);
        await run.handlerHello("sent-code", inTab(1, "again"));
        await until(() => ["watching", "authenticated"].includes(String(status()[0]?.["state"])));
        await run.handlerHello("sent-code", inTab(2, "elsewhere"));
        expect(refusals(run.reports)).toContain("not-started handler-held");
        expect(executes()).toHaveLength(2);
        expect(status()).toMatchObject([{ state: "watching", submissions: 1 }]);
      },
      20_000,
    );
  });
});

describe("two code pages at once (ADR 0049 amendment of 2026-12-24)", () => {
  it.each(["sent-code", "totp"])(
    "starts one login of two tabs that announce a %s page together",
    async (kind) => {
      if (kind === "totp") fake.state.codeSent = new Set();
      const run = start([withCode([kind === "totp" ? totpHandler : sentHandler])]);
      const answers = await Promise.all([
        run.handlerHello(kind, inTab(1, "first")),
        run.handlerHello(kind, inTab(2, "second")),
      ]);
      expect(answers.filter((answer) => (answer as { ok: boolean }).ok)).toHaveLength(1);
      await settled({ state: "authenticated" });
      expect(executed()).toEqual([
        kind === "totp" ? "totp:012345" : "sent-code:482913",
        "click:confirm",
      ]);
      expect(refusals(run.reports)).toEqual(["not-started handler-held"]);
    },
    20_000,
  );
});

describe("a login that still waits for its mail as its page reloads (ADR 0092)", () => {
  it("drops the hold and starts once more, and not after a second reload", async () => {
    const run = start([withCode([sentHandler])]);
    run.waits.awaitCodeWait.mockImplementation(() => new Promise(() => undefined));
    expect(await run.handlerHello("sent-code", inTab(1, "first"))).toEqual({ ok: true });
    await vi.waitFor(() => expect(run.waits.awaitCodeWait).toHaveBeenCalledTimes(1));
    const [first] = status();
    expect(await run.handlerHello("sent-code", inTab(1, "reloaded"))).toEqual({ ok: true });
    await vi.waitFor(() => expect(run.waits.awaitCodeWait).toHaveBeenCalledTimes(2));
    expect(status()).toMatchObject([{ startHandler: 0, restarted: true }]);
    expect(status()[0]!["id"]).not.toBe(first!["id"]);
    expect(holds()).toMatchObject([{ attemptId: status()[0]!["id"] }]);
    expect(refusals(run.reports)).toEqual([]);
    await run.handlerHello("sent-code", inTab(1, "reloaded-2"));
    expect(refusals(run.reports)).toEqual(["no-route handler-start:fill-only"]);
    expect(run.waits.awaitCodeWait).toHaveBeenCalledTimes(2);
    expect(status()).toEqual([]);
    expect(holds()).toEqual([]);
    expect(executes()).toEqual([]);
  }, 20_000);
});

describe("a login whose site asks for a mailed code after its TOTP (ADR 0049 of 2026-12-24)", () => {
  it("keeps the hold and submits no other TOTP once the tab is back at its page", async () => {
    const mailHandler = {
      ...sentHandler,
      path: "/verify/mail",
      field: target("mailed"),
      target: target("confirm-mailed"),
    };
    fake.state.codeSent = new Set(["mailed"]);
    shows("/verify", codePage, {
      confirm: { path: "/verify/mail", shown: ["mailed", "confirm-mailed"] },
    });
    const run = start([withCode([totpHandler, mailHandler], { maxSubmissions: 2 })]);
    run.waits.awaitCodeWait.mockImplementation(() => new Promise(() => undefined));
    expect(await run.handlerHello("totp", inTab(1, "first"))).toEqual({ ok: true });
    await vi.waitFor(() => expect(run.waits.awaitCodeWait).toHaveBeenCalledOnce());
    const [login] = status();
    expect(login).toMatchObject({ submissions: 1, stepCount: 6 });
    shows("/verify", codePage);
    await run.handlerHello("totp", inTab(1, "back"));
    expect(run.reports).toContainEqual(
      expect.objectContaining({ type: "attempt", reason: "code-page-left" }),
    );
    expect(holds()).toMatchObject([{ attemptId: login!["id"] }]);
    // Nor does another tab's page, or the tab's next one.
    await run.handlerHello("totp", inTab(2, "elsewhere"));
    await run.handlerHello("totp", inTab(1, "back-2"));
    expect(refusals(run.reports)).toContain("not-started handler-held");
    expect(status()).toEqual([]);
    expect(executed()).toEqual(["totp:012345", "click:confirm"]);
  }, 20_000);
});

describe("the hold of a login ended by its tab's next page (ADR 0049 of 2026-12-24)", () => {
  const used = withCode([sentHandler, totpHandler]);

  /** A code login whose page answers nothing more, 8 minutes after it started. */
  async function unanswered() {
    shows("/verify", codePage, {});
    const run = start([used]);
    run.waits.awaitCodeWait.mockImplementation(() => new Promise(() => undefined));
    expect(await run.handlerHello("sent-code", inTab(1, "first"))).toEqual({ ok: true });
    await vi.waitFor(() => expect(run.waits.awaitCodeWait).toHaveBeenCalledOnce());
    pass(8);
    return status()[0]!["id"];
  }

  it.each(["a pause of the site", "a change of its recipe"])(
    "starts its 10 minutes again at %s",
    async (cause) => {
      const id = await unanswered();
      // A restarted worker, which no longer runs the login.
      const paused = cause === "a pause of the site";
      const next = start([paused ? used : withCode([sentHandler, totpHandler], { revision: 2 })]);
      fake.state.openTabs = [1];
      if (paused) await setPause(next.h, true);
      await next.handlerHello("sent-code", inTab(1, "next"));
      const ended = Date.now();
      expect(next.reports).toContainEqual(
        expect.objectContaining({
          type: "attempt",
          outcome: "policy-changed",
          cause: paused ? "paused" : "recipe-changed",
        }),
      );
      expect(holds()).toMatchObject([{ attemptId: id, left: "ended", at: ended }]);
      if (paused) await setPause(next.h, false);
      pass(9);
      await next.handlerHello("totp", inTab(2, "second"));
      expect(refusals(next.reports)).toContain("not-started handler-held");
      expect(executes()).toEqual([]);
      pass(2);
      expect(await next.handlerHello("totp", inTab(3, "third"))).toEqual({ ok: true });
      await vi.waitFor(() => expect(executed()).toContain("totp:012345"));
    },
    20_000,
  );
});

describe("the hold of a login that left its page to the person (ADR 0049 of 2026-12-24)", () => {
  it("is not extended by the reports of the tab's later pages", async () => {
    const run = start([withCode([sentHandler])]);
    run.waits.awaitCodeWait.mockResolvedValue({ status: "expired" });
    expect(await run.handlerHello("sent-code", inTab(1, "first"))).toEqual({ ok: true });
    await settled({ state: "watching", outcome: "challenge" });
    const [held] = holds();
    expect(held).toMatchObject({ left: "watched" });
    pass(5);
    const before = run.reports.length;
    await run.handlerHello("sent-code", inTab(1, "later"));
    await settled({ state: "watching", document: { documentId: "later" } });
    expect(run.reports.slice(before)).toContainEqual(
      expect.objectContaining({ type: "attempt", state: "watching" }),
    );
    expect(holds()).toEqual([held]);
  }, 20_000);
});

describe("what a code login tells its page (ADR 0049 amendment of 2026-12-24)", () => {
  const kinds = [
    ["sent-code", sentHandler],
    ["totp", totpHandler],
  ] as const;

  it.each(kinds)(
    "marks the fill and the press of a login that started at its %s handler",
    async (kind, handler) => {
      const { handlerHello } = start([withCode([handler])]);
      if (kind === "totp") fake.state.codeSent = new Set();
      expect(await handlerHello(kind)).toEqual({ ok: true });
      await settled({ state: "authenticated" });
      expect(executes()).toMatchObject([
        { codeStart: kind, account: { username: "person@example.com" } },
        { codeStart: kind },
      ]);
    },
    20_000,
  );

  it.each(kinds)(
    "marks neither of a login that comes to its %s handler from the first step",
    async (kind, handler) => {
      if (kind === "totp") fake.state.codeSent = new Set();
      shows("/signin", ["password", "login"], {
        login: { path: "/verify", shown: codePage },
        confirm: { path: "/home", shown: ["authenticated"] },
      });
      const { h } = start([withCode([handler])], {
        passkeys: vi.fn(async () => ({ passkey: false, discoverable: false })),
      });
      expect(await h.hello()).toEqual({ ok: true });
      await settled({ state: "authenticated" });
      expect(executed().slice(2)).toEqual([
        kind === "totp" ? "totp:012345" : "sent-code:482913",
        "click:confirm",
      ]);
      for (const message of executes()) expect(message).not.toHaveProperty("codeStart");
    },
    20_000,
  );

  it.each([
    ["sent-code", "code-page", { state: "watching", outcome: "challenge" }],
    ["totp", "code-page", { state: "watching", outcome: "challenge" }],
    ["totp", "code-unnamed", { state: "watching", outcome: "challenge" }],
  ] as const)(
    "presses nothing once the page refuses a %s fill as %s",
    async (kind, detail, end) => {
      if (kind === "totp") fake.state.codeSent = new Set();
      fake.state.executeReply = { ok: false, reason: "value-mismatch", detail };
      const { h, handlerHello, reports } = start([
        withCode([kind === "totp" ? totpHandler : sentHandler]),
      ]);
      expect(await handlerHello(kind)).toEqual({ ok: true });
      await settled({ ...end, submissions: 0 });
      expect(executes()).toHaveLength(1);
      expect(executes()[0]).toMatchObject({ operation: { step: { kind: "fill" } } });
      expect(holds()).toHaveLength(1);
      if (kind === "totp") {
        // No wait for a mail existed, so none is logged as ended.
        expect(reports.filter((entry) => entry.type === "code-wait")).toEqual([]);
        return;
      }
      expect(reports).toContainEqual(
        expect.objectContaining({ type: "code-wait", outcome: "ended", reason: "page" }),
      );
      // The popup says why the code that came was not typed.
      expect(
        await h.login.handle(
          { version: 1, type: "login.status.get", tabId: 1, pageOrigin: origin },
          popup,
        ),
      ).toMatchObject({ codeNotice: { channel: "email", reason: "page" } });
    },
    20_000,
  );
});
