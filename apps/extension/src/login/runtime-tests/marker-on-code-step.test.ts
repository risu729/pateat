import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe } from "@pateat/contracts";
import type { LoginGeneration } from "../runtime/deps";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, target, recipe, harness } = createRuntimeTestHarness(fake);

// ゆうちょダイレクト (2026-12-24 14:08 UTC, issue #2256): the page after the password asks where
// to send a one-time code and the next one asks for the code, both with the sign-out link
// the recipe learned as its signed-in marker. The marker ended the login as signed in
// there, so the code page was never read (ADR 0029 amendment of 2026-12-24).
describe("a signed-in marker on a page that asks for a one-time code (ADR 0029)", () => {
  afterEach(() => {
    vi.useRealTimers();
    fake.state.asksForCode = false;
    for (const listener of fake.state.removed.splice(0))
      for (const tabId of [1, 2]) listener(tabId);
  });
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.pageUrl = "https://login.example/signin";
    fake.state.onExecute = undefined;
    fake.state.observed = ["unique", "missing"];
    fake.state.observedPath = "/signin";
    fake.state.present = new Set(["password", "login"]);
    fake.state.awaited = { ok: true };
    fake.state.gone = new Set();
    fake.state.extracted = {};
    fake.state.signs = undefined;
    fake.state.loaded = true;
  });
  const quiet = { password: false, code: false, captcha: false, invalid: false, alert: false };
  const status = () =>
    fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[] | undefined;
  const reaches = async (state: string, documentId: string) => {
    const reached = () => {
      const record = status()?.[0] as { state: string; document: { documentId: string } };
      return record?.state === state && record.document.documentId === documentId;
    };
    for (let spent = 0; !reached() && spent < 60_000; spent += 100)
      // eslint-disable-next-line no-await-in-loop
      await vi.advanceTimersByTimeAsync(100);
    expect(status()).toMatchObject([{ state, document: { documentId } }]);
  };
  const marked = parseLoginRecipe({
    ...recipe,
    completion: [{ target: target("logout"), absent: [target("password")] }],
  });
  /** Shows a page with the sign-out button on `path`, which asks for a code or not. */
  const show = (path: string, asksForCode: boolean) => {
    fake.state.present = new Set(["logout", "next"]);
    fake.state.asksForCode = asksForCode;
    fake.state.signs = { ...quiet, code: asksForCode };
    fake.state.observedPath = path;
    fake.state.pageUrl = `${origin}${path}`;
  };

  it("goes on past the pages, and completes on the marker after them", async () => {
    vi.useFakeTimers();
    const judge = vi.fn<LoginGeneration["judge"]>(async (...args) => {
      args[4]?.();
      return { verdict: "challenge" };
    });
    const h = harness(
      {},
      {
        generation: {
          available: vi.fn<LoginGeneration["available"]>(async () => "sent"),
          generate: vi.fn<LoginGeneration["generate"]>(async () => ({
            outcome: "skipped",
            reason: "sent",
          })),
          generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
          judge,
          slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
        },
      },
    );
    h.recipes.recipe.mockResolvedValue(marked);
    fake.state.onExecute = async (message) => {
      if ((message["operation"] as { step: { kind: string } }).step.kind !== "click") return;
      show("/destination", true);
      fake.state.extracted = {
        "signed-in": {
          ok: true,
          observation: {
            version: 1,
            origin,
            path: "/destination",
            language: "en",
            headings: ["Choose where to get your verification code"],
            complete: true,
            candidates: [
              { id: "c1", role: "button", target: target("logout"), label: "Sign out" },
              { id: "c2", role: "button", target: target("next"), label: "Next" },
            ],
          },
        },
      };
      fake.state.gone.add("synthetic-document");
      setTimeout(() => void h.hello({ documentId: "destination" }, false), 0);
      throw new Error("Could not establish connection. Receiving end does not exist.");
    };
    expect(await h.hello()).toEqual({ ok: true });
    await reaches("watching", "destination");
    expect(judge).toHaveBeenCalledTimes(1);
    // The person chose; the page that asks for the code shows the marker too.
    show("/code", true);
    fake.state.gone.add("destination");
    void h.hello({ documentId: "code" }, false);
    await vi.advanceTimersByTimeAsync(15_000);
    await reaches("watching", "code");
    // The person typed the code: the signed-in page completes on its marker, unjudged.
    show("/home", false);
    fake.state.gone.add("code");
    void h.hello({ documentId: "home" }, false);
    await reaches("authenticated", "home");
    expect(judge).toHaveBeenCalledTimes(1);
  });
});
