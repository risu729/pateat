import {
  cardDetailSchema,
  cardExpiryFormatSchema,
  cardFrameIdSchema,
  detailPartFormatSchema,
  loginFieldTargetSchema,
  loginMarkerTargetSchema,
  loginOriginSchema,
  MAX_DETAIL_PARTS,
  type CardDetail,
} from "@pateat/contracts";
import type { TFunction } from "i18next";
import * as v from "valibot";
import { cardBrands } from "../page/card-hints";
import type { FillRejectionDetail } from "../page/fill-checks";
import { cardFrameNonceSchema } from "./card-form-wire";
import { leftOutSchema } from "./detail-wire";

// The popup's card section and its **Fill** (ADR 0035 amendment of 2026-12-11), and the
// messages between the worker and each document it fills. Card values cross only the
// worker's answer to the document that asked for them, never the popup's messages.

const id = v.pipe(v.string(), v.minLength(1), v.maxLength(128));
const tabIdSchema = v.pipe(v.number(), v.integer(), v.minValue(0));
/** A vault item's or connection's label from the device's catalog, for display only. */
const label = v.pipe(v.string(), v.minLength(1), v.maxLength(200));
const host = v.pipe(v.string(), v.minLength(1), v.maxLength(253));

/**
 * What chose a card without the person: their default card for the site, its name, or the
 * AI (ADR 0035, second card amendment of 2026-12-25, `card-pick.ts`).
 */
export const cardPickedBySchema = v.picklist(["site-default", "name", "ai"]);
export type CardPickedBy = v.InferOutput<typeof cardPickedBySchema>;

/** Why the popup's card section can fill nothing, or what it notes beside its cards. */
export const cardReasonSchema = v.picklist([
  /** The worker is still judging the page. */
  "checking",
  /** No card item Pateat may use holds a card number. */
  "no-card",
  /** The vault that holds the cards is locked. */
  "vault-locked",
  /** No pairing and no key of this device's own: no AI can judge the page. */
  "not-connected",
  /** The AI could not judge the page now. */
  "ai-unavailable",
  /** The day's or month's card judgements are used up. */
  "daily-limit",
  /** Automatic login is paused on the site, or off in a private window. */
  "site-paused",
  "private-window",
  /** `personal-details` is off for the page's host, or for a frame's (`host`). */
  "personal-details-off",
  /** Pateat could not read the page's inputs. */
  "not-checked",
  /** The page's judged inputs make no card form. */
  "incomplete",
  /**
   * A frame Pateat does not fill (`host`): judged unclear or unrelated to the page's
   * payment, or one without an origin.
   */
  "frame-not-filled",
  /**
   * A document to fill (`host`) on a site the exclusions or the allowed sites leave out
   * (ADR 0077), which keeps the whole card out.
   */
  "frame-site-excluded",
]);
export type CardReason = v.InferOutput<typeof cardReasonSchema>;

/** The most card items the popup's card section lists. */
export const MAX_SECTION_CARDS = 100;

/**
 * What the popup shows about the tab's card form, made by the worker from the tab's card
 * state (`card.state`, `card.ensure`): the top page's site, each host Pateat would fill
 * with the card details its documents take, the card items it may use in the order it lists
 * them, the one it chooses for the person, if any, and why nothing can be filled. Absent
 * when the page shows no card form Pateat knows of, or on a site the exclusions or the
 * allowed sites leave out (ADR 0077).
 */
export const cardSectionSchema = v.strictObject({
  /** The top document the section is for; **Fill** names it. */
  documentId: v.optional(id),
  /** The top page's host and registrable domain, as the browser writes them (ASCII). */
  site: v.strictObject({ host, registrable: v.optional(host) }),
  /** A judgement still runs. */
  pending: v.boolean(),
  /** The page holds one card form Pateat may fill now. */
  ready: v.boolean(),
  /**
   * Each host Pateat fills, once, in the order of its first document to fill (the top
   * one first), with the details its documents take, merged in {@link CARD_DETAIL_ORDER}.
   */
  destinations: v.pipe(
    v.array(
      v.strictObject({
        host,
        details: v.pipe(v.array(cardDetailSchema), v.minLength(1), v.maxLength(6)),
      }),
    ),
    v.maxLength(17),
  ),
  /** Card items with a number Pateat may use, the last filled on this device first. */
  cards: v.pipe(
    v.array(
      v.strictObject({
        connectionId: id,
        itemId: id,
        name: label,
        account: label,
        /** Bitwarden asks for the master password before this item is used. */
        reprompt: v.optional(v.literal(true)),
        /**
         * The card can be no default: its account is not known yet or is connected here
         * twice, so it has no synced reference to store (`cardReference`).
         */
        noDefault: v.optional(v.literal(true)),
      }),
    ),
    v.maxLength(MAX_SECTION_CARDS),
  ),
  /**
   * The card chosen for the person and why (`chooseCard`): the only one, the site's
   * default, the one the page's last four digits and brand decide, or the default for all
   * sites; on a card verification form, the one kept for the tab's login (`linked`).
   */
  preselect: v.optional(
    v.strictObject({
      connectionId: id,
      itemId: id,
      by: v.picklist(["linked", "only", "site-default", "page-digits", "default"]),
    }),
  ),
  /**
   * Only for a card verification form (ADR 0035 amendment of 2026-12-25), which asks for
   * the expiry date and security code alone, or beside them for the last four digits of the
   * bank account the card is paid from.
   */
  verify: v.optional(
    v.strictObject({
      /** The login item a choice is kept for, by its label; none when no login is known. */
      login: v.optional(label),
      /** `preselect` is the card kept for that login: Pateat fills it by itself. */
      linked: v.optional(v.literal(true)),
      /** That card's two values went into this document already. */
      filled: v.optional(v.literal(true)),
      /** What chose the card that was filled when the person had not. */
      picked: v.optional(cardPickedBySchema),
      /** The site asked again after the last ones were submitted, so no card is kept. */
      refused: v.optional(v.literal(true)),
      /**
       * The form asks for the paying bank account's last four digits: once `filled`, the
       * vault item that gave them; no item when they are left to the person. Absent while an
       * item may give them, as its field is read by the fill alone.
       */
      account: v.optional(v.strictObject({ item: v.optional(label) })),
    }),
  ),
  /**
   * The site's default and the card the page's digits decide differ, so none is chosen:
   * the keyboard shortcut opens the popup then.
   */
  conflict: v.optional(v.literal(true)),
  /** The person's default cards among `cards`: the site's and the one for all sites. */
  defaults: v.optional(
    v.strictObject({
      site: v.optional(v.strictObject({ connectionId: id, itemId: id })),
      all: v.optional(v.strictObject({ connectionId: id, itemId: id })),
    }),
  ),
  reasons: v.pipe(
    v.array(v.strictObject({ code: cardReasonSchema, host: v.optional(host) })),
    v.maxLength(8),
  ),
  /**
   * How many card items `cards` leaves out, by why (ADR 0035, amendment of 2026-12-24),
   * from the device's catalog only.
   */
  left: v.optional(leftOutSchema),
});
export type CardSection = v.InferOutput<typeof cardSectionSchema>;

/** The worker's answer to the popup's `card.state` and `card.ensure`. */
export const cardSectionResponseSchema = v.strictObject({
  version: v.literal(1),
  ok: v.literal(true),
  section: v.optional(cardSectionSchema),
});
export type CardSectionResponse = v.InferOutput<typeof cardSectionResponseSchema>;

/**
 * The popup's **Fill**: fill this card item into the documents the tab's card state names,
 * bound to the top document the section was for.
 */
export const cardFillRequestSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("card.fill"),
  tabId: tabIdSchema,
  documentId: id,
  connectionId: id,
  itemId: id,
});
export type CardFillRequest = Omit<v.InferOutput<typeof cardFillRequestSchema>, "version" | "type">;

/** Why the popup's **Fill** filled nothing, or took back what it filled. */
export const cardFillFailureSchema = v.picklist([
  /** The tab shows another page or document, or a frame changed, since the section. */
  "page-changed",
  /** The page holds no card form Pateat may fill now. */
  "not-ready",
  /** Another **Fill** still runs in the tab. */
  "busy",
  /** Automatic login is paused on the site (ADR 0062). */
  "site-paused",
  /** The item is no card Pateat may use. */
  "not-a-card",
  /** The vault is locked, or the card could not be read. */
  "unavailable",
  /** The card holds no number Pateat can use. */
  "unreadable",
  /** The card holds no expiry date or no security code Pateat can use, and the page asks for both. */
  "no-details",
  /** The item has Bitwarden's re-prompt and its master password was not entered. */
  "no-master-password",
  /**
   * A document filled nothing: an input missing, hidden, covered or not taking its value,
   * the form or an input changed while Pateat filled it, the inputs in several forms, or
   * a form that would send the card elsewhere.
   */
  "not-filled",
  /** After the fill a form changed: Pateat took the values back. */
  "form-changed",
]);
export type CardFillFailure = v.InferOutput<typeof cardFillFailureSchema>;

/** The details a fill filled, by document, in its document order, the top one first. */
export const cardFilledSchema = v.pipe(
  v.array(
    v.strictObject({
      host,
      details: v.pipe(v.array(cardDetailSchema), v.minLength(1), v.maxLength(6)),
    }),
  ),
  v.minLength(1),
  v.maxLength(17),
);

/**
 * What became of the person's choice of a card on a card verification form (ADR 0035
 * amendment of 2026-12-25).
 */
export const cardRememberedSchema = v.picklist([
  /** Kept for the tab's login: next time Pateat fills the two values by itself. */
  "saved",
  /** No confirmed login of the tab, or several, that the choice could be kept for. */
  "no-login",
  /** The card is in another vault account than the login item. */
  "other-account",
  /** The page may take a payment, or the AI did not say it only checks the person. */
  "payment-page",
  /** The choice could not be written now, as while another login runs. */
  "not-saved",
]);
export type CardRemembered = v.InferOutput<typeof cardRememberedSchema>;

export const cardFillResponseSchema = v.variant("ok", [
  v.strictObject({
    ok: v.literal(true),
    filled: cardFilledSchema,
    /** Only for a card verification form. */
    remembered: v.optional(cardRememberedSchema),
    /**
     * Only for one that asks for the paying bank account's last four digits: the vault item
     * they came from, none when they were left empty.
     */
    account: v.optional(v.strictObject({ item: v.optional(label) })),
  }),
  v.strictObject({ ok: v.literal(false), reason: cardFillFailureSchema }),
]);
export type CardFillResponse = v.InferOutput<typeof cardFillResponseSchema>;

/**
 * One input of a document the worker asks it to fill: the card detail it takes as the
 * judgement named it, a whole expiry date's format or a split value's part, and its
 * locator. A card brand's radio group is located by the `name` its buttons share.
 */
export const cardFillInputSchema = v.strictObject({
  field: cardDetailSchema,
  format: v.optional(
    v.picklist([...cardExpiryFormatSchema.options, ...detailPartFormatSchema.options]),
  ),
  part: v.optional(
    v.union([
      v.picklist(["month", "year"]),
      v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(MAX_DETAIL_PARTS)),
    ]),
  ),
  target: loginMarkerTargetSchema,
});
export type CardFillInput = v.InferOutput<typeof cardFillInputSchema>;

const commandEntries = {
  version: v.literal(1),
  type: v.literal("card.fill.document"),
  fillId: v.pipe(v.string(), v.uuid()),
  /** The document's origin and path as the judgement described it. */
  origin: loginOriginSchema,
  path: v.pipe(v.string(), v.minLength(1), v.maxLength(4096)),
  expiresAt: v.pipe(v.number(), v.integer(), v.minValue(0)),
};

/**
 * The worker's command to one document, by its `documentId`: check these inputs, ask for
 * the values (`card.fill.authorize`) and fill them. It carries no value. A card
 * verification form's (ADR 0035 amendment of 2026-12-25) names an expiry date and a
 * security code, the paying bank account's last four digits once a vault item gives them,
 * and nothing else, and who asks for the fill: the person's press (`person`), or the
 * card kept for the tab's login (`auto`), which fills only empty inputs of a page that
 * shows no payment.
 */
export const cardFillCommandSchema = v.variant("form", [
  v.strictObject({
    ...commandEntries,
    form: v.literal("payment"),
    inputs: v.pipe(
      v.array(
        v.strictObject({
          ...cardFillInputSchema.entries,
          field: v.picklist(cardDetailSchema.options.filter((field) => field !== "account-last-4")),
        }),
      ),
      v.minLength(1),
      v.maxLength(12),
    ),
  }),
  v.strictObject({
    ...commandEntries,
    form: v.literal("verification"),
    mode: v.picklist(["person", "auto"]),
    inputs: v.pipe(
      v.array(
        v.strictObject({
          ...cardFillInputSchema.entries,
          field: v.picklist(["card-expiry", "card-code", "account-last-4"]),
        }),
      ),
      v.minLength(2),
      v.maxLength(4),
    ),
  }),
]);
export type CardFillCommand = v.InferOutput<typeof cardFillCommandSchema>;

/** Why a document filled nothing, or took back what it filled. */
export const cardDocumentFailureSchema = v.picklist([
  /**
   * The document is not the one judged, or its command expired or was withdrawn (a fill the
   * worker withdrew may also answer another reason; the worker no longer reads it).
   */
  "page-changed",
  /** An input is not found once, or is no input its detail goes into. */
  "input-missing",
  /** An input, or the frame that shows the document, is hidden, tiny, clipped or covered. */
  "input-hidden",
  /** The inputs are in more than one form. */
  "several-forms",
  /** A form or a submit button would send the values off the allowed sites. */
  "form-destination",
  /** The worker gave no values. */
  "not-authorized",
  /** The page changed an input or a destination while Pateat filled it. */
  "field-changed",
  /** A value does not fit its input, as no option of a select says it. */
  "value-unfit",
  /** After the fill an input was replaced or a destination changed: the values are taken back. */
  "form-changed",
  /** An automatic fill: an input holds a value already, or a select's choice was changed. */
  "not-empty",
  /** An automatic fill: the page shows an amount, or names an order or a payment. */
  "payment-page",
]);
export type CardDocumentFailure = v.InferOutput<typeof cardDocumentFailureSchema>;

/**
 * The check that stopped a document's fill, for the `card.fill` log line: never a value,
 * a digit or the page's text.
 */
export const cardDocumentCheckSchema = v.picklist([
  /** While the inputs are found: none found once, two the same element, or one that does not fit. */
  "not-found",
  "same-element",
  "not-fit",
  /** A frame's viewport is too small, its observer did not read it in time, or it does not show. */
  "frame-small",
  "frame-unread",
  "frame-hidden",
  /** An input does not show (`cardControlHidden`), or no longer shows when read again. */
  "not-rendered",
  "inert",
  /** Drawn too transparent to read, by the CSS that does it (`CardControlFaint`). */
  "opacity",
  "opacity-around",
  "mask",
  "text-color",
  "text-fill-color",
  "tiny",
  "clipped",
  "out-of-view",
  "not-whole",
  "covered",
  "not-shown",
  /** A frame's observer did not read an input afresh in time, or read it outside the tab's view. */
  "stale",
  "outside-frame",
  /**
   * For a frame the browser could not confirm visible (ADR 0035 amendment of 2026-12-19):
   * a document around it found its frame element, or an element that element is drawn
   * through, transformed other than moved or inside an SVG drawing (`transformed`), drawn
   * through a filter or a blend (`filtered`), or of another size than the frame's
   * viewport at its zoom (`resized`); `tiny`, `out-of-view` and `covered` above name the
   * same checks of the frame's inputs' boxes in that document. `unvouched`: a document
   * around it did not vouch for its frame element at all. `too-many`: the frame has more
   * input boxes than it may send.
   */
  "transformed",
  "filtered",
  "resized",
  "unvouched",
  "too-many",
  /** The document is no longer the judged one, or the worker gave the fill up. */
  "page",
  "withdrawn",
  /** An input was replaced or no longer fits, or a destination changed. */
  "replaced",
  "destination",
  /** A value does not fit its input, the page refused it, or a choice did not stay chosen. */
  "value",
  "refused",
  "not-chosen",
  /** The page emptied a filled input, or a page's handler threw. */
  "emptied",
  "threw",
  /** An automatic fill: the page shows a card input the judgement did not name. */
  "other-input",
]);
export type CardDocumentCheck = v.InferOutput<typeof cardDocumentCheckSchema>;

/**
 * The document around a frame whose check stopped the frame's fill: `top`, the tab's top
 * document, or `frame-1` for a frame of it, `frame-2` for a frame inside that, and so on.
 */
export const cardAroundSchema = v.pipe(v.string(), v.regex(/^(?:top|frame-[1-9]\d?)$/u));

/** An input's name in a document's answer: its detail, and its part when it has one. */
const inputNameSchema = v.pipe(
  v.string(),
  v.regex(/^(?:card-[a-z]+(?::[a-z0-9]+)?|account-last-4)$/u),
);

/**
 * Where a document's fill stopped and why, beside its `reason`: the `stage` (`find` while
 * its inputs are found, `frame` while its frame is read before any input or by the
 * documents around it, `show` in the first pass over its inputs, `enter` once the values
 * came, `after` at the page's first reaction), the input by its card detail (and part, as
 * `card-expiry:month`), the check, the document around a frame that found it (`around`),
 * and how many inputs it had begun to write (`typed`), all taken back.
 */
export const cardDocumentCauseSchema = v.strictObject({
  stage: v.picklist(["find", "frame", "show", "enter", "after"]),
  input: v.optional(inputNameSchema),
  check: v.optional(cardDocumentCheckSchema),
  around: v.optional(cardAroundSchema),
  typed: v.optional(v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(12))),
});
export type CardDocumentCause = v.InferOutput<typeof cardDocumentCauseSchema>;

/** A coordinate in CSS pixels of a document's viewport, as far as any page lays out. */
const coordinate = v.pipe(v.number(), v.finite(), v.minValue(-1e7), v.maxValue(1e7));
/** A viewport's size in CSS pixels. */
const extent = v.pipe(v.number(), v.finite(), v.gtValue(0), v.maxValue(1e7));

/**
 * Where a frame's card inputs lie in a document's viewport, and that viewport's size
 * (`FrameArea`): what the documents around the frame read once the browser could not
 * confirm that the frame is visible (ADR 0035 amendment of 2026-12-19). Never a value.
 */
export const cardFrameAreaSchema = v.strictObject({
  boxes: v.pipe(
    v.array(
      v.strictObject({
        left: coordinate,
        top: coordinate,
        right: coordinate,
        bottom: coordinate,
      }),
    ),
    v.minLength(1),
    v.maxLength(48),
  ),
  width: extent,
  height: extent,
});

export const cardDocumentResultSchema = v.variant("ok", [
  v.strictObject({
    ok: v.literal(true),
    /**
     * How the page marked a value invalid once its handlers ran (`fillRejection`), as
     * `aria-invalid` or `alert-shown`, and the input it marked by its detail and part.
     */
    rejected: v.optional(
      v.picklist([
        "input-value-missing",
        "input-type-mismatch",
        "input-pattern-mismatch",
        "input-too-long",
        "input-too-short",
        "input-range-underflow",
        "input-range-overflow",
        "input-step-mismatch",
        "input-bad-input",
        "input-custom-error",
        "aria-invalid",
        "alert-shown",
        "status-shown",
      ] satisfies readonly FillRejectionDetail[]),
    ),
    rejectedInput: v.optional(inputNameSchema),
    /**
     * A frame the browser could not confirm visible: where its filled inputs lie now, which
     * the documents around it read once more before the values stay.
     */
    area: v.optional(cardFrameAreaSchema),
    /**
     * A card verification form the person filled: the page shows an amount, or names an
     * order or a payment (`namesPayment`), so the card is not kept for it. Only this flag
     * leaves the page.
     */
    payment: v.optional(v.literal(true)),
  }),
  v.strictObject({
    ok: v.literal(false),
    reason: cardDocumentFailureSchema,
    cause: v.optional(cardDocumentCauseSchema),
  }),
]);
export type CardDocumentResult = v.InferOutput<typeof cardDocumentResultSchema>;

/**
 * A document's request for its values, once every input it was given passed its checks:
 * where its forms and submit buttons send them, off the document's origin (`other-origin`
 * destinations), and each input's declared `maxlength` (`-1` for none), which a card
 * number's digit groups are cut by.
 */
export const cardFillAuthorizeSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("card.fill.authorize"),
  fillId: v.pipe(v.string(), v.uuid()),
  destinations: v.pipe(v.array(v.pipe(v.string(), v.maxLength(8192))), v.maxLength(64)),
  lengths: v.pipe(
    v.array(v.pipe(v.number(), v.integer(), v.minValue(-1), v.maxValue(524_288))),
    v.minLength(1),
    v.maxLength(12),
  ),
  /**
   * A frame's document whose visibility the browser could not confirm: where its inputs
   * lie in its viewport, which each document around it reads (`card.fill.frame`).
   */
  area: v.optional(cardFrameAreaSchema),
});

/** One value of an input, made in the worker; a brand is named as `card.brand` reads. */
export const cardFillValueSchema = v.variant("kind", [
  v.strictObject({
    kind: v.literal("text"),
    value: v.pipe(v.string(), v.maxLength(128)),
    /** A digit group's input's `maxlength`, which it must still declare. */
    group: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1))),
    /** A split expiry date's part, whose range a select's option values must lie in. */
    part: v.optional(v.picklist(["month", "year"])),
    shortYear: v.optional(v.literal(true)),
  }),
  v.strictObject({ kind: v.literal("brand"), brand: v.picklist(cardBrands) }),
]);
export type CardFillValue = v.InferOutput<typeof cardFillValueSchema>;

/** The worker's answer to `card.fill.authorize`: a value per input, or none to fill. */
export const cardFillGrantSchema = v.variant("ok", [
  v.strictObject({
    ok: v.literal(true),
    values: v.pipe(v.array(v.nullable(cardFillValueSchema)), v.minLength(1), v.maxLength(12)),
  }),
  v.strictObject({ ok: v.literal(false) }),
]);

/**
 * A document's report that a form it filled changed afterwards, so it took the values
 * back (`form-changed`); logged only.
 */
export const cardFillChangedSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("card.fill.changed"),
  fillId: v.pipe(v.string(), v.uuid()),
});

/**
 * A document's reports about a card verification form it filled (ADR 0035 amendment of
 * 2026-12-25): the values it holds as Pateat put them in were submitted, by the person or
 * the page (`card.fill.submitted`), and after that the page emptied or marked them, or
 * asked for them again in place (`card.fill.refused`), or its script moved on to another
 * path without the form (`card.fill.left`), or the person edited them first
 * (`card.fill.edited`).
 */
export const cardFillSubmittedSchema = v.strictObject({
  version: v.literal(1),
  type: v.picklist([
    "card.fill.submitted",
    "card.fill.left",
    "card.fill.edited",
    "card.fill.refused",
  ]),
  fillId: v.pipe(v.string(), v.uuid()),
});
export type CardFillSubmitted = v.InferOutput<typeof cardFillSubmittedSchema>;

/** The worker's request to a document it filled: take back the values of `fillId`. */
export const cardFillClearSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("card.fill.clear"),
  fillId: v.pipe(v.string(), v.uuid()),
});

/**
 * The worker's question to a document a fill filled, at a press of the keyboard shortcut:
 * does it still hold and watch the values of `fillId` (its post-fill watch runs)?
 */
export const cardFillWatchingSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("card.fill.watching"),
  fillId: v.pipe(v.string(), v.uuid()),
});

/** The document's answer to `card.fill.watching`. */
export const cardFillWatchingAnswerSchema = v.strictObject({
  ok: v.literal(true),
  watching: v.boolean(),
});

/**
 * The worker's request to a describing document (the tab's top document, or a frame of
 * the page's site), before it gives a frame's document its values: does the frame element
 * of this ID in your last description (`card.describe`) still show its frame, as do the
 * frame elements around it up to you (`frameElementShown`)? A frame inside a page of
 * another origin cannot read what that page draws over or around it, as a mask or a
 * polygon clip. With `area`, where the frame's inputs lie in the frame's viewport, as for
 * a frame whose visibility the browser could not confirm, each of those frame elements
 * must also show the inputs there (`frameAreaShown`; ADR 0035 amendment of 2026-12-19).
 */
export const cardFillFrameSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("card.fill.frame"),
  frame: cardFrameIdSchema,
  area: v.optional(cardFrameAreaSchema),
});

/** Why a describing document did not vouch for a frame element. */
export const cardFrameRefusalSchema = v.picklist([
  "frame-hidden",
  "transformed",
  "filtered",
  "resized",
  "tiny",
  "covered",
  "out-of-view",
]);
export type CardFrameRefusal = v.InferOutput<typeof cardFrameRefusalSchema>;

/**
 * A describing document's answer to `card.fill.frame`: the frame element shows its frame,
 * and the nonce it posted that frame (`card-frame`), whose report (`card.frame`) tells the
 * worker which frame and document the element holds now, with the inputs' area in its own
 * viewport when it was asked with one; or not, with the check and the document that
 * refused it when one did.
 */
export const cardFillFrameAnswerSchema = v.variant("ok", [
  v.strictObject({
    ok: v.literal(true),
    nonce: cardFrameNonceSchema,
    area: v.optional(cardFrameAreaSchema),
  }),
  v.strictObject({
    ok: v.literal(false),
    check: v.optional(cardFrameRefusalSchema),
    around: v.optional(cardAroundSchema),
  }),
]);

/**
 * The worker's request to the document that holds a card number's input: which last four
 * digits and brand the page shows beside it (`cardHints`), so the popup can choose a card.
 */
export const cardHintsRequestSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("card.hints"),
  target: loginMarkerTargetSchema,
});

/**
 * The worker's request to the document whose card verification form asks for the paying bank
 * account's last four digits (ADR 0035 amendment of 2026-12-25): the texts that belong to
 * that input itself (`ownInputTexts`), which say what it asks for and name the bank.
 */
export const cardAccountRequestSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("card.account"),
  target: loginMarkerTargetSchema,
});
/**
 * The document's answer to `card.account`: the input's own texts, and what labels it among
 * them; no text for an input not found once.
 */
export const cardAccountAnswerSchema = v.strictObject({
  ok: v.literal(true),
  labels: v.pipe(v.array(v.string()), v.maxLength(16)),
  texts: v.pipe(v.array(v.string()), v.maxLength(16)),
});

/**
 * The worker's question to a document before a confirmation fill (ADR 0035 amendment of
 * 2026-12-25): is one of these fields, by its recipe's locators, an input its card
 * judgement names as a card's security code, by the judgement's own (`codes`, none before
 * the document is judged), or one whose own texts hint at such a code?
 */
export const cardCodeRequestSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("card.code"),
  codes: v.pipe(v.array(loginMarkerTargetSchema), v.maxLength(12)),
  fields: v.pipe(v.array(loginFieldTargetSchema), v.minLength(1), v.maxLength(16)),
});
/** The document's answer to `card.code`: a field is a judged input, or only hints at a code. */
export const cardCodeAnswerSchema = v.strictObject({
  ok: v.literal(true),
  same: v.boolean(),
  hinted: v.boolean(),
});

/**
 * The popup's request to make a card the default of the tab's site (`site`: the top page's
 * registrable domain, as the section for `documentId` shows it) or of all sites (`all`), or
 * with no card to clear that default (ADR 0035 amendment of 2026-12-11). The worker checks
 * the card is one Pateat may use and stores only its provider account and item ID.
 */
export const cardDefaultRequestSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("card.default"),
  tabId: tabIdSchema,
  documentId: id,
  scope: v.picklist(["site", "all"]),
  card: v.nullable(v.strictObject({ connectionId: id, itemId: id })),
});
export type CardDefaultRequest = Omit<
  v.InferOutput<typeof cardDefaultRequestSchema>,
  "version" | "type"
>;

export const cardDefaultFailureSchema = v.picklist([
  /** The tab shows another page since the section, or one without a site for `site`. */
  "page-changed",
  /** The item is no card Pateat may use, or its account is connected here twice. */
  "not-a-card",
  /** As many sites as the settings hold already have a default card. */
  "full",
  /** The settings could not be read or written. */
  "unavailable",
]);
export type CardDefaultFailure = v.InferOutput<typeof cardDefaultFailureSchema>;

export const cardDefaultResponseSchema = v.variant("ok", [
  v.strictObject({ ok: v.literal(true) }),
  v.strictObject({ ok: v.literal(false), reason: cardDefaultFailureSchema }),
]);
export type CardDefaultResponse = v.InferOutput<typeof cardDefaultResponseSchema>;

/**
 * The popup's **Stop filling automatically**: forget the card kept for the tab's login on
 * the card verification form the section for `documentId` shows.
 */
export const cardUnlinkRequestSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("card.unlink"),
  tabId: tabIdSchema,
  documentId: id,
});
export type CardUnlinkRequest = Omit<
  v.InferOutput<typeof cardUnlinkRequestSchema>,
  "version" | "type"
>;

export const cardUnlinkResponseSchema = v.variant("ok", [
  v.strictObject({ ok: v.literal(true) }),
  v.strictObject({
    ok: v.literal(false),
    /** The tab shows another page, or its login is not known now; or the write failed. */
    reason: v.picklist(["page-changed", "unavailable"]),
  }),
]);
export type CardUnlinkResponse = v.InferOutput<typeof cardUnlinkResponseSchema>;

/**
 * How long after a fill the document waits, at most, for the page's first reaction before
 * it answers: a bound on a wait for the page's next change (ADR 0082).
 */
export const CARD_FILL_SETTLE_MS = 500;
/**
 * How long a filled form is watched for a replaced input or a new destination, at most;
 * the watch ends sooner when the form is submitted or the document is left.
 */
export const CARD_FILL_WATCH_MS = 10 * 60 * 1000;

/** The order the popup names a document's card details in. */
export const CARD_DETAIL_ORDER: readonly CardDetail[] = [
  "card-number",
  "card-expiry",
  "card-code",
  "card-name",
  "card-brand",
  "account-last-4",
];

/** How the popup names one card detail in a destination line. */
export function cardDetailLabel(detail: CardDetail, t: TFunction): string {
  return {
    "card-number": () => t("Card number"),
    "card-expiry": () => t("Expiry date"),
    "card-code": () => t("Security code"),
    "card-name": () => t("Name on card"),
    "card-brand": () => t("Card brand"),
    "account-last-4": () => t("Bank account's last 4 digits"),
  }[detail]();
}

/** The popup's message for a **Fill** that filled nothing. */
export function cardFillFailureText(reason: CardFillFailure, t: TFunction): string {
  return {
    "page-changed": () => t("The page changed, so nothing was filled. Press Fill again."),
    "not-ready": () => t("This page shows no card form Pateat can fill now."),
    busy: () => t("Pateat is still filling a card in this tab. Press Fill again once it is done."),
    "site-paused": () => t("Pateat is paused on this site, so nothing was filled."),
    "not-a-card": () => t("Pateat cannot use this card item. Choose another one."),
    unavailable: () => t("Pateat cannot read this card now. Unlock the vault and try again."),
    unreadable: () => t("This card item holds no card number Pateat can use."),
    "no-details": () => t("This card item has no expiry date or no security code Pateat can use."),
    "no-master-password": () =>
      t("The master password was not entered, so nothing was read or filled."),
    "not-filled": () =>
      t(
        "Nothing was filled: an input was hidden, covered or did not take the card, the form changed, or it would send the card to another site.",
      ),
    "form-changed": () =>
      t("The form changed after the fill, so Pateat took the card details back out."),
  }[reason]();
}

/** The popup's message for a default card that was not saved. */
export function cardDefaultFailureText(reason: CardDefaultFailure, t: TFunction): string {
  return {
    "page-changed": () => t("The page changed, so the default card was not saved. Try again."),
    "not-a-card": () => t("Pateat cannot use this card item. Choose another one."),
    full: () =>
      t("Too many sites have a default card. Remove some in the settings, then try again."),
    unavailable: () => t("The default card could not be saved. Reopen this popup and try again."),
  }[reason]();
}

/**
 * The popup's line for a card verification form's **Fill** whose card was not kept. `kept`
 * names the card the login already had, which stays, as nothing was written.
 */
export function cardNotRememberedText(
  remembered: Exclude<CardRemembered, "saved">,
  t: TFunction,
  kept?: string,
): string {
  if (kept !== undefined && remembered !== "no-login")
    return {
      "other-account": () =>
        t(
          "Pateat keeps {{card}} for next time: this card is in another vault account than the login.",
          { card: kept },
        ),
      "payment-page": () =>
        t("Pateat keeps {{card}} for next time: this page may take a payment.", { card: kept }),
      "not-saved": () =>
        t("Pateat keeps {{card}} for next time: your choice could not be saved now.", {
          card: kept,
        }),
    }[remembered]();
  return {
    "no-login": () =>
      t("Pateat will ask again next time: it does not know which login this page belongs to."),
    "other-account": () =>
      t("Pateat will ask again next time: this card is in another vault account than the login."),
    "payment-page": () => t("Pateat will ask again next time: this page may take a payment."),
    "not-saved": () => t("Pateat will ask again next time: your choice could not be saved now."),
  }[remembered]();
}

/** What the popup may ask the worker about the tab's card form. */
export interface CardClient {
  /** The section as the worker's state is now, without judging anything. */
  state(tabId: number): Promise<CardSectionResponse>;
  /** Judges the page if needed, then answers the section. */
  ensure(tabId: number): Promise<CardSectionResponse>;
  fill(request: CardFillRequest): Promise<CardFillResponse>;
  /** Makes a card the default of the tab's site or of all sites, or clears that default. */
  setDefault(request: CardDefaultRequest): Promise<CardDefaultResponse>;
  /** Forgets the card kept for the tab's login on a card verification form. */
  unlink(request: CardUnlinkRequest): Promise<CardUnlinkResponse>;
}

export function createCardClient(send: (message: unknown) => Promise<unknown>): CardClient {
  return {
    state: async (tabId) =>
      v.parse(cardSectionResponseSchema, await send({ version: 1, type: "card.state", tabId })),
    ensure: async (tabId) =>
      v.parse(cardSectionResponseSchema, await send({ version: 1, type: "card.ensure", tabId })),
    fill: async (request) =>
      v.parse(cardFillResponseSchema, await send({ version: 1, type: "card.fill", ...request })),
    setDefault: async (request) =>
      v.parse(
        cardDefaultResponseSchema,
        await send({ version: 1, type: "card.default", ...request }),
      ),
    unlink: async (request) =>
      v.parse(
        cardUnlinkResponseSchema,
        await send({ version: 1, type: "card.unlink", ...request }),
      ),
  };
}
