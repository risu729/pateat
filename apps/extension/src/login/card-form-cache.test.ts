import type { CardFormRequest, LoginObservation } from "@pateat/contracts";
import { describe, expect, it, vi } from "vitest";
import {
  CARD_FORM_CACHE_LIMIT,
  CARD_FORM_WRITE_WAIT_MS,
  cacheEntry,
  coveredJudgement,
  createCardFormCache,
  descriptionSignature,
  pageMeaning,
  frameRolesByKey,
  frameRolesIn,
  type CardFormCacheEntry,
} from "./card-form-cache";

// ADR 0035 amendment of 2026-12-11: a judgement is kept per origin, path and kind of
// document, and covers only the inputs and frames it described. Synthetic pages.

const observation = (ids: string[] = ["number", "expiry"]): LoginObservation => ({
  version: 1,
  origin: "https://shop.example.test",
  path: "/checkout",
  language: "en",
  complete: true,
  candidates: ids.map((value, at) => ({
    id: `c${at + 1}`,
    role: "text",
    target: { by: "id", value },
  })),
});
const frame = (id: string, origin: string, name?: string) => ({
  id,
  origin,
  ...(name ? { name } : {}),
  box: { x: 0, y: 0, width: 300, height: 60 },
});
const top = (
  ids?: string[],
  frames = [frame("frame:1", "https://js.pay.example"), frame("frame:2", "https://ads.example")],
): CardFormRequest => ({ version: 1, document: "top", observation: observation(ids), frames });
const judged = {
  outcome: "judged" as const,
  purpose: "payment" as const,
  details: [
    { candidate: "c1", field: "card-number" as const },
    { candidate: "c2", field: "card-expiry" as const, format: "mm/yy" as const },
  ],
  frames: [
    { frame: "frame:1", role: "payment-provider" as const },
    { frame: "frame:2", role: "unrelated" as const },
  ],
};

describe("the device's card judgements (ADR 0035 amendment of 2026-12-11)", () => {
  it("keeps what the form asks for the card for (amendment of 2026-12-25)", () => {
    for (const purpose of ["verification", "payment", "unclear"] as const)
      expect(coveredJudgement(cacheEntry(top(), { ...judged, purpose }, 1), top())).toMatchObject({
        purpose,
      });
  });

  it("holds what a check's form asks for only while the page says it is the same", () => {
    const page = (title: string, headings: string[], ids = ["expiry", "code"]) => ({
      ...top(ids, []),
      observation: { ...observation(ids), title, headings },
    });
    const check = {
      outcome: "judged" as const,
      purpose: "verification" as const,
      details: [
        { candidate: "c1", field: "card-expiry" as const, format: "mm/yy" as const },
        { candidate: "c2", field: "card-code" as const },
      ],
    };
    const judgedPage = page("Example Card", ["Confirm it is you"]);
    const entry = cacheEntry(judgedPage, check, 1);
    expect(coveredJudgement(entry, judgedPage)).toMatchObject({ purpose: "verification" });
    // Either says another thing now: not judged.
    expect(coveredJudgement(entry, page("Checkout", ["Confirm it is you"]))).toBeUndefined();
    expect(coveredJudgement(entry, page("Example Card", ["Order review"]))).toBeUndefined();
    expect(coveredJudgement(entry, page("Example Card", []))).toBeUndefined();
    // A payment page's purpose is read nowhere, so its title costs no other call.
    const shop = cacheEntry(page("Shop", [], ["number", "expiry"]), judged, 1);
    expect(coveredJudgement(shop, page("Shop (2)", ["New"], ["number", "expiry"]))).toBeDefined();
  });

  it("covers a description of the same inputs and frames, in its own IDs", () => {
    const entry = cacheEntry(top(), judged, 1);
    // The same page described again lists its inputs and frames in another order.
    const again = top(
      ["expiry", "number"],
      [frame("frame:1", "https://ads.example"), frame("frame:2", "https://js.pay.example")],
    );
    expect(coveredJudgement(entry, again)).toEqual({
      outcome: "judged",
      purpose: "payment",
      meaning: pageMeaning(top()),
      details: [
        { candidate: "c2", field: "card-number", target: { by: "id", value: "number" } },
        {
          candidate: "c1",
          field: "card-expiry",
          format: "mm/yy",
          target: { by: "id", value: "expiry" },
        },
      ],
      frames: [
        { frame: "frame:1", role: "unrelated" },
        { frame: "frame:2", role: "payment-provider" },
      ],
    });
    expect(descriptionSignature(again)).toBe(descriptionSignature(top()));
  });

  it("covers nothing with an input or frame it did not describe", () => {
    const entry = cacheEntry(top(), judged, 1);
    expect(coveredJudgement(entry, top(["number", "expiry", "code"]))).toBeUndefined();
    // A frame added later never takes another frame's role, even of the same origin.
    expect(
      coveredJudgement(
        entry,
        top(undefined, [
          frame("frame:1", "https://js.pay.example"),
          frame("frame:2", "https://ads.example"),
          frame("frame:3", "https://js.pay.example", "second"),
        ]),
      ),
    ).toBeUndefined();
    expect(descriptionSignature(top(["number", "expiry", "code"]))).not.toBe(
      descriptionSignature(top()),
    );
    // Fewer inputs are covered; a detail whose input is gone names nothing.
    expect(coveredJudgement(entry, top(["number"]))).toMatchObject({
      details: [{ candidate: "c1", field: "card-number" }],
    });
    // Another path or kind of document is another judgement.
    expect(
      coveredJudgement(entry, { ...top(), observation: { ...observation(), path: "/other" } }),
    ).toBeUndefined();
    expect(
      coveredJudgement(entry, { document: "frame", observation: observation() }),
    ).toBeUndefined();
  });

  it("tells a frame nested in another listed frame from the same frame elsewhere", () => {
    // ADR 0035 amendment of 2026-12-18: a payment frame inside a frame of the page's site.
    const site = frame("frame:1", "https://checkout.example.test", "checkout");
    const nested = { ...frame("frame:2", "https://js.pay.example", "card"), parent: "frame:1" };
    const withNested = top(undefined, [site, nested]);
    const roles = { ...judged, frames: [{ frame: "frame:2", role: "payment-provider" as const }] };
    const entry = cacheEntry(withNested, roles, 1);
    expect(coveredJudgement(entry, withNested)).toMatchObject({
      frames: [{ frame: "frame:2", role: "payment-provider" }],
    });
    // The card frame appearing inside the frame of the site is a change of the page.
    expect(descriptionSignature(withNested)).not.toBe(descriptionSignature(top(undefined, [site])));
    // The same frame element right in the top page, or inside another frame, is another
    // frame: it takes no role judged for the nested one.
    const moved = top(undefined, [site, frame("frame:2", "https://js.pay.example", "card")]);
    expect(descriptionSignature(moved)).not.toBe(descriptionSignature(withNested));
    expect(coveredJudgement(entry, moved)).toBeUndefined();
    const elsewhere = top(undefined, [
      frame("frame:1", "https://other.example.test", "checkout"),
      nested,
    ]);
    expect(coveredJudgement(entry, elsewhere)).toBeUndefined();
  });

  it("covers frames that share a key only when all were judged alike, and as many", () => {
    // Rakuten's card form (2026-12-23): three frames of one origin with no id, name or
    // title, all judged payment-provider.
    const pay = "https://static-content.payment.global.rakuten.com";
    const three = [frame("frame:1", pay), frame("frame:2", pay), frame("frame:3", pay)];
    const alike = cacheEntry(
      top(undefined, three),
      {
        ...judged,
        frames: three.map((entry) => ({ frame: entry.id, role: "payment-provider" as const })),
      },
      1,
    );
    expect(coveredJudgement(alike, top(undefined, three))).toMatchObject({
      frames: three.map((entry) => ({ frame: entry.id, role: "payment-provider" })),
    });
    // One more or one fewer such frame than described is not covered.
    expect(coveredJudgement(alike, top(undefined, three.slice(0, 2)))).toBeUndefined();
    expect(
      coveredJudgement(alike, top(undefined, [...three, frame("frame:4", pay)])),
    ).toBeUndefined();
    // Judged unlike, or one left unnamed, they name no role and cover nothing.
    const unlike = cacheEntry(
      top(undefined, three),
      {
        ...judged,
        frames: [
          { frame: "frame:1", role: "payment-provider" },
          { frame: "frame:2", role: "unrelated" },
          { frame: "frame:3", role: "payment-provider" },
        ],
      },
      1,
    );
    expect(coveredJudgement(unlike, top(undefined, three))).toBeUndefined();
    const unnamed = cacheEntry(
      top(undefined, three),
      { ...judged, frames: [{ frame: "frame:1", role: "payment-provider" }] },
      1,
    );
    expect(coveredJudgement(unnamed, top(undefined, three))).toBeUndefined();
    // A key one of whose frames was unclear is not kept, so the others never stand in.
    const withUnclear = cacheEntry(
      top(undefined, three),
      {
        ...judged,
        frames: [
          { frame: "frame:1", role: "payment-provider" },
          { frame: "frame:2", role: "payment-provider" },
          { frame: "frame:3", role: "unclear" },
        ],
      },
      1,
    );
    expect(coveredJudgement(withUnclear, top(undefined, three.slice(1)))).toBeUndefined();
  });

  it("covers nothing when two inputs share a key", () => {
    expect(
      coveredJudgement(cacheEntry(top(), judged, 1), top(["number", "number"])),
    ).toBeUndefined();
  });

  it("keeps no unclear frame, so a page that shows it is judged again", () => {
    const entry = cacheEntry(
      top(),
      {
        ...judged,
        frames: [
          { frame: "frame:1", role: "payment-provider" },
          { frame: "frame:2", role: "unclear" },
        ],
      },
      1,
    );
    expect(entry.frames).toEqual([{ key: expect.any(String), role: "payment-provider" }]);
    expect(coveredJudgement(entry, top())).toBeUndefined();
    expect(
      coveredJudgement(entry, top(undefined, [frame("frame:1", "https://js.pay.example")])),
    ).toMatchObject({ frames: [{ frame: "frame:1", role: "payment-provider" }] });
  });

  it("keeps an abstention, which covers the same description", () => {
    const entry = cacheEntry(top(), { outcome: "abstained", reason: "no-card-form" }, 1);
    expect(coveredJudgement(entry, top())).toEqual({
      outcome: "abstained",
      reason: "no-card-form",
    });
  });

  it("keeps its entries in trusted storage, the oldest going first past the limit", async () => {
    let stored: unknown;
    const record = {
      read: vi.fn(async () => stored),
      write: vi.fn(async (value: unknown) => void (stored = value)),
    };
    const cache = createCardFormCache(record);
    const entry = (path: string, at: number): CardFormCacheEntry => ({
      ...cacheEntry(top(), judged, at),
      path,
    });
    for (let at = 0; at < CARD_FORM_CACHE_LIMIT + 2; at += 1)
      // oxlint-disable-next-line no-await-in-loop -- in order, as the worker writes them
      await cache.store(entry(`/p${at}`, at));
    expect(await cache.find("top", "https://shop.example.test", "/p0")).toBeUndefined();
    expect(await cache.find("top", "https://shop.example.test", "/p2")).toBeDefined();
    // A newer judgement of a path replaces its older one.
    await cache.store({
      ...entry("/p5", 999),
      result: { outcome: "abstained", reason: "ambiguous" },
    });
    const reread = createCardFormCache(record);
    expect((await reread.find("top", "https://shop.example.test", "/p5"))?.result).toEqual({
      outcome: "abstained",
      reason: "ambiguous",
    });
    expect((stored as { entries: unknown[] }).entries).toHaveLength(CARD_FORM_CACHE_LIMIT);
  });

  it("reads a judgement whose write is still landing once it landed", async () => {
    let land: () => void = () => undefined;
    let stored: unknown;
    const cache = createCardFormCache({
      read: async () => stored,
      write: (value) =>
        new Promise<void>((resolve) => {
          land = () => {
            stored = value;
            resolve();
          };
        }),
    });
    const storing = cache.store(cacheEntry(top(), judged, 1));
    const found = cache.find("top", "https://shop.example.test", "/checkout");
    // The write starts, and the read waits for it.
    await new Promise((resolve) => setTimeout(resolve, 0));
    land();
    await storing;
    expect((await found)?.result).toMatchObject({ outcome: "judged" });
  });

  it("reads the memory as it was when a write does not land within the bound", async () => {
    vi.useFakeTimers();
    try {
      const writes: unknown[] = [];
      const cache = createCardFormCache({
        read: async () => undefined,
        write: (value) => {
          writes.push(value);
          return writes.length === 1 ? Promise.resolve() : new Promise<void>(() => undefined);
        },
      });
      await cache.store(cacheEntry(top(), judged, 1));
      void cache.store(cacheEntry(top(), { outcome: "abstained", reason: "ambiguous" }, 2));
      let found: CardFormCacheEntry | undefined;
      void cache
        .find("top", "https://shop.example.test", "/checkout")
        .then((entry) => (found = entry));
      await vi.advanceTimersByTimeAsync(CARD_FORM_WRITE_WAIT_MS - 1);
      expect(found).toBeUndefined();
      await vi.advanceTimersByTimeAsync(1);
      expect(found?.result).toMatchObject({ outcome: "judged" });
      expect(writes).toHaveLength(2);
    } finally {
      vi.useRealTimers();
    }
  });

  it("keeps frame roles by key, unclear ones too, and reads them in a new description's IDs", () => {
    const roles = frameRolesByKey(top(), [
      { frame: "frame:1", role: "payment-provider" },
      { frame: "frame:2", role: "unclear" },
    ]);
    expect(roles).toEqual([
      { key: expect.any(String), role: "payment-provider" },
      { key: expect.any(String), role: "unclear" },
    ]);
    // The same frames listed in another order keep their roles under their new IDs.
    const swapped = top(undefined, [
      frame("frame:1", "https://ads.example"),
      frame("frame:2", "https://js.pay.example"),
    ]);
    expect(frameRolesIn(swapped, roles)).toEqual([
      { frame: "frame:1", role: "unclear" },
      { frame: "frame:2", role: "payment-provider" },
    ]);
    // Frames that share a key keep a role only when all were named with it; a new frame
    // has none.
    const twin = [
      frame("frame:1", "https://js.pay.example"),
      frame("frame:2", "https://js.pay.example"),
    ];
    expect(
      frameRolesByKey(top(undefined, twin), [{ frame: "frame:1", role: "same-site" }]),
    ).toEqual([]);
    expect(
      frameRolesByKey(top(undefined, twin), [
        { frame: "frame:1", role: "payment-provider" },
        { frame: "frame:2", role: "unrelated" },
      ]),
    ).toEqual([]);
    const alike = frameRolesByKey(top(undefined, twin), [
      { frame: "frame:1", role: "payment-provider" },
      { frame: "frame:2", role: "payment-provider" },
    ]);
    expect(alike).toEqual([{ key: expect.any(String), role: "payment-provider", count: 2 }]);
    expect(frameRolesIn(top(undefined, twin), alike)).toEqual([
      { frame: "frame:1", role: "payment-provider" },
      { frame: "frame:2", role: "payment-provider" },
    ]);
    // A frame of the key added later, or one gone, takes no role: nothing says which.
    expect(
      frameRolesIn(top(undefined, [...twin, frame("frame:3", "https://js.pay.example")]), alike),
    ).toEqual([]);
    expect(frameRolesIn(top(undefined, twin.slice(0, 1)), alike)).toEqual([]);
    const one = frameRolesByKey(top(undefined, twin.slice(0, 1)), [
      { frame: "frame:1", role: "payment-provider" },
    ]);
    expect(frameRolesIn(top(undefined, twin), one)).toEqual([]);
    expect(frameRolesIn(top(undefined, [frame("frame:1", "https://new.example")]), roles)).toEqual(
      [],
    );
  });

  it("reads damaged contents as no judgement and a failed write as none kept", async () => {
    const cache = createCardFormCache({
      read: async () => ({ version: 1, entries: "damaged" }),
      write: async () => {
        throw new Error("synthetic quota");
      },
    });
    expect(await cache.find("top", "https://shop.example.test", "/checkout")).toBeUndefined();
    await expect(cache.store(cacheEntry(top(), judged, 1))).rejects.toThrow();
    expect(await cache.find("top", "https://shop.example.test", "/checkout")).toBeUndefined();
  });
});
