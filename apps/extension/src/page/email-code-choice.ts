import {
  declinesToSend,
  destinationOffered,
  destinationsIn,
  foldMasks,
  goesBackLabel,
  namesAnotherWay,
  namesEmailCode,
  namesMailWay,
  offersEmailCode,
  registersDevice,
  type LoginMarkerTarget,
} from "@pateat/contracts";
import {
  asksNothing,
  controlTexts,
  controlsThat,
  inWidget,
  offered,
  offersMore,
  outsideChrome,
  pageTexts,
  type DestinationMiss,
} from "./code-destination";
import {
  comparedWith,
  nearestShown,
  onePhone,
  textsAround,
  type DestinationShown,
} from "./destination-radio";
import { closestAcross, flatContains, flatParent, queryAll } from "./shadow";
import { findTargets, visible } from "./targets";
import { controlContent, controlText, isButton, isScriptButton, renderedText } from "./text";

// The page of a sign-in whose buttons are the ways to confirm it (ADR 0092 amendments of
// 2026-12-25 and 2026-12-30): the button of the mail is pressed only while it is the only one
// for a mail, and after a password beside at most one phone. Only fixed words leave this file.

const button = (element: Element): element is HTMLElement =>
  element instanceof HTMLElement &&
  visible(element) &&
  (isButton(element) || isScriptButton(element));

/** The one kind every text of a button names, or `back` for one that only leaves the page. */
function wayOf(texts: readonly string[]): "email" | "phone" | "back" | undefined {
  const kinds = new Set(
    texts.map((text) =>
      goesBackLabel(text) || declinesToSend(text)
        ? ("back" as const)
        : namesMailWay(text)
          ? ("email" as const)
          : destinationOffered(text)?.kind,
    ),
  );
  return kinds.size === 1 ? [...kinds][0] : undefined;
}

/** Whether a button is a way to confirm the sign-in, known or not to be one Pateat takes. */
const isWay = (entry: HTMLElement) => {
  const texts = controlTexts(entry);
  return ["email", "phone"].includes(wayOf(texts) ?? "") || texts.some(namesAnotherWay);
};

/**
 * Those of `buttons` that stand beside `only` as a choice: every one that names a way
 * ({@link isWay}), and any other in the form around them, or else in the smallest part of the
 * page that holds them. Where that part holds `only` alone or is the whole page, any other
 * in the page's main part. One in a widget ({@link inWidget}) counts only as a way.
 */
function choices(only: HTMLElement, buttons: readonly HTMLElement[]): HTMLElement[] {
  const ways = buttons.filter(isWay);
  let around: Element | null = only;
  while (around && !ways.every((entry) => flatContains(around!, entry)))
    around = flatParent(around);
  const { body } = only.ownerDocument;
  const block = (around && closestAcross(around, "form")) ?? around ?? body;
  const told =
    !flatContains(block, body) &&
    buttons.some((entry) => !flatContains(only, entry) && flatContains(block, entry));
  const part = told ? block : (closestAcross(only, "main, [role='main' i]") ?? body);
  return buttons.filter(
    (entry) => ways.includes(entry) || (flatContains(part, entry) && !inWidget(entry, only)),
  );
}

/**
 * The page's button that takes a mailed code, and the addresses to compare for it, which only a
 * `strict` page has: one read as after a password.
 */
export type EmailCodeChoice = { control: HTMLElement; shown: readonly string[]; strict: boolean };

/**
 * The page's button that `target` names, when it takes a code sent by email as the way to
 * confirm the sign-in (`namesEmailCode`), as V Point's 「Eメールで認証する」 (ADR 0092
 * amendment of 2026-12-25), and the login may choose it, else why not:
 *
 * - `code-task`: the page's texts name no one-time code, or a payment, an order, a change to
 *   the account or another task;
 * - `code-beside`: it shows an input to fill, a ticked box, an amount or an open dialog in front
 *   of the button;
 * - `code-destinations`: another button takes a mailed code too.
 *
 * A login without a password, which the site sends a code anyway, needs no more. With `strict`,
 * as after a password, and for a button that also shows an address, the amendment of
 * 2026-12-30 asks more: the page does not speak of registering the device (`code-task`), it
 * shows no radio button, box or list (`code-beside`), and its {@link choices} are this one for
 * a mail, at most one phone ({@link onePhone}) and what goes back (`code-destinations`). An app,
 * a passkey, a second mail, a button that is not known, a link that names a way and several
 * addresses are the person's to choose between.
 *
 * Undefined for a button whose text, hidden text or accessible name says anything but the mail,
 * and for a link.
 */
export function emailCodeChoice(
  document: Document,
  target: LoginMarkerTarget,
  { strict }: { strict: boolean },
): EmailCodeChoice | { miss: DestinationMiss } | undefined {
  const [only, other] = findTargets(document, target);
  if (other !== undefined || !only || !button(only)) return undefined;
  const texts = [controlText(only), controlContent(only), ...controlTexts(only)];
  const all = (test: (text: string) => boolean) =>
    texts.every((text) => text !== undefined && test(text));
  if (!all(namesMailWay)) return undefined;
  const plain = !strict && all(namesEmailCode);
  const page = pageTexts(document);
  if (
    !page ||
    !offersEmailCode({ ...page, near: [...page.near, ...controlTexts(only)] }) ||
    (!plain && registersDevice({ ...page, near: page.lines }))
  )
    return { miss: "code-task" };
  if (!asksNothing(document, only) || offersMore(document, only, !plain))
    return { miss: "code-beside" };
  if (plain)
    return controlsThat(document, namesEmailCode).length === 1
      ? { control: only, shown: [], strict: false }
      : { miss: "code-destinations" };
  if (
    queryAll<HTMLInputElement>(document, "input[type='radio' i]").some(
      (radio) => offered(radio) && outsideChrome(radio) && !inWidget(radio, only),
    )
  )
    return { miss: "code-beside" };
  const shown = onlyMail(document, only);
  return shown ? { control: only, shown, strict: true } : { miss: "code-destinations" };
}

/** The addresses shown for `only`, while it is the one mail among the page's ways. */
function onlyMail(document: Document, only: HTMLElement): string[] | undefined {
  const buttons = queryAll(
    document,
    "button, input, a, [role='button' i], [onclick], [tabindex]",
  ).filter((element) => button(element) && outsideChrome(element)) as HTMLElement[];
  const shownFor = (one: HTMLElement, kind: "email" | "phone") => {
    const named = [...destinationsIn(foldMasks(controlTexts(one).join("\n")))].filter(
      (entry) => entry.includes("@") === (kind === "email"),
    );
    const others = buttons.filter((entry) => entry !== one && !flatContains(one, entry));
    return named.length > 0 ? named : nearestShown(textsAround(one, others), kind);
  };
  const beside = choices(only, buttons).filter((entry) => entry !== only);
  const ways = beside.map((entry) => wayOf(controlTexts(entry)));
  const phones = beside.flatMap((entry, at) =>
    ways[at] === "phone" ? [shownFor(entry, "phone")] : [],
  );
  const shown = shownFor(only, "email");
  const links = queryAll(document, "a").filter(
    (link) =>
      link instanceof HTMLElement &&
      visible(link) &&
      !buttons.includes(link) &&
      outsideChrome(link),
  );
  return ways.some((way) => way === undefined || way === "email") ||
    !onePhone(phones) ||
    phones.some((numbers) => numbers.length > 1) ||
    shown.length > 1 ||
    links.some((link) => namesAnotherWay(renderedText(link, 200) ?? ""))
    ? undefined
    : shown;
}

/**
 * Where that button has the code sent: by mail, and whether the address the page shows for it
 * can be the item's `username`, compared only on a `strict` page (amendment of 2026-12-30).
 */
export const mailShown = (
  { shown, strict }: EmailCodeChoice,
  username: string | undefined,
): DestinationShown => ({
  channel: "email",
  recipient: strict ? comparedWith(shown, username) : "unknown",
});
