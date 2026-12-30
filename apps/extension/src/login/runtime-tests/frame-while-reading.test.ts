import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LoginReport } from "../runtime/report";
import type { Runtime } from "../runtime/state";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
// The runtime's state, so a test can end a record or begin an SSO sign-in while a page waits.
const states = vi.hoisted(() => [] as Runtime[]);
vi.mock("../runtime/state", async (original) => {
  const actual = await original<typeof import("../runtime/state")>();
  return {
    ...actual,
    createRuntimeState: (...args: Parameters<typeof actual.createRuntimeState>) => {
      const state = actual.createRuntimeState(...args);
      states.push(state);
      return state;
    },
  };
});
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, harness } = createRuntimeTestHarness(fake);

const top = `${origin}/signin`;
const page = { documentId: "page-one", url: top };
/** A frame of the site's own page, as one that loads its scripts. */
const frame = {
  frameId: 3,
  documentId: "frame-one",
  url: `${origin}/signin?embedded`,
  tab: { id: 1, url: top },
};

// A read of a managed browser's vault takes seconds, and the page's login may begin while a
// frame of the page waits for one (ADR 0093): the frame then holds an answer from before.
describe("a document that waits for the vault while another one of its tab logs in", () => {
  type Stored = { id: string; state: string; outcome?: string; document: { frameId: number } };
  const stored = () => (fake.state.storage["pateat.login-attempts.v5"] ?? []) as Stored[];
  const executes = () => fake.state.messages.filter((entry) => entry.type === "login.execute");

  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.messages = [];
    fake.state.pageUrl = top;
    fake.state.observedPath = "/signin";
    fake.state.tabUrls = { 1: top };
    fake.state.signs = undefined;
    // The page's login goes on for as long as the test: its first step has no answer yet.
    fake.state.onExecute = () => new Promise(() => undefined);
  });
  afterEach(() => {
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });

  /** The first document's first read of the settings waits until `answer`. */
  function slow() {
    const reports: LoginReport[] = [];
    const h = harness(
      {},
      {
        report: (entry: LoginReport) => reports.push(entry),
        sso: {
          describe: async () => ({ ok: false, reason: "sso-metadata-invalid" }),
          candidates: vi.fn(),
          validate: vi.fn(),
        } as never,
      },
    );
    const read = h.store.handle.getMockImplementation()!;
    const { promise, resolve } = Promise.withResolvers<void>();
    h.store.handle.mockImplementationOnce(async (...args) => {
      const settings = await read(...args);
      await promise;
      return settings;
    });
    return { ...h, reports, answer: resolve };
  }

  it.each([
    ["the page", "a frame of it", page, frame],
    ["a frame", "its page", frame, page],
  ])("leaves the login of %s alone when %s began to read first", async (_a, _b, signs, reads) => {
    const h = slow();
    const waiting = h.hello(reads, false);
    await vi.waitFor(() => expect(h.store.handle).toHaveBeenCalledTimes(1));
    expect(await h.hello(signs)).toEqual({ ok: true });
    await vi.waitFor(() => expect(executes()).toHaveLength(1));
    const [before] = stored();
    expect(before).toMatchObject({ document: { documentId: signs.documentId } });
    h.answer();
    const answered = await waiting;
    expect(stored()).toEqual([before]);
    expect(answered).toEqual({ ok: false, reason: "tab-busy" });
    expect(h.reports).toContainEqual(expect.objectContaining({ reason: "tab-busy" }));
  });

  it("still lets the document that waited log in when no other one did", async () => {
    const h = slow();
    const waiting = h.hello(page);
    await vi.waitFor(() => expect(h.store.handle).toHaveBeenCalledTimes(1));
    h.answer();
    expect(await waiting).toEqual({ ok: true });
    await vi.waitFor(() => expect(executes()).toHaveLength(1));
  });

  it("does not take an older login for a new one once the tab's latest record is gone", async () => {
    const h = slow();
    const rt = states.at(-1)!;
    const record = (id: string, frameId: number, at: string) => ({
      id,
      state: "blocked",
      pageOrigin: origin,
      document: { origin: at, tabId: 1, frameId, documentId: "earlier" },
      account: { origin: at, connectionId: "earlier", itemId: "earlier" },
    });
    const framed = "https://framed.example";
    const latest = "https://latest.example";
    rt.persisted.set(`1 ${framed}`, record("framed-login", 3, framed) as never);
    rt.persisted.set(`1 ${latest}`, record("latest-login", 0, latest) as never);
    const waiting = h.hello(page);
    await vi.waitFor(() => expect(h.store.handle).toHaveBeenCalledTimes(1));
    rt.persisted.delete(`1 ${latest}`);
    h.answer();
    expect(await waiting).toEqual({ ok: true });
  });

  it("starts nothing in a frame once the page began to sign in with SSO", async () => {
    const h = slow();
    const rt = states.at(-1)!;
    const waiting = h.hello(frame);
    await vi.waitFor(() => expect(h.store.handle).toHaveBeenCalledTimes(1));
    rt.sso.flows.set(1, {
      account: { origin: "https://page.example" },
      // Any other refusal of a document of the identity provider would end the sign-in.
      selected: { origin },
    } as never);
    h.answer();
    const answered = await waiting;
    expect(rt.sso.flows.get(1)).toMatchObject({ selected: { origin } });
    rt.sso.flows.delete(1);
    expect(answered).toEqual({ ok: false, reason: "tab-busy" });
    expect(executes()).toEqual([]);
  });
});
