// The shared setup of the tests of a page whose first step matches and whose later element is
// missing (ADR 0041 amendment of 2026-12-25): a recipe learned on the Japanese pages, the
// English pages and a service that repairs it.
import { afterEach, beforeEach, expect, vi } from "vitest";
import { parseLoginRecipe, type LoginRecipe, type LoginStep } from "@pateat/contracts";
import { createRecipeRepairs } from "../repair";
import type { LoginGeneration } from "../runtime/deps";
import type { LoginReport } from "../runtime/report";
import type { createBrowserFake } from "./browser-fake";
import { createRuntimeTestHarness } from "./harness";

export function missingStepFixture(fake: ReturnType<typeof createBrowserFake>) {
  const {
    origin,
    connectionId,
    itemId,
    otherItemId,
    target,
    startsOf,
    recipe,
    savedBinding,
    uriMatch,
    harness,
    setPause,
    sender,
  } = createRuntimeTestHarness(fake);

  afterEach(() => {
    for (const listener of fake.state.removed.splice(0))
      for (const tabId of [1, 2]) listener(tabId);
    fake.state.awaitReply = undefined;
    fake.state.disabled = new Set();
  });
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.badges = {};
    fake.state.reconnects = [];
    fake.state.onReconnect = undefined;
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.pageUrl = "https://login.example/signin/id";
    fake.state.onExecute = undefined;
    fake.state.tabUrls = {};
    fake.state.incognito = new Set();
    fake.state.observed = ["unique", "missing"];
    fake.state.observedPath = "/signin/id";
    // The page in English: the recipe learned its button in Japanese.
    fake.state.present = new Set(["email", "Continue"]);
    fake.state.unusable = new Set();
    fake.state.disabled = new Set();
    fake.state.edited = new Set();
    fake.state.unobservable = new Set();
    fake.state.awaited = { ok: true };
    fake.state.onAwait = undefined;
    fake.state.executeReply = undefined;
    fake.state.switchReply = { ok: true };
    fake.state.chosen = { ok: true, click: "entry" };
    fake.state.siteAccount = { ok: false };
    fake.state.gone = new Set();
    fake.state.extracted = {};
    fake.state.signs = undefined;
    fake.state.signIn = false;
    fake.state.loaded = true;
  });

  const id = `gen-${"d".repeat(32)}`;
  const button = (value: string) => ({ by: "text" as const, value });
  const idSteps = (next: string): LoginStep[] => [
    {
      kind: "fill",
      path: "/signin/id",
      fields: [{ slot: "username", target: target("email") }],
      effect: "prepare",
    },
    { kind: "click", path: "/signin/id", target: button(next), purpose: "advance" },
  ];
  const passwordSteps = (login: string): LoginStep[] => [
    {
      kind: "fill",
      path: "/signin/pwd",
      fields: [{ slot: "password", target: target("password") }],
      effect: "prepare",
    },
    { kind: "click", path: "/signin/pwd", target: button(login), purpose: "submit" },
  ];
  const { completion: _learned, ...bare } = recipe;
  const layoutOf = (layout: string, revision: number, steps: LoginStep[], recipeId = id) =>
    parseLoginRecipe({
      ...bare,
      id: recipeId,
      revision,
      layout,
      slots: steps.length > 2 ? ["username", "password"] : ["username"],
      steps,
      maxSubmissions: steps.length > 2 ? 2 : 1,
      ...(steps.length > 2 ? { completion: [{ target: target("authenticated") }] } : {}),
    });
  const japanese = layoutOf("1000", 3, [...idSteps("続ける"), ...passwordSteps("ログイン")]);
  const page = (path: string, candidates: unknown[]) => ({
    login: {
      ok: true,
      observation: { version: 1, origin, path, language: "en", complete: true, candidates },
    },
  });
  const idPage = page("/signin/id", [
    { id: "c1", role: "email", target: target("email"), label: "Email address" },
    { id: "c2", role: "button", target: button("Continue"), label: "Continue" },
  ]);
  const passwordPage = page("/signin/pwd", [
    { id: "c1", role: "password", target: target("password"), label: "Password" },
    { id: "c2", role: "button", target: button("Sign in"), label: "Sign in" },
  ]);
  const status = () =>
    fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[] | undefined;
  const executed = () =>
    fake.state.messages
      .filter((entry) => entry.type === "login.execute")
      .map((entry) => {
        const { step } = (entry as unknown as { operation: { step: LoginStep } }).operation;
        return step.kind === "fill"
          ? `fill:${step.fields.map((field) => field.target.value).join(",")}`
          : `click:${step.kind === "click" ? step.target.value : ""}`;
      });
  /** Ends a wait for elements the page does not show at once, with why, as the document does. */
  const waits = (miss = "missing") => {
    fake.state.awaitReply = (readiness) =>
      (readiness as unknown as { targets: { value: string }[] }).targets.every(
        ({ value }) => fake.state.present!.has(value) && !fake.state.disabled.has(value),
      )
        ? { ok: true }
        : ({ ok: false, reason: "timeout", miss } as { ok: boolean });
  };
  function start(
    layouts: LoginRecipe[],
    generate: LoginGeneration["generate"] = async () => ({
      outcome: "abstained",
      reason: "ambiguous",
    }),
    settings: Parameters<typeof harness>[0] = {},
    live: Parameters<typeof harness>[1] = {},
  ) {
    const reports: LoginReport[] = [];
    const generation = {
      available: vi.fn<LoginGeneration["available"]>(async () => true),
      generate: vi.fn<LoginGeneration["generate"]>(async (request, sent) => {
        sent?.();
        return generate(request, sent);
      }),
      generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
      judge: vi.fn<LoginGeneration["judge"]>(async () => ({ verdict: "unclear" })),
      slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
    };
    const h = harness(
      {
        bindings: [
          {
            ...savedBinding,
            recipeId: layouts[0]!.id,
            slots: [
              { slot: "username", field: "username" },
              { slot: "password", field: "password" },
            ],
          },
        ],
        ...settings,
      },
      {
        username: true,
        report: (entry) => reports.push(entry),
        generation,
        repairs: createRecipeRepairs({
          read: async () => fake.state.storage["repairs"],
          write: async (value) => {
            fake.state.storage["repairs"] = value;
          },
        }),
        uris: async () => ({ ok: true as const, data: uriMatch() }),
        ...live,
      },
    );
    h.fields.mockImplementation(async ({ fieldId }) =>
      fieldId === "login.username" ? "me@example.com" : "synthetic-secret",
    );
    h.recipes.starts.mockResolvedValue(startsOf([layouts[0]!.steps[0]!]));
    h.recipes.recipe.mockImplementation(
      async (_origin: string, path: string, recipeId?: string, layout?: string) =>
        recipeId === undefined
          ? path === "/signin/id"
            ? layouts.at(-1)
            : undefined
          : (layouts.find((entry) => entry.layout === layout) ?? layouts.at(-1)),
    );
    Object.assign(h.recipes, {
      layouts: vi.fn(async (_origin: string, path: string) =>
        path === "/signin/id"
          ? layouts.map((entry) => ({
              recipe: entry,
              createdAt: Number(entry.layout),
              language: entry.layout === "1000" ? "ja" : "en",
            }))
          : [],
      ),
      layoutsOf: vi.fn(async () => layouts),
    });
    waits();
    return { h, reports, generation };
  }
  const repairs = (reports: LoginReport[]) =>
    reports.flatMap((entry) =>
      entry.type === "repair" ? [`${entry.outcome}:${entry.reason ?? ""}`] : [],
    );
  const sentNothing = ({
    generation,
    reports,
  }: Pick<ReturnType<typeof start>, "generation" | "reports">) => {
    expect(generation.generate).not.toHaveBeenCalled();
    expect(repairs(reports)).toEqual([]);
  };
  /** The site: "Continue" leads to the password page and "Sign in" to the signed-in one. */
  const site = (passwordButton = "Sign in") => {
    fake.state.onExecute = async (message) => {
      const { step } = message["operation"] as { step: LoginStep };
      if (step.kind !== "click") return;
      const next = step.purpose === "advance";
      fake.state.observedPath = next ? "/signin/pwd" : "/home";
      fake.state.pageUrl = `https://login.example${fake.state.observedPath}`;
      fake.state.present = new Set(next ? ["password", passwordButton] : ["authenticated"]);
      fake.state.signIn = next ? { password: true } : false;
      fake.state.extracted = next ? passwordPage : {};
    };
  };
  const ended = () =>
    vi.waitFor(() =>
      expect(status()).toMatchObject([{ state: "blocked", outcome: "retry-limit" }]),
    );

  type Harness = ReturnType<typeof harness>;
  /** The person's own trusted press or Enter in the login's document, as it reports one. */
  const personStep = (h: Harness) =>
    h.login.handle(
      {
        version: 1,
        type: "login.document.person-step",
        token: "synthetic-token",
        path: "/signin/id",
      },
      sender(),
    );
  /** The service's answer to the English start page, with what happens while it is made. */
  const english =
    (layouts: LoginRecipe[], during: () => unknown): LoginGeneration["generate"] =>
    async () => {
      await during();
      const next = layoutOf("2000", 4, idSteps("Continue"));
      layouts.splice(0, layouts.length, { ...japanese, revision: 4 }, next);
      return { outcome: "recipe", recipe: next };
    };

  return {
    origin,
    connectionId,
    itemId,
    otherItemId,
    target,
    savedBinding,
    uriMatch,
    harness,
    setPause,
    sender,
    id,
    bare,
    button,
    idSteps,
    passwordSteps,
    layoutOf,
    japanese,
    page,
    idPage,
    passwordPage,
    status,
    executed,
    waits,
    start,
    repairs,
    sentNothing,
    site,
    ended,
    personStep,
    english,
  };
}
