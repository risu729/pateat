import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LoginStep } from "@pateat/contracts";
import type { LoginGeneration } from "../runtime/deps";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, recipe, uriMatch, harness } = createRuntimeTestHarness(fake);

// EPOS Net answered the sign-in with a page that only reported a communication error and a
// link back to its sign-in page (2026-12-31). The service answers such a page as a `challenge` without a
// handler (ADR 0029 amendment of 2026-12-31): the login signs in once more from the sign-in
// page, where one the site refused only fills it.
describe("a sign-in answered with a page that only reports an error", () => {
  const quiet = { password: false, code: false, captcha: false, invalid: false, alert: false };
  // The form opened directly, and the site's usual one, which its link leads to.
  const direct = parseLoginRecipe({
    ...recipe,
    id: "gen-direct",
    steps: recipe.steps.map((step) => ({ ...step, path: "/dispatch" })),
  });
  const usual = parseLoginRecipe({ ...recipe, id: "gen-usual" });
  const formPath = usual.steps[0]!.path;
  const status = () =>
    (fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[] | undefined)?.[0];
  const pressed = () =>
    fake.state.messages.filter(
      (entry) =>
        entry.type === "login.execute" &&
        (entry as unknown as { operation: { step: LoginStep } }).operation.step.kind === "click",
    ).length;
  async function until(check: () => boolean, maxMs = 60_000) {
    for (let spent = 0; !check(); spent += 100) {
      if (spent > maxMs) throw new Error("Condition not reached in fake time");
      // eslint-disable-next-line no-await-in-loop
      await vi.advanceTimersByTimeAsync(100);
    }
  }
  const shows = (path: string, present: string[], password: boolean) => {
    fake.state.pageUrl = `${origin}${path}`;
    fake.state.observedPath = path;
    fake.state.present = new Set(present);
    fake.state.signs = { ...quiet, password };
  };
  const form = (path: string) => shows(path, ["password", "login"], true);

  beforeEach(() => {
    vi.useFakeTimers();
    Object.assign(fake.state, {
      storage: {},
      session: {},
      badges: {},
      reconnects: [],
      onReconnect: undefined,
      messages: [],
      granted: true,
      tabUrls: {},
      incognito: new Set(),
      unusable: new Set(),
      unobservable: new Set(),
      awaited: { ok: true },
      gone: new Set(),
      onExecute: undefined,
      extracted: {
        "signed-in": {
          ok: true,
          observation: {
            version: 1,
            origin,
            path: "/dispatch",
            language: "ja",
            complete: true,
            headings: ["通信エラーが発生しました"],
            candidates: [
              {
                id: "c1",
                role: "link",
                target: { by: "text", value: "もう一度ログイン" },
                label: "もう一度ログイン",
              },
            ],
          },
        },
      },
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });

  it.each([
    ["signs in once more after an error page", "challenge", 2],
    ["only fills the form after a refusal", "rejected", 1],
  ] as const)("%s", async (_, verdict, presses) => {
    const judge = vi.fn<LoginGeneration["judge"]>(async () => ({ verdict }));
    const h = harness(
      {},
      {
        allowedOrigins: [],
        uris: async () => ({ ok: true, data: uriMatch() }),
        generation: {
          available: vi.fn<LoginGeneration["available"]>(async () => true),
          generate: vi.fn<LoginGeneration["generate"]>(),
          generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
          judge,
          slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
        },
      },
    );
    h.recipes.recipe.mockImplementation((async (_origin: string, path: string, recipeId?: string) =>
      [direct, usual].find((known) =>
        recipeId ? known.id === recipeId : known.steps[0]!.path === path,
      )) as never);

    /** Signs in at `path`, and has the site answer with the error page. */
    const answered = async (login: number) => {
      const judged = judge.mock.calls.length;
      const documentId = `document-error-${login}`;
      shows("/dispatch", ["もう一度ログイン"], false);
      await h.hello({ documentId }, false);
      await until(() => judge.mock.calls.length > judged);
      await vi.advanceTimersByTimeAsync(5000);
    };
    form("/dispatch");
    expect(await h.hello({ documentId: "document-form-1" })).toEqual({ ok: true });
    await until(() => pressed() === 1);
    await answered(1);
    expect(status()?.["failureShown"]).toBe(verdict === "rejected" ? true : undefined);

    // The person follows the link back to the site's usual sign-in page.
    form(formPath);
    await h.hello({ documentId: "document-form-2" });
    if (presses === 1) {
      await vi.advanceTimersByTimeAsync(30_000);
      expect(pressed()).toBe(1);
      return;
    }
    await until(() => pressed() === 2);

    // The same error once more: from here on the person signs in.
    expect(status()).toMatchObject({ restarted: true });
    await answered(2);
    form(formPath);
    await h.hello({ documentId: "document-form-3" });
    await vi.advanceTimersByTimeAsync(30_000);
    expect(pressed()).toBe(2);
  });
});
