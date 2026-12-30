import { detailLength } from "../login/details";
import { sameLoginTarget, type LoginMarkerTarget } from "../login/targets";
import type { DatePart, DetailFormat, DetailPartFormat, LoginDetail } from "../settings";
import type { ObservedCandidate } from "./candidate";
import type { LoginObservation } from "./page";

/**
 * The input roles each detail's fill rule admits; `card-code` also limits the length, and
 * a value written with `/` or `-` never goes into a number input, which takes digits only.
 * A split date's part may also be a select; a card's brand is only ever a select or a
 * radio group, and its holder name goes into a text input only. A bank account's last four
 * digits go into one input that declares four characters or no limit, as a longer one may
 * take the whole number.
 */
function admitsDetail(
  {
    detail,
    format,
    part,
  }: {
    detail: LoginDetail;
    format?: DetailFormat | DetailPartFormat | undefined;
    part?: DatePart | number | undefined;
  },
  field: ObservedCandidate,
): boolean {
  if (detail === "account-last-4")
    return (
      part === undefined &&
      ["text", "tel", "number"].includes(field.role) &&
      (field.maxLength === undefined || field.maxLength === 4)
    );
  if (typeof part === "string") return ["text", "tel", "number", "select"].includes(field.role);
  if (field.role === "number" && format !== undefined && /[/-]/u.test(format)) return false;
  if (detail === "card-code")
    return (
      field.role === "password" ||
      ((field.role === "text" || field.role === "tel") &&
        (field.maxLength === 3 || field.maxLength === 4))
    );
  // Written with the country's code where the page needs it, which starts with a plus sign.
  if (detail === "phone-number") return field.role === "text" || field.role === "tel";
  if (detail === "secret-answer") return field.role === "text" || field.role === "password";
  if (detail === "card-brand") return field.role === "select" || field.role === "radio-group";
  if (detail === "card-name") return field.role === "text";
  if (detail === "card-number" || detail === "pin")
    return ["password", "text", "tel", "number"].includes(field.role);
  return ["text", "tel", "number"].includes(field.role);
}

/**
 * Why `field` and `button` of this page may not be a `detail` handler's input for
 * `entry` and the button that submits it (ADR 0061), for the log, or undefined when they
 * may. The field must be an input the detail's fill rule admits (`not-input`): a text,
 * tel or number input for a birth date, the last four digits, a card's expiry date or a
 * member ID, but no number input for a format with `/` or `-`; a text or tel input for a
 * whole phone number; a password input, or a
 * text or tel input limited to 3 or 4 characters, for a card's security code; a password,
 * text, tel or number input for a whole card number or a PIN; a text or password input
 * for a secret question's answer. No other detail takes a password input, so a second
 * password the judge takes for the last four digits is not kept. It must not be located
 * by its text (`text-locator`), an answer not by its label (`label-locator`), nor be
 * marked as a sign-in, email or code field (`sign-in-field`), nor declare a `maxlength`
 * shorter than the value (`too-short`); the button must be a button (`submit-not-button`)
 * of the field's form (`submit-other-form`). The judge and the recipe assembly both
 * check this.
 *
 * One input of a value split over several (`part`, ADR 0061): a date's year, month or
 * day goes into a text, tel or number input or a select, and a `maxlength` must hold its
 * format (4 for a four-digit year, 2 otherwise); a card number's or PIN's digit group goes
 * where the whole value would, and the input must declare a `maxlength` (`no-length`),
 * the group's `length` when the entry has one (`length-changed`).
 */
export function detailInputRefusal(
  entry: {
    detail: LoginDetail;
    format?: DetailFormat | DetailPartFormat | undefined;
    part?: DatePart | number | undefined;
    length?: number | undefined;
  },
  field: ObservedCandidate,
  button: ObservedCandidate,
): string | undefined {
  // A card's holder name and brand are only a payment form's (ADR 0035 amendment of
  // 2026-12-11), and a bank account's digits a card verification form's: no sign-in page's
  // handler fills them.
  if (
    entry.detail === "card-name" ||
    entry.detail === "card-brand" ||
    entry.detail === "account-last-4"
  )
    return "not-input";
  const refusal = detailFieldRefusal(entry, field);
  if (refusal) return refusal;
  if (button.role !== "button") return "submit-not-button";
  if (button.group !== field.group) return "submit-other-form";
  return undefined;
}

/**
 * Why `field` may not take `entry`, as {@link detailInputRefusal} says without a button:
 * the input checks a payment form's card inputs share with a `detail` handler's (ADR 0035
 * amendment of 2026-12-11), which no button submits.
 */
export function detailFieldRefusal(
  entry: {
    detail: LoginDetail;
    format?: DetailFormat | DetailPartFormat | undefined;
    part?: DatePart | number | undefined;
    length?: number | undefined;
  },
  field: ObservedCandidate,
): string | undefined {
  const admitted = admitsDetail(entry, field);
  if (!admitted) return "not-input";
  if (field.target.by === "text") return "text-locator";
  // An answer's label may be the account's own question, which a shared recipe never holds.
  if (entry.detail === "secret-answer" && field.target.by === "label") return "label-locator";
  if (
    field.autocomplete === "username" ||
    field.autocomplete === "email" ||
    field.autocomplete === "current-password" ||
    field.autocomplete === "new-password" ||
    field.autocomplete === "one-time-code"
  )
    return "sign-in-field";
  if (typeof entry.part === "number") {
    if (field.maxLength === undefined) return "no-length";
    if (entry.length !== undefined && field.maxLength !== entry.length) return "length-changed";
  } else {
    const needed =
      entry.part === undefined
        ? detailLength({ detail: entry.detail, format: entry.format as DetailFormat | undefined })
        : entry.format === "yyyy"
          ? 4
          : 2;
    if (field.maxLength !== undefined && field.maxLength < needed) return "too-short";
  }
  return undefined;
}

/**
 * Whether a page that still shows one of `fillTargets`, a route's fill fields, also shows
 * another form beside them that a `detail` handler may be learned from (ADR 0061): a
 * text, tel or number input that is none of `fillTargets`, in a form other than every
 * shown fill field's, with a button in that form. The extension sends such a page with
 * `beside`, and the service judges it only then.
 */
export function showsBesideForm(
  page: Pick<LoginObservation, "candidates">,
  fillTargets: readonly LoginMarkerTarget[],
): boolean {
  const fill = (candidate: ObservedCandidate) =>
    fillTargets.some((target) => sameLoginTarget(target, candidate.target));
  const groups = page.candidates.filter(fill).map((candidate) => candidate.group);
  if (!groups.length) return false;
  return page.candidates.some(
    (input) =>
      (input.role === "text" || input.role === "tel" || input.role === "number") &&
      input.group !== undefined &&
      !fill(input) &&
      !groups.includes(input.group) &&
      page.candidates.some((button) => button.role === "button" && button.group === input.group),
  );
}
