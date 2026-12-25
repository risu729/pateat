import { describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LoginRecipe, type LoginStep } from "@pateat/contracts";
import type { CodeWaits } from "../../service/code-waits";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { missingStepFixture } = await import("./repair-missing-step-fixture");
const {
  target,
  id,
  button,
  idSteps,
  layoutOf,
  japanese,
  idPage,
  status,
  executed,
  start,
  repairs,
  sentNothing,
  ended,
  personStep,
  english,
} = missingStepFixture(fake);

describe("a login on a page sent for repair that the person may have gone on with (ADR 0041)", () => {
  /** Calls `then` at each wait for the element of these words, with how many there were. */
  const onWaitFor = (words: string, then: (count: number) => void) => {
    const reply = fake.state.awaitReply!;
    let count = 0;
    fake.state.awaitReply = (readiness) => {
      if (JSON.stringify(readiness).includes(`"${words}"`)) then(++count);
      return reply(readiness);
    };
  };
  /** How often the page was asked whether its inputs are as filled. */
  const looks = () =>
    fake.state.messages.filter(
      (entry) =>
        entry.type === "login.observe" &&
        (entry as unknown as { require?: string[] }).require?.includes("filled"),
    ).length;

  it("remembers a press from the first try's wait on the later tries", async () => {
    fake.state.extracted = idPage;
    const layouts = [japanese];
    const { h, reports, generation } = start(
      layouts,
      english(layouts, () => undefined),
    );
    const reply = fake.state.awaitReply!;
    let first = true;
    fake.state.awaitReply = async (readiness) => {
      if (first && JSON.stringify(readiness).includes("続ける")) {
        first = false;
        await personStep(h);
        // The next try's wait begins later than the press.
        await new Promise((resolve) => setTimeout(resolve, 20));
      }
      return reply(readiness);
    };
    expect(await h.hello()).toEqual({ ok: true });
    await ended();
    expect(executed()).toEqual(["fill:email"]);
    expect(generation.generate).not.toHaveBeenCalled();
    expect(repairs(reports)).toEqual([
      "skipped:person-step",
      "skipped:person-step",
      "skipped:person-step",
    ]);
  });

  it.each([
    ["leaves its own button, shown during the call, once the person pressed it", true],
    ["presses its own button when it was only slow", false],
  ])("%s", async (_, pressed) => {
    fake.state.extracted = idPage;
    const { h, reports } = start([japanese], async () => {
      fake.state.present = new Set(["email", "続ける"]);
      if (pressed) await personStep(h);
      return { outcome: "abstained", reason: "ambiguous" };
    });
    expect(await h.hello()).toEqual({ ok: true });
    if (pressed) {
      await ended();
      expect(executed()).toEqual(["fill:email"]);
      expect(repairs(reports)).toEqual(["due:", "skipped:person-step"]);
      expect(reports).toContainEqual(
        expect.objectContaining({ type: "attempt", cause: "page-changed" }),
      );
    } else await vi.waitFor(() => expect(executed()).toEqual(["fill:email", "click:続ける"]));
    // The login's own layout needs nothing else of the page.
    expect(looks()).toBe(0);
  });

  it.each([
    ["switches to a layout it knew before though an input was edited", false],
    ["leaves a layout it knew before too once the person pressed", true],
  ])("%s", async (_, pressed) => {
    fake.state.extracted = idPage;
    const layouts = [japanese, layoutOf("1500", 3, idSteps("Next"))];
    const { h, reports } = start(layouts, async () => {
      // Whichever layout the login runs, the other one's button shows now.
      const own = reports.find((entry) => entry.type === "start")?.layout;
      fake.state.present = new Set(["email", own === "1000" ? "Next" : "続ける"]);
      fake.state.edited.add("email");
      if (pressed) await personStep(h);
      // The repair's write raises the revision of every layout of the recipe.
      const added = layoutOf("2000", 4, idSteps("Weiter"));
      layouts.splice(0, 2, ...layouts.map((layout) => ({ ...layout, revision: 4 })), added);
      return { outcome: "recipe", recipe: added };
    });
    expect(await h.hello()).toEqual({ ok: true });
    if (pressed) {
      await ended();
      expect(executed()).toEqual(["fill:email"]);
    } else {
      await vi.waitFor(() => expect(executed()).toHaveLength(2));
      expect(executed()[1]).toMatch(/^click:(Next|続ける)$/);
      expect(repairs(reports)).toEqual(["due:"]);
    }
  });

  it("sends the page once though the login moved to the added layout, and keeps what changed", async () => {
    fake.state.extracted = idPage;
    const layouts = [japanese];
    const { h, reports, generation } = start(
      layouts,
      english(layouts, () => undefined),
    );
    // The person edits the input once the login runs the added layout. The site removes the
    // button while it checks the edit, and shows it again for the last try.
    onWaitFor("Continue", (count) => {
      if (count === 2) fake.state.edited.add("email");
      fake.state.present = new Set(count === 3 ? ["email"] : ["email", "Continue"]);
    });
    expect(await h.hello()).toEqual({ ok: true });
    await ended();
    expect(executed()).toEqual(["fill:email"]);
    expect(generation.generate).toHaveBeenCalledTimes(1);
    expect(repairs(reports)).toEqual(["due:", "skipped:fields-changed", "skipped:repeat"]);
  });

  it.each([
    ["is not pressed on an edited input", true],
    ["is pressed on the input as filled", false],
  ])("a button added by a repair from before the worker restarted %s", async (_, edited) => {
    fake.state.extracted = idPage;
    const layouts = [japanese];
    const { h, reports, generation } = start(layouts);
    // The document was sent by the worker before, whose answer the cache takes only now.
    fake.state.storage["repairs"] = {
      version: 1,
      recipes: [{ recipeId: id, revision: 3, documentId: "synthetic-document" }],
    };
    onWaitFor("続ける", (count) => {
      if (count !== 2) return;
      layouts.splice(0, 1, { ...japanese, revision: 4 }, layoutOf("2000", 4, idSteps("Continue")));
      if (edited) fake.state.edited.add("email");
    });
    expect(await h.hello()).toEqual({ ok: true });
    if (edited) {
      await ended();
      expect(executed()).toEqual(["fill:email"]);
      expect(repairs(reports)).toEqual([
        "skipped:repeat",
        "skipped:fields-changed",
        "skipped:repeat",
        "skipped:repeat",
      ]);
    } else await vi.waitFor(() => expect(executed()).toEqual(["fill:email", "click:Continue"]));
    expect(generation.generate).not.toHaveBeenCalled();
  });

  it("reads a page that could not be read again on the next try", async () => {
    fake.state.extracted = idPage;
    const layouts = [japanese];
    const { h, reports } = start(
      layouts,
      english(layouts, () => fake.state.unobservable.add("email")),
    );
    onWaitFor("続ける", (count) => {
      if (count === 2) fake.state.unobservable.delete("email");
    });
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(executed()).toEqual(["fill:email", "click:Continue"]));
    expect(repairs(reports)).not.toContain("skipped:fields-changed");
  });

  /** An added layout whose page also names a passkey button, and is left by a submit. */
  const withPasskey = (rest: Record<string, unknown> = {}) => {
    const [fill, click] = idSteps("Continue");
    return parseLoginRecipe({
      ...layoutOf("2000", 4, [fill!, { ...click!, purpose: "submit" } as LoginStep]),
      handlers: [{ kind: "passkey", path: "/signin/id", target: button("Passkey") }],
      ...rest,
    });
  };
  const holdsPasskey = { passkeys: async () => ({ passkey: true, discoverable: true }) };
  const answers = (layouts: LoginRecipe[], added: LoginRecipe) => async () => {
    layouts.splice(0, 1, { ...japanese, revision: 4 }, added);
    return { outcome: "recipe" as const, recipe: added };
  };

  it.each([
    ["leaves the page's passkey button once the input was edited", true],
    ["presses the page's passkey button on the input as filled", false],
  ])("%s", async (_, edited) => {
    fake.state.extracted = idPage;
    fake.state.present!.add("Passkey");
    const layouts = [japanese];
    const { h, reports } = start(layouts, answers(layouts, withPasskey()), {}, holdsPasskey);
    // The switch looks for the button first; the step then waits for it.
    onWaitFor("Continue", (count) => {
      if (count === 2 && edited) fake.state.edited.add("email");
    });
    expect(await h.hello()).toEqual({ ok: true });
    if (edited) {
      await ended();
      expect(executed()).toEqual(["fill:email"]);
      // Nor does the login enter the button's handler.
      expect(status()![0]).toMatchObject({ handlers: [], route: "password" });
      expect(repairs(reports)).toEqual(["due:", "skipped:fields-changed"]);
    } else await vi.waitFor(() => expect(executed()).toEqual(["fill:email", "click:Passkey"]));
  });

  it.each([
    ["of a page it knows", true],
    ["of a page it does not know yet", false],
  ])("registers no wait for a code %s when the press is not made", async (_, known) => {
    fake.state.extracted = idPage;
    const layouts = [japanese];
    const registerCodeWait = vi.fn<CodeWaits["registerCodeWait"]>(async () => ({
      kind: "rejected",
    }));
    const passkey = { kind: "passkey", path: "/signin/id", target: button("Passkey") };
    const sentCode = {
      kind: "sent-code",
      path: "/verify",
      field: target("code"),
      target: target("confirm"),
      channel: "email",
    };
    const added = withPasskey({ handlers: known ? [passkey, sentCode] : [passkey] });
    const { h } = start(
      layouts,
      answers(layouts, added),
      {},
      {
        ...holdsPasskey,
        codeWaits: {
          registerCodeWait,
          removeLeftoverCodeWaits: () => Promise.resolve([]),
        } as unknown as CodeWaits,
      },
    );
    // The look for a passkey button comes after the first check of the page.
    onWaitFor("Passkey", () => fake.state.edited.add("email"));
    expect(await h.hello()).toEqual({ ok: true });
    await ended();
    expect(fake.state.edited.has("email")).toBe(true);
    expect(executed()).toEqual(["fill:email"]);
    expect(registerCodeWait).not.toHaveBeenCalled();
  });

  it("asks nothing more of a page that was not sent for repair", async () => {
    fake.state.present = new Set(["email", "続ける"]);
    const { h, reports, generation } = start([japanese]);
    fake.state.onAwait = () => void personStep(h);
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(executed()).toEqual(["fill:email", "click:続ける"]));
    expect(status()![0]).not.toMatchObject({ state: "blocked" });
    expect(looks()).toBe(0);
    sentNothing({ generation, reports });
  });
});
