import {
  agreesToSend,
  asksForCodeDestination,
  asksToSendCode,
  codeGoesBy,
  declinesToSend,
  destinationsIn,
  goesOnToCode,
  foldMasks,
  goesOnToDestination,
  letsSendCodeTo,
  namesWayBeside,
  offersToSendCode,
  registersDevice,
  sendsCode,
  sendsCodeTo,
  type LoginTarget,
  type PageTexts,
} from "@pateat/contracts";
import { landmarks } from "../observation/extract-controls";
import { visibleText } from "../observation/extract-text";
import { showsAnyAmount } from "./amount";
import {
  chosenDestination,
  chrome,
  comparedWith,
  destinationRadio,
  type DestinationShown,
} from "./destination-radio";
import { closestAcross, flatContains, flatParent, queryAll } from "./shadow";
import { findTargets, visible } from "./targets";
import {
  controlContent,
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
// 2026-12-24): its button is pressed only while the page offers one address or number, or one
// address beside one phone (amendment of 2026-12-30), which is chosen first, and asks for
// nothing else; the question it then asks, whether to send the code there, is answered only
// when its words say exactly that. Only fixed codes leave this file, never an address, a number
// or any other text of the page.

/**
 * Why a page is not one whose code Pateat sends: `code-task`, its headings do not ask where
 * to send a code, or its button does not only go on; `code-beside`, it also shows an input to
 * fill, a ticked box, an amount or an open dialog, or beside a choice any box or list;
 * `code-destinations`, it does not show exactly one address or number to choose, or one address
 * beside one phone, nor says where the one button that sends the code sends it.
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
 * How a control sends the code to the address or number its own text shows (`sendsCodeTo`), when
 * its hidden text says the same.
 */
function sendsBy(element: HTMLElement): "email" | "sms" | undefined {
  const [by, ...others] = [controlContent(element) ?? "", ...controlTexts(element)].map(
    sendsCodeTo,
  );
  return others.every((other) => other === by) ? by : undefined;
}

/** Whether a control or link beside `only` may be another choice, but one that texts the code. */
const choosesBeside = (document: Document, only: HTMLElement) =>
  queryAll(document, "button, input, a, [role='button' i], [onclick]").some(
    (element) =>
      element !== only &&
      element instanceof HTMLElement &&
      visible(element) &&
      (element.localName === "a" || isButton(element) || isScriptButton(element)) &&
      outsideChrome(element) &&
      !flatContains(element, only) &&
      !flatContains(only, element) &&
      sendsBy(element) !== "sms" &&
      [...controlTexts(element), renderedText(element, 200) ?? ""].some(namesWayBeside),
  );

/**
 * Whether the page itself says where its one button that sends a code sends it, as V Point's
 * 「以下のメールアドレスに認証コードが送信されます」 with 「認証コードを送信する」 (ADR 0092
 * amendment of 2026-12-25), or that button does alone, as "Email code to p***@example.com"
 * (amendment of 2027-01-02): no second such button, no list or box to tick, no second address or
 * number, and none that is itself another control or link, as one to choose is. Beside a button
 * that sends the code to an address, one may text it to a phone: the mail is chosen, as with a
 * radio button ({@link destinationRadio}). Any other way beside it is the person's to choose.
 */
function sendsThere(document: Document, only: HTMLElement): boolean {
  const by = sendsBy(only);
  if (!by && !says(only, sendsCode)) return false;
  const shows = controlsThat(
    document,
    (text) => sendsCode(text) || sendsCodeTo(text) !== undefined || destinationsIn(text).size > 0,
  ).filter((element) => element !== only);
  if (shows.length > (by === "email" ? 1 : 0) || shows.some((other) => sendsBy(other) !== "sms"))
    return false;
  const page = pageTexts(document);
  return (
    page !== undefined &&
    (by
      ? letsSendCodeTo(page) &&
        !registersDevice({ ...page, near: page.lines }) &&
        !choosesBeside(document, only)
      : offersToSendCode(page)) &&
    destinationsIn(page.lines.join("\n")).size <= 1 &&
    !queryAll(document, listed).some(
      (element) => element instanceof HTMLElement && visible(element),
    ) &&
    !queryAll<HTMLInputElement>(document, "input[type='checkbox' i]").some(offered)
  );
}

/**
 * Such a page's button, the radio button to choose before it, and the page's others. It is
 * `strict` where there is something to choose between or the button only says that it issues
 * something (ADR 0092 amendment of 2026-12-30): what the page says of the device, and whose
 * address it shows, then decide too.
 */
export type CodeDestination = {
  control: HTMLElement;
  radio: HTMLInputElement | undefined;
  others: readonly HTMLInputElement[];
  strict: boolean;
};

/**
 * The page's control that `target` names and the radio button of the address or number to
 * choose ({@link destinationRadio}), with the page's `others`, when the page asks
 * only where to send a sign-in's one-time code, else why not. The control may still be
 * disabled, as one is until an address is chosen. Without a radio button the page has nothing
 * to choose, and counts when it says where the code goes ({@link sendsThere}).
 */
export function codeDestination(
  document: Document,
  target: LoginTarget,
): CodeDestination | { miss: DestinationMiss } | undefined {
  const [only, other] = findTargets(document, target, { links: true });
  if (other !== undefined || !control(only)) return undefined;
  const choosing = asksForCodeDestination(shownHeadings(document), document.title);
  const radios = queryAll<HTMLInputElement>(document, "input[type='radio' i]").filter(offered);
  const goesOn = says(only, goesOnToCode);
  const sends = sendsThere(document, only);
  const strict = !goesOn || radios.length > 1;
  const asks = choosing && (strict ? onlySends(document, only) : goesOn);
  if (!asks && !sends) return { miss: "code-task" };
  if (!asksNothing(document, only) || (!asks && showsAnyAmount(document.body)))
    return { miss: "code-beside" };
  // A box may register the browser with the same press.
  if (offersMore(document, only, strict)) return { miss: "code-beside" };
  const radio = destinationRadio(radios);
  if (
    (radios.length > 0 && radio === undefined) ||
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
  return { control: only, radio, others: radios.filter((entry) => entry !== radio), strict };
}

/**
 * Whether the button goes on from a page that asks where to send a code, and the page, read
 * whole, does not speak of registering the device.
 */
function onlySends(document: Document, only: HTMLElement): boolean {
  const page = pageTexts(document);
  // The lines alone, each a sentence or a part of one.
  const texts = page && { ...page, near: page.lines };
  return (
    texts !== undefined &&
    says(only, (text) => goesOnToDestination(text, () => texts)) &&
    !registersDevice(texts)
  );
}

/**
 * Where such a page has the code sent, as it shows: by the option chosen
 * ({@link chosenDestination}), or without one by its button, whose address is compared with the
 * item's `username`, or its sentence. Only fixed words leave the document.
 */
export function shownDestination(
  document: Document,
  { control: only, radio, others, strict }: CodeDestination,
  username: string | undefined,
): DestinationShown {
  if (radio) return chosenDestination(radio, others, { strict, username });
  const by = sendsBy(only);
  if (by === "email") {
    const shown = [...destinationsIn(foldMasks(controlTexts(only).join("\n")))];
    return { channel: by, recipient: comparedWith(shown, username) };
  }
  const page = pageTexts(document);
  const channel = by ?? (page && codeGoesBy([...page.headings!, ...page.near]));
  return { ...(channel ? { channel } : {}), recipient: "unknown" };
}

/** Whether a control is outside the page's header, navigation and footer. */
export const outsideChrome = (element: Element): boolean => closestAcross(element, chrome) === null;

/**
 * Whether `element` is in a part of the page that stays in place while the page scrolls and
 * does not hold `only`: a cookie notice, a chat's button or one back to the top.
 */
export function inWidget(element: Element, only: HTMLElement): boolean {
  for (
    let part: Element | null = element;
    part && !flatContains(part, only);
    part = flatParent(part)
  )
    if (/^(?:fixed|sticky)$/u.test(getComputedStyle(part).position)) return true;
  return false;
}
/** Whether the press of `only` may submit `box`, wherever it is drawn. */
const submittedWith = (box: Element, only: HTMLElement) => {
  const form = closestAcross(only, "form");
  return (
    form !== null &&
    (flatContains(form, box) || (box instanceof HTMLInputElement && box.form === form))
  );
};

/**
 * Whether the page shows a ticked box, or with `any` a box or a list, beside the choice that
 * `only` belongs to: outside its header, navigation and footer, and its widgets
 * ({@link inWidget}) unless they are in the same form.
 */
export const offersMore = (document: Document, only: HTMLElement, any: boolean): boolean =>
  [
    ...queryAll<HTMLInputElement>(document, "input[type='checkbox' i]").filter(
      (box) => offered(box) && (any || box.checked),
    ),
    ...queryAll(document, listed).filter(
      (element) =>
        !(element instanceof HTMLInputElement) &&
        element instanceof HTMLElement &&
        visible(element) &&
        (any ||
          element.matches(
            "[role='checkbox' i][aria-checked='true' i], [role='switch' i][aria-checked='true' i]",
          )),
    ),
  ].some(
    (element) =>
      outsideChrome(element) && (!inWidget(element, only) || submittedWith(element, only)),
  );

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
