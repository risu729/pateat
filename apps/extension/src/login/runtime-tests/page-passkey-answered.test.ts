import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LoginStep } from "@pateat/contracts";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, connectionId, itemId, target, recipe, otherItemId, uriMatch, harness, realTime } =
  createRuntimeTestHarness(fake);

describe("a page around a passkey answered outside a login (ADR 0034)", () => {
  afterEach(() => {
    // Close every test's tabs, so no attempt left reconciling answers a later test.
    for (const listener of fake.state.removed.splice(0))
      for (const tabId of [1, 2, 3, 4]) listener(tabId);
    fake.state.replaced.length = 0;
  });
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.badges = {};
    fake.state.reconnects = [];
    fake.state.onReconnect = undefined;
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.pageUrl = "https://login.example/signin";
    fake.state.onExecute = undefined;
    fake.state.tabUrls = {};
    fake.state.incognito = new Set();
    fake.state.observed = ["unique", "missing"];
    fake.state.observedPath = "/signin";
    fake.state.present = undefined;
    fake.state.unusable = new Set();
    fake.state.unobservable = new Set();
    fake.state.disabled = new Set();
    fake.state.awaited = { ok: true };
    fake.state.onAwait = undefined;
    fake.state.executeReply = undefined;
    fake.state.switchReply = { ok: true };
    fake.state.chosen = { ok: true, click: "entry" };
    fake.state.siteAccount = { ok: false };
    fake.state.gone = new Set();
    fake.state.extracted = {};
    fake.state.signs = undefined;
    fake.state.loaded = true;
    fake.state.incognito = new Set();
    fake.state.openTabs = undefined;
  });

  describe("a page a passkey from Pateat signed in, outside any login", () => {
    const executes = () => fake.state.messages.filter((entry) => entry.type === "login.execute");
    const answered = (h: ReturnType<typeof harness>, documentId = "synthetic-document") =>
      h.login.passkeyAnswered(1, origin, "login.example", undefined, {
        incognito: false,
        documentId,
      });
    const refused = { type: "refused", tabId: 1, origin, reason: "passkey-signed-in" };
    it("starts no login on the page the answer went to", async () => {
      // The clock stands still, so the answer's window cannot end between the announcements.
      vi.setTimerTickMode("manual");
      const report = vi.fn<(entry: LoginReport) => void>();
      const h = harness({}, { report });
      answered(h);
      expect(await h.hello()).toEqual({ ok: false, reason: "passkey-signed-in" });
      expect(h.fields).not.toHaveBeenCalled();
      expect(executes()).toEqual([]);
      expect(fake.state.storage["pateat.login-attempts.v5"] ?? []).toEqual([]);
      expect(report).toHaveBeenCalledWith(refused);
      // The form showing again on that page starts nothing either.
      expect(await h.hello()).toEqual({ ok: false, reason: "passkey-signed-in" });
      expect(executes()).toEqual([]);
    });
    it("tells of a sign-in of its own, with a new ID each time (ADR 0095)", () => {
      const signingIn = vi.fn<(login: string, origins: readonly string[]) => void>();
      const h = harness({}, { signingIn });
      answered(h);
      answered(h);
      expect(signingIn.mock.calls.map(([, origins]) => origins)).toEqual([[origin], [origin]]);
      const ids = signingIn.mock.calls.map(([login]) => login);
      expect(new Set(ids).size).toBe(2);
      for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/u);
    });
    it("starts no login when the answer comes while the page is admitted", async () => {
      realTime();
      const report = vi.fn<(entry: LoginReport) => void>();
      const h = harness({}, { report });
      const lookup = h.recipes.recipe.getMockImplementation()!;
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      h.recipes.recipe.mockImplementationOnce(async (...args) => {
        await held;
        return lookup(...args);
      });
      const admitted = h.hello();
      await vi.waitFor(() => expect(h.recipes.recipe).toHaveBeenCalledOnce());
      answered(h);
      release();
      expect(await admitted).toEqual({ ok: false, reason: "passkey-signed-in" });
      expect(h.fields).not.toHaveBeenCalled();
      expect(executes()).toEqual([]);
      expect(report).toHaveBeenCalledWith(refused);
    });
    it("logs in on the tab's next page after the answer went to its previous one", async () => {
      const h = harness();
      answered(h, "previous-document");
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() => expect(executes()).toHaveLength(2));
    });
    it("logs in after an answer that names no page", async () => {
      const h = harness();
      h.login.passkeyAnswered(1, origin, "login.example", undefined, { incognito: false });
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() => expect(executes()).toHaveLength(2));
    });
    it("types no password there after the 15 seconds either, unless a person picks", async () => {
      vi.setTimerTickMode("manual");
      const h = harness();
      answered(h);
      vi.setSystemTime(Date.now() + 14_000);
      expect(await h.hello()).toEqual({ ok: false, reason: "passkey-signed-in" });
      vi.setSystemTime(Date.now() + 1_000);
      vi.setTimerTickMode("nextTimerAsync");
      // The site did not take the passkey: no other way follows by itself (ADR 0034).
      expect(await h.hello()).toEqual({ ok: false, reason: "passkey-signed-in" });
      expect(executes()).toEqual([]);
    });
    it("logs in on that page as on a new visit ten minutes later", async () => {
      vi.setTimerTickMode("manual");
      const h = harness();
      answered(h);
      vi.setSystemTime(Date.now() + 10 * 60_000);
      vi.setTimerTickMode("nextTimerAsync");
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() => expect(executes()).toHaveLength(2));
    });
    it("types no password in a tab whose SSO sign-in of the account failed", async () => {
      fake.state.session["pateat.sso-tried.v1"] = [
        { tabId: 1, account: { origin, connectionId, itemId }, method: 1, at: Date.now() },
      ];
      const h = harness();
      expect(await h.hello()).toEqual({ ok: false, reason: "sso-interrupted" });
      expect(executes()).toEqual([]);
    });
    it("asks the refused page to announce again when the answer's 15 seconds end", async () => {
      vi.setTimerTickMode("manual");
      const h = harness();
      answered(h);
      await vi.advanceTimersByTimeAsync(5_000);
      expect(await h.hello()).toEqual({ ok: false, reason: "passkey-signed-in" });
      // Counted from the answer, not from the refusal.
      await vi.advanceTimersByTimeAsync(9_999);
      expect(fake.state.reconnects).toEqual([]);
      fake.state.onReconnect = () => h.hello();
      await vi.advanceTimersByTimeAsync(1);
      expect(fake.state.reconnects).toEqual([
        { tabId: 1, frameId: 0, documentId: "synthetic-document" },
      ]);
      // Its sign-in form still shows: nothing is typed, and it is not asked again.
      await vi.advanceTimersByTimeAsync(60_000);
      expect(fake.state.reconnects).toHaveLength(1);
      expect(executes()).toEqual([]);
    });
    it("fills the code step the site shows on that page after the 15 seconds", async () => {
      vi.setTimerTickMode("manual");
      const h = harness();
      h.recipes.recipe.mockResolvedValue({
        ...recipe,
        slots: ["totp"],
        steps: [
          { kind: "fill", path: "/signin", fields: [{ slot: "totp", target: target("password") }] },
          { kind: "click", path: "/signin", target: target("login"), purpose: "submit" },
        ],
      } as never);
      answered(h);
      vi.setSystemTime(Date.now() + 15_000);
      vi.setTimerTickMode("nextTimerAsync");
      expect(await h.hello()).not.toEqual({ ok: false, reason: "passkey-signed-in" });
    });
    it.each<[string, (h: ReturnType<typeof harness>) => Promise<unknown>]>([
      [
        "was replaced by the passkey's next page",
        (h) => h.hello({ documentId: "home-document", url: `${origin}/home` }, false),
      ],
      [
        "went away with its tab",
        async () => {
          for (const listener of fake.state.removed) listener(1);
        },
      ],
    ])("asks nothing of the refused page once it %s", async (_name, change) => {
      vi.setTimerTickMode("manual");
      const h = harness();
      answered(h);
      expect(await h.hello()).toEqual({ ok: false, reason: "passkey-signed-in" });
      await change(h);
      await vi.advanceTimersByTimeAsync(15_000);
      expect(fake.state.reconnects).toEqual([]);
      expect(executes()).toEqual([]);
    });
    it("lets the tab's running login follow its own answer, and ask again on its page", async () => {
      let release!: () => void;
      const clicked = new Promise<void>((resolve) => (release = resolve));
      fake.state.onExecute = async (message) => {
        if ((message["operation"] as { step: LoginStep }).step.kind === "click") await clicked;
      };
      const h = harness();
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() => expect(executes()).toHaveLength(2));
      // The bridge answers the page's request while the login submits on it.
      const at = Date.now();
      answered(h);
      release();
      await vi.waitFor(() =>
        expect(fake.state.storage["pateat.login-attempts.v5"]).toMatchObject([
          { state: "authenticated" },
        ]),
      );
      await vi.waitFor(async () => expect(await h.login.active()).toBe(false));
      // Its first step showing again on that page within the answer's window is not refused
      // as the page's own passkey sign-in: that answer was the login's. As the document the
      // login just completed in, it corrects the result, so the tab asks rather than logging
      // in again (ADR 0029, amended 2026-11-03).
      expect(Date.now() - at).toBeLessThan(15_000);
      expect(await h.hello()).toMatchObject({ ok: false, reason: "account-asked" });
      expect(executes()).toHaveLength(2);
    });
    it("logs in with an account picked in the popup on that page", async () => {
      const popup = {
        id: "synthetic-extension",
        url: "chrome-extension://synthetic-extension/popup.html",
      } as never;
      const h = harness(
        { siteDefaults: [], bindings: [] },
        {
          allowedOrigins: [],
          uris: async () => ({
            ok: true,
            data: uriMatch({
              candidates: [
                { itemId, matches: [{ uriIndex: 0, match: 0 }] },
                { itemId: otherItemId, matches: [{ uriIndex: 0, match: 0 }] },
              ],
            }),
          }),
        },
      );
      expect(await h.hello()).toEqual({ ok: false, reason: "account-ambiguous" });
      fake.state.onReconnect = () => h.hello();
      answered(h);
      expect(
        await h.login.handle(
          {
            version: 1,
            type: "login.choice.pick",
            tabId: 1,
            documentId: "synthetic-document",
            connectionId,
            itemId: otherItemId,
            makeDefault: false,
          },
          popup,
        ),
      ).toEqual({ ok: true });
      await vi.waitFor(() => expect(executes()).toHaveLength(2));
      expect(h.fields.mock.calls[0]![0]).toMatchObject({ account: { itemId: otherItemId } });
    });
    it("starts no login in a frame of the page the answer went to", async () => {
      const report = vi.fn<(entry: LoginReport) => void>();
      const signin = fake.state.pageUrl;
      const top = "https://login.example/elsewhere";
      fake.state.pageUrl = top;
      const h = harness({}, { report });
      expect(await h.hello()).toMatchObject({ ok: false, reason: "recipe-not-found" });
      answered(h);
      fake.state.pageUrl = signin;
      fake.state.tabUrls[1] = top;
      const frame = { frameId: 3, documentId: "frame-document", tab: { id: 1, url: top } };
      expect(await h.hello(frame)).toEqual({ ok: false, reason: "passkey-signed-in" });
      expect(executes()).toEqual([]);
      expect(report).toHaveBeenCalledWith({ ...refused, frame: true });
    });
  });
});
