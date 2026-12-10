import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, harness } = createRuntimeTestHarness(fake);

// A login's record stays while its tab is open, also after the login ended, and a
// restarted worker asks the tab's page to announce again at every start. The ended login
// is logged once per document, not at every start (ADR 0019 amendment of 2026-12-10).
describe("a resumed login that had ended", () => {
  type Stored = {
    state: string;
    outcome?: string;
    changedAt?: number;
    account: { origin: string };
    document: { documentId: string };
  };
  const stored = () => (fake.state.storage["pateat.login-attempts.v5"] ?? []) as Stored[];
  const at = () => stored().find((entry) => entry.account.origin === origin);
  const portal = "https://portal.example/account";
  const frame = { frameId: 5, documentId: "portal-frame", tab: { id: 1, url: portal } };
  let reports: LoginReport[] = [];
  const attempts = () =>
    reports.flatMap((entry) =>
      entry.type === "attempt" ? [{ repeat: entry.repeat, logged: entry.logged }] : [],
    );
  const started = () =>
    harness(
      {},
      {
        allowedOrigins: [origin, "https://portal.example"],
        report: (entry: LoginReport) => reports.push(entry),
      },
    );
  /** A worker restart: a new runtime reads the stored records and the session. */
  const restart = () => {
    const h = started();
    reports = [];
    return h;
  };

  afterEach(() => {
    for (const listener of fake.state.removed.splice(0)) listener(1);
    fake.browser.tabs.query = query;
  });
  const query = fake.browser.tabs.query;
  beforeEach(() => {
    reports = [];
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
    fake.state.observed = ["unique", "missing"];
    fake.state.observedPath = "/signin";
    fake.state.present = undefined;
    fake.state.awaited = { ok: true };
    fake.state.gone = new Set();
    fake.state.extracted = {};
    fake.state.signs = undefined;
    fake.state.loaded = true;
    fake.browser.tabs.query = async () => [{ id: 1 }] as never;
  });

  /** A login whose click never answers, so it is left with its record, as stored. */
  const submitted = async () => {
    fake.state.onExecute = (message) =>
      (message["operation"] as { step: { kind: string } }).step.kind === "click"
        ? new Promise(() => undefined)
        : Promise.resolve();
    expect(await started().hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(at()).toMatchObject({ state: "submit-intent" }));
    fake.state.onExecute = undefined;
    return {
      ...at()!,
      mutationIntent: undefined,
      operationId: undefined,
      operationKind: undefined,
      operationEffect: undefined,
    };
  };

  it("logs a blocked unknown result once per document, however often the worker restarts", async () => {
    // Its watch ran out an hour ago: it ended blocked with its unknown result.
    const ended = {
      ...(await submitted()),
      state: "blocked",
      outcome: "unknown-submit",
      changedAt: Date.now() - 60 * 60_000,
    };
    fake.state.storage["pateat.login-attempts.v5"] = [ended];
    const { documentId } = ended.document;
    // The first worker that admits the page again logs it once.
    expect(await restart().hello({ documentId })).toEqual({ ok: true });
    expect(attempts()).toEqual([{ repeat: true, logged: undefined }]);
    // Every later start still reports it, as the first-login result may need it, but the
    // local log leaves it out.
    const again = async () => {
      fake.state.messages = [];
      expect(await restart().hello({ documentId })).toEqual({ ok: true });
      expect(attempts()).toEqual([{ repeat: true, logged: true }]);
      // The page still learns that its login ended.
      expect(fake.state.messages).toContainEqual(
        expect.objectContaining({ type: "login.status", state: "blocked" }),
      );
    };
    await again();
    await again();
    await again();
    expect(at()).toMatchObject({
      state: "blocked",
      outcome: "unknown-submit",
      changedAt: ended.changedAt,
    });
  });

  it("logs a same-document resume again once its state, outcome or step changed", async () => {
    const record = {
      ...(await submitted()),
      state: "blocked",
      changedAt: Date.now() - 60 * 60_000,
    };
    const { documentId } = record.document;
    /** A restart that finds the record as `changes` leave it, and the page announcing. */
    const resume = async (changes: object) => {
      fake.state.storage["pateat.login-attempts.v5"] = [{ ...record, ...changes }];
      expect(await restart().hello({ documentId })).toEqual({ ok: true });
      return attempts();
    };
    const fresh = [{ repeat: true, logged: undefined }];
    const quiet = [{ repeat: true, logged: true }];
    const unknown = { outcome: "unknown-submit", stepIndex: 1 };
    expect(await resume(unknown)).toEqual(fresh);
    expect(await resume(unknown)).toEqual(quiet);
    // Another outcome, and the first one again, are each logged once more.
    expect(await resume({ ...unknown, outcome: "challenge" })).toEqual(fresh);
    expect(await resume(unknown)).toEqual(fresh);
    expect(await resume(unknown)).toEqual(quiet);
    // So is a later step of a single-document site.
    expect(await resume({ ...unknown, stepIndex: 2 })).toEqual(fresh);
    expect(await resume({ ...unknown, stepIndex: 2 })).toEqual(quiet);
  });

  it("logs a watched login once per document, however often the worker restarts", async () => {
    const record = await submitted();
    const since = Date.now() - 60_000;
    // The site asked for a code a minute ago, and the login watches the page for it.
    fake.state.storage["pateat.login-attempts.v5"] = [
      {
        ...record,
        state: "watching",
        outcome: "challenge",
        watch: { since, documentId: record.document.documentId, pages: 0 },
      },
    ];
    const hello = { documentId: record.document.documentId };
    expect(await restart().hello(hello, false)).toEqual({ ok: true });
    expect(attempts()).toEqual([{ repeat: true, logged: undefined }]);
    expect(await restart().hello(hello, false)).toEqual({ ok: true });
    expect(attempts()).toEqual([{ repeat: true, logged: true }]);
    expect(at()).toMatchObject({ state: "watching", outcome: "challenge" });
  });

  it("logs a frame's signed-in login once per document, however often the worker restarts", async () => {
    // A frame's finished login is resumed by its frame's next document, unlike a top page's.
    fake.state.tabUrls[1] = portal;
    expect(await started().hello(frame)).toEqual({ ok: true });
    await vi.waitFor(() => expect(at()).toMatchObject({ state: "authenticated" }));
    const signedIn = at()!;
    expect(await restart().hello(frame)).toEqual({ ok: true });
    expect(attempts()).toEqual([{ repeat: true, logged: undefined }]);
    const again = async () => {
      expect(await restart().hello(frame)).toEqual({ ok: true });
      expect(attempts()).toEqual([{ repeat: true, logged: true }]);
    };
    await again();
    await again();
    expect(at()).toMatchObject({ state: "authenticated", changedAt: signedIn.changedAt });
    // A new document of the frame is logged once, as before.
    const next = { ...frame, documentId: "portal-frame-2" };
    expect(await restart().hello(next)).toEqual({ ok: true });
    expect(attempts()).toEqual([{ repeat: true, logged: undefined }]);
    expect(await restart().hello(next)).toEqual({ ok: true });
    expect(attempts()).toEqual([{ repeat: true, logged: true }]);
  });

  it("forgets the documents it logged when their tab closes", async () => {
    fake.state.tabUrls[1] = portal;
    expect(await started().hello(frame)).toEqual({ ok: true });
    await vi.waitFor(() => expect(at()).toMatchObject({ state: "authenticated" }));
    await restart().hello(frame);
    await vi.waitFor(() => expect(JSON.stringify(fake.state.session)).toContain("1 portal-frame"));
    for (const listener of fake.state.removed.splice(0)) listener(1);
    await vi.waitFor(() =>
      expect(JSON.stringify(fake.state.session)).not.toContain("1 portal-frame"),
    );
  });
});
