import { afterEach, describe, expect, it, vi } from "vitest";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { app, code, mfa, movedCodeFixture } = await import("./moved-code-fixture");
const {
  recipe,
  quiet,
  asking,
  attempt,
  did,
  executed,
  submitted,
  moveTo,
  movedCode,
  sender,
  authorize,
} = movedCodeFixture(fake);
type H = Awaited<ReturnType<typeof submitted>>["h"];

// ADR 0022 amendment of 2026-12-25 (owner's decision of that day at 14:29 UTC).
describe("the authenticator app's code on another origin of a login's site", () => {
  afterEach(() => {
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });
  const typedAndSent = [`totp ${code}`, "press Verify"];
  const ended = { state: "blocked", outcome: "left-origin" };
  const signedIn = { state: "authenticated", outcome: "authenticated" };
  /** The press has the tab load `url`, as a page that posts its form does. */
  const pressLoads =
    (url: string, signs = quiet) =>
    (step: { kind: string }, h: H) => {
      if (step.kind === "click") void moveTo(h, url, "next-document", signs);
    };

  it("types and sends the code where the recipe knows it, without the judge", async () => {
    const { h, judge, outcomes, codeReads } = await submitted({ acts: pressLoads(`${app}/home`) });
    expect(await moveTo(h, mfa, "mfa-document")).toEqual({ ok: false, reason: "stale-document" });
    await vi.waitFor(() => expect(attempt()).toMatchObject(signedIn));
    expect(did()).toEqual(typedAndSent);
    // The page checks its words, its inputs and the account it shows itself.
    expect(executed()).toEqual([
      expect.objectContaining({ codeStart: "moved-totp", code: { submit: movedCode.target } }),
      expect.objectContaining({ codeStart: "moved-totp", codeSubmit: true }),
    ]);
    expect(outcomes()).toEqual(["held", "typed kept", "sent pressed"]);
    expect(judge).not.toHaveBeenCalled();
    expect(codeReads()).toBe(1);
  });

  it("asks the judge once about a page the recipe does not know", async () => {
    const { h, judge, outcomes } = await submitted({
      runs: recipe,
      acts: pressLoads(`${app}/home`),
    });
    await moveTo(h, mfa, "mfa-document");
    await vi.waitFor(() => expect(attempt()).toMatchObject(signedIn));
    expect(did()).toEqual(typedAndSent);
    expect(outcomes()).toEqual(["held", "typed learned", "sent pressed"]);
    expect(judge).toHaveBeenCalledTimes(1);
    // The judge is asked about the page; neither the code nor the username goes with it.
    expect(JSON.stringify(judge.mock.calls)).not.toMatch(/012345|holder@mail/u);
    expect(judge.mock.calls[0]![3]).toMatchObject({ origin: app, path: "/auth/mfa" });
  });

  it("completes when the page went away before it answered the press", async () => {
    const { h, outcomes } = await submitted({
      acts: async (step, at) => {
        if (step.kind !== "click") return;
        void moveTo(at, "https://login.example/home", "home-document", quiet);
        throw new Error("The message channel closed before a response was received.");
      },
    });
    await moveTo(h, mfa, "mfa-document");
    await vi.waitFor(() => expect(attempt()).toMatchObject(signedIn));
    expect(did()).toEqual(typedAndSent);
    expect(outcomes()).toEqual(["held", "typed kept", "sent pressed"]);
  });

  it("presses nothing on a page that sent the code itself", async () => {
    const { h, outcomes } = await submitted({
      acts: (_step, at) => {
        fake.state.executeReply = { ok: false, reason: "submitted", mutation: "possible" };
        void moveTo(at, `${app}/home`, "home-document", quiet);
      },
    });
    await moveTo(h, mfa, "mfa-document");
    await vi.waitFor(() => expect(attempt()).toMatchObject(signedIn));
    expect(did()).toEqual([`totp ${code}`]);
    expect(outcomes()).toEqual(["held", "typed kept", "sent page"]);
  });

  describe("on a page that takes the code without a new document", () => {
    const inPlace = (moved: boolean, signs: Parameters<typeof moveTo>[3]) => ({
      acts: (step: { kind: string }) => {
        if (step.kind !== "click") return;
        fake.state.signs = signs;
        if (moved) fake.state.tabUrls[1] = `${app}/home`;
        fake.state.codeGone = () => ({ ok: true, moved });
      },
    });
    it("completes once it is quiet on another path", async () => {
      const { h, outcomes } = await submitted(inPlace(true, quiet));
      await moveTo(h, mfa, "mfa-document");
      await vi.waitFor(() => expect(attempt()).toMatchObject(signedIn));
      expect(outcomes()).toEqual(["held", "typed kept", "sent pressed", "signed-in"]);
    });
    it("completes on the same path once it shows the account's username", async () => {
      const { h, outcomes } = await submitted(inPlace(false, { ...quiet, username: true }));
      await moveTo(h, mfa, "mfa-document");
      await vi.waitFor(() => expect(attempt()).toMatchObject(signedIn));
      expect(outcomes().at(-1)).toBe("signed-in");
    });
    it("does not complete where it only hid the form", async () => {
      const { h, outcomes } = await submitted(inPlace(false, quiet));
      await moveTo(h, mfa, "mfa-document");
      await vi.waitFor(() => expect(attempt()).toMatchObject(ended));
      expect(outcomes().at(-1)).toBe("unanswered timeout");
      expect(did()).toEqual(typedAndSent);
    });
  });

  describe("types no second code", () => {
    it("where the page asks again in a new document", async () => {
      const { h } = await submitted({ acts: pressLoads(`${mfa}?error=1`, asking) });
      await moveTo(h, mfa, "mfa-document");
      await vi.waitFor(() => expect(attempt()).toMatchObject(ended));
      expect(did()).toEqual(typedAndSent);
    });
    it("where another origin of the site asks next", async () => {
      const { h } = await submitted({
        acts: pressLoads("https://accounts.login.example/auth/mfa", asking),
      });
      await moveTo(h, mfa, "mfa-document");
      await vi.waitFor(() => expect(attempt()).toMatchObject(ended));
      expect(did()).toEqual(typedAndSent);
    });
    it("where the page keeps asking in place, or announces again", async () => {
      const { h, outcomes, codeReads } = await submitted();
      fake.state.codeGone = () =>
        new Promise((resolve) => setTimeout(() => resolve({ ok: false }), 5_000));
      await moveTo(h, mfa, "mfa-document");
      await vi.waitFor(() => expect(outcomes()).toContain("sent pressed"));
      await moveTo(h, mfa, "mfa-document");
      await vi.waitFor(() => expect(attempt()).toMatchObject(ended));
      expect(outcomes().at(-1)).toBe("unanswered timeout");
      expect(did()).toEqual(typedAndSent);
      expect(codeReads()).toBe(1);
      // The page that took the code stays the person's: it is not told to start over.
      expect(fake.state.reconnects).toEqual([]);
    });
  });

  it("moves on with the tab before the code is typed", async () => {
    const { h, judge, outcomes } = await submitted({ acts: pressLoads(`${app}/home`) });
    const original = h.fields.getMockImplementation()!;
    // The first page leaves while the login's username is read for it.
    h.fields.mockImplementationOnce(async (...args) => {
      await moveTo(h, mfa, "mfa-document");
      return original(...args);
    });
    await moveTo(h, `${app}/auth/start`, "start-document");
    await vi.waitFor(() => expect(attempt()).toMatchObject(signedIn));
    expect(did()).toEqual(typedAndSent);
    expect(outcomes()).toEqual(["held", "held", "typed kept", "sent pressed"]);
    expect(judge).not.toHaveBeenCalled();
  });

  it("keeps frames of the page from ending the login or starting one", async () => {
    const frames: unknown[] = [];
    const { h } = await submitted({
      acts: async (step, at) => {
        if (step.kind === "fill") frames.push(await at.hello(frame));
        else pressLoads(`${app}/home`)(step, at);
      },
    });
    const frame = {
      frameId: 3,
      documentId: "frame-document",
      url: "https://login.example/signin",
      tab: { id: 1, incognito: false, url: mfa },
    };
    await moveTo(h, mfa, "mfa-document");
    await vi.waitFor(() => expect(attempt()).toMatchObject(signedIn));
    expect(frames).toEqual([expect.objectContaining({ ok: false })]);
    expect(did()).toEqual(typedAndSent);
  });

  it("lets only the page that holds the login, with its token, type the code", async () => {
    const answers: unknown[] = [];
    const { h } = await submitted({
      acts: async (step, at) => {
        if (step.kind !== "fill") return pressLoads(`${app}/home`)(step, at);
        const { operation } = executed()[0]!;
        const ask = (from: Record<string, unknown>) => authorize(at, operation, from);
        answers.push(
          await ask({ documentId: "other-document" }),
          await ask({ frameId: 2 }),
          await ask({ url: "https://elsewhere.example/auth/mfa" }),
          await ask({ tab: { id: 2, incognito: false } }),
          await at.login.handle(
            {
              version: 1,
              type: "login.operation.authorize",
              token: "other-token",
              attemptId: operation.attemptId,
              operationId: operation.operationId,
            },
            sender({ documentId: "mfa-document", url: mfa }),
          ),
        );
      },
    });
    await moveTo(h, mfa, "mfa-document");
    await vi.waitFor(() => expect(attempt()).toMatchObject(signedIn));
    expect(answers).toEqual([false, false, false, false, false]);
  });
});
