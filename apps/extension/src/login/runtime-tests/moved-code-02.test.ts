import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { parseLoginRecipe } from "@pateat/contracts";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { app, code, mfa, movedCodeFixture } = await import("./moved-code-fixture");
const {
  origin,
  recipe,
  known,
  learned,
  target,
  asking,
  attempt,
  did,
  submitted,
  moveTo,
  judgeOf,
  setPause,
} = movedCodeFixture(fake);
type Setup = Awaited<ReturnType<typeof submitted>>;

// ADR 0022 amendment of 2026-12-25: the conditions of the owner's decision.
describe("the code of a page on another origin stays the person's", () => {
  afterEach(() => {
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });
  const ended = { state: "blocked", outcome: "left-origin" };
  const forApp = (permissions: Record<string, string>) => ({
    sitePagePermissions: [{ hostname: "app.login.example", includeSubdomains: false, permissions }],
  });
  const passed = (ms: number) => {
    const now = Date.now.bind(Date);
    const clock = vi.spyOn(Date, "now").mockImplementation(() => now() + ms);
    onTestFinished(() => clock.mockRestore());
  };

  it.each<{ name: string; url?: string; signs?: Record<string, boolean>; late?: number }>([
    { name: "another site", url: "https://app.elsewhere.example/auth/mfa" },
    { name: "HTTP", url: "http://app.login.example/auth/mfa" },
    { name: "a password input beside it", signs: { ...asking, password: true } },
    { name: "a CAPTCHA beside it", signs: { ...asking, captcha: true } },
    { name: "a move over 30 seconds after the password", late: 31_000 },
  ])("holds no login on $name", async ({ url = mfa, signs = asking, late }) => {
    const { h, outcomes, judge, codeReads } = await submitted();
    if (late !== undefined) passed(late);
    await moveTo(h, url, "mfa-document", signs);
    await vi.waitFor(() => expect(attempt()).toMatchObject(ended));
    expect(outcomes()).toEqual([]);
    expect(did()).toEqual([]);
    expect(codeReads()).toBe(0);
    expect(judge).not.toHaveBeenCalled();
  });

  it("still holds one just within the 30 seconds", async () => {
    const { h, outcomes } = await submitted();
    passed(28_000);
    await moveTo(h, mfa, "mfa-document");
    await vi.waitFor(() => expect(outcomes()).toContain("sent pressed"));
  });

  type Case = {
    reason: string;
    name: string;
    options?: NonNullable<Parameters<typeof submitted>[0]>;
    before?: (setup: Setup) => unknown;
  };
  it.each<Case>([
    {
      reason: "item-mismatch",
      name: "the login's item does not match the page's URL",
      options: { live: { allowedOrigins: [origin] } },
    },
    {
      reason: "paused",
      name: "the site is excluded",
      options: {
        settings: {
          excludedSites: [{ hostname: "app.login.example", includeSubdomains: false }],
        },
      },
    },
    {
      reason: "paused",
      name: "the tab was paused meanwhile",
      before: ({ h }) =>
        // The pause comes while the page's first check reads the login's username.
        h.fields.mockImplementationOnce(async () => {
          expect(await setPause(h, true)).toMatchObject({ ok: true });
          return "holder@mail.example";
        }),
    },
    {
      reason: "not-automatic",
      name: "the page's site only fills",
      options: { settings: forApp({ "sign-in": "fill" }) },
    },
    { reason: "no-totp", name: "the item has no authenticator key", options: { totp: false } },
    { reason: "no-totp", name: "its authenticator key is empty", options: { totp: "empty" } },
    {
      reason: "no-username",
      name: "the item has no username",
      options: { live: { username: false } },
    },
    {
      reason: "code-used",
      name: "the login's recipe has a code step of its own",
      options: {
        runs: parseLoginRecipe({
          ...known,
          slots: [...known.slots, "totp"],
          steps: [
            ...known.steps,
            { kind: "fill", path: "/code", fields: [{ slot: "totp", target: target("code") }] },
            { kind: "click", path: "/code", target: target("verify"), purpose: "submit" },
          ],
          maxSubmissions: 2,
        }),
      },
    },
    {
      reason: "not-learned",
      name: "the judge names no code input",
      options: { runs: recipe, judge: judgeOf({ verdict: "challenge" }) },
    },
    {
      reason: "not-learned",
      name: "the judge cannot be asked",
      options: { runs: recipe, judge: judgeOf({ verdict: "retry", reason: "unreachable" }) },
    },
    {
      reason: "not-judged",
      name: "the page cannot be described",
      options: { runs: recipe },
      before: () => (fake.state.extracted = {}),
    },
    {
      reason: "code-unread",
      name: "the vault gives no code",
      before: ({ h }) =>
        h.fields.mockImplementation(async ({ fieldId }) =>
          fieldId === "login.username" ? "holder@mail.example" : undefined,
        ),
    },
    {
      reason: "settings-changed",
      name: "the settings changed since the login",
      before: ({ h }) => (h.settings.revision += 1),
    },
    {
      reason: "page-changed",
      name: "the page moved to another path while the judge answered",
      options: {
        runs: recipe,
        judge: judgeOf().mockImplementation(async () => {
          fake.state.tabUrls[1] = `${app}/auth/choose`;
          return { verdict: "challenge", recipe: learned };
        }),
      },
    },
  ])("types nothing when $name ($reason)", async ({ reason, options, before }) => {
    const setup = await submitted(options);
    await before?.(setup);
    await moveTo(setup.h, mfa, "mfa-document");
    await vi.waitFor(() => expect(attempt()).toMatchObject(ended));
    expect(setup.outcomes()).toEqual(["held", `refused ${reason}`]);
    expect(did()).toEqual([]);
    // The page is then admitted as any page is.
    await vi.waitFor(() =>
      expect(fake.state.reconnects).toEqual([
        expect.objectContaining({ tabId: 1, documentId: "mfa-document" }),
      ]),
    );
  });

  it.each(["code-sent", "code-typed", "code-page", "wrong-account"])(
    "types nothing when the page itself refuses it (%s)",
    async (detail) => {
      const { h, outcomes } = await submitted({
        acts: () => {
          fake.state.executeReply = {
            ok: false,
            mutation: "none",
            ...(detail === "wrong-account"
              ? { reason: detail }
              : { reason: "structural-mismatch", detail }),
          };
        },
      });
      await moveTo(h, mfa, "mfa-document");
      await vi.waitFor(() => expect(attempt()).toMatchObject(ended));
      expect(outcomes()).toEqual(["held", `refused ${detail}`]);
      expect(did()).toEqual([`totp ${code}`]);
    },
  );

  it.each<{ name: string; typed: (setup: Setup) => unknown; reason: string; pressed: boolean }>([
    {
      name: "the button stays disabled",
      typed: () => (fake.state.awaited = { ok: false, reason: "timeout" }),
      reason: "button-disabled",
      pressed: false,
    },
    {
      name: "the settings changed",
      typed: ({ h }) => (h.settings.revision += 1),
      reason: "not-authorized",
      pressed: true,
    },
  ])("does not send the typed code once $name", async ({ typed, reason, pressed }) => {
    const setup: Setup = await submitted({
      acts: (step) => {
        if (step.kind === "fill") typed(setup);
      },
    });
    await moveTo(setup.h, mfa, "mfa-document");
    await vi.waitFor(() => expect(attempt()).toMatchObject(ended));
    expect(setup.outcomes()).toEqual(["held", "typed kept", `unanswered ${reason}`]);
    // The page asks before it presses, and is refused.
    expect(did()).toEqual([`totp ${code}`, ...(pressed ? ["press Verify"] : [])]);
  });
});
