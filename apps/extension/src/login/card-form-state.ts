import {
  cardFormAbstentionSchema,
  cardFormDetailSchema,
  cardFrameIdSchema,
  cardFrameRoleSchema,
  loginMarkerTargetSchema,
  loginOriginSchema,
  MAX_CARD_FRAMES,
} from "@pateat/contracts";
import * as v from "valibot";

// What the worker knows of each tab's payment page (ADR 0035 amendment of 2026-12-11): the
// documents it judged, the frames the top page shows and the role each is filled by, and
// why nothing was sent. The popup reads it (`card.state`, `card.ensure`); it holds no value.

/** Each tab's card state, until the browser closes; never sent anywhere. */
export const CARD_FORM_TABS_KEY = "session:pateat.card-form-tabs.v1";
/** Tabs whose state is kept at most; the one updated longest ago goes first. */
export const CARD_FORM_TABS_LIMIT = 100;

const count = v.pipe(v.number(), v.integer(), v.minValue(0));
/** A reason code: why a document was not sent, or why its call gave no judgement. */
const reasonSchema = v.pipe(v.string(), v.regex(/^[a-z][a-z0-9-]{0,63}$/u));
const pathSchema = v.pipe(v.string(), v.minLength(1), v.maxLength(4096));

const { candidate: _candidate, ...detailEntries } = cardFormDetailSchema.pipe[0].entries;

/**
 * One input the judgement names: its candidate ID in the document's latest description,
 * the card detail it takes (with a format or part as the judgement named them) and its
 * locator, which the fill finds it by.
 */
export const cardDocumentDetailSchema = v.strictObject({
  ...detailEntries,
  candidate: v.pipe(v.string(), v.minLength(1), v.maxLength(64)),
  target: loginMarkerTargetSchema,
});

/**
 * Where one document's judgement stands: `judged` with its card inputs, from a call or the
 * device's cache; `abstained` (the model named no card form); `pending` while a call runs;
 * or a reason it has none: the call `failed`, the model was `unavailable` (as past the
 * daily count, `card-form-limit`), it was `skipped` (`not-connected`: no pairing and no key
 * of the device's own), or it was `not-sent` (as `personal-details-off` for a frame's host,
 * `no-inputs` for a frame without inputs, or `send-limit`).
 */
export const cardJudgementStateSchema = v.variant("outcome", [
  v.strictObject({
    outcome: v.literal("judged"),
    source: v.picklist(["call", "cache"]),
    details: v.pipe(v.array(cardDocumentDetailSchema), v.maxLength(12)),
  }),
  v.strictObject({
    outcome: v.literal("abstained"),
    source: v.picklist(["call", "cache"]),
    reason: cardFormAbstentionSchema,
  }),
  v.strictObject({ outcome: v.literal("pending") }),
  v.strictObject({
    outcome: v.picklist(["failed", "unavailable", "skipped", "not-sent"]),
    reason: reasonSchema,
  }),
]);
export type CardJudgementState = v.InferOutput<typeof cardJudgementStateSchema>;

/** One document of the tab's page the worker described, the top one or a frame's own. */
export const cardDocumentStateSchema = v.strictObject({
  document: v.picklist(["top", "frame"]),
  frameId: count,
  documentId: v.pipe(v.string(), v.minLength(1), v.maxLength(128)),
  origin: loginOriginSchema,
  /** The path as the description carries it, token-like segments as `[id]` (ADR 0039). */
  path: pathSchema,
  /** For a frame's document: the ID of its frame element in the top page's description. */
  frame: v.optional(cardFrameIdSchema),
  /**
   * The digest of the inputs and frames its last description listed: a call that gave no
   * judgement is made again only once the page shows other ones (a page change).
   */
  signature: v.pipe(v.string(), v.minLength(1), v.maxLength(64)),
  /** Calls made for this document. */
  sends: count,
  judgement: cardJudgementStateSchema,
});
export type CardDocumentState = v.InferOutput<typeof cardDocumentStateSchema>;

/**
 * One frame element of the top page's latest description, bound to the frame it shows
 * (`describeCardDocument`): the frame's ID, document and origin as the browser gave them,
 * the nearest listed frame around it (`parent`), the role the top page's judgement named
 * for the element (`judged`), and the role it is filled by (`role`, `cardFrameFillRoles`:
 * a nested frame takes its outermost frame of another site's). `fillable` only for a
 * `same-site` or `payment-provider` role; otherwise `reason` says why: `unclear`,
 * `unrelated`, `no-origin` (it, or its outermost frame of another site, has no HTTP(S)
 * origin), or `no-role` (no judgement covers it yet).
 */
export const cardFrameStateSchema = v.strictObject({
  id: cardFrameIdSchema,
  frameId: count,
  documentId: v.pipe(v.string(), v.minLength(1), v.maxLength(128)),
  origin: v.optional(loginOriginSchema),
  parent: v.optional(cardFrameIdSchema),
  judged: v.optional(cardFrameRoleSchema),
  role: v.optional(cardFrameRoleSchema),
  fillable: v.boolean(),
  reason: v.optional(v.picklist(["unclear", "unrelated", "no-origin", "no-role"])),
});
export type CardFrameState = v.InferOutput<typeof cardFrameStateSchema>;

/**
 * A tab's card state (ADR 0035 amendment of 2026-12-11), for its top document and the path
 * it showed: what started it (`page` for a hint on the page, `popup` for the popup's
 * `card.ensure`), whether a call still runs (`pending`), why nothing is sent (`blocked`:
 * a send condition that failed, as `no-card`, `site-excluded`, `site-not-allowed`,
 * `site-paused`, `private-window`, `not-https`, `personal-details-off`, `not-connected`,
 * `card-form-limit` or `settings-unavailable`, or the top document's description that
 * failed, as `nothing` or `no-answer`), its documents and frames, and whether the
 * documents that may be filled make one card form (`complete`, `cardFormComplete`).
 */
export const cardTabStateSchema = v.strictObject({
  version: v.literal(1),
  top: v.strictObject({
    documentId: v.pipe(v.string(), v.minLength(1), v.maxLength(128)),
    /** The tab's URL without its query and fragment when the state was made. */
    page: v.pipe(v.string(), v.minLength(1), v.maxLength(8192)),
  }),
  trigger: v.picklist(["page", "popup"]),
  updatedAt: count,
  pending: v.boolean(),
  blocked: v.optional(reasonSchema),
  documents: v.pipe(v.array(cardDocumentStateSchema), v.maxLength(MAX_CARD_FRAMES + 1)),
  frames: v.pipe(v.array(cardFrameStateSchema), v.maxLength(MAX_CARD_FRAMES)),
  complete: v.boolean(),
});
export type CardTabState = v.InferOutput<typeof cardTabStateSchema>;

/** The popup's answer to `card.state` and `card.ensure`: the tab's state, if it has one. */
export const cardStateResponseSchema = v.strictObject({
  version: v.literal(1),
  ok: v.literal(true),
  state: v.optional(cardTabStateSchema),
});
export type CardStateResponse = v.InferOutput<typeof cardStateResponseSchema>;

const storedSchema = v.pipe(
  v.array(v.strictObject({ tabId: count, state: cardTabStateSchema })),
  v.maxLength(CARD_FORM_TABS_LIMIT),
);

/** The URL a tab's card state is kept for: without its query and fragment. */
export function cardStatePage(url: string | undefined): string | undefined {
  const parsed = url === undefined ? null : URL.parse(url);
  return parsed ? `${parsed.origin}${parsed.pathname}` : undefined;
}

/**
 * Each tab's card state, in `storage.session` so a restarted worker keeps it: read once,
 * written in order. A call a stopped worker was making is lost with it, so a state read
 * back drops its pending calls: those documents count as not judged, and the next page
 * change or popup sends them again. Damaged contents hold no state.
 */
export function createCardTabStore(store: {
  getValue(): Promise<unknown>;
  setValue(value: unknown): Promise<void>;
}) {
  const tabs = new Map<number, CardTabState>();
  const loaded = (async () => {
    const parsed = v.safeParse(storedSchema, await store.getValue().catch(() => undefined));
    if (!parsed.success) return;
    for (const { tabId, state } of parsed.output)
      tabs.set(tabId, {
        ...state,
        pending: false,
        documents: state.documents.filter((entry) => entry.judgement.outcome !== "pending"),
      });
  })();
  let writes: Promise<unknown> = Promise.resolve();
  const save = () => {
    const kept = [...tabs]
      .toSorted(([, a], [, b]) => b.updatedAt - a.updatedAt)
      .slice(0, CARD_FORM_TABS_LIMIT);
    writes = writes
      .then(() => store.setValue(kept.map(([tabId, state]) => ({ tabId, state }))))
      .catch(() => undefined);
    return writes;
  };
  return {
    loaded,
    get: async (tabId: number) => {
      await loaded;
      return tabs.get(tabId);
    },
    async set(tabId: number, state: CardTabState): Promise<void> {
      await loaded;
      tabs.set(tabId, state);
      await save();
    },
    async delete(tabId: number): Promise<void> {
      await loaded;
      if (tabs.delete(tabId)) await save();
    },
  };
}
export type CardTabStore = ReturnType<typeof createCardTabStore>;
