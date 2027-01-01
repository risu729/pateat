import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  laterStartSteps,
  parseLoginRecipe,
  type LoginRecipe,
  type LoginStep,
} from "@pateat/contracts";
import { secretStart } from "../runtime/steps";
import type { LoginPauses } from "../pause";
import type { LoginReport } from "../runtime/report";
import { laterReadiness } from "../wire";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { itemId, otherItemId, target, recipe, uriMatch, harness, liveDefault, setPause, realTime } =
  createRuntimeTestHarness(fake);

const fill = (path: string, ...slots: ("username" | "password")[]) => ({
  kind: "fill" as const,
  path,
  fields: slots.map((slot) => ({
    slot,
    target: target(slot === "username" ? "email" : "password"),
  })),
});
const click = (path: string, value: string, purpose: "advance" | "submit") => ({
  kind: "click" as const,
  path,
  target: target(value),
  purpose,
});
/** An email page, then a password page, on one path or two. */
const emailFirst = (first: string, second: string) =>
  parseLoginRecipe({
    ...recipe,
    slots: ["username", "password"],
    steps: [
      fill(first, "username"),
      click(first, "next", "advance"),
      fill(second, "password"),
      click(second, "login", "submit"),
    ],
    maxSubmissions: 2,
  });
/** Microsoft's page that asks a signed-in session for the code again. */
const codeAlone = parseLoginRecipe({
  ...recipe,
  slots: ["totp"],
  steps: [
    { kind: "fill", path: "/signin", fields: [{ slot: "totp", target: target("code") }] },
    click("/signin", "verify", "submit"),
  ],
});
const starting = (index: number, partial = false) => ({
  variants: new Map([[0, [index]]]),
  partial: new Set(partial ? [`0:${index}`] : []),
  button: false,
});

describe("where a login starts with the password or the code alone (ADR 0028 amendment of 2026-12-25)", () => {
  const beside = [target("password")];

  it("is a password page, or a later step on the email page's own path", () => {
    expect(secretStart(recipe, "/signin", undefined, "password")).toEqual(beside);
    expect(
      secretStart(emailFirst("/signin", "/signin"), "/signin", starting(2), "password"),
    ).toEqual(beside);
    expect(secretStart(emailFirst("/id", "/signin"), "/signin", starting(2), "password")).toEqual(
      beside,
    );
  });

  it("is no page that asks for the identifier, another path or a verification page", () => {
    const used = emailFirst("/signin", "/signin");
    expect(secretStart(used, "/signin", undefined, "password")).toEqual([]);
    expect(secretStart(used, "/other", starting(2), "password")).toEqual([]);
    expect(secretStart(used, "/signin", starting(3), "password")).toEqual([]);
    const confirm: LoginRecipe = { ...recipe, pageKind: "confirm" };
    expect(secretStart(confirm, "/signin", undefined, "password")).toEqual([]);
  });

  it("is a page that asks for an authenticator app's code alone (#2665)", () => {
    expect(secretStart(codeAlone, "/signin", undefined, "totp")).toEqual([target("code")]);
    expect(secretStart(codeAlone, "/signin", undefined, "password")).toEqual([]);
    const both = parseLoginRecipe({
      ...codeAlone,
      slots: ["password", "totp"],
      steps: [
        {
          kind: "fill",
          path: "/signin",
          fields: [
            { slot: "password", target: target("password") },
            { slot: "totp", target: target("code") },
          ],
        },
        codeAlone.steps[1]!,
      ],
    });
    expect(secretStart(both, "/signin", undefined, "password")).toEqual(beside);
    expect(secretStart(both, "/signin", undefined, "totp")).toEqual([target("code")]);
    const confirm: LoginRecipe = { ...codeAlone, pageKind: "confirm" };
    expect(secretStart(confirm, "/signin", undefined, "totp")).toEqual([]);
  });

  it("takes a step with both inputs only where the identifier's does not show", () => {
    const both = parseLoginRecipe({
      ...recipe,
      slots: ["username", "password"],
      steps: [fill("/signin", "username", "password"), recipe.steps[1]!],
    });
    expect(secretStart(both, "/signin", undefined, "password")).toEqual([]);
    expect(secretStart(both, "/signin", starting(0), "password")).toEqual([]);
    expect(secretStart(both, "/signin", starting(0, true), "password")).toEqual(beside);
  });
});

describe("the account a password page shows (ADR 0028 amendment of 2026-12-25)", () => {
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.messages = [];
    fake.state.present = undefined;
    fake.state.siteAccount = { ok: true, index: 1 };
  });
  afterEach(() => {
    fake.state.siteAccount = { ok: false };
    fake.state.awaitReply = undefined;
    fake.state.pageUrl = "https://login.example/signin";
    fake.state.observedPath = "/signin";
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });
  const asked = () => fake.state.messages.filter((entry) => entry.type === "login.site.account");
  const attempts = () => fake.state.storage["pateat.login-attempts.v5"];
  function password(
    settings: Parameters<typeof harness>[0] = {},
    used: LoginRecipe = recipe,
    reports: LoginReport[] = [],
    live: Parameters<typeof harness>[1] = {},
  ) {
    const h = harness(
      { siteDefaults: [], bindings: [], ...settings },
      {
        allowedOrigins: [],
        username: true,
        otherUsername: true,
        report: (entry) => reports.push(entry),
        uris: async () => ({
          ok: true,
          data: uriMatch({
            candidates: [itemId, otherItemId].map((id) => ({
              itemId: id,
              matches: [{ uriIndex: 0, match: 0 as const }],
            })),
          }),
        }),
        ...live,
      },
    );
    h.recipes.recipe.mockResolvedValue(used);
    h.fields.mockImplementation(async ({ account, fieldId }) =>
      fieldId === "login.username"
        ? account.itemId === itemId
          ? "a@example.com"
          : "b@example.com"
        : "synthetic-secret",
    );
    return h;
  }

  it("logs in with the item it names, and never saves it", async () => {
    const reports: LoginReport[] = [];
    const h = password({}, recipe, reports);
    expect(await h.hello()).toEqual({ ok: true });
    expect(asked()).toEqual([
      expect.objectContaining({
        path: "/signin",
        targets: [],
        beside: [target("password")],
        usernames: ["a@example.com", "b@example.com"],
      }),
    ]);
    await vi.waitFor(() =>
      expect(attempts()).toMatchObject([
        { state: "authenticated", account: { itemId: otherItemId } },
      ]),
    );
    expect(reports).toContainEqual(
      expect.objectContaining({ type: "start", account: "site-value", itemId: otherItemId }),
    );
    expect(h.store.update).not.toHaveBeenCalled();
    expect(h.settings.settings.siteDefaults).toEqual([]);
  });

  it("logs in with the item whose address a page shows that asks for the code alone (#2665)", async () => {
    const h = password({}, codeAlone);
    const handle = h.store.handle.getMockImplementation()!;
    h.store.handle.mockImplementation(async () => {
      const response = await handle();
      const field = { id: "login.totp-code", label: "TOTP", name: null, kind: "otp" };
      if (response.ok)
        for (const item of response.catalog.connections[0]!.items) item.fields.push(field as never);
      return response;
    });
    expect(await h.hello()).toEqual({ ok: true });
    expect(asked()).toEqual([expect.objectContaining({ targets: [], codes: [target("code")] })]);
    await vi.waitFor(() =>
      expect(attempts()).toMatchObject([
        { state: "authenticated", account: { itemId: otherItemId } },
      ]),
    );
  });

  it("goes on by itself on the site's later pages, within the relogin guard", async () => {
    const h = password();
    const relogins = () => fake.state.session["pateat.login-relogins.v1"];
    for (const [index, documentId] of ["first", "second"].entries()) {
      // eslint-disable-next-line no-await-in-loop
      expect(await h.hello({ documentId })).toEqual({ ok: true });
      // eslint-disable-next-line no-await-in-loop
      await vi.waitFor(() =>
        expect(relogins()).toMatchObject([
          {
            site: "login.example",
            at: Array.from({ length: index + 1 }, () => expect.any(Number)),
          },
        ]),
      );
    }
    // The person chose nothing, so the site does not ask every time (ADR 0063).
    expect(fake.state.session["pateat.login-ask-every-time.v1"] ?? []).toEqual([]);
    expect(await h.hello({ documentId: "third" })).toEqual({ ok: false, reason: "relogin-limit" });
    expect(asked()).toHaveLength(2);
  });

  it("stops before its submit when the person pauses the site", async () => {
    realTime();
    const h = password();
    fake.state.openTabs = [1];
    let pausing: Promise<unknown> | undefined;
    fake.state.onExecute = async (message) => {
      if ((message["operation"] as { step: { kind: string } }).step.kind !== "fill") return;
      pausing = setPause(h, true);
      await pausing;
    };
    try {
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() => expect(pausing).toBeDefined());
      await pausing;
      await vi.waitFor(() => expect(attempts()).toEqual([]));
      expect(fake.state.messages.filter((entry) => entry.type === "login.execute")).toHaveLength(1);
      // Nor does it end the pause, as a login the person picked would.
      expect(fake.state.session["pateat.login-pauses.v1"]).toHaveLength(1);
    } finally {
      fake.state.onExecute = undefined;
      fake.state.openTabs = undefined;
      vi.useRealTimers();
    }
  });

  it("logs in after the pause is over", async () => {
    realTime();
    const h = password();
    fake.state.openTabs = [1];
    let pausing: Promise<unknown> | undefined;
    fake.state.onExecute = async () => {
      pausing ??= setPause(h, true);
      await pausing;
    };
    try {
      await h.hello();
      await vi.waitFor(() => expect(pausing).toBeDefined());
      await vi.waitFor(() => expect(attempts()).toEqual([]));
      fake.state.onExecute = undefined;
      await setPause(h, false);
      expect(await h.hello({ documentId: "resumed" })).toEqual({ ok: true });
      await vi.waitFor(() =>
        expect(attempts()).toMatchObject([
          { state: "authenticated", account: { itemId: otherItemId } },
        ]),
      );
    } finally {
      fake.state.onExecute = undefined;
      fake.state.openTabs = undefined;
      vi.useRealTimers();
    }
  });

  it("asks the person where it names none, as before", async () => {
    fake.state.siteAccount = { ok: false, spent: true };
    const h = password();
    expect(await h.hello()).toEqual({ ok: false, reason: "account-ambiguous" });
    // Announced again, its content script would answer no more.
    expect(await h.hello()).toEqual({ ok: false, reason: "account-ambiguous" });
    expect(asked()).toHaveLength(1);
    expect(attempts()).toBeUndefined();
  });

  it("logs in once where the page announces again during the wait", async () => {
    const h = password();
    let again: Promise<unknown> | undefined;
    fake.state.onSiteAccount = async () => {
      if (again) return;
      again = h.hello();
      await vi.waitFor(() => expect(asked()).toHaveLength(2));
    };
    await h.hello();
    fake.state.onSiteAccount = undefined;
    expect(await again).toEqual({ ok: true });
    await vi.waitFor(() =>
      expect(attempts()).toMatchObject([
        { state: "authenticated", account: { itemId: otherItemId } },
      ]),
    );
  });

  it("is not read with a saved default, which logs in", async () => {
    await password({ siteDefaults: [liveDefault()] }).hello();
    await vi.waitFor(() => expect(attempts()).toMatchObject([{ account: { itemId } }]));
    expect(asked()).toEqual([]);
  });

  it("is not read on a paused site", async () => {
    const pauses = { until: async () => Date.now() + 60_000 } as unknown as LoginPauses;
    expect(await password({}, recipe, [], { pauses }).hello()).toEqual({
      ok: false,
      reason: "paused",
    });
    expect(asked()).toEqual([]);
  });

  it("is not read on a page that asks for the identifier", async () => {
    const both = parseLoginRecipe({
      ...recipe,
      slots: ["username", "password"],
      steps: [fill("/signin", "username", "password"), recipe.steps[1] as LoginStep],
    });
    await password({}, both).hello();
    expect(asked()).toEqual([expect.objectContaining({ targets: [target("email")] })]);
    expect(asked()[0]).not.toHaveProperty("beside");
  });

  // Microsoft shows its email and its password page on one path.
  it.each(["/signin/pwd", "/signin/id"])(
    "is read where a login starts at its later password step on %s",
    async (path) => {
      const used = emailFirst("/signin/id", path);
      const shown = new Set(["password", "login"]);
      fake.state.present = shown;
      fake.state.pageUrl = `https://login.example${path}`;
      fake.state.observedPath = path;
      fake.state.awaitReply = (readiness) => ({
        ok: (readiness as unknown as { targets: { value: string }[] }).targets.every((entry) =>
          shown.has(entry.value),
        ),
      });
      const h = password({}, used);
      h.recipes.recipe.mockResolvedValue(path === "/signin/id" ? used : undefined);
      h.recipes.starts.mockResolvedValue([
        {
          path: "/signin/id",
          steps: [used.steps[0]!],
          later: laterStartSteps(used).map(laterReadiness),
        },
      ]);
      Object.assign(h.recipes, { later: async () => [used] });
      expect(await h.hello()).toEqual({ ok: true });
      expect(asked()).toEqual([
        expect.objectContaining({
          path,
          targets: path === "/signin/id" ? [target("email")] : [],
          beside: [target("password")],
        }),
      ]);
      await vi.waitFor(() =>
        expect(attempts()).toMatchObject([{ account: { itemId: otherItemId } }]),
      );
    },
  );
});
