import {
  allowsCode,
  asksForPicture,
  labelsPicture,
  namedAsPicture,
  namesOtherValue,
  onDevice,
  pageAsksForPicture,
} from "@pateat/contracts";
import { cardInputs } from "../observation/card-words";
import { labelTexts } from "../observation/extract-labels";
import { nearCodeDescription } from "../observation/extract-near-text";
import { codeFieldSource } from "./code-source";
import { elementProperty, nodeProperty } from "./form-native";
import { searchField } from "./identifier-field";
import { isElement, isText } from "./node-kind";
import {
  closestAcross,
  composedParent,
  containsAcross,
  formOf,
  queryAll,
  readingPage,
} from "./shadow";
import { writable } from "./target-state";
import { autocompleteTokens, visible } from "./targets";
import { renderedText } from "./text";

// A sign-in form's own CAPTCHA (ADR 0029 amendment of 2026-12-30): a picture and an input for
// the characters it shows. Only whether one shows and is still empty leaves this file; the
// picture is never read. Nothing here is a site's: an input counts by its words and a picture
// beside it, and a language is added to the words, never a site.

/** The least size of such a picture; an icon, a flag or an avatar in a row is smaller. */
const minPicture = { width: 50, height: 15 };
/** How much of each part beside an input is read. */
const besideLimit = 500;
/** How far up from an input outside every form its picture and words are looked for. */
const formlessDepth = 6;
/** The part of a form that holds one field, whose picture may stand anywhere in it. */
const rows = "label, li, tr, fieldset, [role='row' i], [role='group' i]";

/** Words for such a picture that say too little without one beside them. */
const pictureOnly = new RegExp(
  String.raw`画像[にで]表示|\bverification\s+(?:image|picture)\b|\b(?:security|verification)\s+code\s+(?:(?:as|is|that\s+is)\s+)?(?:shown|displayed)\b${onDevice}`,
  "iu",
);
/** Words of another picture beside a code's input: a card's, or one an app scans. */
const otherPicture =
  /カード|裏面|(?:二|2)次元|バーコード|\b(?:cards?|cv[cvn]2?|qr|bar\s?codes?|on\s+the\s+(?:back|reverse))\b|QR\s?コード|認証アプリ|\bauthenticator\b/iu;
/** What a picture shows and a token or a phone does not: more than digits, or itself. */
const drawnWords =
  /画像|文字|ひらがな|英字|キャプチャ|[ck]aptcha|\b(?:images?|pictures?|characters?|letters?)\b/iu;

/** A picture's `alt` that names nothing but such a picture. */
const namedCheck = /\b[ck]aptcha\b|画像認証/iu;

/** Whether one sentence of `text` asks for a picture's characters. */
const asks = (text: string): boolean =>
  pageAsksForPicture(text, (sentence) => asksForPicture(sentence) || pictureOnly.test(sentence));
/** The same of text beside an input whose own label may be any code's. */
const asksForDrawn = (text: string): boolean =>
  pageAsksForPicture(
    text,
    (sentence) =>
      drawnWords.test(sentence) && (asksForPicture(sentence) || pictureOnly.test(sentence)),
  );

/** A shown field to type or choose in, which ends what stands beside another. */
const entry = (element: Element): boolean =>
  element instanceof HTMLInputElement
    ? !["hidden", "checkbox", "radio", "submit", "button", "image", "reset"].includes(
        element.type,
      ) && visible(element)
    : (element instanceof HTMLTextAreaElement || element instanceof HTMLSelectElement) &&
      visible(element);
const holdsEntry = (node: Node): boolean =>
  isElement(node) &&
  (entry(node) || queryAll(node, "input, textarea, select").some((field) => entry(field)));

/**
 * What stands beside `input` in its form, in page order: everything back to the field before
 * it, and what follows it up to the end of its own part of the form, where no other field
 * follows on the same level.
 */
function besideInput(input: HTMLInputElement): Node[] {
  const form = formOf(input);
  const top = form && containsAcross(form, input) ? form : input.ownerDocument.body;
  const before: Node[] = [];
  const after: Node[] = [];
  let open = { before: true, after: true };
  /** Takes `node` and what stands before it, up to a field, inside its parent too. */
  const back = (from: Node | null) => {
    for (let node = from; node; node = nodeProperty(node, "previousSibling")) {
      if (!holdsEntry(node)) {
        before.unshift(node);
        continue;
      }
      open = { ...open, before: false };
      // What follows the field before in its own row is that field's.
      if (isElement(node) && !entry(node) && !Element.prototype.matches.call(node, rows))
        back(nodeProperty(node, "lastChild"));
      return;
    }
  };
  let at: Element = input;
  const deepest = form ? Number.POSITIVE_INFINITY : formlessDepth;
  for (let depth = 0; at !== top && depth < deepest; depth += 1) {
    if (open.before) back(nodeProperty(at, "previousSibling"));
    if (open.after) {
      const level: Node[] = [];
      let node = nodeProperty(at, "nextSibling");
      for (; node && !holdsEntry(node); node = nodeProperty(node, "nextSibling")) level.push(node);
      if (node) open = { ...open, after: false };
      else after.push(...level);
    }
    const parent = composedParent(at);
    if (!parent || (!open.before && !open.after)) break;
    at = parent;
  }
  return [...before, ...after];
}

/**
 * Whether `element` is a drawn picture of a CAPTCHA's size, or shows one as its background. One
 * still loading, in no size its page gives it, may become one; one that did not load has no size
 * either, and counts where the input itself asks for it (`says`).
 */
function picture(element: Element, says: boolean): boolean {
  const drawn = ["img", "canvas", "svg"].includes(elementProperty(element, "localName"));
  const box = Element.prototype.getBoundingClientRect.call(element);
  const unsized =
    element instanceof HTMLImageElement &&
    (element.complete ? says && element.naturalWidth === 0 : box.width === 0 || box.height === 0);
  if (
    (!unsized && (box.width < minPicture.width || box.height < minPicture.height)) ||
    !Element.prototype.checkVisibility.call(element, {
      visibilityProperty: true,
      opacityProperty: true,
    }) ||
    closestAcross(element, "button, [role='button' i]")
  )
    return false;
  if (drawn) return true;
  const image = elementProperty(element, "ownerDocument").defaultView?.getComputedStyle(
    element,
  ).backgroundImage;
  // One behind text or fields only decorates them.
  return (
    image?.includes("url(") === true &&
    !(nodeProperty(element, "textContent") ?? "").trim() &&
    !holdsEntry(element)
  );
}

/** The text of `nodes`, their blocks on lines of their own. */
function textOf(nodes: readonly Node[]): string {
  return nodes
    .map((node) => {
      if (isText(node)) return node.data.replaceAll(/\s+/gu, " ").slice(0, besideLimit);
      if (!isElement(node)) return "";
      const text = renderedText(node, besideLimit, { separator: "\n" }) ?? "";
      const { display } = getComputedStyle(node);
      return display.startsWith("inline") ? text : `\n${text}\n`;
    })
    .join("");
}

/**
 * Whether a shown text input takes the characters of a picture beside it: its own label, hint
 * or name says so. Without a label or hint the text or the picture's `alt` beside it may; with
 * one that may be any code's, only in words no token, phone or illustration fits. Never a
 * search box, a card's security code, or an input for a code that the page says was sent or an
 * app makes.
 */
function asksForCharacters(input: HTMLInputElement): boolean {
  if (
    !["text", "tel", "number"].includes(input.type) ||
    !writable(input) ||
    !visible(input) ||
    searchField(input) ||
    autocompleteTokens(input).some(
      (token) => ["one-time-code", "username", "email"].includes(token) || token.startsWith("cc-"),
    )
  )
    return false;
  const own = [...labelTexts(input), input.placeholder, nearCodeDescription(input) ?? ""];
  const says = own.some(asks);
  if (!says && own.some(namesOtherValue)) return false;
  const labels = own.filter((text) => text.trim() !== "");
  const beside = besideInput(input);
  const row = closestAcross(input, rows);
  const pictures = [...beside.filter(isElement), ...(row ? [row] : [])]
    .flatMap((element) => [element, ...queryAll(element, "*")])
    .filter((element) => picture(element, says));
  if (pictures.length === 0) return false;
  const text = textOf(beside);
  const alts = pictures.map((element) => Element.prototype.getAttribute.call(element, "alt") ?? "");
  const around = labels.length
    ? labels.every((label) => allowsCode(label) || labelsPicture(label)) &&
      (asksForDrawn(text) || alts.some((alt) => namedCheck.test(alt.normalize("NFKC"))))
    : [text, ...alts].some(asks);
  return (
    (says || around || namedAsPicture([input.name, input.id])) &&
    // Its own words decide alone where they ask for the characters: the text beside it runs on to
    // what follows the button, as a help link on a lost card.
    !(says ? own : [...own, text, ...alts]).some((said) =>
      otherPicture.test(said.normalize("NFKC")),
    ) &&
    codeFieldSource(input) === undefined &&
    !cardInputs(input.ownerDocument)(input)
  );
}

/**
 * Whether one of `inputs`, those of one form, asks for the characters of a picture: `empty`
 * while one still does, `typed` once each holds some.
 */
export function pictureCheck(inputs: readonly HTMLInputElement[]): "empty" | "typed" | undefined {
  return readingPage(() => {
    const asking = inputs.filter(asksForCharacters);
    if (asking.length === 0) return undefined;
    return asking.some((input) => input.value.trim() === "") ? "empty" : "typed";
  });
}

/**
 * The inputs of the form a login is at: of those that hold an input of its `own`, as one it
 * filled or submitted, or, in a document where it did neither, of those with a password input.
 */
export function loginFormInputs(
  document: Document,
  own: (input: HTMLInputElement) => boolean,
): HTMLInputElement[] {
  const all = queryAll<HTMLInputElement>(document, "input");
  const mine = all.filter(own);
  const at = mine.length
    ? mine
    : all.filter((input) => input.type === "password" && writable(input) && visible(input));
  const forms = new Set(at.map(formOf));
  return all.filter((input) => forms.has(formOf(input)));
}
