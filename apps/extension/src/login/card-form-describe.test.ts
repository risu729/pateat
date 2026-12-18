import { cardFormRequestSchema, type LoginObservation } from "@pateat/contracts";
import * as v from "valibot";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const tabs = vi.hoisted(() => ({ sendMessage: vi.fn() }));
vi.mock("wxt/browser", () => ({ browser: { tabs } }));

const {
  CARD_FRAME_REPORT_MS,
  MAX_DESCRIBING_DEPTH,
  createCardFrameReports,
  describeCardDocument,
  describeCardPage,
} = await import("./card-form-describe");

// ADR 0035 amendment of 2026-12-11: the worker asks one document for its description and
// learns from the browser's senders which frame each frame element shows. Synthetic tabs.

const top = { tabId: 7, frameId: 0, documentId: "top-document" };
const observation: LoginObservation = {
  version: 1,
  origin: "https://shop.example.test",
  path: "/checkout",
  language: "en",
  title: "Checkout",
  complete: true,
  candidates: [
    { id: "c1", role: "text", label: "Name on card", target: { by: "id", value: "holder" } },
  ],
};
const nonces = [
  "6f1c2a1e-8a64-4b38-9a3c-0d2f5a7e9b10",
  "0b8e5f43-2d6c-4f7a-9e1b-3c5d7f9a1b2c",
  "9d4c3b2a-1f0e-4d8c-b7a6-5e4d3c2b1a09",
];
const shown = (at: number) => ({
  id: `frame:${at + 1}`,
  title: `Frame ${"ABC"[at]}`,
  box: { x: 0, y: 100 * at, width: 400, height: 60 },
  nonce: nonces[at]!,
});
const frameSender = (
  frameId: number,
  origin: string | undefined,
  url = origin ? `${origin}/elements` : "about:blank",
  tabId = top.tabId,
) => ({
  id: "synthetic-extension",
  tab: { id: tabId },
  frameId,
  documentId: `frame-document-${frameId}`,
  url,
  ...(origin === undefined ? {} : { origin }),
});
/** The top page's origin, which posts its frames their nonces. */
const PAGE = "https://shop.example.test";
const report = (nonce: string, origin = PAGE) => ({
  version: 1,
  type: "card.frame",
  nonce,
  origin,
});
/** Describes the top document of the page of {@link PAGE}. */
const describeTop: (
  options: Parameters<typeof describeCardPage>[0],
  target?: typeof top,
) => ReturnType<typeof describeCardPage> = (options, target = top) =>
  describeCardPage(options, target, PAGE);

beforeEach(() => {
  vi.useFakeTimers();
  tabs.sendMessage.mockReset();
});
afterEach(() => {
  vi.useRealTimers();
});

describe("describing a payment page's document (ADR 0035 amendment of 2026-12-11)", () => {
  it("adds the origin of the frame each frame element shows, from the browser's sender", async () => {
    const reports = createCardFrameReports();
    const send = vi.fn(async () => {
      // A frame may report before its top page's answer arrives.
      reports.report(report(nonces[0]!), frameSender(3, "https://js.payments.example") as never);
      setTimeout(
        () =>
          reports.report(report(nonces[1]!), frameSender(5, "https://shop.example.test") as never),
        10,
      );
      return { ok: true, document: "top", observation, frames: [shown(0), shown(1), shown(2)] };
    });
    const pending = describeTop({ reports, send });
    await vi.advanceTimersByTimeAsync(10);
    // The third frame never reports, as one still loading: the bound ends the wait.
    let settled = false;
    void pending.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(CARD_FRAME_REPORT_MS - 20);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(20);
    const described = await pending;
    expect(send).toHaveBeenCalledWith(top, { version: 1, type: "card.describe" });
    expect(described).toEqual({
      ok: true,
      description: {
        request: {
          version: 1,
          document: "top",
          observation,
          frames: [
            { ...withoutNonce(shown(0)), origin: "https://js.payments.example" },
            { ...withoutNonce(shown(1)), origin: "https://shop.example.test" },
          ],
        },
        frames: [
          {
            id: "frame:1",
            frameId: 3,
            documentId: "frame-document-3",
            origin: "https://js.payments.example",
          },
          {
            id: "frame:2",
            frameId: 5,
            documentId: "frame-document-5",
            origin: "https://shop.example.test",
          },
        ],
      },
      // No frame of the page's site but of its own origin, so none was asked for its own.
      documents: new Map(),
    });
    if (described.ok) expect(v.is(cardFormRequestSchema, described.description.request)).toBe(true);
  });

  it("waits no longer than every frame's report", async () => {
    const reports = createCardFrameReports();
    const send = async () => {
      queueMicrotask(() =>
        reports.report(report(nonces[0]!), frameSender(3, "https://js.payments.example") as never),
      );
      return { ok: true, document: "top", observation, frames: [shown(0)] };
    };
    const pending = describeTop({ reports, send });
    await vi.advanceTimersByTimeAsync(0);
    let settled = false;
    void pending.then(() => (settled = true));
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toBe(true);
  });

  it("gives a frame without an HTTP(S) origin none, and names no frame two frames reported", async () => {
    const reports = createCardFrameReports();
    const send = async () => {
      // A sandboxed frame's opaque origin.
      reports.report(
        report(nonces[0]!),
        frameSender(3, "null", "https://sandboxed.example/") as never,
      );
      // Only the top page's own script could post one nonce to two frames.
      reports.report(report(nonces[1]!), frameSender(5, "https://a.example") as never);
      reports.report(report(nonces[1]!), frameSender(6, "https://b.example") as never);
      // Nor does one frame's report of two elements' nonces name either.
      reports.report(
        report(nonces[2]!),
        frameSender(3, "null", "https://sandboxed.example/") as never,
      );
      return { ok: true, document: "top", observation, frames: [shown(0), shown(1), shown(2)] };
    };
    const described = await describeTop({ reports, send });
    expect(described).toMatchObject({ ok: true, description: { frames: [] } });
    if (described.ok) expect(described.description.request).not.toHaveProperty("frames");
    // With only its own nonce, the sandboxed frame is bound without an origin and left out
    // of the request, and so is a frame of no HTTP(S) origin; a frame inside it keeps it as
    // its parent, so neither is filled (`cardFrameFillRoles`).
    const originless = await Promise.all(
      (
        [
          ["null", "https://sandboxed.example/"],
          ["chrome-extension://synthetic", "chrome-extension://synthetic/frame.html"],
        ] as const
      ).map(([origin, url]) => {
        const alone = createCardFrameReports();
        return describeTop(
          {
            reports: alone,
            send: async () => {
              alone.report(report(nonces[0]!), frameSender(3, origin, url) as never);
              alone.report(report(nonces[1]!), frameSender(5, "https://pay.example") as never);
              return {
                ok: true,
                document: "top",
                observation,
                frames: [shown(0), { ...shown(1), parent: "frame:1" }],
              };
            },
          },
          top,
        );
      }),
    );
    for (const single of originless) {
      expect(single).toMatchObject({
        ok: true,
        description: {
          request: { frames: [{ ...withoutNonce(shown(1)), origin: "https://pay.example" }] },
          frames: [
            { id: "frame:1", frameId: 3, documentId: "frame-document-3" },
            { id: "frame:2", frameId: 5, origin: "https://pay.example", parent: "frame:1" },
          ],
        },
      });
      if (!single.ok) throw new Error("not described");
      expect(single.description.request.frames).toHaveLength(1);
      expect(single.description.frames[0]).not.toHaveProperty("origin");
    }
    // A top page whose only frame has no origin and that has no inputs has nothing to judge.
    const empty = createCardFrameReports();
    expect(
      await describeTop(
        {
          reports: empty,
          send: async () => {
            empty.report(
              report(nonces[0]!),
              frameSender(3, "null", "https://sandboxed.example/") as never,
            );
            return {
              ok: true,
              document: "top",
              observation: { ...observation, candidates: [] },
              frames: [shown(0)],
            };
          },
        },
        top,
      ),
    ).toEqual({ ok: false, reason: "nothing" });
  });

  it("keeps reports of no more nonces than four descriptions post", async () => {
    const reports = createCardFrameReports();
    const send = async () => {
      // The top page's own script posts a frame nonces of its own before the real one.
      for (let at = 0; at < 64; at++)
        reports.report(
          report(`00000000-0000-4000-8000-${String(at).padStart(12, "0")}`),
          frameSender(3, "https://flood.example") as never,
        );
      reports.report(report(nonces[0]!), frameSender(4, "https://pay.example") as never);
      return { ok: true, document: "top", observation, frames: [shown(0)] };
    };
    const pending = describeTop({ reports, send });
    await vi.advanceTimersByTimeAsync(CARD_FRAME_REPORT_MS);
    // The real nonce's report was dropped: the frame is left out, never misbound.
    expect(await pending).toMatchObject({ ok: true, description: { frames: [] } });
  });

  it("counts no nonce posted from another origin toward that cap", async () => {
    const reports = createCardFrameReports();
    const send = async () => {
      // A frame of another site inside the page posts the frames inside it nonces of its
      // own, more than the cap, before the real nonce's report arrives.
      for (let at = 0; at < 128; at++)
        reports.report(
          report(`00000000-0000-4000-8000-${String(at).padStart(12, "0")}`, "https://ads.example"),
          frameSender(3, "https://flood.example") as never,
        );
      reports.report(report(nonces[0]!), frameSender(4, "https://pay.example") as never);
      return { ok: true, document: "top", observation, frames: [shown(0)] };
    };
    // Bound without waiting out the bound: the flood took none of the watch's places.
    expect(await describeTop({ reports, send })).toMatchObject({
      ok: true,
      description: {
        frames: [{ id: "frame:1", frameId: 4, documentId: "frame-document-4" }],
      },
    });
  });

  it("takes no report of another tab, the top frame, or a tab not being described", async () => {
    const reports = createCardFrameReports();
    // Before any description: kept nowhere.
    reports.report(report(nonces[0]!), frameSender(3, "https://early.example") as never);
    const send = async () => {
      reports.report(
        report(nonces[0]!),
        frameSender(3, "https://other-tab.example", undefined, 8) as never,
      );
      reports.report(report(nonces[0]!), { ...frameSender(0, "https://top.example") } as never);
      reports.report(
        { version: 1, type: "card.frame", nonce: "x" },
        frameSender(4, "https://x.example") as never,
      );
      return { ok: true, document: "top", observation, frames: [shown(0)] };
    };
    const pending = describeTop({ reports, send });
    await vi.advanceTimersByTimeAsync(CARD_FRAME_REPORT_MS);
    expect(await pending).toMatchObject({ ok: true, description: { frames: [] } });
  });

  it("keeps a nested frame's nearest listed frame around it in its binding only", async () => {
    // As Oracle Cloud: frame:1 of the top page's origin, the card frame frame:3 inside it
    // (another origin of the same site), and frame:2 inside frame:1 too, never reported.
    const reports = createCardFrameReports();
    const send = async () => {
      reports.report(report(nonces[0]!), frameSender(3, "https://shop.example.test") as never);
      reports.report(report(nonces[2]!), frameSender(5, "https://pay.example.test") as never);
      return {
        ok: true,
        document: "top",
        observation,
        frames: [shown(0), { ...shown(1), parent: "frame:1" }, { ...shown(2), parent: "frame:2" }],
      };
    };
    const pending = describeTop({ reports, send });
    await vi.advanceTimersByTimeAsync(CARD_FRAME_REPORT_MS);
    const described = await pending;
    expect(described).toMatchObject({
      ok: true,
      description: {
        frames: [
          { id: "frame:1", frameId: 3, origin: "https://shop.example.test" },
          { id: "frame:3", frameId: 5, origin: "https://pay.example.test", parent: "frame:1" },
        ],
      },
    });
    if (!described.ok) throw new Error("not described");
    expect(described.description.frames[0]).not.toHaveProperty("parent");
    expect(described.description.request.frames).toEqual([
      { ...withoutNonce(shown(0)), origin: "https://shop.example.test" },
      { ...withoutNonce(shown(2)), origin: "https://pay.example.test", parent: "frame:1" },
    ]);
    // Its outer frame left out too, it is listed as a frame of the top page itself.
    const alone = createCardFrameReports();
    const later = describeTop(
      {
        reports: alone,
        send: async () => {
          alone.report(report(nonces[1]!), frameSender(5, "https://pay.example.test") as never);
          return {
            ok: true,
            document: "top",
            observation,
            frames: [shown(0), { ...shown(1), parent: "frame:1" }],
          };
        },
      },
      top,
    );
    await vi.advanceTimersByTimeAsync(CARD_FRAME_REPORT_MS);
    const single = await later;
    expect(single).toMatchObject({ ok: true, description: { frames: [{ id: "frame:2" }] } });
    if (single.ok) expect(single.description.frames[0]).not.toHaveProperty("parent");
  });

  it("refuses a frame whose parent is not a frame listed before it", async () => {
    const reports = createCardFrameReports();
    const described = await Promise.all(
      ["frame:2", "frame:9"].map((parent) =>
        describeTop(
          {
            reports,
            send: async () => ({
              ok: true,
              document: "top",
              observation,
              frames: [{ ...shown(0), parent }, shown(1)],
            }),
          },
          top,
        ),
      ),
    );
    expect(described).toEqual([
      { ok: false, reason: "unexpected-answer" },
      { ok: false, reason: "unexpected-answer" },
    ]);
  });

  it("describes a frame's document without waiting for frames", async () => {
    const reports = createCardFrameReports();
    const target = { tabId: 7, frameId: 3, documentId: "frame-document-3" };
    const described = await describeCardDocument(
      { reports, send: async () => ({ ok: true, document: "frame", observation }) },
      target,
    );
    expect(described).toEqual({
      ok: true,
      description: { request: { version: 1, document: "frame", observation }, frames: [] },
    });
  });

  it("refuses an answer that is none, another's, or of nothing to judge", async () => {
    const reports = createCardFrameReports();
    const answer = (value: unknown, target = top) =>
      describeTop({ reports, send: async () => value }, target);
    expect(
      await describeTop(
        {
          reports,
          send: async () => {
            throw new Error("No receiving end");
          },
        },
        top,
      ),
    ).toEqual({ ok: false, reason: "no-answer" });
    expect(await answer(undefined)).toEqual({ ok: false, reason: "no-answer" });
    expect(await answer({ ok: true })).toEqual({ ok: false, reason: "unexpected-answer" });
    // A frame's document that calls itself the top one, and the other way round.
    expect(
      await answer({ ok: true, document: "top", observation }, { ...top, frameId: 2 }),
    ).toEqual({ ok: false, reason: "unexpected-answer" });
    expect(await answer({ ok: true, document: "frame", observation })).toEqual({
      ok: false,
      reason: "unexpected-answer",
    });
    expect(await answer({ ok: false, reason: "nothing" })).toEqual({
      ok: false,
      reason: "nothing",
    });
    // A top page without inputs whose frames no frame reported.
    const bare = { ...observation, candidates: [] };
    const pending = answer({ ok: true, document: "top", observation: bare, frames: [shown(0)] });
    await vi.advanceTimersByTimeAsync(CARD_FRAME_REPORT_MS);
    expect(await pending).toEqual({ ok: false, reason: "nothing" });
    // A description whose text shows a number is not the content script's.
    expect(
      await answer({
        ok: true,
        document: "top",
        observation: { ...observation, title: "Pay 300" },
      }),
    ).toEqual({ ok: false, reason: "unexpected-answer" });
  });

  it("asks the document through the browser by its ID", async () => {
    tabs.sendMessage.mockResolvedValue({ ok: false, reason: "no-candidates" });
    expect(await describeTop({ reports: createCardFrameReports() }, top)).toEqual({
      ok: false,
      reason: "no-candidates",
    });
    expect(tabs.sendMessage).toHaveBeenCalledWith(
      7,
      { version: 1, type: "card.describe" },
      { frameId: 0, documentId: "top-document" },
    );
  });
});

function withoutNonce<T extends { nonce: string }>({ nonce: _nonce, ...rest }: T) {
  return rest;
}

describe("frames of the page's site describe their own frames (ADR 0035 amendment of 2026-12-18)", () => {
  const CLOUD = "https://cloud.example.test";
  const SITE = "https://shop.example.test";
  const PAY = "https://pay.other.test";
  type Doc = {
    frameId: number;
    origin: string;
    /** Its frame elements, each bound to the document of that ID, posted from `origin`. */
    frames?: { documentId: string; box?: { x: number; y: number }; parent?: string }[];
    inputs?: boolean;
    /** The origin its frames' reports carry, when not its own (a nonce posted on). */
    posted?: string;
  };
  /**
   * A tab whose documents answer `card.describe` as their content scripts would: the top
   * document (`top-document`) and each frame's, by document ID, each frame element posted
   * a nonce that its frame reports with the poster's origin.
   */
  function tab(docs: Record<string, Doc>) {
    const reports = createCardFrameReports();
    const send = vi.fn(
      async (target: { frameId: number; documentId: string }, message: { frames?: number }) => {
        const doc = docs[target.documentId];
        if (!doc) return undefined;
        const isTop = target.frameId === 0;
        const asked = isTop || message.frames !== undefined;
        const listed = (asked ? (doc.frames ?? []) : []).map((frame, at) => ({
          id: `frame:${at + 1}`,
          name: frame.documentId,
          box: { x: frame.box?.x ?? 0, y: frame.box?.y ?? 100 * at, width: 300, height: 80 },
          ...(frame.parent ? { parent: frame.parent } : {}),
          nonce: crypto.randomUUID(),
        }));
        listed.forEach((frame, at) => {
          const inner = docs[doc.frames![at]!.documentId];
          if (inner)
            reports.report(report(frame.nonce, doc.posted ?? doc.origin), {
              ...frameSender(inner.frameId, inner.origin),
              documentId: doc.frames![at]!.documentId,
            } as never);
        });
        const own = doc.inputs ? observation.candidates : [];
        if (!own.length && !listed.length) return { ok: false, reason: "nothing" };
        return {
          ok: true,
          document: isTop ? "top" : "frame",
          observation: { ...observation, origin: doc.origin, candidates: own },
          ...(listed.length ? { frames: listed } : {}),
        };
      },
    );
    return { reports, send };
  }
  const describePage = (docs: Record<string, Doc>) => {
    const { reports, send } = tab(docs);
    return {
      send,
      described: describeCardPage(
        { reports, send: send as never },
        { tabId: 7, frameId: 0, documentId: "top-document" },
        CLOUD,
      ),
    };
  };

  it("lists a frame a frame of the page's site holds, nested in it, as Oracle's card frame", async () => {
    // Oracle's shape: the top page, a frame of its own origin (walked into by the top
    // page), in it a frame of the same site and another origin, and in that the card
    // frame of a payment service.
    const { send, described } = describePage({
      "top-document": {
        frameId: 0,
        origin: CLOUD,
        frames: [
          { documentId: "maui" },
          { documentId: "shop", parent: "frame:1", box: { x: 40, y: 200 } },
        ],
      },
      maui: { frameId: 1, origin: CLOUD },
      shop: { frameId: 2, origin: SITE, frames: [{ documentId: "pay", box: { x: 10, y: 30 } }] },
      pay: { frameId: 3, origin: PAY, inputs: true },
    });
    const result = await described;
    // Only the frame of the page's site and of another origin is asked, for the rest of
    // the page's frames.
    expect(send.mock.calls.map(([target, message]) => [target.documentId, message])).toEqual([
      ["top-document", { version: 1, type: "card.describe" }],
      ["shop", { version: 1, type: "card.describe", frames: 14 }],
    ]);
    if (!result.ok) throw new Error("not described");
    expect(result.description.frames).toEqual([
      { id: "frame:1", frameId: 1, documentId: "maui", origin: CLOUD },
      { id: "frame:2", frameId: 2, documentId: "shop", origin: SITE, parent: "frame:1" },
      {
        id: "frame:3",
        frameId: 3,
        documentId: "pay",
        origin: PAY,
        parent: "frame:2",
        holder: { frameId: 2, documentId: "shop", id: "frame:1" },
      },
    ]);
    expect(result.description.request.frames).toEqual([
      expect.objectContaining({ id: "frame:1", origin: CLOUD }),
      expect.objectContaining({ id: "frame:2", origin: SITE, parent: "frame:1" }),
      {
        id: "frame:3",
        name: "pay",
        origin: PAY,
        parent: "frame:2",
        // Offset by the frame of the site's box in the top page.
        box: { x: 50, y: 230, width: 300, height: 80 },
      },
    ]);
    expect(v.is(cardFormRequestSchema, result.description.request)).toBe(true);
    // The site's frame has no inputs of its own; its description is kept for its judgement.
    expect(result.documents).toEqual(new Map([["shop", { ok: false, reason: "nothing" }]]));
  });

  it("binds a card frame inside a frame of the describing frame's own origin", async () => {
    // The frame of the site walks into its own frame of its origin and posts the card frame
    // inside that directly, from its own origin.
    const { send, described } = describePage({
      "top-document": { frameId: 0, origin: CLOUD, frames: [{ documentId: "shop" }] },
      shop: {
        frameId: 2,
        origin: SITE,
        frames: [{ documentId: "inner" }, { documentId: "pay", parent: "frame:1" }],
      },
      inner: { frameId: 4, origin: SITE },
      pay: { frameId: 3, origin: PAY, inputs: true },
    });
    const result = await described;
    // The inner frame is of the describing frame's origin, so is not asked itself.
    expect(send).toHaveBeenCalledTimes(2);
    if (!result.ok) throw new Error("not described");
    expect(
      result.description.frames.map(({ id, documentId, parent }) => [id, documentId, parent]),
    ).toEqual([
      ["frame:1", "shop", undefined],
      ["frame:2", "inner", "frame:1"],
      ["frame:3", "pay", "frame:2"],
    ]);
  });

  it("binds no frame whose report carries another origin than the poster's", async () => {
    // The card frame's report says its nonce came from another origin than the frame of
    // the site that posted it, as when a frame of another site posts on a nonce it read.
    const { described } = describePage({
      "top-document": { frameId: 0, origin: CLOUD, frames: [{ documentId: "shop" }] },
      shop: { frameId: 2, origin: SITE, posted: PAY, frames: [{ documentId: "pay" }] },
      pay: { frameId: 3, origin: PAY, inputs: true },
    });
    await vi.advanceTimersByTimeAsync(CARD_FRAME_REPORT_MS);
    const result = await described;
    if (!result.ok) throw new Error("not described");
    expect(result.description.frames.map((frame) => frame.documentId)).toEqual(["shop"]);
  });

  it("asks no frame of another site, of the describing document's origin, or on http", async () => {
    // A frame of another site holding a payment frame, as an advertisement: neither is
    // described, so the payment frame is never bound.
    const { send, described } = describePage({
      "top-document": {
        frameId: 0,
        origin: CLOUD,
        frames: [{ documentId: "ad" }, { documentId: "own" }, { documentId: "plain" }],
      },
      ad: { frameId: 1, origin: "https://ads.example", frames: [{ documentId: "pay" }] },
      own: { frameId: 2, origin: CLOUD, frames: [{ documentId: "pay" }] },
      plain: { frameId: 4, origin: "http://plain.example.test", frames: [{ documentId: "pay" }] },
      pay: { frameId: 3, origin: PAY, inputs: true },
    });
    const result = await described;
    expect(send).toHaveBeenCalledTimes(1);
    if (!result.ok) throw new Error("not described");
    expect(result.description.frames.map((frame) => frame.documentId)).toEqual([
      "ad",
      "own",
      "plain",
    ]);
  });

  it(`describes at most ${MAX_DESCRIBING_DEPTH} levels of frames of the site below the top page`, async () => {
    const level = (at: number) => `https://level${at}.example.test`;
    const { send, described } = describePage({
      "top-document": { frameId: 0, origin: CLOUD, frames: [{ documentId: "one" }] },
      one: { frameId: 1, origin: level(1), frames: [{ documentId: "two" }] },
      two: { frameId: 2, origin: level(2), frames: [{ documentId: "three" }] },
      three: { frameId: 3, origin: level(3), frames: [{ documentId: "pay" }] },
      pay: { frameId: 4, origin: PAY, inputs: true },
    });
    const result = await described;
    expect(send.mock.calls.map(([target]) => target.documentId)).toEqual([
      "top-document",
      "one",
      "two",
    ]);
    if (!result.ok) throw new Error("not described");
    // The third frame of the site is bound, by the second's nonce, but not asked.
    expect(
      result.description.frames.map(({ id, documentId, parent }) => [id, documentId, parent]),
    ).toEqual([
      ["frame:1", "one", undefined],
      ["frame:2", "two", "frame:1"],
      ["frame:3", "three", "frame:2"],
    ]);
  });

  it("counts the frames of the page's description across its documents, one ID each", async () => {
    // The top page shows 15 frames, so the frame of its site may describe one more.
    const many = Array.from({ length: 14 }, (_, at) => ({
      documentId: `ad-${"abcdefghijklmn"[at]}`,
    }));
    const docs: Record<string, Doc> = {
      "top-document": { frameId: 0, origin: CLOUD, frames: [{ documentId: "shop" }, ...many] },
      shop: {
        frameId: 2,
        origin: SITE,
        frames: [{ documentId: "pay" }, { documentId: "other" }],
      },
      pay: { frameId: 3, origin: PAY, inputs: true },
      other: { frameId: 4, origin: PAY, inputs: true },
    };
    many.forEach(({ documentId }, at) => {
      docs[documentId] = { frameId: 10 + at, origin: "https://ads.example" };
    });
    const { send, described } = describePage(docs);
    const result = await described;
    expect(send.mock.calls[1]![1]).toEqual({ version: 1, type: "card.describe", frames: 1 });
    if (!result.ok) throw new Error("not described");
    const ids = result.description.frames.map((frame) => frame.id);
    expect(ids).toHaveLength(16);
    expect(new Set(ids).size).toBe(ids.length);
    expect(result.description.frames.at(-1)).toMatchObject({ id: "frame:16", documentId: "pay" });
    expect(result.description.request.frames).toHaveLength(16);
  });
});
