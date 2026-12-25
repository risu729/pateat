import {
  asksForCodeLabel,
  loginFieldTargetSchema,
  sendsCode,
  sendsCodeLabel,
  type LoginFieldTarget,
} from "@pateat/contracts";
import * as v from "valibot";
import { acceptsSecret } from "../login/inputs";
import { codeBoxesTarget, locate, locatorIndex } from "../observation/extract-locators";
import { cardCodeHintInput, cardHintInputs } from "../observation/card-words";
import { pageShowsAmount } from "./amount";
import { characterMember } from "./chosen-characters";
import { controlTexts } from "./code-destination";
import { codeFieldSource, codeMovesMoney, namesCodeNear } from "./code-source";
import { noDescribedLimit, splitCodeOf } from "./code-submission";
import { closestAcross, composedParent, formOf, queryAll, readingPage } from "./shadow";
import { shownCodeInputs } from "./sign-in-state";
import { codeMarked, writable } from "./target-state";
import { autocompleteTokens, findTargets, visible } from "./targets";
import { isButton, isScriptButton } from "./text";

// The code field of a page after the login, whose mailed or texted code Pateat types and
// never sends (ADR 0035 amendment of 2026-12-25). Nothing here is a site's: a page counts by
// its own words and inputs, and only a locator, a length and flags leave this file.

/** The code field a page shows, for the wait that types the code into it. */
export interface ConfirmCodeField {
  /** Its input, or a split code's first. It never leaves the document. */
  input: HTMLInputElement;
  /** Names `input` alone. */
  target: LoginFieldTarget;
  /** A split code's length; one input's `maxlength` is often more than its code has. */
  length?: number;
  /** The page's words say its code was sent; otherwise only a press before says so. */
  sent: boolean;
  /** The page shows an amount or names a transfer, a payment or an order. */
  money: boolean;
}

/** The fewest characters a declared length may leave: a card's security code has three. */
const minLength = 4;

/**
 * Whether an input of the page is a card's: its token names a card's detail (`cc-*`), or its
 * texts name a card's security code while the page asks for another of the card's details.
 * Without one, a site's own mailed code may have that name (「セキュリティコード」).
 */
function cardInputs(document: Document): (input: HTMLInputElement) => boolean {
  const hinted = cardHintInputs(document);
  const code = (input: Element) => input instanceof HTMLInputElement && cardCodeHintInput(input);
  const asksCard = hinted.some((input) => !code(input));
  return (input) =>
    autocompleteTokens(input).some((token) => token.startsWith("cc-")) || (asksCard && code(input));
}

/** The shown inputs a one-time code may go in, each split code as one entry of its inputs. */
function shownFields(document: Document): HTMLInputElement[][] {
  const ofCard = cardInputs(document);
  const numeric = new Set(shownCodeInputs(document));
  const inputs = queryAll<HTMLInputElement>(document, "input").filter(
    (input) =>
      !ofCard(input) &&
      (numeric.has(input) ||
        (codeMarked(input) &&
          writable(input) &&
          !characterMember(input) &&
          acceptsSecret(input, "otp"))),
  );
  const seen = new Set<HTMLInputElement>();
  return inputs.flatMap((input) => {
    if (seen.has(input)) return [];
    const field = splitCodeOf(input, writable) ?? [input];
    for (const member of field) seen.add(member);
    return [field];
  });
}

/** Whether the page shows an input a one-time code may go in, empty or not. */
export const showsCodeField = (document: Document): boolean =>
  readingPage(() => shownFields(document).length > 0);

/** Whether a field the page itself marks or names as a code's, or splits as one, holds one. */
export const showsTypedCode = (document: Document): boolean =>
  readingPage(() =>
    shownFields(document).some(
      ([first, ...rest]) =>
        first !== undefined &&
        (rest.length > 0 || codeMarked(first)) &&
        [first, ...rest].some((input) => input.value !== ""),
    ),
  );

/** The shown buttons beside `field`: its form's, or those of the nearest part that holds one. */
export function buttonsBeside(field: HTMLInputElement): HTMLElement[] {
  const buttons = queryAll<HTMLElement>(
    field.ownerDocument,
    "button, input, [role='button' i], a",
  ).filter((element) => (isButton(element) || isScriptButton(element)) && visible(element));
  const form = formOf(field);
  if (form)
    return buttons.filter(
      (button) => (isButton(button) ? formOf(button) : closestAcross(button, "form")) === form,
    );
  for (let part = composedParent(field); part; part = composedParent(part)) {
    const within = new Set(queryAll(part, "*"));
    const beside = buttons.filter((button) => within.has(button));
    if (beside.length) return beside;
  }
  return [];
}

/**
 * Whether the page of a code `field` may move money: it shows an amount, or its title,
 * headings, the words near the field or a button beside it name a transfer, a payment, an
 * order, a withdrawal or a sale. Its code then waits for the person's press in the popup.
 */
const movesMoney = (field: HTMLInputElement) =>
  pageShowsAmount(field.ownerDocument) ||
  codeMovesMoney(field) ||
  buttonsBeside(field).some((button) => codeMovesMoney(field, button));

/** The locator of `input` that names it alone, read on this page only. */
function targetOf(input: HTMLInputElement): LoginFieldTarget | undefined {
  const { ownerDocument: document } = input;
  const target = locate(input, locatorIndex(document), { labels: true }) ?? codeBoxesTarget(input);
  if (!v.is(loginFieldTargetSchema, target)) return undefined;
  const found = findTargets(document, target);
  return found.length === 1 && found[0] === input ? target : undefined;
}

/**
 * The one empty code field the page shows, or undefined: with none or several, one of fewer
 * than {@link minLength} characters, one whose words name an authenticator app, one nothing
 * names, or one whose words neither say a code was sent nor name a one-time code.
 */
export function confirmCodeField(document: Document): ConfirmCodeField | undefined {
  return readingPage(() => {
    const empty = shownFields(document).filter((inputs) =>
      inputs.every((input) => input.value === ""),
    );
    const [inputs] = empty;
    const input = inputs?.[0];
    if (!input || empty.length !== 1) return undefined;
    const length = inputs.length > 1 ? inputs.length : undefined;
    if (length === undefined && !noDescribedLimit(input) && input.maxLength < minLength)
      return undefined;
    const source = codeFieldSource(input);
    if (source === "authenticator" || (source !== "sent" && !namesCodeNear(input)))
      return undefined;
    const target = targetOf(input);
    if (!target) return undefined;
    return {
      input,
      target,
      ...(length === undefined ? {} : { length }),
      sent: source === "sent",
      money: movesMoney(input),
    };
  });
}

/** Whether a control's own text or name says that pressing it sends a one-time code. */
export const pressSendsCode = (control: HTMLElement): boolean =>
  controlTexts(control).some((text) => sendsCodeLabel(text) || sendsCode(text));

/**
 * Whether it says so in words that a button sending a typed code never has, as
 * 「認証コードを再送する」 and "Get a new verification code" do.
 */
export const pressAsksForCode = (control: HTMLElement): boolean =>
  controlTexts(control).some(asksForCodeLabel);
