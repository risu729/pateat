import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { app, code, mfa, movedCodeFixture } = await import("./moved-code-fixture");
const { quiet, attempt, did, submitted, moveTo } = movedCodeFixture(fake);

// A robot check that answers in place of the authenticator app's code page on another origin
// of the login's site, or of the page after it (ADR 0029 amendment of 2026-12-30).
describe("a robot check around the code page of another origin", () => {
  afterEach(() => {
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });
  const checking = { ...quiet, captcha: true, captchaUnsolved: true, robotCheck: true };
  const signedIn = { state: "authenticated", outcome: "authenticated" };
  let ahead = 0;
  /** The clock goes ahead by `ms`, also a second time. */
  const passed = (ms: number) => {
    ahead += ms;
    if (vi.isMockFunction(Date.now)) return;
    const now = Date.now.bind(Date);
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now() + ahead);
    onTestFinished(() => {
      clock.mockRestore();
      ahead = 0;
    });
  };

  // Within the login's wait for the site, but over 30 seconds after the password, and over the
  // 60 seconds within which a code is typed without a check.
  it.each([1_000, 31_000, 100_000])(
    "types the code on the page after a check that took %i ms",
    async (ms) => {
      const { h, judge, outcomes } = await submitted({
        acts: (step, at) => {
          if (step.kind === "click") void moveTo(at, `${app}/home`, "home-document", quiet);
        },
      });
      expect(await moveTo(h, mfa, "check-document", checking)).toEqual({
        ok: false,
        reason: "stale-document",
      });
      expect(outcomes()).toEqual([]);
      expect(did()).toEqual([]);
      passed(ms);
      await moveTo(h, mfa, "mfa-document");
      await vi.waitFor(() => expect(attempt()).toMatchObject(signedIn));
      expect(did()).toEqual([`totp ${code}`, "press Verify"]);
      expect(outcomes()).toEqual(["held", "typed kept", "sent pressed"]);
      expect(judge).not.toHaveBeenCalled();
    },
  );

  it("counts none of the time of two checks in a row", async () => {
    const { h, outcomes } = await submitted();
    await moveTo(h, mfa, "check-one", checking);
    passed(40_000);
    await moveTo(h, mfa, "check-two", checking);
    passed(40_000);
    await moveTo(h, mfa, "mfa-document");
    await vi.waitFor(() => expect(outcomes()).toContain("sent pressed"));
  });

  it("types none on a code page over 30 seconds after the check went", async () => {
    const { h, outcomes, codeReads } = await submitted();
    await moveTo(h, mfa, "check-document", checking);
    // The page after it went away before it could be read.
    fake.state.gone.add("wait-document");
    await moveTo(h, `${app}/wait`, "wait-document", quiet);
    passed(31_000);
    await moveTo(h, mfa, "mfa-document");
    await vi.waitFor(() =>
      expect(attempt()).toMatchObject({ state: "blocked", outcome: "left-origin" }),
    );
    expect(outcomes()).toEqual([]);
    expect(codeReads()).toBe(0);
  });

  it.each([10_000, 45_000, 90_000])(
    "completes on the page after a check of %i ms that followed the code",
    async (ms) => {
      const { h } = await submitted({
        acts: (step, at) => {
          if (step.kind !== "click") return;
          void moveTo(at, `${app}/home`, "check-document", checking);
          setTimeout(() => void moveTo(at, `${app}/home`, "home-document", quiet), ms);
        },
      });
      await moveTo(h, mfa, "mfa-document");
      await vi.waitFor(() => expect(attempt()?.state).toMatch(/authenticated|blocked/u));
      expect(attempt()).toMatchObject(signedIn);
      expect(did()).toEqual([`totp ${code}`, "press Verify"]);
    },
  );

  it("ends on a check after the code that never passes, with the wait for the site", async () => {
    let checkedAt = 0;
    const { h } = await submitted({
      acts: (step, at) => {
        if (step.kind !== "click") return;
        checkedAt = Date.now();
        void moveTo(at, `${app}/home`, "check-document", checking);
      },
    });
    await moveTo(h, mfa, "mfa-document");
    await vi.waitFor(() => expect(attempt()?.state).toMatch(/authenticated|blocked/u), {
      timeout: 200_000,
    });
    expect(attempt()).toMatchObject({ state: "blocked", outcome: "left-origin" });
    const lasted = Date.now() - checkedAt;
    expect(lasted).toBeGreaterThan(120_000);
    expect(lasted).toBeLessThan(155_000);
  });
});
