// What the document tells the worker of a page that only confirms who the person is, and of how
// the person got there, without the page's words (ADR 0035 amendment of 2026-12-31).

/**
 * Why a page is none that only confirms the person: its field stands in a dialog or beside the
 * content (`place`); it asks for more than one thing (`fields`); its field takes no such value,
 * or not one yet (`field`); the login's password would go where another secret is asked for
 * (`other-secret`), or another value where the page does not name it (`unnamed`); it has no one
 * button that only confirms (`button`); no heading or title says that it confirms the person
 * (`not-confirming`); something on it names another purpose (`other-purpose`) or an amount
 * (`amount`); it shows an error (`error`) or a CAPTCHA (`captcha`).
 */
export const identityMisses = [
  "place",
  "fields",
  "field",
  "other-secret",
  "unnamed",
  "button",
  "not-confirming",
  "other-purpose",
  "amount",
  "error",
  "captcha",
] as const;
export type IdentityMiss = (typeof identityMisses)[number];

/**
 * What was pressed: a `link` to another page; one that only goes on, as 「次へ」, which says
 * nothing of where to (`onward`); one that leads to a withdrawal, a deletion, a payment or an
 * order (`ending`); a `button` of the content, or anything else that acts; or something that may
 * or may not lead on (`other`).
 */
export const pressKinds = ["link", "onward", "ending", "button", "other"] as const;
export type PressKind = (typeof pressKinds)[number];
