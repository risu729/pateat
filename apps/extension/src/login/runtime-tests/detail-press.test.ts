import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LoginAttemptMetadata } from "@pateat/contracts";
import { WATCH_MS } from "../runtime/constants";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { pressesAfterFill } = await import("../runtime/detail-popup");
const { origin, connectionId, target, recipe, sender, harness } = createRuntimeTestHarness(fake);

// EPOS Net's page after the password asks for a card's security code (2027-01-01): the person
// chose the card in the popup, after the login's ten-minute watch, and nothing pressed the
// page's button (ADR 0061 amendment of 2027-01-01). Synthetic values only.

const cardId = "80000000-0000-4000-8000-000000000003";
const code = { id: "card.code", label: "Security code", kind: "hidden" as const };
const pendingKey = "pateat.login-pending-details.v1";
const popup = {
  id: "synthetic-extension",
  url: "chrome-extension://synthetic-extension/popup.html",
} as never;
const { completion: _unlearned, ...unlearned } = recipe;
const asking = parseLoginRecipe({
  ...unlearned,
  completion: [{ target: target("logout") }],
  handlers: [
    {
      kind: "detail",
      path: "/signin",
      fields: [{ detail: "card-code", target: target("code") }],
      target: target("next"),
    },
  ],
});

afterEach(() => {
  vi.useRealTimers();
  fake.state.detailFillReply = undefined;
  for (const listener of fake.state.removed.splice(0)) listener(1);
});
beforeEach(() => {
  vi.useFakeTimers();
  fake.state.storage = {};
  fake.state.session = {};
  fake.state.messages = [];
  fake.state.tabUrls = {};
  fake.state.pageUrl = `${origin}/signin`;
  fake.state.observedPath = "/signin";
  fake.state.present = new Set(["password", "login"]);
  fake.state.extracted = {};
  fake.state.onExecute = async (message) => {
    const { step } = message["operation"] as { step: { kind: string } };
    if (step.kind === "click") fake.state.present = new Set(["code", "next"]);
  };
});

const attempt = () =>
  (fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[] | undefined)?.[0];
async function until(check: () => boolean) {
  for (let spent = 0; !check(); spent += 100) {
    if (spent > 20_000) throw new Error("Condition not reached in fake time");
    // eslint-disable-next-line no-await-in-loop
    await vi.advanceTimersByTimeAsync(100);
  }
}

/** A login left to the person at the security code, with no card chosen for it. */
async function stopped() {
  const report = vi.fn<(report: LoginReport) => void>();
  const h = harness(
    {},
    {
      passkeys: async () => ({ passkey: false, discoverable: false }),
      report,
      extraItems: [{ id: cardId, builtin: [code], custom: [] }],
    },
  );
  h.fields.mockImplementation(async ({ fieldId }) =>
    fieldId === code.id ? "012" : "synthetic-secret",
  );
  h.recipes.recipe.mockResolvedValue(asking);
  expect(await h.hello()).toEqual({ ok: true });
  await until(() => attempt()?.["state"] === "watching" && attempt()?.["outcome"] === "challenge");
  const outcomes = () =>
    report.mock.calls.flatMap(([value]) =>
      value.type === "handler" ? [[value.outcome, ...(value.why ? [value.why] : [])]] : [],
    );
  return { h, outcomes };
}
const fill = (h: ReturnType<typeof harness>) =>
  h.login.handle(
    {
      version: 1,
      type: "login.detail.fill",
      tabId: 1,
      documentId: "synthetic-document",
      detail: "card-code",
      connectionId,
      itemId: cardId,
      fieldId: code.id,
    },
    popup,
  );
const fills = () => fake.state.messages.filter((entry) => entry.type === "login.detail.fill");
const kept = () => (fake.state.session[pendingKey] ?? []) as unknown[];
/** The site goes on to its signed-in page. */
async function signedIn(h: ReturnType<typeof harness>) {
  fake.state.pageUrl = `${origin}/home`;
  fake.state.observedPath = "/home";
  fake.state.present = new Set(["logout"]);
  await h.hello({ documentId: "home" }, false);
  await until(() => attempt()?.["state"] === "authenticated");
}
/** The page's own part: what it asks the worker while it fills, and what it answers. */
async function onPage(
  h: ReturnType<typeof harness>,
  page: (authorize: (stage: "type" | "press") => Promise<unknown>) => Promise<unknown>,
) {
  const original = fake.browser.tabs.sendMessage;
  const spy = vi
    .spyOn(fake.browser.tabs, "sendMessage")
    .mockImplementation(async (tabId, message, options) =>
      message["type"] === "login.detail.fill"
        ? page((stage) =>
            h.login.handle(
              {
                version: 1,
                type: "login.detail.authorize",
                token: message["token"],
                fillId: message["fillId"],
                stage,
                destinations: [],
              },
              sender(),
            ),
          )
        : original(tabId, message, options),
    );
  try {
    return await fill(h);
  } finally {
    spy.mockRestore();
  }
}

describe("the press after the popup's Fill during a login (ADR 0061)", () => {
  it.each([
    ["while the login waits for the person", false],
    ["once the login no longer waits for the person", true],
  ])("is asked for %s, and the choice is saved once signed in", async (_when, late) => {
    const { h, outcomes } = await stopped();
    if (late) {
      vi.setSystemTime(Date.now() + WATCH_MS);
      await h.login.siteWaitDue();
      expect(attempt()).toMatchObject({ state: "blocked", outcome: "challenge" });
    }
    expect(await fill(h)).toEqual({ ok: true, pressed: true });
    expect(fills()).toEqual([
      expect.objectContaining({
        submit: target("next"),
        fields: [{ target: target("code"), value: "012", secret: "card-code" }],
        press: { others: [] },
      }),
    ]);
    expect(outcomes()).toEqual([["detail-unlinked"], ["detail-pressed"]]);
    expect(h.settings.settings.detailLinks).toBeUndefined();
    await signedIn(h);
    await until(() => h.settings.settings.detailLinks?.length === 1);
    expect(h.settings.settings.detailLinks).toEqual([
      expect.objectContaining({
        detail: "card-code",
        source: { itemId: cardId, field: code.id },
      }),
    ]);
  });

  it("is the person's when the page left it, which the log names", async () => {
    const { h, outcomes } = await stopped();
    fake.state.detailFillReply = { ok: true, left: "captcha" };
    expect(await fill(h)).toEqual({ ok: true });
    expect(outcomes()).toEqual([["detail-unlinked"], ["detail-not-pressed", "captcha"]]);
    expect(kept()).toHaveLength(1);
  });

  it("comes after the choice is kept, as its page may not answer any more", async () => {
    const { h } = await stopped();
    let before: unknown[] = [];
    const answer = await onPage(h, async (authorize) => {
      expect(await authorize("type")).toBe(true);
      expect(kept()).toEqual([]);
      expect(await authorize("press")).toBe(true);
      before = kept();
      throw new Error("The message channel closed before a response was received");
    });
    expect(answer).toEqual({ ok: true, pressed: true });
    expect(before).toHaveLength(1);
    expect(kept()).toEqual(before);
  });

  it("is not said to be made when the page failed after it was allowed", async () => {
    const { h, outcomes } = await stopped();
    const answer = await onPage(h, async (authorize) => {
      await authorize("press");
      return { ok: false };
    });
    expect(answer).toEqual({ ok: true });
    expect(outcomes().at(-1)).toEqual(["detail-not-pressed", "not-pressed"]);
  });

  it("is not allowed once the settings changed", async () => {
    const { h } = await stopped();
    const answer = await onPage(h, async (authorize) => {
      expect(await authorize("type")).toBe(true);
      h.settings.revision += 1;
      expect(await authorize("press")).toBe(false);
      return { ok: true, left: "not-allowed" };
    });
    expect(answer).toEqual({ ok: true });
  });

  it("is not asked for in a login that only fills, or that is over", async () => {
    await stopped();
    const login = attempt() as unknown as LoginAttemptMetadata;
    expect(pressesAfterFill(login)).toBe(true);
    expect(pressesAfterFill({ ...login, fillOnly: true })).toBe(false);
    expect(pressesAfterFill({ ...login, signInFill: true })).toBe(false);
    expect(pressesAfterFill({ ...login, state: "authenticated" })).toBe(false);
    expect(pressesAfterFill(undefined)).toBe(false);
  });
});
