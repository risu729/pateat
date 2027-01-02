import {
  detailFormatSchema,
  signInDetailSchema,
  type LoginDetail,
  type SignInDetail,
} from "@pateat/contracts";
import type { TFunction } from "i18next";
import * as v from "valibot";

const id = v.pipe(v.string(), v.minLength(1), v.maxLength(120));
/**
 * The most cards the popup lists for a card detail (ADR 0061 amendment of 2026-12-24,
 * owner 2027-01-02 16:09 UTC), as many as a payment form's card section; other details
 * list at most 20.
 */
export const MAX_CARD_DETAIL_CANDIDATES = 100;
const count = v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(100_000)));

/**
 * Why a card item is not in the popup's list for a card detail (ADR 0061 amendment of
 * 2026-12-24), in the order a card that fits several is counted under: in another vault
 * account than the login item's; its field for the detail empty; not used by Pateat's
 * settings (not selected, excluded, or that field excluded); waiting for its custom fields'
 * review; changed since the device's copy of the vault, which a sync brings up to date; or
 * past the list's first `MAX_CARD_DETAIL_CANDIDATES`. Each counts the cards it left out;
 * one that left out none is absent.
 */
const leftOutEntries = {
  "other-account": count,
  "no-value": count,
  "not-used": count,
  review: count,
  "vault-stale": count,
  more: count,
};
export const leftOutSchema = v.pipe(
  v.strictObject(leftOutEntries),
  v.check((left) => Object.keys(left).length > 0),
);
export type LeftOutCards = v.InferOutput<typeof leftOutSchema>;
export type LeftOutReason = keyof LeftOutCards;
/** The reasons in the order a card that fits several is counted under. */
export const leftOutReasons = Object.keys(leftOutEntries) as LeftOutReason[];
const tabId = v.pipe(v.number(), v.integer(), v.minValue(0));
/** A vault item's or field's label from the device's catalog, for display only. */
const label = v.pipe(v.string(), v.minLength(1), v.maxLength(200));

/**
 * The toolbar popup asks what personal details the tab's page asks for and which vault
 * items could give them (ADR 0061), and which links the site's login item has.
 */
export const detailRequestSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.detail.get"),
  tabId,
});
const sourceSchema = v.strictObject({
  connectionId: id,
  itemId: id,
  fieldId: id,
  itemLabel: label,
  fieldLabel: label,
  /**
   * For a birth date or phone number: the value the fill types, as year-month-day, the
   * whole number or its last four digits, read on this device for the popup only (ADR 0061, owner 2026-11-21
   * 10:12 UTC). Absent for an item with Bitwarden's re-prompt, and while the vault is
   * locked.
   */
  shown: v.optional(v.pipe(v.string(), v.minLength(1), v.maxLength(16))),
});
export const detailResponseSchema = v.variant("ok", [
  v.strictObject({
    ok: v.literal(true),
    origin: v.string(),
    /**
     * The page's `detail` handler that the tab's last login stopped at for want of a link,
     * with the vault fields that could give each detail it asks for, the best guess first.
     * A birth date or phone number is listed without fields too, so the popup says where
     * to save it (ADR 0061). Absent when no login stopped there or nothing is listed.
     */
    offer: v.optional(
      v.strictObject({
        documentId: id,
        details: v.pipe(
          v.array(
            v.strictObject({
              detail: signInDetailSchema,
              format: v.optional(detailFormatSchema),
              /**
               * Empty only for a birth date or phone number no field gives, or a card
               * detail whose cards were all left out (`left`).
               */
              candidates: v.pipe(v.array(sourceSchema), v.maxLength(MAX_CARD_DETAIL_CANDIDATES)),
              /**
               * For a card detail: how many cards the list leaves out, by why (ADR 0061
               * amendment of 2026-12-24), read from the device's catalog only.
               */
              left: v.optional(leftOutSchema),
              /**
               * The first candidate is no guess and is not selected, as for a member ID,
               * whose fields' names say little.
               */
              preselect: v.optional(v.literal(false)),
              /**
               * For a secret question's answer: the question the AI paired with the one
               * candidate, a field named otherwise, as the AI copied it from the page, for
               * display only. **Fill** confirms the pairing; later logins need the page to
               * show the question, compared after normalization, as one whole question.
               */
              question: v.optional(label),
            }),
          ),
          v.minLength(1),
          v.maxLength(3),
        ),
      }),
    ),
    /** The links saved for the tab's login item on this site, and one kept for this tab. */
    links: v.pipe(
      v.array(
        v.strictObject({
          detail: signInDetailSchema,
          itemLabel: label,
          fieldLabel: label,
          /** Kept for this tab until its login is confirmed, not yet saved. */
          pending: v.optional(v.literal(true)),
        }),
      ),
      v.maxLength(signInDetailSchema.options.length),
    ),
  }),
  v.strictObject({ ok: v.literal(false), reason: v.literal("no-page") }),
]);
/**
 * The popup's **Fill**: fill the offered input with the value made from this field, in the
 * offer's document, press its button once the page needs nothing more, and keep the link for
 * the tab until its login is confirmed.
 */
export const detailFillRequestSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.detail.fill"),
  tabId,
  documentId: id,
  detail: signInDetailSchema,
  connectionId: id,
  itemId: id,
  fieldId: id,
});
export const detailFillResponseSchema = v.variant("ok", [
  /** `pressed` when the page's button was pressed too; else it is the person's. */
  v.strictObject({ ok: v.literal(true), pressed: v.optional(v.literal(true)) }),
  v.strictObject({
    ok: v.literal(false),
    reason: v.picklist([
      /** The tab shows another document, or no longer shows the offer's input. */
      "document-gone",
      /** The offer is gone, or does not list this field for this detail. */
      "not-a-candidate",
      /** The field's value is not a date, or has too few or too many digits. */
      "unreadable",
      /** The vault is locked or the field may no longer be used. */
      "unavailable",
      /** The page refused the fill. */
      "not-filled",
      /** The page shows another account than the login item's. */
      "other-account",
      /** The item has Bitwarden's re-prompt and its master password was not entered. */
      "no-master-password",
    ]),
  }),
]);
/** The popup's **Remove**: drop the site's link for this detail, saved or pending. */
export const detailRemoveRequestSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.detail.remove"),
  tabId,
  detail: signInDetailSchema,
});
export const detailRemoveResponseSchema = v.variant("ok", [
  v.strictObject({ ok: v.literal(true) }),
  v.strictObject({
    ok: v.literal(false),
    reason: v.picklist(["no-link", "not-saved"]),
  }),
]);

export type DetailResponse = v.InferOutput<typeof detailResponseSchema>;
export type DetailFillRequest = Omit<
  v.InferOutput<typeof detailFillRequestSchema>,
  "version" | "type"
>;
export type DetailFillResponse = v.InferOutput<typeof detailFillResponseSchema>;
export type DetailRemoveResponse = v.InferOutput<typeof detailRemoveResponseSchema>;

/** What each detail is, as the popup says it (ADR 0061), in the UI language. */
export function detailName(detail: LoginDetail, t: TFunction, format?: string): string {
  if (detail === "birth-date")
    return format === "yyyymm"
      ? t("your birth year and month")
      : format === "mmdd"
        ? t("your birth month and day")
        : t("your birth date");
  return {
    "phone-last-4": () => t("the last 4 digits of your phone number"),
    "phone-number": () => t("your phone number"),
    "card-last-4": () => t("the last 4 digits of your card number"),
    "card-code": () => t("your card's security code"),
    "card-number": () => t("your card number"),
    "card-expiry": () => t("your card's expiry date"),
    pin: () => t("your PIN"),
    "secret-answer": () => t("the answer to your secret question"),
    "member-id": () => t("your member or customer number"),
    "card-name": () => t("the name on your card"),
    "card-brand": () => t("your card's brand"),
    "account-last-4": () => t("the last 4 digits of your bank account number"),
  }[detail]();
}

/**
 * The popup's line under a list of cards (ADR 0061 and ADR 0035 amendments of 2026-12-24):
 * how many cards it leaves out, by why, in the order of `leftOutReasons`, `cap` being how
 * many it lists at most; undefined when it leaves out none. It names no card.
 */
export function leftOutText(
  detail: LoginDetail,
  left: LeftOutCards | undefined,
  t: TFunction,
  cap = MAX_CARD_DETAIL_CANDIDATES,
): string | undefined {
  if (!left) return undefined;
  const empty =
    detail === "card-code"
      ? (n: number) => t("{{n}} with no security code saved", { n })
      : detail === "card-expiry"
        ? (n: number) => t("{{n}} with no expiry date saved", { n })
        : (n: number) => t("{{n}} with no card number saved", { n });
  const text: Record<LeftOutReason, (n: number) => string> = {
    "other-account": (n) => t("{{n}} in another Bitwarden account", { n }),
    "no-value": empty,
    "not-used": (n) => t("{{n}} not used in Pateat's settings", { n }),
    review: (n) => t("{{n}} waiting for a review of their custom fields in settings", { n }),
    "vault-stale": (n) => t("{{n}} changed since this device read the vault; sync it", { n }),
    more: (n) => t("{{n}} more after the first {{cap}}", { n, cap, next: cap + 1 }),
  };
  const reasons = leftOutReasons.flatMap((reason) => {
    const n = left[reason];
    return n ? [text[reason](n)] : [];
  });
  return reasons.length
    ? t("Cards not listed: {{reasons}}.", { reasons: reasons.join(t("leftOutSeparator")) })
    : undefined;
}

/** The popup's message for a **Fill** that filled nothing. */
export function detailFillFailure(
  reason: Extract<DetailFillResponse, { ok: false }>["reason"],
  t: TFunction,
): string {
  return {
    "document-gone": () => t("The page changed, so nothing was filled."),
    "not-a-candidate": () => t("This page no longer asks for it."),
    unreadable: () => t("That field does not hold a value Pateat can use here."),
    unavailable: () => t("Pateat cannot read that field now. Unlock the vault and try again."),
    "not-filled": () => t("The page did not accept the value."),
    "other-account": () => t("This page shows another account, so nothing was filled."),
    "no-master-password": () =>
      t("The master password was not entered, so nothing was read or filled."),
  }[reason]();
}

/** What the popup may ask the background about a page's personal details (ADR 0061). */
export interface DetailClient {
  get(tabId: number): Promise<DetailResponse>;
  fill(request: DetailFillRequest): Promise<DetailFillResponse>;
  remove(tabId: number, detail: SignInDetail): Promise<DetailRemoveResponse>;
}

export function createDetailClient(send: (message: unknown) => Promise<unknown>): DetailClient {
  return {
    get: async (tab) =>
      v.parse(
        detailResponseSchema,
        await send({ version: 1, type: "login.detail.get", tabId: tab }),
      ),
    fill: async (request) =>
      v.parse(
        detailFillResponseSchema,
        await send({ version: 1, type: "login.detail.fill", ...request }),
      ),
    remove: async (tab, detail) =>
      v.parse(
        detailRemoveResponseSchema,
        await send({ version: 1, type: "login.detail.remove", tabId: tab, detail }),
      ),
  };
}
