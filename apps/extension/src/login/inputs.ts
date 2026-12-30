import { observedAutocompleteTokens, observedInputModes } from "@pateat/contracts";
import { characterMember } from "../page/chosen-characters";
import { letterBoxes } from "../page/code-boxes";
import { autocompleteTokens } from "../page/targets";
import type { LoginSecretKind } from "./wire";

/**
 * The input attributes the secret fill rule reads; `autocomplete` and `inputmode` by their
 * attributes. A select has no `maxLength`.
 */
export type SecretInput = Pick<HTMLInputElement, "type" | "getAttribute"> & {
  readonly maxLength?: number;
};

function passwordInput(input: SecretInput): boolean {
  return input.type === "password" || autocompleteTokens(input).includes("current-password");
}
/**
 * A short numeric field, as a code or a PIN goes in. Its `inputmode` is read from the
 * attribute, trimmed and in lower case, as the page's description reads it
 * (observation/extract-candidates.ts), so the service and the fill agree on every value.
 */
export function shortNumericInput(input: SecretInput): boolean {
  const maxLength = input.maxLength ?? -1;
  const inputMode = input.getAttribute("inputmode")?.trim().toLowerCase();
  return (
    (inputMode === "numeric" || input.type === "tel" || input.type === "number") &&
    maxLength >= 1 &&
    maxLength <= 10
  );
}

/**
 * An input a code goes into as the service's `isCodeField` reads one: marked
 * `autocomplete="one-time-code"`, or a short numeric field. A page that shows one is a
 * code page (ADR 0027). An input of a secret's chosen characters never is (ADR 0091).
 */
export function codeInput(input: SecretInput): boolean {
  return (
    (autocompleteTokens(input).includes("one-time-code") || shortNumericInput(input)) &&
    // Node unit tests have no DOM, and there an input is only described, never an element.
    !(typeof Element !== "undefined" && input instanceof Element && characterMember(input))
  );
}

/**
 * Whether the element is one box of a code split into one input per character that may hold
 * letters (`letterBoxes`, ADR 0027 amendment of 2026-12-25). Read on the page, as only the
 * boxes together say so; a described input is none.
 */
export const boxInput = (input: SecretInput): boolean =>
  // Node unit tests have no DOM, and there an input is only described, never an element.
  typeof HTMLInputElement !== "undefined" &&
  input instanceof HTMLInputElement &&
  letterBoxes(input) !== undefined;

/** The `autocomplete` tokens a page's description names (observation/extract-candidates.ts). */
const describedTokens: ReadonlySet<string> = new Set(observedAutocompleteTokens);

/** The `inputmode` values a page's description shows (observation/extract-candidates.ts). */
const describedInputModes: ReadonlySet<string> = new Set(observedInputModes);

/**
 * A text input whose `inputmode` the page's description shows as absent, `text` or
 * `numeric`, that declares no `maxlength` (or one past 1024, which the page's description
 * leaves out too) or one of 6 to 10, and whose `autocomplete` names no token
 * the page's description shows, so the description shows it with none or `off`, as the
 * service's `judgedCodeInput` reads one (ADR 0027 amendments of 2026-11-07, 2026-11-08
 * and 2026-11-21): a `totp` handler's code may go in, as HCP Cloud's "Enter your one-time
 * code", Supabase's "Authentication code" and ImmiAccount's "Authentication code" with
 * `maxlength="6"`, though the page is no code page for it.
 */
function judgedTextInput(input: SecretInput): boolean {
  const mode = input.getAttribute("inputmode")?.trim().toLowerCase();
  const maxLength = input.maxLength ?? -1;
  if (input.type === "tel") return judgedTelInput(input);
  if (input.type === "number") return judgedNumberInput(input);
  return (
    input.type === "text" &&
    (mode === undefined ||
      mode === "text" ||
      mode === "numeric" ||
      !describedInputModes.has(mode)) &&
    // The description leaves out a `maxlength` past 1024, as no limit; an input with one
    // of 0 takes no character and is no field there (ADR 0027 amendment of 2026-11-22).
    (maxLength < 0 || maxLength > 1024 || (maxLength >= 6 && maxLength <= 10)) &&
    !autocompleteTokens(input).some((token) => describedTokens.has(token))
  );
}

/**
 * A tel input that declares no `maxlength`, or one longer than a code, and whose
 * `autocomplete` names no token the page's description shows, as the service's
 * `judgedCodeInput` reads one (ADR 0092 amendment of 2026-12-18, ADR 0027 amendment of
 * 2026-12-26): a `totp` or `sent-code` handler's code may go in, as Zenn's
 * `<input type="tel" placeholder="1234-5678">` for the code it mails and Amazon's
 * `<input type="tel" maxlength="20">` for the authenticator app's. One with a `maxlength` of 1 to 10 is a code input anywhere
 * (`shortNumericInput`).
 */
export function judgedTelInput(input: SecretInput): boolean {
  const maxLength = input.maxLength ?? -1;
  return (
    input.type === "tel" &&
    (maxLength < 0 || maxLength > 10) &&
    !autocompleteTokens(input).some((token) => describedTokens.has(token))
  );
}

/**
 * A number input whose `autocomplete` names no token the page's description shows, as the
 * service's `judgedCodeInput` reads one (ADR 0027 amendment of 2026-12-25): a `totp` or
 * `sent-code` handler's code may go in, as Qiita's `<input type="number" id="otp_code">`.
 * Its `maxlength`, which HTML ignores there and the description leaves out, says nothing.
 */
const judgedNumberInput = (input: SecretInput): boolean =>
  input.type === "number" && !autocompleteTokens(input).some((token) => describedTokens.has(token));

/**
 * A text input the judge may name a code field (`judgedTextInput`) that limits its value to
 * 6 to 10 characters, as a one-time code's does, though nothing marks it as one: Beem's
 * `<input placeholder="000000" maxlength="6">` for the code it sends by SMS (ADR 0092
 * amendment of 2026-12-25).
 */
export const limitedTextInput = (input: SecretInput): boolean =>
  input.type === "text" && (input.maxLength ?? -1) >= 6 && judgedTextInput(input);

/** The `autocomplete` tokens that mark a sign-in or code field, which no detail fills. */
const signInTokens = ["username", "email", "current-password", "new-password", "one-time-code"];
/** The secret kinds of personal details (ADR 0061). */
const detailKinds: readonly (LoginSecretKind | undefined)[] = [
  "detail",
  "date-part",
  "answer",
  "card-code",
  "card-number",
  "phone-number",
  "pin",
];

/**
 * Whether a value is one the page shows masked: a password, a Hidden field's, or a card's
 * code, number or PIN. Beside one, any consistent masked account the page shows counts as
 * the login item's (`showsOtherAccount`).
 */
export function maskedSecret(secret: LoginSecretKind | undefined): boolean {
  return (
    secret === "password" ||
    secret === "hidden" ||
    secret === "card-code" ||
    secret === "card-number" ||
    secret === "pin"
  );
}

/**
 * Secret values go only where a login form expects them, so a recipe cannot place a
 * password in a search box or comment field. A TOTP code may also use a short numeric
 * field, a text input that declares no `maxlength` or one of 6 to 10 (`judgedTextInput`),
 * a tel input that declares none or more (`judgedTelInput`), a number input, or one box of a code
 * split into one input per character ({@link boxInput}), and a Hidden custom field may use a password input or a short numeric field
 * (for example a PIN), never a plain text input. A personal detail (ADR 0061) goes into
 * a text, tel or number input, a split date's part also into a single-choice select, a whole
 * phone number into a text or tel input, a secret question's answer into a text or password input, a card's security code into a
 * password input or a text or tel input of 3 or 4 characters, and a whole card number or
 * a PIN, or one of their digit groups, into a password, text, tel or number input; never
 * into one whose `autocomplete` marks a sign-in or code field, as the service's check of
 * a `detail` handler refuses. No other value goes into a select. The fill checks
 * separately that a declared `maxlength` holds the value.
 */
export function acceptsSecret(input: SecretInput, secret: LoginSecretKind | undefined): boolean {
  const select = input.type.startsWith("select");
  if (select && secret !== "date-part") return false;
  if (secret === "password") return passwordInput(input);
  if (secret === "hidden") return passwordInput(input) || shortNumericInput(input);
  if (secret === "otp") return codeInput(input) || judgedTextInput(input) || boxInput(input);
  if (
    detailKinds.includes(secret) &&
    autocompleteTokens(input).some((token) => signInTokens.includes(token))
  )
    return false;
  if (select) return input.type === "select-one";
  if (secret === "detail" || secret === "date-part")
    return ["text", "tel", "number"].includes(input.type);
  // A number input drops a phone number's leading zero, and refuses its country's code.
  if (secret === "phone-number") return input.type === "text" || input.type === "tel";
  if (secret === "answer") return input.type === "text" || input.type === "password";
  if (secret === "card-number" || secret === "pin")
    return ["password", "text", "tel", "number"].includes(input.type);
  if (secret === "card-code")
    return (
      input.type === "password" ||
      ((input.type === "text" || input.type === "tel") &&
        (input.maxLength === 3 || input.maxLength === 4))
    );
  return true;
}
