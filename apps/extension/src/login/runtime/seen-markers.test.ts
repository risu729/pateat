import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createDefaultSettings, type LoginAttemptMetadata } from "@pateat/contracts";
import type { SsoWork } from "./sso-state";
import type { LiveDocument } from "./types";
const fake = await vi.hoisted(async () =>
  (await import("../runtime-tests/browser-fake")).createBrowserFake(),
);
const io = vi.hoisted(() => ({
  getItem: vi.fn(async () => null),
  setItem: vi.fn(async () => undefined),
  getItems: vi.fn(async () => []),
  setItems: vi.fn(async () => undefined),
}));
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.mock("wxt/utils/storage", () => ({ storage: io }));
const { createRuntimeTestHarness } = await import("../runtime-tests/harness");
const { createRuntimeState } = await import("./state");
const { SEEN_MARKER_MS } = await import("./constants");
const { markersSay, noteSeenMarkers } = await import("./seen-markers");
const { frameKey, markerProof } = await import("./steps");
const { origin, recipe } = createRuntimeTestHarness(fake);

describe("the pages that showed a signed-in marker to nobody known (ADR 0029, 2026-12-30)", () => {
  function runtime() {
    const settings = {
      version: 1 as const,
      ok: true as const,
      snapshot: { version: 1 as const, revision: 1, settings: createDefaultSettings() },
      catalog: { connections: [] },
    };
    const rt = createRuntimeState(
      { handle: vi.fn(async () => settings), update: vi.fn() },
      { fields: vi.fn(), recipes: { routes: async () => [recipe] } as never },
    );
    /** The tab's page at `path`, as it announced itself. */
    const page = (path = "/menu", frameId = 0): LiveDocument => {
      const live = {
        document: { origin, tabId: 1, frameId, documentId: "page" },
        token: "synthetic-token",
        url: origin + path,
        path,
        seenAt: Date.now(),
        timing: { since: Date.now(), serviceMs: 0, networkMs: 0, personMs: 0 },
      };
      rt.documents.set(frameKey(live.document), live);
      fake.state.observedPath = path;
      return live;
    };
    const says = (live: LiveDocument) =>
      markersSay(
        rt,
        { metadata: { watch: {} } as LoginAttemptMetadata, live },
        markerProof(recipe),
        { path: live.path, targets: ["unique", "missing"] },
      );
    return { rt, page, says };
  }
  type Rt = ReturnType<typeof runtime>["rt"];
  const loginOf = (rt: Rt, state: string) =>
    rt.persisted.set("2", {
      state,
      account: { origin },
      document: { origin, tabId: 2 },
    } as LoginAttemptMetadata);
  const flowOf = (rt: Rt, ended: boolean) =>
    rt.sso.flows.set(2, {
      ended,
      account: { origin },
      selected: { origin: "https://idp.example.test" },
      rpLive: { document: { tabId: 2 } },
    } as SsoWork);

  beforeEach(() => {
    vi.useFakeTimers();
    fake.state.present = new Set(["authenticated"]);
  });
  afterEach(() => {
    vi.useRealTimers();
    fake.state.present = undefined;
  });

  it.each<[string, number, (rt: Rt) => unknown]>([
    ["with no login of the site", 1, () => undefined],
    ["after a login that failed", 1, (rt) => loginOf(rt, "blocked")],
    ["after an SSO flow that ended", 1, (rt) => flowOf(rt, true)],
    ["while a login is signed in", 0, (rt) => loginOf(rt, "authenticated")],
    [
      "while an incognito login is signed in",
      1,
      (rt) => {
        rt.incognitoTabs.set(1, false).set(2, true);
        loginOf(rt, "authenticated");
      },
    ],
    ["while a login is undecided", 0, (rt) => loginOf(rt, "reconciling")],
    ["while an SSO flow runs", 0, (rt) => flowOf(rt, false)],
    ["right after a submitted form", 0, (rt) => rt.afterSignIn.set(1, "page")],
    [
      "that a passkey signed in",
      0,
      (rt) => rt.passkeyAnswers.set(`1 ${origin}`, { at: 0, rpId: "x", signedIn: "page" }),
    ],
  ])("reads the page %s: %i kept", async (_label, kept, set) => {
    const { rt, page } = runtime();
    set(rt);
    await noteSeenMarkers(rt, page());
    expect(rt.seenMarkers.size).toBe(kept);
  });

  it("neither remembers a frame's page nor counts one for a login in a frame", async () => {
    const { rt, page, says } = runtime();
    await noteSeenMarkers(rt, page("/menu", 3));
    expect(rt.seenMarkers.size).toBe(0);
    await noteSeenMarkers(rt, page());
    expect(says(page())).toBe("seen");
    expect(says(page("/menu", 3))).toBe("proved");
  });

  it("counts for half an hour from when the page was last kept, not from a login's reading", async () => {
    const { rt, page, says } = runtime();
    const live = page();
    await noteSeenMarkers(rt, live);
    await vi.advanceTimersByTimeAsync(60_000);
    await noteSeenMarkers(rt, live);
    await vi.advanceTimersByTimeAsync(SEEN_MARKER_MS - 1);
    expect(says(live)).toBe("seen");
    await vi.advanceTimersByTimeAsync(1);
    expect(says(live)).toBe("proved");
  });

  it("keeps the 64 latest pages, and drops the expired ones with the next", async () => {
    const { rt, page, says } = runtime();
    for (let at = 0; at < 65; at += 1)
      // eslint-disable-next-line no-await-in-loop
      await noteSeenMarkers(rt, page(`/menu/${at}`));
    expect(rt.seenMarkers.size).toBe(64);
    expect(says(page("/menu/0"))).toBe("proved");
    expect(says(page("/menu/1"))).toBe("seen");
    await vi.advanceTimersByTimeAsync(SEEN_MARKER_MS);
    expect(rt.seenMarkers.size).toBe(64);
    await noteSeenMarkers(rt, page("/last"));
    expect(rt.seenMarkers.size).toBe(1);
  });
});
