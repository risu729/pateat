import {
  asksForCodeDestination,
  destinationsIn,
  mayAskElsewhere,
  offersToSendCode,
  saysSent,
  sendsCodeAgain,
  sendsCodeHere,
  statesOtherPurpose,
  type LoginTarget,
} from "@pateat/contracts";
import { acceptsSecret } from "../login/inputs";
import { transparentSubmits } from "../observation/transparent-submit";
import { showsAnyAmount } from "./amount";
import {
  asksForValue,
  controlsThat,
  controlTexts,
  listed,
  offered,
  onlyModal,
  pageTexts,
  takesClick,
  type DestinationMiss,
} from "./code-destination";
import { codeFieldSource } from "./code-source";
import { flatContains, formOf, queryAll } from "./shadow";
import { findTargets, visible } from "./targets";
import { controlContent, isButton, isScriptButton, renderedText } from "./text";

// A page of a sign-in that takes a one-time code but sends it only once its own button is
// pressed (ADR 0092 amendment of 2026-12-25), as SmartEX's 「SMS送信」 above its input. The
// button is pressed only while the code's input is the page's one field, still empty, the page
// says that it sends the code and not that it did, and nothing else the person may press there
// may send one too or change where it goes. Only fixed codes leave this file.

/** The page's one input to fill, when it may take a one-time code. */
function onlyCodeInput(document: Document): HTMLInputElement | undefined {
  const [field, other] = queryAll(document, "input, select, textarea").filter(asksForValue);
  return other === undefined && field instanceof HTMLInputElement && acceptsSecret(field, "otp")
    ? field
    : undefined;
}

/** What the page calls itself and its site: its title and its `og:site_name`. */
const siteNames = (document: Document) => [
  document.title,
  document.querySelector<HTMLMetaElement>("meta[property='og:site_name']")?.content ?? "",
];

/** What a person may press on a page, and so may do something with the code. */
const pressables =
  "a, button, summary, input:is([type='submit' i], [type='button' i], [type='image' i], [type='reset' i]), [role='button' i], [role='link' i], [role='menuitem' i], [role='tab' i]";
/** An element a script may listen on; one around others is read by those. */
const scripted = "[onclick], [tabindex]";
/** A link to another page, which does nothing on this one. */
const leadsAway = (element: Element) =>
  element instanceof HTMLAnchorElement &&
  element.hasAttribute("href") &&
  /^https?:$/u.test(element.protocol) &&
  !isScriptButton(element) &&
  element.href.split("#")[0] !== element.ownerDocument.URL.split("#")[0];

/**
 * What the page shows to press besides `only`, wherever it is, a header and a footer too: the
 * texts of each, all it holds and its names, one undefined where it holds too much to read.
 */
function others(document: Document, only: HTMLElement, field: HTMLElement) {
  const form = formOf(field as HTMLInputElement);
  const elements = queryAll(document, `${pressables}, ${scripted}`).filter(
    (element): element is HTMLElement =>
      element instanceof HTMLElement &&
      element !== only &&
      element !== field &&
      visible(element) &&
      !flatContains(only, element) &&
      (element.matches(pressables) ||
        !queryAll(document, `${pressables}, input, select, textarea`).some(
          (inner) => inner !== element && flatContains(element, inner),
        )),
  );
  return [
    ...elements.map((element) => ({
      link: leadsAway(element),
      texts: [
        controlContent(element),
        ...controlTexts(element),
        element.getAttribute("aria-label") ?? "",
        element.title,
      ],
    })),
    // A button without a text of its own goes by its drawing's.
    ...(form ? transparentSubmits(form) : [])
      .filter(({ element }) => element !== only)
      .map(({ label }) => ({ link: false, texts: [label] })),
  ];
}

/**
 * The control `target` names, when a press of it has the page send a sign-in's one-time code
 * for the input beside it, which `code` names when given. Undefined for one that takes no click
 * now, as one disabled for a while after a code was sent. Else why not: `code-beside`, the page
 * asks for something else too, shows an amount or has a dialog in front; `code-typed`, the
 * input holds a value; `code-sent`, the page says it sent a code or offers to send it again;
 * `code-destinations`, it has more than one address or number, or another button or link that
 * may send a code or change where it goes; `code-task`, its words or its button say something
 * else.
 */
export function ownCodeDestination(
  document: Document,
  target: LoginTarget,
  code?: LoginTarget,
): { control: HTMLElement } | { miss: DestinationMiss | "code-sent" | "code-typed" } | undefined {
  const [only, other] = findTargets(document, target);
  if (
    other !== undefined ||
    !(only instanceof HTMLElement) ||
    !takesClick(only) ||
    !(isButton(only) || isScriptButton(only))
  )
    return undefined;
  const field = onlyCodeInput(document);
  if (!field) return { miss: "code-beside" };
  if (code) {
    const named = findTargets(document, code);
    if (named.length !== 1 || named[0] !== field) return { miss: "code-beside" };
  }
  if (field.value !== "") return { miss: "code-typed" };
  const page = pageTexts(document);
  if (!page) return { miss: "code-task" };
  const own = controlTexts(only);
  const besides = others(document, only, field);
  if (
    statesSent(document) !== false ||
    [own, ...besides.map(({ texts }) => texts)].some((texts) =>
      texts.some((text) => text !== undefined && sendsCodeAgain(text)),
    )
  )
    return { miss: "code-sent" };
  if (
    own.length === 0 ||
    !own.every(sendsCodeHere) ||
    !offersToSendCode(page) ||
    asksForCodeDestination(page.headings ?? [], page.title) ||
    statesOtherPurpose([page.title ?? "", ...page.lines], siteNames(document)) ||
    codeFieldSource(field) === "authenticator"
  )
    return { miss: "code-task" };
  if (
    showsAnyAmount(document.body) ||
    !onlyModal(document, only) ||
    queryAll<HTMLInputElement>(document, "input[type='checkbox' i], input[type='radio' i]").some(
      offered,
    ) ||
    queryAll(document, `${listed}, [contenteditable]:not([contenteditable='false' i])`).some(
      (element) => element instanceof HTMLElement && visible(element),
    )
  )
    return { miss: "code-beside" };
  if (
    besides.some(({ link, texts }) =>
      texts.some((text) => text === undefined || mayAskElsewhere(text, { link })),
    ) ||
    destinationsIn(page.lines.join("\n")).size > 1 ||
    controlsThat(document, (text) => destinationsIn(text).size > 0).length > 0
  )
    return { miss: "code-destinations" };
  return { control: only };
}

/** How much of a page is read for whether it sent a code; a longer one says nothing. */
const readText = 20_000;
/**
 * Whether anything the page shows says that a code was sent, wherever it says so, as a notice
 * in a header does: also over a line break inside a sentence. Undefined for a page too long to
 * read.
 */
function statesSent(document: Document): boolean | undefined {
  const text = renderedText(document.body, readText, { separator: "\n" }) ?? "";
  if (text.length > readText) return undefined;
  const lines = text.split("\n").flatMap((line) => line.trim() || []);
  return lines.some(
    (line, at) => saysSent(line) || saysSent(`${line} ${lines[at + 1] ?? ""}`.trim()),
  );
}

/**
 * Whether a page whose own button sends its code says that a code was sent already, as when
 * the site sent one by itself or the person pressed the button: only then may a login that did
 * not press it wait for one there. 「送信します」 says nothing.
 */
export const saysCodeSentAlready = (document: Document): boolean => statesSent(document) === true;

/** The shown text of a control that is busy with its press: what it says next may still come. */
const busy =
  /(?:中|待ち(?:ください|下さい)?)$|\b(?:sending|loading|processing|please wait|wait)\b/iu;
/**
 * Whether the pressed `control`, which went by `before`, says that its press is done: it takes
 * no click any more, or goes by another text than one that says it is busy, as "Resend code".
 */
export function pressDone(control: HTMLElement, before: readonly string[]): boolean {
  if (!takesClick(control)) return true;
  const now = controlTexts(control);
  const text = now
    .join(" ")
    .replaceAll(/[^\p{L}\p{N}]+/gu, " ")
    .trim();
  return now.join("\n") !== before.join("\n") && text !== "" && !busy.test(text);
}

/** How much of a page is compared around a press; past it, changes are not seen. */
const comparedText = 20_000;

/** What a page shows besides `pressed`, which may only say that it is busy, to tell a change. */
export const shownBeside = (document: Document, pressed: HTMLElement): string =>
  renderedText(document.body, comparedText, { leave: new Set([pressed]), separator: "\n" }) ?? "";
