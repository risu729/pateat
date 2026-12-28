import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { parseLoginRecipe, type LocalSettings } from "@pateat/contracts";
import type { LiveUriMatcher } from "../../vault/site-candidates";
import type { LoginReport } from "../runtime/report";

const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, sender, target, startsOf, uriMatch, harness, realTime, setPause } =
  createRuntimeTestHarness(fake);

/**
 * A page that only says its session timed out, as Mobile Suica's, whose one button leads back
 * into the site (ADR 0031 amendment of 2026-12-28).
 */
describe("a page that says its session timed out (ADR 0031 amendment of 2026-12-28)", () => {
  const url = `${origin}/SessionTimeout.html`;
  afterEach(() => {
    for (const listener of fake.state.removed.splice(0)) listener(1);
    vi.useRealTimers();
  });
  beforeEach(() => {
    realTime();
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.pageUrl = url;
    fake.state.tabUrls = {};
    fake.state.loaded = true;
    fake.state.timedOut = { look: { ok: true, shows: true, url }, press: { ok: true } };
  });

  const login = parseLoginRecipe({
    version: 1,
    id: "gen-form",
    revision: 1,
    origin,
    pageKind: "sign-in",
    slots: ["username", "password"],
    steps: [
      {
        kind: "fill",
        path: "/signin",
        fields: [
          { slot: "username", target: target("email") },
          { slot: "password", target: target("password") },
        ],
      },
      { kind: "click", path: "/signin", target: target("continue"), purpose: "submit" },
    ],
    maxSubmissions: 1,
  });
  const uris: LiveUriMatcher = async () => ({ ok: true, data: uriMatch() });
  function setup(options: { overrides?: Partial<LocalSettings>; uris?: LiveUriMatcher } = {}) {
    const report = vi.fn<(report: LoginReport) => void>();
    const h = harness(
      { siteDefaults: [], bindings: [], ...options.overrides },
      { allowedOrigins: [], uris: options.uris ?? uris, username: true, custom: [], report },
    );
    h.recipes.recipe.mockResolvedValue(undefined);
    h.recipes.starts.mockResolvedValue(startsOf([]));
    const announce = (
      members: Record<string, unknown> = {},
      from: Parameters<typeof sender>[0] = {},
    ) =>
      h.login.handle(
        { version: 1, type: "login.document.ready", token: "synthetic-token", ...members },
        sender(from),
      );
    const lines = () =>
      report.mock.calls.map(([line]) => line).filter((line) => line.type === "timed-out");
    return { h, announce, lines };
  }
  const sent = (type: string) =>
    (fake.state.messages as Record<string, unknown>[]).filter((line) => line["type"] === type);
  const looks = () => sent("login.timed-out.look");
  const presses = () => sent("login.timed-out.press");
  const settle = () => new Promise((resolve) => setTimeout(resolve, 40));

  it("presses its button once, and keeps when", async () => {
    const { announce, lines } = setup();
    await announce();
    await vi.waitFor(() =>
      expect(lines()).toEqual([expect.objectContaining({ origin, outcome: "pressed" })]),
    );
    expect(looks()).toEqual([expect.objectContaining({ timeoutMs: 10_000 })]);
    expect(presses()).toEqual([expect.objectContaining({ url })]);
    expect(fake.state.session["pateat.login-timed-out-presses.v1"]).toEqual([
      [1, expect.any(Number)],
    ]);
    // The same page announcing again is not read again.
    await announce();
    await settle();
    expect(looks()).toHaveLength(1);
  });

  it("leaves the notice the site leads back to, also after the worker restarted", async () => {
    const first = setup();
    await first.announce();
    await vi.waitFor(() => expect(first.lines()).toHaveLength(1));
    const { announce, lines } = setup();
    await announce({}, { documentId: "document-2" });
    await vi.waitFor(() =>
      expect(lines()).toEqual([
        expect.objectContaining({ outcome: "refused", reason: "press-limit" }),
      ]),
    );
    expect(presses()).toHaveLength(1);
  });

  it("presses nothing on any other page", async () => {
    fake.state.timedOut = { look: { ok: true, shows: false } };
    const { announce, lines } = setup();
    await announce();
    await vi.waitFor(() => expect(looks()).toHaveLength(1));
    await settle();
    expect(presses()).toEqual([]);
    expect(lines()).toEqual([]);
  });

  it.each([
    [
      "no vault item for the site",
      { uris: async () => ({ ok: true, data: uriMatch({ candidates: [] }) }) },
      "no-vault-match",
    ],
    [
      "sign-in pages only filled",
      {
        overrides: {
          pagePermissionDefaults: {
            "sign-in": "fill",
            confirm: "off",
            "personal-details": "fill",
          },
        },
      },
      "sign-in-fill",
    ],
  ] as [string, Parameters<typeof setup>[0], string][])(
    "presses nothing with %s",
    async (_name, options, reason) => {
      const { announce, lines } = setup(options);
      await announce();
      await vi.waitFor(() =>
        expect(lines()).toEqual([expect.objectContaining({ outcome: "refused", reason })]),
      );
      expect(presses()).toEqual([]);
    },
  );

  it("asks again once the vault can tell", async () => {
    let locked = true;
    const { announce, lines } = setup({
      uris: async () =>
        locked ? { ok: false, error: { code: "vault-locked" } } : { ok: true, data: uriMatch() },
    });
    await announce();
    await vi.waitFor(() =>
      expect(lines()).toEqual([expect.objectContaining({ reason: "vault-unavailable" })]),
    );
    locked = false;
    await announce();
    await vi.waitFor(() => expect(lines()[1]).toMatchObject({ outcome: "pressed" }));
  });

  it("does not read a page of a paused site, or one that shows a sign-in", async () => {
    const { h, announce } = setup();
    await setPause(h, true);
    await announce();
    await settle();
    expect(looks()).toEqual([]);
    const other = setup();
    await setPause(other.h, false);
    await other.announce({ signIn: { path: "/SessionTimeout.html" } });
    await settle();
    expect(looks()).toEqual([]);
  });

  it.each([
    ["https://elsewhere.example/", "link-off-site"],
    [url, "link-same-page"],
  ])("does not press a link to %s", async (href, reason) => {
    fake.state.timedOut = { look: { ok: true, shows: true, url, href } };
    const { announce, lines } = setup();
    await announce();
    await vi.waitFor(() =>
      expect(lines()).toEqual([expect.objectContaining({ outcome: "refused", reason })]),
    );
    expect(presses()).toEqual([]);
  });

  it("may press later when the page had changed before the press", async () => {
    fake.state.timedOut = { look: { ok: true, shows: true, url }, press: { ok: false } };
    const { announce, lines } = setup();
    await announce();
    await vi.waitFor(() =>
      expect(lines()).toEqual([
        expect.objectContaining({ outcome: "refused", reason: "target-changed" }),
      ]),
    );
    expect(fake.state.session["pateat.login-timed-out-presses.v1"]).toEqual([]);
  });

  it("does not read a page in a frame", async () => {
    const { announce } = setup();
    fake.state.tabUrls[1] = `${origin}/around`;
    await announce({ url }, { frameId: 3, documentId: "frame-document" });
    await settle();
    expect(looks()).toEqual([]);
  });

  it("leaves a page whose URL names a page to return to for its entry", async () => {
    const { announce } = setup();
    fake.state.pageUrl = `${url}?return_to=%2Fbookmarks`;
    await announce({}, { url: fake.state.pageUrl });
    await settle();
    expect(looks()).toEqual([]);
  });

  it("presses nothing when the site was paused while the vault was asked", async () => {
    let asked!: () => void;
    const asking = new Promise<void>((resolve) => {
      asked = resolve;
    });
    let answer!: () => void;
    const answered = new Promise<void>((resolve) => {
      answer = resolve;
    });
    const { h, announce, lines } = setup({
      uris: async () => {
        asked();
        await answered;
        return { ok: true, data: uriMatch() };
      },
    });
    await announce();
    await asking;
    await setPause(h, true);
    answer();
    await vi.waitFor(() =>
      expect(lines()).toEqual([expect.objectContaining({ outcome: "refused", reason: "paused" })]),
    );
    expect(presses()).toEqual([]);
    expect(fake.state.session["pateat.login-timed-out-presses.v1"]).toEqual([]);
  });

  it("asks a page that was not quiet in time again", async () => {
    fake.state.timedOut = { look: { ok: false } };
    const { announce, lines } = setup();
    await announce();
    await settle();
    fake.state.timedOut = { look: { ok: true, shows: true, url }, press: { ok: true } };
    await announce();
    await vi.waitFor(() =>
      expect(lines()).toEqual([expect.objectContaining({ outcome: "pressed" })]),
    );
    expect(looks()).toHaveLength(2);
  });

  it("does not press a link to an excluded site", async () => {
    const href = "https://old.login.example/";
    fake.state.timedOut = { look: { ok: true, shows: true, url, href } };
    const { announce, lines } = setup({
      overrides: { excludedSites: [{ hostname: "old.login.example", includeSubdomains: false }] },
    });
    await announce();
    await vi.waitFor(() =>
      expect(lines()).toEqual([
        expect.objectContaining({ outcome: "refused", reason: "destination-excluded" }),
      ]),
    );
    expect(presses()).toEqual([]);
  });

  it("does not read a page while another tab's login holds the site", async () => {
    const { h, announce } = setup();
    fake.state.onExecute = () => new Promise(() => undefined);
    onTestFinished(() => {
      fake.state.onExecute = undefined;
    });
    const signin = `${origin}/signin`;
    fake.state.tabUrls[2] = signin;
    h.recipes.recipe.mockResolvedValueOnce(login);
    h.recipes.starts.mockResolvedValueOnce(startsOf([login.steps[0]!]));
    await h.hello({ tab: { id: 2 }, documentId: "login", url: signin });
    await vi.waitFor(() => expect(sent("login.execute")).toHaveLength(1));
    await announce();
    await settle();
    expect(looks()).toEqual([]);
  });
});
