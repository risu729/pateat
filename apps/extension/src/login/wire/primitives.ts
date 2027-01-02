import * as v from "valibot";
import { loginTargetSchema } from "@pateat/contracts";

export const id = v.pipe(v.string(), v.minLength(1), v.maxLength(120));
/** Which inputs a secret value may fill; see `acceptsSecret` in `inputs.ts`. */
export const loginSecretKinds = [
  "password",
  "otp",
  "hidden",
  "card-code",
  "card-number",
  "phone-number",
  "pin",
  "detail",
  "date-part",
  "answer",
] as const;
/**
 * What a secret question's answer is filled under (ADR 0061): its custom field's `name`,
 * which the page's text beside the input must contain, or, for a field named otherwise,
 * the `question` the owner confirmed, which must be one whole question shown there. `whole`
 * is a name that no owner confirmed for a question: it must be one whole question too.
 */
export const questionSchema = v.union([
  v.strictObject({ name: v.pipe(v.string(), v.minLength(1), v.maxLength(200)) }),
  v.strictObject({ question: v.pipe(v.string(), v.minLength(1), v.maxLength(200)) }),
  v.strictObject({ whole: v.pipe(v.string(), v.minLength(1), v.maxLength(200)) }),
]);
export type AskedQuestion = v.InferOutput<typeof questionSchema>;
/** The name or question an answer is filled under. */
export const askedText = (asked: AskedQuestion) =>
  "name" in asked ? asked.name : "question" in asked ? asked.question : asked.whole;
export type LoginSecretKind = (typeof loginSecretKinds)[number];
/**
 * Whether a secret of this kind may give chosen characters (ADR 0091): a password or a
 * Hidden field. The background gives no other value's characters, and the page fills no
 * other value into a group.
 */
export const characterSecret = (secret: LoginSecretKind | undefined) =>
  secret === "password" || secret === "hidden";
export const path = v.pipe(v.string(), v.minLength(1), v.maxLength(300));
/** One target's state: no element, exactly one usable element, several, or one unusable. */
export const targetStateSchema = v.picklist(["missing", "unique", "ambiguous", "unusable"]);
export type TargetState = v.InferOutput<typeof targetStateSchema>;
/**
 * What a target's one element must be to count as `unique`: a shown writable input, a
 * shown enabled button, any shown element, an input of a kind Pateat fills other than one
 * marked `one-time-code` (`input`, shown or not) or such an input shown (`shown-input`),
 * so another page's element with the same locator, as a code input, is never taken for a
 * sign-in field; `input-unless-closed-dialog` takes it shown or not, unless it is not
 * shown and sits in a closed dialog, whether or not another modal dialog is open, as the
 * judge gate reads a page with no sign (ADR 0029 amendment of 2026-12-10);
 * `input-unless-modal` takes it too unless it is not shown and sits in a closed dialog
 * while another modal dialog that does not hold it is open, which tells such a page whose
 * modal closing is worth a report (amendments of 2026-12-09 and 2026-12-10); `present`
 * takes any element. With
 * `described-writable` and `described-clickable`, the writable input or the clickable button
 * must also be visible as the page's description reads it: not hidden from assistive
 * technology, transparent unless it fades in, tiny or moved before the page's start
 * (ADR 0018), as an advance's next step on its own path is measured (ADR 0013).
 * `password-choice` takes a shown button that names the password as the way to confirm the
 * sign-in, enabled or not: by its rendered text (`namesPasswordChoice`, ADR 0048), or with
 * an accessible name by that name and all the text it holds, hidden text too
 * (`namesPasswordControl`, its 2026-10-19 amendment). `authenticator-choice` takes a shown
 * button whose text names an authenticator app's code as the way to confirm the sign-in,
 * enabled or not, and none of whose text, hidden text and accessible name included, names
 * another way (`namesAuthenticatorChoice`, ADR 0081). `email-code-choice` takes the one
 * shown button that takes a mailed code on a page that asks for nothing else, and
 * `email-code-choice-strict`, for a login with a password, one with at most one phone beside it
 * (`emailCodeChoice`, ADR 0092 amendments of 2026-12-25 and 2026-12-30). `settable` takes a writable input or
 * a shown enabled single-choice select, as a `detail` handler's fill of a split date's
 * part may choose an option (ADR 0061). `totp-code` takes a writable input whose page's
 * words around it do not say its code was sent, by email, SMS or otherwise
 * (`codeSourceOf` is not `sent`): a `totp` handler's code field, never entered on a page
 * that asks for an emailed code on the same path (ADR 0027 amendment of 2026-11-17).
 * `watched-totp-code` takes an empty writable input whose page's words name an
 * authenticator app as where its code comes from (`codeSourceOf` is `authenticator`): a
 * `totp` handler's code field entered while the login is watched, so a page the person
 * may still be typing a code into, or one that does not say, is left to them (same
 * amendment). `next-app-code` takes the same input only where the page says of no code that
 * it was refused (`codeRefused`): the page after a sent code's, in the input that took it (ADR
 * 0027 amendment of 2026-12-25). `next-code` takes an empty writable input whose page says
 * neither that its code was sent nor that one was refused, whether or not it names the app: the
 * next page in place of a handler's, at another path (amendment of 2026-12-27). `sent-code` takes an empty writable input whose page's words say its code was
 * sent, and `chosen-code` one whose page names no authenticator app, in a login that chose
 * on the page before where its code goes (`destinationChosen`, ADR 0092 and its amendment of
 * 2026-12-24). `code-destination` takes the button or link that goes on from a page that asks
 * where to send a code and offers one address or number, enabled or not
 * (`codeDestination`, same amendment), `own-code-destination` the button that sends the code of
 * a page that takes it itself (`ownCodeDestination`, amendment of 2026-12-25), where
 * `stated-code` takes the `chosen-code` input only once the page says it sent one, and
 * `shown-control` any shown element, a link too, as that button shows again. `passkey-button` takes a shown element, but not a bare step
 * button such as "Continue" while the page shows a field to type in (`passkeyControl`, ADR
 * 0036 amendment of 2026-12-25), and `passkey-heading-button` the step button of a page whose
 * heading names the passkey sign-in, read as when it was learned (`headsPasskeyButton`, ADR
 * 0049 amendment of 2026-12-26). `idle-button` takes a clickable one that is neither
 * `aria-disabled` nor in an `aria-busy` element, as a native button may be while the site works
 * (ADR 0036 amendment of 2027-01-02). `filled` takes a shown input Pateat wrote its value into in
 * this document and that no input event shows was edited since (`fillWrote`), without
 * reading its value (ADR 0041 amendment of 2026-12-25).
 */
export const targetRequirementSchema = v.picklist([
  "writable",
  "settable",
  "clickable",
  "idle-button",
  "described-writable",
  "described-clickable",
  "shown",
  "present",
  "input",
  "shown-input",
  "input-unless-modal",
  "input-unless-closed-dialog",
  "password-choice",
  "authenticator-choice",
  "email-code-choice",
  "email-code-choice-strict",
  "totp-code",
  "watched-totp-code",
  "next-app-code",
  "next-code",
  "sent-code",
  "chosen-code",
  "stated-code",
  "code-destination",
  "own-code-destination",
  "shown-control",
  "passkey-button",
  "passkey-heading-button",
  "filled",
]);
export type TargetRequirement = v.InferOutput<typeof targetRequirementSchema>;
/**
 * The check that decided a target's state, for the log only (ADR 0019): `ok` for `unique`,
 * `missing`, `matches-2` to `matches-9` for several elements (9 or more), or why the one
 * element failed `require`: for an input or button requirement, not seen by the content
 * script's visibility check, under a `hidden` attribute (`hidden-attr`) or not rendered
 * otherwise (`not-rendered`), or seen but disabled, read-only or no such control
 * (`not-writable`, `not-clickable`); or, with `described-writable` or
 * `described-clickable`, the first reason the page's description would not see it
 * (`presenceMiss`: `hidden-attr`, `not-rendered`, `off-start`, `transparent`, `tiny`,
 * `clipped`);
 * or, with `totp-code`, a writable input whose page says its code was sent (`code-sent`);
 * or, with `watched-totp-code`, a writable input whose page does not name an authenticator
 * app (`code-sent` when it says the code was sent, `code-unnamed` otherwise) or that holds
 * a value (`code-typed`), and so with `next-app-code`, also when the page says a code was
 * refused (`code-refused`); or, with `next-code`, in this order, an input that holds
 * a value, a page that says a code was refused and one that says its code was sent; or, with `sent-code`, a writable input whose page does not say
 * its code was sent (`code-not-sent`) or that holds a value (`code-typed`), and so with
 * `chosen-code`; or, with `code-destination`, a page that asks for something else
 * (`code-task`), shows something else to fill or an amount (`code-beside`) or does not offer
 * exactly one address or number, or one address beside one phone (`code-destinations`), and so
 * with `email-code-choice` for its buttons, or, with `own-code-destination`, also
 * one that sent its code (`code-sent`), holds a value (`code-typed`) or shows another control
 * that may send one (`code-destinations`); `code-recipient`, set by the worker, where the
 * address to choose cannot be the item's username; `unusable` for another requirement.
 */
export const targetCheckSchema = v.picklist([
  "ok",
  "missing",
  "matches-2",
  "matches-3",
  "matches-4",
  "matches-5",
  "matches-6",
  "matches-7",
  "matches-8",
  "matches-9",
  "not-writable",
  "not-clickable",
  "hidden-attr",
  "not-rendered",
  "off-start",
  "transparent",
  "tiny",
  "clipped",
  "code-sent",
  "code-unnamed",
  "code-typed",
  "code-not-sent",
  "code-refused",
  "code-task",
  "code-beside",
  "code-destinations",
  "code-recipient",
  "unusable",
]);
export type TargetCheck = v.InferOutput<typeof targetCheckSchema>;
/**
 * What confirms an advance whose next step is on its own path (ADR 0013): that step's
 * elements, each measured with `require` just before the advance and after it.
 */
export const inPlaceNextSchema = v.strictObject({
  require: targetRequirementSchema,
  targets: v.pipe(v.array(loginTargetSchema), v.maxLength(20)),
});
export type InPlaceNext = v.InferOutput<typeof inPlaceNextSchema>;

/** Hosts the content script asks the worker about at most (ADR 0031). */
export const hostList = v.pipe(v.array(v.pipe(v.string(), v.maxLength(253))), v.maxLength(256));
export const href = v.pipe(v.string(), v.maxLength(8192));
