// The `autocomplete` and `inputmode` values a page's description carries (`observation.ts`).

/**
 * Autofill field names (WHATWG HTML) for personal details: names, organization, postal
 * address, birthday, sex and telephone parts. A sign-up form asks for them and a sign-in
 * form rarely does, so the plan check reads one in a form as a sign-up signal (ADR 0018).
 * A sign-in by phone number marked `tel` is therefore refused a lone `new-password`
 * field, a conservative choice.
 */
export const personalDataAutocompleteTokens = [
  "name",
  "honorific-prefix",
  "given-name",
  "additional-name",
  "family-name",
  "honorific-suffix",
  "nickname",
  "organization-title",
  "organization",
  "street-address",
  "address-line1",
  "address-line2",
  "address-line3",
  "address-level4",
  "address-level3",
  "address-level2",
  "address-level1",
  "country",
  "country-name",
  "postal-code",
  "bday",
  "bday-day",
  "bday-month",
  "bday-year",
  "sex",
  "tel",
  "tel-country-code",
  "tel-national",
  "tel-area-code",
  "tel-local",
  "tel-local-prefix",
  "tel-local-suffix",
  "tel-extension",
] as const;
/** The `inputmode` values an observation carries; it leaves out any other. */
export const observedInputModes = [
  "none",
  "text",
  "decimal",
  "numeric",
  "tel",
  "search",
  "email",
  "url",
] as const;
/**
 * Autofill field names (WHATWG HTML) for a payment card's details: its holder's name and
 * its parts, number, expiry date and its parts, security code and brand. A payment page's
 * card judgement checks the inputs the model names against them (ADR 0035 amendment of
 * 2026-12-11).
 */
export const cardAutocompleteTokens = [
  "cc-name",
  "cc-given-name",
  "cc-additional-name",
  "cc-family-name",
  "cc-number",
  "cc-exp",
  "cc-exp-month",
  "cc-exp-year",
  "cc-csc",
  "cc-type",
] as const;
/** The autofill field names an observation carries, besides `off`. */
export const observedAutocompleteTokens = [
  "username",
  "email",
  "current-password",
  "new-password",
  "one-time-code",
  ...personalDataAutocompleteTokens,
  ...cardAutocompleteTokens,
] as const;
