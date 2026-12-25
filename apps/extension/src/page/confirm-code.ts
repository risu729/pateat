import {
  allowsCode,
  asksForCodeLabel,
  goesBackLabel,
  labelsPicture,
  loginFieldTargetSchema,
  namedAsCode,
  namedAsOther,
  namedAsPicture,
  namesCodeInput,
  namesOtherCode,
  namesOtherValue,
  pageAsksForPicture,
  sendsCode,
  sendsCodeLabel,
  type LoginFieldTarget,
} from "@pateat/contracts";
import * as v from "valibot";
import { acceptsSecret } from "../login/inputs";
import { codeBoxesTarget, locate, locatorIndex } from "../observation/extract-locators";
import { cardCodeHintInput, cardHintInputs } from "../observation/card-words";
import { fieldLabel, labelTexts } from "../observation/extract-labels";
import { nearCodeDescription } from "../observation/extract-near-text";
import { pageShowsAmount } from "./amount";
import { characterMember } from "./chosen-characters";
import { controlTexts } from "./code-destination";
import { codeFieldSource, codeMovesMoney, namesCodeNear } from "./code-source";
import { noDescribedLimit, splitCodeOf } from "./code-submission";
import { closestAcross, composedParent, formOf, queryAll, readingPage } from "./shadow";
import { shownCodeInputs } from "./sign-in-state";
import { codeMarked, writable } from "./target-state";
import { autocompleteTokens, findTargets, visible } from "./targets";
import { isButton, isScriptButton, renderedText } from "./text";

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
  /** Its code comes from an authenticator app, which no page after the login is given. */
  app?: true;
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

/** The texts that say what an input takes: its labels, by themselves or by layout, and its hint. */
const saidOf = (input: HTMLInputElement): string[] => [...labelTexts(input), input.placeholder];
const namesOf = ({ name, id }: HTMLInputElement): string[] => [name, id];

/**
 * Whether the page names a text input as a one-time code's in another way than
 * {@link codeMarked} reads: by the text beside it, as a table's header 「認証コード」, or by
 * its `name` or `id`, as `<input type="text" name="authCode">` without a label. Never where any
 * text that labels it names something else; its name alone counts only where each such text
 * names a code or no value at all ({@link allowsCode}).
 */
function namedForCode(input: HTMLInputElement): boolean {
  if (!["text", "tel", "number"].includes(input.type)) return false;
  if (autocompleteTokens(input).some((token) => token !== "off")) return false;
  if (saidOf(input).some(namesOtherValue)) return false;
  return (
    namesCodeInput([fieldLabel(input) ?? "", input.placeholder]) ||
    (namedAsCode(namesOf(input)) && saidOf(input).every(allowsCode))
  );
}

/** How much of a page is read for a picture whose characters it asks for. */
const pictureTextLimit = 20_000;

/**
 * Whether an input takes the characters of a picture, as a CAPTCHA's
 * 「画像に表示されている認証コード」 does, though its label or name is a code's: a text that
 * labels it, its description or its name says so, or a sentence of the page does
 * (`pageAsksForPicture`) and the page never says that a code was sent. Never one the page marks `one-time-code`.
 */
function pictureInputs(document: Document): (input: HTMLInputElement) => boolean {
  let page: boolean | undefined;
  const asks = () =>
    (page ??=
      pageAsksForPicture(document.title) ||
      pageAsksForPicture(renderedText(document.body, pictureTextLimit, { separator: "\n" }) ?? ""));
  return (input) =>
    !autocompleteTokens(input).includes("one-time-code") &&
    (namedAsPicture(namesOf(input)) ||
      [...saidOf(input), nearCodeDescription(input) ?? ""].some(labelsPicture) ||
      (asks() && codeFieldSource(input) !== "sent"));
}

/**
 * Whether a one-time code may go into `input` on a page after the login: what a login's own code
 * may (`acceptsSecret`), and a text input the page names a code's whatever `maxlength` from
 * {@link minLength} up it declares, as 12 or 20. What it is called says more than its length, and
 * a code longer than its limit is refused as in any fill.
 */
export function takesConfirmCode(input: HTMLInputElement): boolean {
  if (acceptsSecret(input, "otp")) return true;
  return (
    ["text", "tel"].includes(input.type) &&
    input.maxLength >= minLength &&
    (codeMarked(input) || namedForCode(input))
  );
}

/**
 * The shown inputs a one-time code may go in, each split code as one entry of its inputs. One
 * the page only names ({@link namedForCode}) counts where it marks none, and a short number
 * that nothing names ({@link shownCodeInputs}) where it names none either. Beside a marked or
 * named one such a number still counts, as either may be the code's, unless it is clearly
 * another's: it names something else, or it stands in another form whose words name no code.
 * Alone, one whose name says something else, as `quantity`, counts only beside a code's words.
 * No input for a picture's characters counts ({@link pictureInputs}).
 */
function shownFields(document: Document): HTMLInputElement[][] {
  const ofCard = cardInputs(document);
  const ofPicture = pictureInputs(document);
  const all = queryAll<HTMLInputElement>(document, "input").filter((input) => !ofCard(input));
  const takesCode = (input: HTMLInputElement) =>
    writable(input) && !characterMember(input) && takesConfirmCode(input) && !ofPicture(input);
  const other = (input: HTMLInputElement) =>
    saidOf(input).some(namesOtherCode) ||
    (namedAsCode(namesOf(input)) && saidOf(input).some(namesOtherValue));
  const nearCode = (input: HTMLInputElement) =>
    codeFieldSource(input) === "sent" || namesCodeNear(input);
  const marked = all.filter((input) => codeMarked(input) && takesCode(input));
  const named = marked.length
    ? marked
    : all.filter((input) => namedForCode(input) && takesCode(input));
  const forms = new Set(named.map(formOf));
  const numbers = shownCodeInputs(document).filter(
    (input) =>
      !ofCard(input) &&
      !named.includes(input) &&
      !other(input) &&
      (named.length
        ? !namedAsOther(namesOf(input)) && (forms.has(formOf(input)) || nearCode(input))
        : !namedAsOther(namesOf(input)) || nearCode(input)) &&
      !ofPicture(input),
  );
  const inputs = all.filter((input) => named.includes(input) || numbers.includes(input));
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
        (rest.length > 0 || codeMarked(first) || namedForCode(first)) &&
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
 * than {@link minLength} characters, one nothing names, or one whose words neither say a code
 * was sent, nor name an authenticator app (`app`) or a one-time code.
 */
export function emptyCodeField(document: Document): ConfirmCodeField | undefined {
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
    if (source === undefined && !namesCodeNear(input)) return undefined;
    const target = targetOf(input);
    if (!target) return undefined;
    return {
      input,
      target,
      ...(length === undefined ? {} : { length }),
      sent: source === "sent",
      money: movesMoney(input),
      ...(source === "authenticator" ? { app: true as const } : {}),
    };
  });
}

/** {@link emptyCodeField}, but for a code that an authenticator app makes. */
export function confirmCodeField(document: Document): ConfirmCodeField | undefined {
  const field = emptyCodeField(document);
  return field?.app ? undefined : field;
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

/** Whether a control's own text or name says that it goes back, closes or signs out. */
export const pressGoesBack = (control: HTMLElement): boolean =>
  controlTexts(control).some(goesBackLabel);
