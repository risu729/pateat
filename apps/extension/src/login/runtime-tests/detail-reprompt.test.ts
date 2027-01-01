import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type DetailLink } from "@pateat/contracts";
import { WATCH_MS } from "../runtime/constants";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const site = vi.hoisted(() => ({ held: false }));
vi.mock(import("../runtime/hold"), async (original) => {
  const actual = await original();
  return {
    ...actual,
    manualExecutionConflict: (...given) => site.held || actual.manualExecutionConflict(...given),
  };
});
const { createRuntimeTestHarness } = await import("./harness");
const { origin, connectionId, itemId, userId, target, recipe, harness } =
  createRuntimeTestHarness(fake);

// A page after the password asks for the security code of a linked card whose item has
// Bitwarden's re-prompt, so the login asks for the master password there and then goes on (ADR
// 0061 amendment of 2027-01-01). Synthetic values only.

const cardId = "80000000-0000-4000-8000-000000000003";
const otherCardId = "80000000-0000-4000-8000-000000000004";
const code = { id: "card.code", label: "Security code", kind: "hidden" as const };
const link: DetailLink = {
  origin,
  provider: "bitwarden",
  server: "cloud-us",
  userId,
  itemId,
  detail: "card-code",
  source: { itemId: cardId, field: "card.code" },
};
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

let pressed = 0;
afterEach(() => {
  vi.useRealTimers();
  for (const listener of fake.state.removed.splice(0)) listener(1);
});
beforeEach(() => {
  vi.useFakeTimers();
  pressed = 0;
  site.held = false;
  fake.state.storage = {};
  fake.state.session = {};
  fake.state.messages = [];
  fake.state.tabUrls = {};
  fake.state.pageUrl = `${origin}/signin`;
  fake.state.observedPath = "/signin";
  fake.state.present = new Set(["password", "login"]);
  fake.state.extracted = {};
  fake.state.onExecute = async (message) => {
    const { step } = message["operation"] as {
      step: { kind: string; target?: { id?: string } };
    };
    if (step.kind !== "click") return;
    if (JSON.stringify(step.target) === JSON.stringify(target("next"))) pressed += 1;
    else fake.state.present = new Set(["code", "next"]);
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
const popupFills = () => fake.state.messages.filter((entry) => entry.type === "login.detail.fill");

/** A login left at the security code while the window asks for the master password. */
async function asked(otherCard: { reprompt?: true } = {}) {
  const report = vi.fn<(report: LoginReport) => void>();
  let answer!: (value: "verified") => void;
  const askMasterPassword = vi.fn(
    (_input: unknown) => new Promise<"verified">((resolve) => (answer = resolve)),
  );
  const h = harness(
    {
      repromptSites: [{ hostname: new URL(origin).hostname, includeSubdomains: false }],
      detailLinks: [link],
    },
    {
      passkeys: async () => ({ passkey: false, discoverable: false }),
      report,
      askMasterPassword,
      extraItems: [
        { id: cardId, builtin: [code], custom: [], reprompt: true as const },
        { id: otherCardId, builtin: [code], custom: [], ...otherCard },
      ],
    },
  );
  h.fields.mockImplementation(async ({ account, fieldId }) =>
    fieldId !== code.id ? "synthetic-secret" : account.itemId === otherCardId ? "345" : "012",
  );
  h.recipes.recipe.mockResolvedValue(asking);
  expect(await h.hello()).toEqual({ ok: true });
  await until(() => attempt()?.["state"] === "watching" && askMasterPassword.mock.calls.length > 0);
  const outcomes = () =>
    report.mock.calls.flatMap(([value]) => (value.type === "handler" ? [value.outcome] : []));
  return { h, outcomes, answer: () => answer("verified") };
}

/** The popup's Fill of the other card. */
const fillOther = (h: ReturnType<typeof harness>) =>
  h.login.handle(
    {
      version: 1,
      type: "login.detail.fill",
      tabId: 1,
      documentId: "synthetic-document",
      detail: "card-code",
      connectionId,
      itemId: otherCardId,
      fieldId: code.id,
    },
    {
      id: "synthetic-extension",
      url: "chrome-extension://synthetic-extension/popup.html",
    } as never,
  );
const onlyFilled = () => {
  expect(popupFills()).toEqual([
    expect.objectContaining({
      fields: [{ target: target("code"), value: "012", secret: "card-code" }],
    }),
  ]);
  expect(popupFills()[0]).not.toHaveProperty("press");
  expect(pressed).toBe(0);
};

describe("a login that got the master password for a linked detail (ADR 0061)", () => {
  it("fills the value, presses the button once and signs in", async () => {
    const { h, outcomes, answer } = await asked();
    expect(pressed).toBe(0);
    answer();
    await until(() => pressed > 0);
    // The login has the page now, so the popup fills nothing beside it.
    expect(await fillOther(h)).toEqual({ ok: false, reason: "document-gone" });
    fake.state.pageUrl = `${origin}/home`;
    fake.state.observedPath = "/home";
    fake.state.present = new Set(["logout"]);
    await h.hello({ documentId: "home" }, false);
    await until(() => attempt()?.["state"] === "authenticated");
    expect(pressed).toBe(1);
    expect(popupFills()).toEqual([]);
    expect(outcomes()).toEqual(["detail-reprompt", "entered"]);
    expect(h.settings.settings.detailLinks).toEqual([link]);
  });

  it("removes the link and sends nothing again once the site refuses the value", async () => {
    const { h, outcomes, answer } = await asked();
    answer();
    await until(() => pressed > 0);
    await h.hello({ documentId: "again" }, false);
    await until(() => outcomes().includes("shown-again"));
    await until(() => attempt()?.["state"] === "watching");
    expect(h.settings.settings.detailLinks).toEqual([]);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(pressed).toBe(1);
    expect(popupFills()).toEqual([]);
  });

  it.each([
    ["was told to end", true],
    ["ran out a moment ago", false],
  ])("only fills when its wait for the person %s while the window asked", async (_how, told) => {
    const { h, outcomes, answer } = await asked();
    vi.setSystemTime(Date.now() + WATCH_MS);
    if (told) {
      await h.login.siteWaitDue();
      expect(attempt()).toMatchObject({ state: "blocked", outcome: "challenge" });
    }
    answer();
    await until(() => popupFills().length > 0);
    await vi.advanceTimersByTimeAsync(5_000);
    onlyFilled();
    expect(outcomes()).toEqual(["detail-reprompt"]);
    expect(h.settings.settings.detailLinks).toEqual([link]);
  });

  it("only fills while the site is held for a login started in another tab", async () => {
    const { answer } = await asked();
    site.held = true;
    answer();
    await until(() => popupFills().length > 0);
    site.held = false;
    await vi.advanceTimersByTimeAsync(5_000);
    onlyFilled();
  });

  it.each<[string, { reprompt?: true }]>([
    ["and filled while the window asked", {}],
    ["and that waits for the same window", { reprompt: true }],
  ])("sends nothing beside another card the person chose %s", async (_when, otherCard) => {
    const { h, outcomes, answer } = await asked(otherCard);
    const chosen = fillOther(h);
    await vi.advanceTimersByTimeAsync(100);
    expect(popupFills()).toHaveLength(otherCard.reprompt ? 0 : 1);
    answer();
    await vi.advanceTimersByTimeAsync(5_000);
    expect(await chosen).toEqual({ ok: true, pressed: true });
    expect(popupFills()).toEqual([
      expect.objectContaining({
        fields: [{ target: target("code"), value: "345", secret: "card-code" }],
        press: { others: [] },
      }),
    ]);
    expect(pressed).toBe(0);
    expect(outcomes()).toEqual(["detail-reprompt", "detail-pressed"]);
  });
});
