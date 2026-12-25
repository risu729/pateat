import {
  agreesToSend,
  asksForCodeDestination,
  asksToSendCode,
  declinesToSend,
  destinationsIn,
  goesOnToCode,
  offersToSendCode,
  sendsCode,
  type LoginTarget,
  type PageTexts,
} from "@pateat/contracts";
import { landmarks } from "../observation/extract-controls";
import { visibleText } from "../observation/extract-text";
import { showsAnyAmount } from "./amount";
import { closestAcross, flatContains, queryAll } from "./shadow";
import { findTargets, visible } from "./targets";
import {
  controlName,
  controlText,
  isButton,
  isScriptButton,
  linkText,
  modalOf,
  opensHere,
  openModals,
  renderedText,
} from "./text";

// The page of a sign-in that asks where to send a one-time code (ADR 0092 amendment of
// 2026-12-24): its button is pressed only while the page offers one address or number, which
// is chosen first, and asks for nothing else; the question it then asks, whether to send the
// code there, is answered only when its words say exactly that. Only fixed codes leave this
// file, never an address, a number or any other text of the page.

/**
 * Why a page is not one whose code Pateat sends: `code-task`, its headings do not ask where
 * to send a code, or its button does not only go on; `code-beside`, it also shows an input to
 * fill, an amount or an open dialog; `code-destinations`, it does not show exactly one
 * address or number to choose, nor says where the one button that sends the code sends it.
 */
export type DestinationMiss = "code-task" | "code-beside" | "code-destinations";

/** A link that opens a page of this document's own origin, or a fragment, in its own tab. */
function ownLink(element: Element): element is HTMLAnchorElement {
  return (
    element instanceof HTMLAnchorElement &&
    element.hasAttribute("href") &&
    !element.hasAttribute("download") &&
    opensHere(element) &&
    /^https?:$/u.test(element.protocol) &&
    element.origin === element.ownerDocument.defaultView?.origin
  );
}

/** A shown button, script button or {@link ownLink}, enabled or not. */
export const control = (element: Element | undefined): element is HTMLElement =>
  element instanceof HTMLElement &&
  visible(element) &&
  (isButton(element) || isScriptButton(element) || ownLink(element));

/** Whether a {@link control} takes a click now. */
export const takesClick = (element: HTMLElement): boolean =>
  control(element) &&
  !element.matches(":disabled") &&
  element.getAttribute("aria-disabled") !== "true" &&
  closestAcross(element, "[inert]") === null;

/** The texts a control goes by: what it shows, and its accessible name when it has one. */
export const controlTexts = (element: HTMLElement): string[] =>
  [controlText(element) ?? linkText(element), controlName(element)].filter(
    (text) => text !== undefined,
  );
/** Whether a control goes by some text, and `test` holds for each of them. */
const says = (element: HTMLElement, test: (text: string) => boolean) => {
  const own = controlTexts(element);
  return own.length > 0 && own.every(test);
};

/** Input types that take a value the person types or picks, other than a radio's choice. */
const chosen = new Set(["checkbox", "radio", "hidden", "submit", "button", "image", "reset"]);
export const asksForValue = (element: Element) =>
  element instanceof HTMLElement &&
  visible(element) &&
  !(element instanceof HTMLInputElement && chosen.has(element.type));

/** A radio button or box that shows, or one drawn by its label. */
export const offered = (radio: HTMLInputElement) =>
  visible(radio) || [...(radio.labels ?? [])].some((label) => visible(label));

/** How much text around a button is read; a longer one is left to the person. */
const pageLimit = 8000;
const shownHeadings = (document: Document) =>
  queryAll(document, "h1, h2, h3").flatMap((heading) => visibleText(heading) ?? []);

/**
 * What the page says besides its controls, links, header, navigation and footer: its title,
 * its headings and its lines, each also with the line after it, as a line break may fall inside
 * a sentence. Undefined for a longer page. None of it leaves the document.
 */
export function pageTexts(
  document: Document,
): (PageTexts & { lines: readonly string[] }) | undefined {
  const text =
    renderedText(document.body, pageLimit, {
      leave: new Set(controlsThat(document, () => true)),
      skip: `${landmarks}, a, aside, footer, [role='complementary' i], [role='contentinfo' i]`,
      separator: "\n",
    }) ?? "";
  if (text.length > pageLimit) return undefined;
  const lines = text.split("\n").flatMap((line) => line.trim() || []);
  return {
    title: document.title,
    headings: shownHeadings(document),
    lines,
    near: lines.flatMap((line, at) => [
      line,
      ...(lines[at + 1] === undefined ? [] : [`${line} ${lines[at + 1]}`]),
    ]),
  };
}

/** Whether no dialog is open but one that holds `only`. */
export const onlyModal = (document: Document, only: HTMLElement): boolean =>
  !openModals(document).some((modal) => !flatContains(modal, only));

/** Whether the page shows no input to fill, no amount and no open dialog but `only`'s own. */
export const asksNothing = (document: Document, only: HTMLElement): boolean =>
  !showsField(document) &&
  !showsAnyAmount(closestAcross(only, "form") ?? document.body) &&
  onlyModal(document, only);

/** What a page draws a choice of addresses with, when it uses no radio button. */
export const listed =
  "[role='option' i], [role='listbox' i], [role='combobox' i], [role='radio' i], [role='checkbox' i], [role='switch' i]";

/**
 * Whether the page itself says where its one button that sends a code sends it, as V Point's
 * 「以下のメールアドレスに認証コードが送信されます」 with 「認証コードを送信する」 (ADR 0092
 * amendment of 2026-12-25): no second such button, no list or box to tick, no second address or
 * number, and none that is itself a control or link, as one to choose is.
 */
function sendsThere(document: Document, only: HTMLElement): boolean {
  if (!says(only, sendsCode) || controlsThat(document, sendsCode).length !== 1) return false;
  const page = pageTexts(document);
  return (
    page !== undefined &&
    offersToSendCode(page) &&
    destinationsIn(page.lines.join("\n")).size <= 1 &&
    controlsThat(document, (text) => destinationsIn(text).size > 0).length === 0 &&
    !queryAll(document, listed).some(
      (element) => element instanceof HTMLElement && visible(element),
    ) &&
    !queryAll<HTMLInputElement>(document, "input[type='checkbox' i]").some(offered)
  );
}

/**
 * The page's control that `target` names and its one address or number, when the page asks
 * only where to send a sign-in's one-time code, else why not. The control may still be
 * disabled, as one is until an address is chosen. Without a radio button the page has nothing
 * to choose, and counts when it says where the code goes ({@link sendsThere}).
 */
export function codeDestination(
  document: Document,
  target: LoginTarget,
):
  | { control: HTMLElement; radio: HTMLInputElement | undefined }
  | { miss: DestinationMiss }
  | undefined {
  const [only, other] = findTargets(document, target, { links: true });
  if (other !== undefined || !control(only)) return undefined;
  const choosing = asksForCodeDestination(shownHeadings(document), document.title);
  const asks = choosing && says(only, goesOnToCode);
  const sends = sendsThere(document, only);
  if (!asks && !sends) return { miss: "code-task" };
  if (!asksNothing(document, only) || (!asks && showsAnyAmount(document.body)))
    return { miss: "code-beside" };
  const radios = queryAll<HTMLInputElement>(document, "input[type='radio' i]").filter(offered);
  const [radio] = radios;
  if (
    radios.length > 1 ||
    // Only a page that asks where the code goes says what its radio button chooses.
    (radio !== undefined && !asks) ||
    // Without one, a page that asks has the person choose in a way not read here.
    (radio === undefined ? !sends || choosing : radio.matches(":disabled")) ||
    // An address drawn as a script's own radio button is chosen by the person.
    queryAll(document, "[role='radio' i]").some(
      (element) =>
        !(element instanceof HTMLInputElement) &&
        element instanceof HTMLElement &&
        visible(element),
    )
  )
    return { miss: "code-destinations" };
  return { control: only, radio };
}

/** Chooses the page's one address or number with a click, so the page's own handlers run. */
export function chooseDestination(radio: HTMLInputElement): boolean {
  if (!radio.checked) radio.click();
  return radio.checked;
}

/** The shown controls whose text passes `test`. */
export const controlsThat = (document: Document, test: (text: string) => boolean) =>
  queryAll(document, "button, input, a, [role='button' i], [onclick]").filter(
    (element): element is HTMLElement => control(element) && says(element, test),
  );

/** The controls that agree to or decline a question, shown before the button is pressed. */
export const answersShown = (document: Document): ReadonlySet<Element> =>
  new Set([...controlsThat(document, agreesToSend), ...controlsThat(document, declinesToSend)]);

/** How much of a question's text is read; a longer one is left to the person. */
const questionLimit = 1000;

/**
 * The control that agrees to send the code, in the question the press of `pressed` opened:
 * the only such control that did not show before it (`before`), in a part of the page that
 * opened with a control that declines, holds no input to fill, shows no amount and asks only
 * whether to send the code (`asksToSendCode`). The part is the open modal dialog around it, or
 * else the largest part of the page around it that does not hold the pressed control. One the
 * page drew anew stands for it, and is never the answer: pressed, it would send another code.
 * Undefined for any other question, which is the person's to answer.
 */
export function sendConfirmation(
  document: Document,
  { control: clicked, target }: { control: Element; target: LoginTarget },
  before: ReadonlySet<Element>,
): HTMLElement | undefined {
  const again = clicked.isConnected ? [] : findTargets(document, target, { links: true });
  const pressed = [clicked, ...again];
  const fresh = (test: (text: string) => boolean) =>
    controlsThat(document, test).filter((element) => !before.has(element));
  const [agree, other] = fresh(agreesToSend);
  if (!agree || other || pressed.includes(agree) || !takesClick(agree)) return undefined;
  const question = modalOf(agree) ?? partWithout(agree, pressed);
  if (!question || pressed.some((element) => flatContains(question, element))) return undefined;
  const declines = fresh(declinesToSend).filter((element) => flatContains(question, element));
  if (!declines.length) return undefined;
  if (
    queryAll(document, "input, select, textarea").some(
      (element) =>
        flatContains(question, element) &&
        (asksForValue(element) ||
          element.matches("input[type='radio' i], input[type='checkbox' i]")),
    ) ||
    showsAnyAmount(question)
  )
    return undefined;
  const text = renderedText(question, questionLimit, {
    leave: new Set([agree, ...declines]),
    separator: "\n",
  });
  return text !== undefined && text.length <= questionLimit && asksToSendCode(text)
    ? agree
    : undefined;
}

/** The largest element around `element`, below the page's body, that holds none of `pressed`. */
function partWithout(element: Element, pressed: readonly Element[]): Element | undefined {
  let part: Element | undefined;
  for (
    let node: Element | null = element;
    node &&
    node !== node.ownerDocument.body &&
    !pressed.some((other) => flatContains(node!, other));
    node = around(node)
  )
    part = node;
  return part === element ? undefined : part;
}
/** The element around `element` as the page renders it, through slots and shadow hosts. */
function around(element: Element): Element | null {
  const root = element.getRootNode();
  return (
    element.assignedSlot ??
    element.parentElement ??
    (root instanceof ShadowRoot && element.parentNode === root ? root.host : null)
  );
}

/** Whether the page shows an input to fill, as the code's page does and the one before never. */
export const showsField = (document: Document): boolean =>
  queryAll(document, "input, select, textarea").some(asksForValue);
