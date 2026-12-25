import { describe, expect, it } from "vitest";
import {
  CARD_FORM_TABS_LIMIT,
  cardStatePage,
  cardTabStateSchema,
  createCardTabStore,
  type CardTabState,
} from "./card-form-state";
import * as v from "valibot";

// ADR 0035 amendment of 2026-12-11: each tab's card state, kept in session storage for the
// popup. Synthetic tabs.

const state = (updatedAt: number): CardTabState => ({
  version: 1,
  top: { documentId: `top-${updatedAt}`, page: "https://shop.example.test/checkout" },
  trigger: "page",
  updatedAt,
  pending: false,
  verifies: false,
  documents: [],
  frames: [],
  complete: false,
});

describe("each tab's card state (ADR 0035 amendment of 2026-12-11)", () => {
  it("keeps the tabs updated last, past its limit", async () => {
    const box = { value: undefined as unknown };
    const store = createCardTabStore({
      getValue: async () => box.value,
      setValue: async (value) => void (box.value = value),
    });
    for (let tabId = 0; tabId < CARD_FORM_TABS_LIMIT + 1; tabId += 1)
      // oxlint-disable-next-line no-await-in-loop -- in order, as the worker writes them
      await store.set(tabId, state(tabId + 1));
    expect(box.value).toHaveLength(CARD_FORM_TABS_LIMIT);
    const reread = createCardTabStore({
      getValue: async () => box.value,
      setValue: async () => {},
    });
    expect(await reread.get(0)).toBeUndefined();
    expect(await reread.get(CARD_FORM_TABS_LIMIT)).toEqual(state(CARD_FORM_TABS_LIMIT + 1));
    await store.delete(5);
    expect(await store.get(5)).toBeUndefined();
  });

  it("reads damaged or unreadable contents as no state", async () => {
    const damaged = createCardTabStore({
      getValue: async () => [{ tabId: 1, state: { version: 2 } }],
      setValue: async () => {},
    });
    expect(await damaged.get(1)).toBeUndefined();
    const failed = createCardTabStore({
      getValue: async () => {
        throw new Error("synthetic");
      },
      setValue: async () => {},
    });
    expect(await failed.get(1)).toBeUndefined();
  });

  it("reads each tab's entry on its own, and keeps a lost call as interrupted", async () => {
    const pending: CardTabState = {
      ...state(2),
      pending: true,
      documents: [
        {
          document: "top",
          frameId: 0,
          documentId: "top-2",
          origin: "https://shop.example.test",
          path: "/checkout",
          signature: "1:0",
          sends: 2,
          judgement: { outcome: "pending" },
        },
      ],
    };
    const store = createCardTabStore({
      getValue: async () => [
        { tabId: 1, state: { version: 2 } },
        { tabId: 2, state: pending },
        { tabId: 3, state: state(3) },
      ],
      setValue: async () => {},
    });
    expect(await store.get(1)).toBeUndefined();
    expect(await store.get(3)).toEqual(state(3));
    expect(await store.get(2)).toEqual({
      ...pending,
      pending: false,
      documents: [
        { ...pending.documents[0], judgement: { outcome: "failed", reason: "interrupted" } },
      ],
    });
  });

  it("is kept for the tab's URL without its query and fragment, and holds no value", () => {
    expect(cardStatePage("https://shop.example.test/pay?card=1#top")).toBe(
      "https://shop.example.test/pay",
    );
    expect(cardStatePage(undefined)).toBeUndefined();
    // A detail names its input by locator and the detail it takes, never a value.
    expect(
      v.is(cardTabStateSchema, {
        ...state(1),
        documents: [
          {
            document: "top",
            frameId: 0,
            documentId: "top-1",
            origin: "https://shop.example.test",
            path: "/pay",
            signature: "1:0",
            sends: 1,
            judgement: {
              outcome: "judged",
              source: "call",
              purpose: "payment",
              details: [
                {
                  candidate: "c1",
                  field: "card-number",
                  target: { by: "id", value: "number" },
                  value: "4242424242424242",
                },
              ],
            },
          },
        ],
      }),
    ).toBe(false);
  });
});
