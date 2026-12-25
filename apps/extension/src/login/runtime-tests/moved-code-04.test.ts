import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { handlerStartSteps, parseLoginRecipe, projectionOn } from "@pateat/contracts";
import { handlerReadiness } from "../wire";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { app, code, mfa, movedCodeFixture } = await import("./moved-code-fixture");
const {
  origin,
  recipe,
  known,
  learned,
  movedCode,
  quiet,
  asking,
  savedBinding,
  liveDefault,
  attempt,
  did,
  restart,
  submitted,
  sender,
  moveTo,
  judgeOf,
} = movedCodeFixture(fake);
type H = Awaited<ReturnType<typeof submitted>>["h"];
type Reports = Awaited<ReturnType<typeof submitted>>["reports"];

// ADR 0022 amendment of 2026-12-25: what the code's page and the login's own recipes know.
describe("a code page of another origin beside the recipes of the site", () => {
  afterEach(() => {
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });
  const typedAndSent = [`totp ${code}`, "press Verify"];
  const ended = { state: "blocked", outcome: "left-origin" };
  const signedIn = { state: "authenticated", outcome: "authenticated" };

  describe("where that origin has a recipe of its own for the page", () => {
    const { completion: _completion, movedCodes: _movedCodes, ...bare } = known;
    const { field, target: verify, path } = movedCode;
    /** Its sign-in form is elsewhere, and a handler types the code of this page. */
    const handled = parseLoginRecipe({
      ...bare,
      id: "app-signin",
      origin: app,
      handlers: [{ kind: "totp", path, field, target: verify! }],
    });
    /** The page itself is all it knows. */
    const codeOnly = parseLoginRecipe({
      ...bare,
      id: "app-signin",
      origin: app,
      slots: ["totp"],
      steps: [
        { kind: "fill", path, fields: [{ slot: "totp", target: field }] },
        { kind: "click", path, target: verify!, purpose: "submit" },
      ],
    });
    const settings = (own: typeof recipe) => ({
      siteDefaults: [liveDefault(), liveDefault({ origin: app })],
      bindings: [
        savedBinding,
        {
          ...savedBinding,
          recipeId: own.id,
          origin: app,
          slots: own.slots.map((slot) => ({
            slot,
            field: slot === "totp" ? ("totp" as const) : ("password" as const),
          })),
        },
      ],
    });
    const knows = (h: H, own: typeof recipe) => {
      const before = h.recipes.recipe.getMockImplementation()!;
      h.recipes.recipe.mockImplementation(async (...args) =>
        args[0] === app ? own : before(...args),
      );
      const starts = h.recipes.starts.getMockImplementation()!;
      h.recipes.starts.mockImplementation(async (at) =>
        at === app
          ? [
              {
                path: own.steps[0]!.path,
                steps: [own.steps[0]!],
                handlers: handlerStartSteps(own).map(handlerReadiness),
              },
            ]
          : starts(at),
      );
      Object.assign(h.recipes, { handlers: async (at: string) => (at === app ? [own] : []) });
    };
    /** The page announces itself with what its recipe may start at there. */
    const announces = (h: H, own: typeof recipe, documentId: string) => {
      fake.state.tabUrls[1] = mfa;
      fake.state.observedPath = path;
      fake.state.signs = asking;
      fake.state.present = new Set([field.value, verify!.value]);
      return h.login.handle(
        {
          version: 1,
          type: "login.document.ready",
          token: "synthetic-token",
          start: { path, ...(own === handled ? { handler: "totp" } : {}) },
        },
        sender({ documentId, url: mfa }),
      );
    };
    const refused = (reports: Reports) =>
      reports.flatMap((entry) =>
        entry.type === "refused" ? [`${entry.reason} ${entry.detail ?? ""}`] : [],
      );

    describe.each([
      { name: "a handler", own: handled },
      { name: "a first step", own: codeOnly },
    ])("that types it by $name", ({ own }) => {
      it("starts there while no code was typed", async () => {
        const { h, reports } = await submitted({ settings: settings(own) });
        knows(h, own);
        await moveTo(h, `${app}/home`, "home-document", quiet);
        await vi.waitFor(() => expect(attempt()).toMatchObject(signedIn));
        expect(await announces(h, own, "mfa-document")).toEqual({ ok: true });
        await vi.waitFor(() => expect(did()).toContain(`totp ${code}`));
        expect(refused(reports)).toEqual([]);
      });

      it("types no second code once the site refused the first", async () => {
        const { h, reports } = await submitted({
          settings: settings(own),
          acts: (step, at) => {
            if (step.kind === "click") void announces(at, own, "again-document");
          },
        });
        knows(h, own);
        await moveTo(h, mfa, "mfa-document");
        await vi.waitFor(() => expect(attempt()).toMatchObject(ended));
        await vi.waitFor(() => expect(refused(reports)).toContain("not-started handler-held"));
        await announces(h, own, "third-document");
        expect(did()).toEqual(typedAndSent);
      });

      it("types it there once the page took none for the first login", async () => {
        const { h, reports } = await submitted({
          settings: settings(own),
          acts: () => {
            fake.state.executeReply = {
              ok: false,
              mutation: "none",
              reason: "structural-mismatch",
              detail: "code-page",
            };
          },
        });
        knows(h, own);
        await moveTo(h, mfa, "mfa-document");
        await vi.waitFor(() => expect(attempt()).toMatchObject(ended));
        expect(did()).toEqual([`totp ${code}`]);
        // The page's own recipe reads it by its own rules.
        fake.state.executeReply = undefined;
        expect(await announces(h, own, "again-document")).toEqual({ ok: true });
        await vi.waitFor(() => expect(did()).toEqual([`totp ${code}`, `totp ${code}`]));
        expect(refused(reports)).toEqual([]);
      });

      it("types none after a worker restart either", async () => {
        const stop = vi.fn(() => new Promise<never>(() => undefined));
        const { h } = await submitted({ settings: settings(own), acts: stop });
        void moveTo(h, mfa, "mfa-document");
        await vi.waitFor(() => expect(stop).toHaveBeenCalled());
        const later = restart({ settings: settings(own) });
        knows(later.h, own);
        await announces(later.h, own, "again-document");
        await vi.waitFor(() => expect(attempt()).toMatchObject(ended));
        await announces(later.h, own, "third-document");
        expect(refused(later.reports)).toContain("not-started handler-held");
        // The new worker's page was told nothing.
        expect(did()).toEqual([]);
      });
    });
  });

  it("types the code while another login's code start holds the site", async () => {
    fake.state.session = {
      "pateat.login-code-starts.v1": [
        { site: "login.example", incognito: false, attemptId: "another", at: Date.now() },
      ],
    };
    const { h } = await submitted({
      acts: (step, at) => {
        if (step.kind === "click") void moveTo(at, `${app}/home`, "home-document", quiet);
      },
    });
    await moveTo(h, mfa, "mfa-document");
    await vi.waitFor(() => expect(attempt()).toMatchObject(signedIn));
    expect(did()).toEqual(typedAndSent);
  });

  describe("for a login on another start path of its recipe (ADR 0060)", () => {
    const alias = "/student";
    const home = {
      acts: (step: { kind: string }, h: H) => {
        if (step.kind === "click") void moveTo(h, `${app}/home`, "home-document", quiet);
      },
    };
    beforeEach(() => {
      fake.state.pageUrl = `${origin}${alias}`;
      fake.state.observedPath = alias;
    });
    /** The recipe's projection there, as the lookups give it. */
    const onAlias = (runs: typeof recipe) => (h: H) => {
      h.recipes.recipe.mockImplementation(async (at, path, ...rest: unknown[]) => {
        const start = rest[0] === undefined ? path : rest[2];
        return at !== origin ? undefined : start === alias ? projectionOn(runs, alias) : runs;
      });
      h.recipes.starts.mockResolvedValue([
        { path: alias, steps: [projectionOn(runs, alias).steps[0]!] },
      ]);
      Object.assign(h.recipes, { startAlias: async () => true });
    };

    it("takes the page the judge names", async () => {
      const { h, judge, outcomes } = await submitted({
        ...home,
        runs: recipe,
        // The service answers on the recipe's own start path.
        judge: judgeOf({ verdict: "challenge", recipe: learned }),
        before: onAlias(recipe),
      });
      expect(attempt()).toMatchObject({ start: alias });
      await moveTo(h, mfa, "mfa-document");
      await vi.waitFor(() => expect(attempt()).toMatchObject(signedIn));
      expect(outcomes()).toEqual(["held", "typed learned", "sent pressed"]);
      expect(did()).toEqual(typedAndSent);
      expect(judge).toHaveBeenCalledTimes(1);
    });

    it("uses the kept entry in the next login", async () => {
      const { h, judge, outcomes } = await submitted({ ...home, before: onAlias(known) });
      expect(attempt()).toMatchObject({ start: alias });
      await moveTo(h, mfa, "mfa-document");
      await vi.waitFor(() => expect(attempt()).toMatchObject(signedIn));
      expect(outcomes()).toEqual(["held", "typed kept", "sent pressed"]);
      expect(judge).not.toHaveBeenCalled();
    });
  });

  describe("kept without a button", () => {
    const { target: verify, ...buttonless } = movedCode;
    const runs = parseLoginRecipe({ ...known, movedCodes: [buttonless] });
    const field = { id: "c1", role: "text", target: movedCode.field, label: "Code", group: "g1" };
    const button = { id: "c2", role: "button", target: verify, label: "Verify" };
    /** How the page describes itself. */
    const describes = (...candidates: object[]) => {
      fake.state.extracted = {
        "signed-in": {
          ok: true,
          observation: {
            version: 1,
            origin: app,
            path: "/auth/mfa",
            language: "en",
            complete: true,
            candidates,
          },
        },
      };
    };

    it("asks the judge once the code's form shows one, and presses it", async () => {
      const { h, judge, outcomes } = await submitted({
        runs,
        acts: (step, at) => {
          if (step.kind === "click") void moveTo(at, `${app}/home`, "home-document", quiet);
        },
      });
      describes(field, { ...button, group: "g1" });
      await moveTo(h, mfa, "mfa-document");
      await vi.waitFor(() => expect(attempt()).toMatchObject(signedIn));
      expect(judge).toHaveBeenCalledTimes(1);
      expect(outcomes()).toEqual(["held", "typed learned", "sent pressed"]);
      expect(did()).toEqual(typedAndSent);
    });

    it.each([
      ["shows none", [field]],
      ["shows one elsewhere on the page", [field, { ...button, group: "g2" }]],
      ["cannot be described", undefined],
    ])("is used as it is while the form %s", async (_name, candidates) => {
      const { h, judge, outcomes } = await submitted({
        runs,
        acts: (_step, at) => void moveTo(at, `${app}/home`, "home-document", quiet),
      });
      if (candidates) describes(...candidates);
      else fake.state.extracted = {};
      await moveTo(h, mfa, "mfa-document");
      await vi.waitFor(() => expect(attempt()).toMatchObject(signedIn));
      expect(judge).not.toHaveBeenCalled();
      expect(outcomes()).toEqual(["held", "typed kept", "sent page"]);
      expect(did()).toEqual([`totp ${code}`]);
    });
  });
});
