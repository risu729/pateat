import { namesSecretAnswer } from "@pateat/contracts";
import { labelTexts } from "../observation/extract-labels";
import { amountIn } from "./amount";
import {
  besideNames,
  contentAround,
  headingsOf,
  inContent,
  picturedIn,
  regionNames,
  sentencesOf,
  showsError,
  wholeText,
  type PageContent,
} from "./birth-date-parts";
import { onlyLeaves } from "./birth-date-words";
import { asksBeside, labelsOf, oneButton, ownerOf, shownFields, type OneButton } from "./form-ask";
import type { IdentityMiss } from "./identity-signs";
import {
  confirmsOnly,
  leadsToAct,
  leadsToEnding,
  namesAct,
  namesOtherPurpose,
  namesOtherSecret,
  namesPassword,
  sameName,
  saysConfirming,
  saysWrong,
  secretsNamed,
} from "./identity-words";
import { siteNames, titleParts } from "./money";
import { sameWords } from "./money-signs";
import { presenceMiss } from "./presence";
import { askedQuestion, type AskedQuestion } from "./question";
import { formOf, queryAll, readingPage } from "./shadow";
import { overlaid } from "./sign-in-layer";
import { unsolvedCaptcha } from "./sign-in-state";
import { codeMarked } from "./target-state";
import { autocompleteTokens, visible } from "./targets";

// A page after the login that only confirms who the person is, by a password or a secret answer
// (ADR 0035 amendment of 2026-12-31; owner, 2026-12-31 13:13 UTC: Pateat presses its button
// once). Its parts can be read apart: what the page says (`identityWords`), its one button
// (`identityButton`) and its one field (`identityField`). How the page was reached is the tab's
// record (`login/page-reach.ts`). Nothing here is a site's, and what is in doubt is no such page:
// that costs the person one press, while a wrong press acts.

/**
 * What a sibling of the content is named that stands on each page of a site, its header among
 * them, but not the header of a page's or a form's own.
 */
const siteParts = new RegExp(
  String.raw`${besideNames.source}|(?<!\b(?:page|form|section|content|card|entry|article|box|panel) )\bheader\b|\bg ?nav\b|\bglobal (?:menu|navi)\b`,
  "iu",
);
/** The content that `anchor`, the page's field or button, stands in; none in a dialog. */
export const identityContent = (anchor: HTMLElement): PageContent | undefined =>
  contentAround(anchor, { names: siteParts });

/** What the page says around `anchor`. */
export interface IdentityWords {
  /** The headings, of the content and above it. */
  heads: string[];
  /** The parts of the title but the site's name. */
  titles: string[];
  /** The names of the form and the regions around `anchor`. */
  regions: string[];
  /** The sentences of the content, and what its pictures say; links and buttons are left out. */
  body: string[];
}
/** Reads {@link IdentityWords}, or undefined for more text than is read. */
export function identityWords(
  anchor: HTMLElement,
  form: HTMLFormElement | null,
  content: PageContent,
): IdentityWords | undefined {
  const document = anchor.ownerDocument;
  const body = sentencesOf(content.root, content);
  if (!body) return undefined;
  const { heads, others } = headingsOf(content, anchor);
  const site = siteNames(document);
  return {
    heads: [...heads, ...others],
    titles: titleParts(document.title)
      .flatMap((part) => part.split(/\s[/·•]\s/u))
      .map((part) => part.trim())
      .filter((part) => part && !site.has(sameWords(part))),
    regions: regionNames(anchor, form),
    body: [...body, ...picturedIn(content.root, content)],
  };
}

/** Where a form or its button says it is sent, but the page itself. */
const destinationsOf = (form: HTMLFormElement | null, button: HTMLElement): URL[] =>
  [form && Element.prototype.getAttribute.call(form, "action"), button.getAttribute("formaction")]
    .flatMap((address) => address?.trim() || [])
    .flatMap((address) => URL.parse(address, button.ownerDocument.baseURI) ?? []);
/** A form that says itself, as Ruby on Rails' do, that it changes or deletes something. */
const actsByMethod = (form: HTMLFormElement | null) =>
  form !== null &&
  queryAll<HTMLInputElement>(form, "input[name='_method' i]").some((input) =>
    /^(?:put|patch|delete)$/iu.test(input.value.trim()),
  );

/**
 * Why `words` do not say that the page only confirms who the person is, or undefined when they
 * do: a heading or a part of the title says so ({@link saysConfirming}), and neither these, the
 * regions, the body, the button nor where the form is sent names another purpose. The query of
 * an address, the page's own too, is never read, as it may name the page that comes next; of the
 * page's own path only an end, a payment or an order counts.
 */
export function wordsMiss(
  { heads, titles, regions, body }: IdentityWords,
  form: HTMLFormElement | null,
  button: HTMLElement,
): "not-confirming" | "other-purpose" | undefined {
  // What stands in a title after the page's own name is the site's, as its slogan.
  const named = titles.findIndex(saysConfirming) + 1 || titles.length;
  if (
    [...heads, ...titles.slice(0, named), ...regions, ...labelsOf(button)].some(
      namesOtherPurpose,
    ) ||
    [...titles.slice(named), ...body].some(namesAct) ||
    destinationsOf(form, button).some(leadsToAct) ||
    leadsToEnding(new URL(button.ownerDocument.location.href)) ||
    actsByMethod(form)
  )
    return "other-purpose";
  return [...heads, ...titles].some(saysConfirming) ? undefined : "not-confirming";
}

/**
 * The one button that sends `fields`, or without any the one of `form`, whose whole text only
 * confirms ({@link confirmsOnly}, or another rule of the caller's), while no other button of the
 * content names another purpose.
 */
export const identityButton = (
  document: Document,
  content: PageContent,
  form: HTMLFormElement | null,
  fields: readonly HTMLElement[],
  sends: (text: string) => boolean = confirmsOnly,
): OneButton | undefined =>
  oneButton(document, content, form, fields, {
    leaves: onlyLeaves,
    sends,
    other: namesOtherPurpose,
  });

/** What stands beside the words of a page that only confirms: an amount, an error, a CAPTCHA. */
export function identityHindrance(
  content: PageContent,
  part: Element,
  inputs: readonly HTMLInputElement[],
): "amount" | "error" | "captcha" | undefined {
  // An alert that is no title says something of a value, whatever its words.
  if (showsError(content, inputs, { asks: () => false, refuses: saysWrong })) return "error";
  // A frame in the form may ask for something of its own, as a CAPTCHA does.
  if (
    unsolvedCaptcha(content.root.ownerDocument, inputs) ||
    queryAll<HTMLElement>(part, "iframe").some(visible)
  )
    return "captcha";
  return amountIn(wholeText(content)) ? "amount" : undefined;
}

/** Whether `input` is all that its form, or the content outside every form, asks for. */
export function identityField(input: HTMLInputElement, content: PageContent): boolean {
  const asked = shownFields(input.ownerDocument);
  const form = formOf(input);
  const own = asked.filter(
    (field) => ownerOf(field) === form && (form !== null || inContent(content, field)),
  );
  return own.length === 1 && own[0] === input && !asksBeside(asked, own, content);
}

/**
 * Which value goes into the page's field: the login's `password`, or the vault field `name`, with
 * the question it answers when the owner confirmed one or it is named so.
 */
export type IdentityValue =
  | { password: true }
  | { name: string; question?: AskedQuestion | undefined };

/** What the page calls `input` itself. */
const namesOf = (input: HTMLInputElement): string[] =>
  [
    ...labelTexts(input),
    input.placeholder,
    input.getAttribute("aria-label"),
    input.name,
    input.id,
  ].flatMap((text) => text?.trim() || []);

/**
 * Whether the page asks for `value` in `input`, by its words. The login's password goes only
 * where a password is asked for and nothing of the page names another secret, since the service
 * puts it in place of a vault field it does not know. Another value goes only where the page
 * names its vault field, in the field's own texts or, where these name no secret of their own, in
 * a heading or the title, or asks its question.
 */
function valueMiss(
  input: HTMLInputElement,
  { heads, titles, body }: IdentityWords,
  value: IdentityValue,
): "other-secret" | "unnamed" | undefined {
  const own = namesOf(input);
  const above = [...heads, ...titles];
  if ("password" in value) {
    if ([...own, ...above, ...body].some(namesOtherSecret)) return "other-secret";
    return autocompleteTokens(input).includes("current-password") ||
      [...own, ...above].some(namesPassword)
      ? undefined
      : "unnamed";
  }
  const { name, question } = value;
  const known = secretsNamed(name);
  if ([...own, ...above].flatMap(secretsNamed).some((secret) => !known.includes(secret)))
    return "other-secret";
  if (question && askedQuestion(input, [question]) === 0) return undefined;
  const wanted = sameName(name);
  if (wanted.length < 2) return "unnamed";
  const calls = (text: string) => sameName(text).includes(wanted);
  const fits =
    own.some(calls) ||
    above.some(calls) ||
    // 「秘密の質問の答え」 and 「秘密のこたえ」 name the same thing, a question's answer.
    (namesSecretAnswer(name) && own.some(namesSecretAnswer));
  return fits ? undefined : "unnamed";
}

/** Such a page: its field, the one button that sends it, and their form. */
export interface IdentityPage {
  input: HTMLInputElement;
  button: HTMLElement;
  form: HTMLFormElement | null;
}

/**
 * The page that only confirms who the person is by `value` in `input`, or why it is none
 * ({@link IdentityMiss}). `holds` is what the field has to hold now: nothing before Pateat
 * types, then exactly what it typed.
 */
export function identityPage(
  input: HTMLInputElement,
  value: IdentityValue,
  holds = "",
): IdentityPage | IdentityMiss {
  return readingPage(() => {
    const document = input.ownerDocument;
    const content = identityContent(input);
    if (!content) return "place";
    if (!identityField(input, content)) return "fields";
    if (
      !["password", "text", "tel", "number"].includes(input.type) ||
      input.value !== holds ||
      codeMarked(input) ||
      autocompleteTokens(input).includes("new-password") ||
      presenceMiss(input) !== undefined ||
      overlaid(input)
    )
      return "field";
    const form = formOf(input);
    const words = identityWords(input, form, content);
    if (!words) return "other-purpose";
    const unfit = valueMiss(input, words, value);
    if (unfit) return unfit;
    const found = identityButton(document, content, form, [input]);
    if (!found) return "button";
    const { button, part } = found;
    const miss = wordsMiss(words, form, button) ?? identityHindrance(content, part, [input]);
    return miss ?? { input, button, form };
  });
}
