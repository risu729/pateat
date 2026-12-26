import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { parseLoginRecipe, type LoginOperation } from "@pateat/contracts";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { app, code, mfa, movedCodeFixture } = await import("./moved-code-fixture");
const {
  origin,
  recipe,
  known,
  movedCode,
  target,
  quiet,
  asking,
  kept,
  attempt,
  executed,
  did,
  restart,
  submitted,
  moveTo,
  judgeOf,
} = movedCodeFixture(fake);
type Setup = Awaited<ReturnType<typeof submitted>>;
type Step = LoginOperation["step"];

// ADR 0022 amendment of 2026-12-25: one code in a login, soon after its password, on a page
// that may change, go away or outlive the worker.
describe("one code for a login that moved to another origin of its site", () => {
  afterEach(() => {
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });
  const typedAndSent = [`totp ${code}`, "press Verify"];
  const ended = { state: "blocked", outcome: "left-origin" };
  const signedIn = { state: "authenticated", outcome: "authenticated" };
  let ahead = 0;
  /** So much more time passed than the timers took. */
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

  describe("counts its time from the password", () => {
    const trusting = parseLoginRecipe({
      ...known,
      steps: [
        ...known.steps,
        { kind: "click", path: "/trust", target: target("trust"), purpose: "submit" },
      ],
      maxSubmissions: 2,
    });
    /** A login whose second submitting step follows its password's after `ms`. */
    async function twice(ms: number) {
      fake.state.present = new Set(["password", "login"]);
      let trusts = false;
      const setup = await submitted({
        runs: trusting,
        own: (step) => {
          if (step.kind !== "click" || step.target.value !== "login")
            return new Promise(() => undefined);
          fake.state.observedPath = "/trust";
          fake.state.present = new Set(["trust"]);
          fake.state.onAwait = () => {
            if (!trusts) passed(ms);
            trusts = true;
          };
          return undefined;
        },
      });
      await vi.waitFor(() =>
        expect(
          fake.state.messages.filter(
            (entry) =>
              entry.type === "login.execute" && JSON.stringify(entry).includes('"value":"trust"'),
          ),
        ).toHaveLength(1),
      );
      fake.state.present = undefined;
      return setup;
    }

    it("not from a later submitting step", async () => {
      const { h, outcomes, codeReads } = await twice(20_000);
      passed(20_000);
      await moveTo(h, mfa, "mfa-document");
      await vi.waitFor(() => expect(attempt()).toMatchObject(ended));
      expect(outcomes()).toEqual([]);
      expect(codeReads()).toBe(0);
    });

    it("and holds the page within its 30 seconds after two submitting steps", async () => {
      const { h, outcomes } = await twice(10_000);
      passed(10_000);
      await moveTo(h, mfa, "mfa-document");
      await vi.waitFor(() => expect(outcomes()).toContain("sent pressed"));
    });

    it.each([
      { asked: 35_000, typed: [] as string[] },
      { asked: 25_000, typed: [`totp ${code}`] },
    ])("typing none over a minute after it (judged for $asked ms)", async ({ asked, typed }) => {
      const answer = judgeOf();
      const { h, outcomes } = await submitted({
        runs: recipe,
        judge: judgeOf().mockImplementation(async (...args) => {
          passed(asked);
          return answer(...args);
        }),
      });
      passed(27_000);
      await moveTo(h, mfa, "mfa-document");
      await vi.waitFor(() => expect(attempt()).toMatchObject(ended));
      expect(did().filter((entry) => entry.startsWith("totp"))).toHaveLength(1);
      expect(outcomes().includes("typed learned")).toBe(typed.length > 0);
    });
  });

  describe("after a worker restart", () => {
    const handled = parseLoginRecipe({
      ...known,
      handlers: [
        {
          kind: "totp",
          path: "/verify",
          field: target("own-code"),
          target: target("own-verify"),
        },
      ],
    });
    const ownCodes = () =>
      fake.state.messages.filter(
        (entry) =>
          entry.type === "login.execute" && entry.values?.some(({ slot }) => slot === "totp"),
      );
    const ownPage = () => {
      fake.state.present = new Set(["own-code", "own-verify"]);
      fake.state.appCode = new Set(["own-code"]);
    };
    /** The first worker stops with the code typed and its press unanswered, or before it. */
    async function stopped(typed: boolean) {
      const stop = vi.fn(() => {
        vi.clearAllTimers();
        return new Promise<never>(() => undefined);
      });
      const { h } = await submitted({ runs: handled, acts: stop });
      if (!typed) h.fields.mockImplementation(stop);
      void moveTo(h, mfa, "mfa-document");
      await vi.waitFor(() => expect(stop).toHaveBeenCalled());
      expect(did()).toEqual(typed ? [`totp ${code}`] : []);
      if (typed) expect(attempt()).toMatchObject({ codeTyped: true });
      expect(attempt()).not.toMatchObject({ outcome: "left-origin" });
      return restart({ runs: handled });
    }

    it("types nothing on the page that held the login", async () => {
      const later = await stopped(false);
      await moveTo(later.h, mfa, "mfa-document");
      await vi.waitFor(() => expect(attempt()).toMatchObject(ended));
      // The new worker ended it, not the timers of the one that stopped.
      expect(later.reports).toContainEqual(
        expect.objectContaining({ type: "attempt", outcome: "left-origin" }),
      );
      expect(later.outcomes()).toEqual([]);
      expect(did()).toEqual([]);
    });

    it.each([
      { typed: true, codes: 0 },
      { typed: false, codes: 1 },
    ])(
      "types $codes codes back on the login's own origin (typed before: $typed)",
      async ({ typed, codes }) => {
        const later = await stopped(typed);
        ownPage();
        await moveTo(later.h, `${origin}/verify`, "verify-document", asking);
        await vi.waitFor(() =>
          expect(later.reports).toContainEqual(expect.objectContaining({ type: "handler" })),
        );
        await new Promise((resolve) => setTimeout(resolve, 5_000));
        expect(ownCodes()).toHaveLength(codes);
      },
    );
  });

  it("types nothing when the login cannot record that it does", async () => {
    const { h, outcomes } = await submitted({
      acts: () => expect.unreachable("the page may not type"),
    });
    const { set } = fake.browser.storage.local;
    onTestFinished(() => void (fake.browser.storage.local.set = set));
    fake.browser.storage.local.set = async (values) => {
      if (JSON.stringify(values).includes("codeTyped")) throw new Error("quota");
      await set(values);
    };
    await moveTo(h, mfa, "mfa-document");
    await vi.waitFor(() => expect(outcomes()).toEqual(["held", "refused not-authorized"]));
  });

  describe("leaves the result to the next page", () => {
    const lost = () => {
      throw new Error("The message channel closed before a response was received.");
    };
    /** The tab's URL is the next page's already, which announces itself a little later. */
    const leaves = (h: Setup["h"], signs = quiet) => {
      fake.state.tabUrls[1] = `${app}/home`;
      setTimeout(() => void moveTo(h, `${app}/home`, "home-document", signs), 3_000);
    };
    it.each<{ name: string; act: (step: Step, setup: Setup) => unknown; pressed?: true }>([
      {
        name: "before the wait for the button",
        act: (step, { h }) => {
          if (step.kind !== "fill") return;
          fake.state.gone = new Set(["mfa-document"]);
          leaves(h);
        },
      },
      {
        name: "during the wait for the button",
        act: (step, { h }) => {
          if (step.kind !== "fill") return;
          fake.state.awaitReply = () => {
            fake.state.awaitReply = undefined;
            leaves(h);
            return lost();
          };
        },
      },
      {
        name: "as the wait for the button was cancelled",
        act: (step, { h }) => {
          if (step.kind !== "fill") return;
          fake.state.awaitReply = () => {
            fake.state.awaitReply = undefined;
            leaves(h);
            return { ok: false, reason: "cancelled" };
          };
        },
      },
      {
        name: "just before the press",
        pressed: true,
        act: (step, { h }) => {
          if (step.kind === "fill") fake.state.onAwait = () => leaves(h);
        },
      },
    ])("of a page that went away $name", async ({ act, pressed }) => {
      onTestFinished(() => void (fake.state.awaitReply = undefined));
      const setup: Setup = await submitted({ acts: (step) => act(step, setup) });
      await moveTo(setup.h, mfa, "mfa-document");
      await vi.waitFor(() => expect(attempt()).toMatchObject(signedIn));
      expect(setup.outcomes()).toEqual(["held", "typed kept", "sent page"]);
      expect(did()).toEqual([`totp ${code}`, ...(pressed ? ["press Verify"] : [])]);
    });

    it("of a page that moved to another path in place", async () => {
      const setup: Setup = await submitted({
        acts: (step) => {
          if (step.kind !== "fill") return;
          fake.state.tabUrls[1] = `${app}/home`;
          fake.state.signs = quiet;
          fake.state.codeGone = () => ({ ok: true, moved: true });
        },
      });
      await moveTo(setup.h, mfa, "mfa-document");
      await vi.waitFor(() => expect(attempt()).toMatchObject(signedIn));
      expect(setup.outcomes()).toEqual(["held", "typed kept", "sent page", "signed-in"]);
      // The page asks before it presses, and is refused on the new path.
      expect(did()).toEqual(typedAndSent);
    });

    it("of a page left before the code, while that one is still read", async () => {
      const { h, outcomes } = await submitted({
        runs: recipe,
        judge: judgeOf().mockImplementation(async () => {
          // The next page is still being read when the held one's judge answers.
          void moveTo(h, `${app}/home`, "home-document", quiet);
          await new Promise((resolve) => setTimeout(resolve, 100));
          return { verdict: "challenge" };
        }),
      });
      await moveTo(h, mfa, "mfa-document");
      await vi.waitFor(() => expect(attempt()).toMatchObject(signedIn));
      expect(outcomes()).toEqual(["held"]);
      expect(did()).toEqual([]);
    });
  });

  describe("when its page announces itself again", () => {
    it("proves nothing by a form that is only hidden after the press", async () => {
      const answers: unknown[] = [];
      const { h, outcomes } = await submitted({
        acts: (step, at) => {
          if (step.kind !== "click") return;
          fake.state.signs = quiet;
          fake.state.codeGone = () => ({ ok: true, moved: false });
          setTimeout(
            async () => void answers.push(await moveTo(at, mfa, "mfa-document", quiet)),
            2_000,
          );
        },
      });
      await moveTo(h, mfa, "mfa-document");
      await vi.waitFor(() => expect(attempt()).toMatchObject(ended));
      expect(answers).toEqual([{ ok: false, reason: "stale-document" }]);
      expect(outcomes().at(-1)).toBe("unanswered timeout");
      expect(did()).toEqual(typedAndSent);
    });

    it("goes on between the typing and the press", async () => {
      const setup: Setup = await submitted({
        acts: async (step, h) => {
          if (step.kind === "fill") {
            fake.state.onAwait = () => {
              fake.state.onAwait = undefined;
              void moveTo(h, mfa, "mfa-document");
            };
          } else void moveTo(h, `${app}/home`, "home-document", quiet);
        },
      });
      await moveTo(setup.h, mfa, "mfa-document");
      await vi.waitFor(() => expect(attempt()).toMatchObject(signedIn));
      expect(setup.outcomes()).toEqual(["held", "typed kept", "sent pressed"]);
      expect(did()).toEqual(typedAndSent);
      expect(setup.codeReads()).toBe(1);
    });

    it("completes on another path as the hold reads it", async () => {
      const { h, outcomes } = await submitted({
        acts: (step, at) => {
          if (step.kind !== "click") return;
          let moved = false;
          fake.state.codeGone = () =>
            moved
              ? { ok: true, moved }
              : new Promise((resolve) => setTimeout(() => resolve({ ok: false }), 5_000));
          setTimeout(() => {
            moved = true;
            void moveTo(at, `${app}/home`, "mfa-document", quiet);
          }, 7_000);
        },
      });
      await moveTo(h, mfa, "mfa-document");
      await vi.waitFor(() => expect(attempt()).toMatchObject(signedIn));
      expect(outcomes().at(-1)).toBe("signed-in");
    });
  });

  describe("where the recipe's entry of the page is out of date", () => {
    const renamed = parseLoginRecipe({
      ...known,
      revision: known.revision + 1,
      movedCodes: [
        { ...movedCode, field: target("otp"), target: { by: "text", value: "Continue" } },
      ],
    });
    const sends = (step: Step, h: Setup["h"]) => {
      if (step.kind === "click") void moveTo(h, `${app}/home`, "home-document", quiet);
    };
    it.each([
      ["its input is gone", ["missing", "unique"]],
      ["its input is hidden", ["unusable", "unique"]],
      ["its button is gone", ["unique", "missing"]],
    ])("asks the judge when %s", async (_name, states) => {
      const { h, judge, outcomes } = await submitted({
        judge: judgeOf({ verdict: "challenge", recipe: renamed }),
        acts: sends,
      });
      kept.states = states;
      await moveTo(h, mfa, "mfa-document");
      await vi.waitFor(() => expect(attempt()).toMatchObject(signedIn));
      expect(judge).toHaveBeenCalledTimes(1);
      expect(outcomes()).toEqual(["held", "typed learned", "sent pressed"]);
      expect(executed()[0]!.operation.step).toMatchObject({
        fields: [{ slot: "totp", target: target("otp") }],
      });
      expect(did()).toEqual([`totp ${code}`, "press Continue"]);
    });

    it("types nothing when the judge names nothing new", async () => {
      const { h, outcomes } = await submitted({ judge: judgeOf({ verdict: "challenge" }) });
      kept.states = ["missing", "missing"];
      await moveTo(h, mfa, "mfa-document");
      await vi.waitFor(() => expect(attempt()).toMatchObject(ended));
      expect(outcomes()).toEqual(["held", "refused not-learned"]);
      expect(did()).toEqual([]);
    });
  });
});
