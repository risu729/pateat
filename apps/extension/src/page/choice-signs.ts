// What the document tells the worker of the button beside a mailed password's choices, without
// the page's words (ADR 0092, third amendment of 2026-12-31).

/**
 * Why the button beside the choices stays with the person: the page shows no longer exactly the
 * named ones as chosen (`choices`); an amount (`amount`) or a transfer, a payment or an order
 * (`money`) stands on it; it asks for something else beside them (`fields`); it has no one button
 * that only sends them (`button`), or one that lies under something else (`covered`); the page, its
 * form or another button beside the choices names another purpose (`other-purpose`); after a login
 * they stand in a dialog or beside the content (`place`); it shows an error (`error`) or a CAPTCHA
 * (`captcha`); or its form is sent where no rule allows it (`destination`).
 */
export const choicePressMisses = [
  "choices",
  "amount",
  "money",
  "fields",
  "button",
  "covered",
  "other-purpose",
  "place",
  "error",
  "captcha",
  "destination",
] as const;
export type ChoicePressMiss = (typeof choicePressMisses)[number];
