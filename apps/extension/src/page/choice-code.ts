import {
  choiceName,
  codeChoicesSchema,
  MAX_CODE_CHOICES,
  MIN_CODE_CHOICES,
} from "@pateat/contracts";
import * as v from "valibot";
import { amountIn, pageShowsAmount } from "./amount";
import { codeMovesMoney, namesCodeNear, namesMoneyMove } from "./code-source";
import { nextTask } from "./frames";
import { closestAcross, composedParent, containsAcross, queryAll, readingPage } from "./shadow";
import { writable } from "./target-state";
import { visible } from "./targets";
import { buttonText, collapseText, isButton, renderedText } from "./text";

// The pictures or checkboxes a page shows to choose a mailed one-time password from (ADR 0092
// amendment of 2026-12-31): the mail names some of them in words, and this file chooses those and
// clicks nothing else. The button beside them is `choice-press.ts`'s. Nothing here is a site's: a
// page counts by its own words and controls.

/** A page's choices, in its order. */
export interface PageChoices {
  names: string[];
  /** One is chosen by now, as far as the page marks it. */
  started: boolean;
}

/** One thing to choose: the checkbox, or the picture, that a click chooses; `drawn` is by a picture. */
type Choice = { name: string; element: HTMLElement; chosen: boolean; drawn: boolean };

/** What a click does something else on than choosing. */
const otherControls =
  "a, button, label, summary, [role='button' i], [role='link' i], [role='tab' i], [role='menuitem' i]";
/** Words, per language, that have the person choose. A language is added here, never a site. */
const choosing = /\b(?:select|choose|pick|tap|click)\b|選択|選ん|選び|タップ|クリック/iu;
/** What a button says beside choices that are kept as settings, per language. */
const keeping =
  /\b(?:save|apply|add|remove|delete|update|change|unsubscribe|revoke)\b|保存|適用|追加(?!認証)|削除|変更|更新|解除|設定/iu;
/** A page with more checkboxes is a list to work on, and is not read. */
const MAX_CHECKBOXES = 300;
/** How much of the choices' part of the page is read for such words. */
const readLimit = 4000;

/** A picture's own name. */
const pictureName = (picture: Element) =>
  collapseText(picture.getAttribute("alt") ?? picture.getAttribute("aria-label") ?? "");
const pictures = "img[alt], [role='img' i][aria-label]";

/**
 * A checkbox by its label's text or, without any, the one picture in it. One that takes no click
 * is a choice only with `disabled`.
 */
function checkboxChoice(input: HTMLInputElement, disabled: boolean): Choice | undefined {
  const labels = [...(input.labels ?? [])];
  // Its box is often hidden behind a drawn label.
  if ((!disabled && input.matches(":disabled")) || ![input, ...labels].some(visible))
    return undefined;
  const text = labels.map((label) => renderedText(label, readLimit) ?? "").join(" ");
  const drawn = labels.flatMap((label) => queryAll(label, pictures));
  const name =
    collapseText(input.getAttribute("aria-label") ?? "") ||
    collapseText(text) ||
    (drawn.length === 1 ? pictureName(drawn[0]!) : "");
  const drawnName = drawn.length === 1 && name === pictureName(drawn[0]!);
  return { name, element: input, chosen: input.checked, drawn: drawnName };
}

/** A picture that is no part of a link, a button or a label. */
function pictureChoice(picture: HTMLElement): Choice | undefined {
  if (closestAcross(picture, otherControls) || !visible(picture)) return undefined;
  const marked = closestAcross(
    picture,
    "[aria-checked='true'], [aria-selected='true'], [aria-pressed='true']",
  );
  return { name: pictureName(picture), element: picture, chosen: marked !== null, drawn: true };
}

/**
 * The choices that stand together, at least {@link MIN_CODE_CHOICES} under one element, by that
 * element, but no copies of others, as a page may show what was chosen. The few pictures of a
 * last row count with the rows before it when they stand in elements alike; a checkbox in words
 * may as well be another question, as whether to remember the browser.
 */
function grouped(choices: readonly Choice[]): { choice: Choice; under: Element }[] {
  const counts = new Map<Element, number>();
  for (const { element } of choices)
    for (let part = composedParent(element); part; part = composedParent(part))
      counts.set(part, (counts.get(part) ?? 0) + 1);
  const placed = choices.flatMap((choice) => {
    let part = composedParent(choice.element);
    while (part && counts.get(part)! < MIN_CODE_CHOICES) part = composedParent(part);
    return part ? [{ choice, under: part }] : [];
  });
  const known = new Set<string>();
  const kept = new Set<{ choice: Choice; under: Element }>();
  const shapes = new Map<Element, Set<string>>();
  const shape = (element: Element, under: Element) => {
    const parts = [element.localName];
    for (let part = composedParent(element); part && part !== under; part = composedParent(part))
      parts.push(part.localName);
    return parts.join(" ");
  };
  const groups = [...Map.groupBy(placed, ({ under }) => under)];
  for (const [under, group] of groups.toSorted(([, a], [, b]) => b.length - a.length)) {
    const names = group.map(({ choice }) => choiceName(choice.name));
    const alike = ({ choice }: { choice: Choice }) =>
      choice.drawn && shapes.get(under)?.has(shape(choice.element, under)) === true;
    if (names.every((name) => known.has(name))) continue;
    if (group.length < MIN_CODE_CHOICES && !group.every(alike)) continue;
    for (const [index, entry] of group.entries()) {
      kept.add(entry);
      known.add(names[index]!);
      for (let part: Element | null = under; part; part = composedParent(part))
        shapes.set(part, (shapes.get(part) ?? new Set()).add(shape(entry.choice.element, part)));
    }
  }
  return placed.filter((entry) => kept.has(entry));
}

/** The form of `part`, or the nearest part of the page around it that shows a button. */
function areaOf(part: Element, buttons: readonly HTMLElement[]): Element | undefined {
  const form = closestAcross(part, "form");
  const holds = (area: Element) => buttons.some((button) => containsAcross(area, button));
  if (form) return holds(form) ? form : undefined;
  let area: Element | null = part;
  while (area && !holds(area)) area = composedParent(area);
  return area ?? undefined;
}

/**
 * The page's one set of choices with what it has beside them, whatever is chosen by now. With
 * `disabled` also checkboxes that take no click: a page may disable the rest once enough are
 * ticked.
 */
export function readChoices(document: Document, { disabled = false } = {}) {
  const inputs = queryAll<HTMLInputElement>(document, "input[type='checkbox' i]");
  const boxes = inputs.length > MAX_CHECKBOXES ? [] : inputs;
  const drawn = queryAll<HTMLElement>(document, pictures);
  // Most pages have too few, and are read no further.
  if (Math.max(boxes.length, drawn.length) < MIN_CODE_CHOICES) return undefined;
  const kinds = [
    boxes.map((input) => checkboxChoice(input, disabled)),
    drawn.map(pictureChoice),
  ].map((found) =>
    found.filter((choice) => choice !== undefined).filter(({ name }) => name !== ""),
  );
  const typed = queryAll<HTMLElement>(document, "input, textarea").filter((field) =>
    field instanceof HTMLTextAreaElement ? visible(field) : writable(field),
  );
  const buttons = queryAll<HTMLElement>(document, "button, input").filter(
    (button) => isButton(button) && visible(button),
  );
  const sets = kinds.flatMap((all) =>
    [...Map.groupBy(grouped(all), ({ under }) => areaOf(under, buttons) ?? null)].flatMap(
      ([area, group]) => {
        if (!area || group.length > MAX_CODE_CHOICES) return [];
        if (typed.some((input) => containsAcross(area, input))) return [];
        const choices = group.map(({ choice }) => choice);
        const names = choices.map(({ name }) => name);
        const [first] = choices;
        if (
          !v.is(codeChoicesSchema, names) ||
          !choosing.test(renderedText(area, readLimit) ?? "") ||
          !namesCodeNear(first!.element) ||
          buttons.some(
            (button) => containsAcross(area, button) && keeping.test(buttonText(button) ?? ""),
          )
        )
          return [];
        const known = new Set(names.map(choiceName));
        // A page may show what was chosen as a copy of the picture elsewhere.
        const copies = all.flatMap((other) =>
          !choices.includes(other) &&
          containsAcross(area, other.element) &&
          known.has(choiceName(other.name))
            ? [other.name]
            : [],
        );
        const started = copies.length > 0 || choices.some(({ chosen }) => chosen);
        return [{ area, choices, names, copies, started }];
      },
    ),
  );
  return sets.length === 1 ? { ...sets[0]!, buttons } : undefined;
}

/**
 * Whether a choice's name is none of a one-time password, but may be what the page is about:
 * it names a transfer, a payment or an order, or shows an amount, an email address or a number
 * as long as an account's. The names leave the page.
 */
export const tellsMore = (name: string): boolean =>
  namesMoneyMove(name) ||
  amountIn(name) ||
  /@|\d(?:[\s\p{Pd}]*\d){4}/u.test(name.normalize("NFKC"));

/**
 * Whether the page around the first of its choices names a transfer, a payment or an order, or a
 * button beside them does.
 */
export const choicesMoveMoney = ({
  choices,
  buttons,
  area,
}: Pick<NonNullable<ReturnType<typeof readChoices>>, "choices" | "buttons" | "area">): boolean => {
  const { element } = choices[0]!;
  return (
    codeMovesMoney(element) ||
    buttons.some((button) => containsAcross(area, button) && codeMovesMoney(element, button))
  );
};

/**
 * The choices the page shows, and whether one is chosen: one set of 4 to 60 checkboxes, or
 * pictures that are no link or button, each with another name, beside a button, where the page
 * names a one-time code and says to choose, with nothing to type into beside them and no
 * button that keeps them as settings. Where the page may move money, every choice must be named
 * by its picture, as words may list payees or orders, and nowhere may a name tell more
 * (`tellsMore`, ADR 0092, second amendment of 2026-12-31).
 */
export const pageChoices = (document: Document): PageChoices | undefined =>
  readingPage(() => {
    const found = readChoices(document);
    if (!found || found.names.some(tellsMore)) return undefined;
    const { names, choices, started } = found;
    const money = () => pageShowsAmount(document) || choicesMoveMoney(found);
    return choices.every(({ drawn }) => drawn) || !money() ? { names, started } : undefined;
  });

/** Whether `target` stands among the page's choices, so that a click there may choose one. */
export const amongChoices = (document: Document, target: Element): boolean =>
  readingPage(() => {
    const choices = readChoices(document)?.choices;
    if (!choices) return false;
    const holds = (part: Element) => choices.every(({ element }) => containsAcross(part, element));
    let part: Element | null = choices[0]!.element;
    while (part && !holds(part)) part = composedParent(part);
    return part !== null && containsAcross(part, target);
  });

/** What is told of the clicks one by one, for the press that may follow (`choice-taken.ts`). */
export interface ChoiceClicks {
  /** Before the click on the choice at `place`, once nothing but the page itself changes it. */
  idle: (place: number) => Promise<void>;
  /** Right before the last click, after which a page may go on by itself. */
  last: () => void;
  /** After the click on the choice at `place`, until the page's own work for it is done. */
  clicked: (place: number, checkbox: boolean) => Promise<void>;
}

/**
 * Clicks the choices at the places `chosen` of `names`, one after another, and nothing else.
 * False, with the rest left alone, when the page no longer shows `names` or has something
 * chosen already, when `stands` says so, or when a checkbox does not take its click
 * or loses it to a later one.
 */
export async function chooseHere(
  document: Document,
  names: readonly string[],
  chosen: readonly number[],
  stands: () => boolean,
  clicks?: ChoiceClicks,
): Promise<boolean> {
  const before = pageChoices(document);
  if (!before || before.started || !stands()) return false;
  for (const [at, place] of chosen.entries()) {
    // eslint-disable-next-line no-await-in-loop -- one choice at a time
    await clicks?.idle(place);
    // A page may draw its choices anew after each.
    const now = readingPage(() => readChoices(document));
    const element = now?.choices[place]?.element;
    if (!element || !stands() || JSON.stringify(now.names) !== JSON.stringify(names)) return false;
    if (at === chosen.length - 1) clicks?.last();
    element.click();
    if (element instanceof HTMLInputElement && element.isConnected && !element.checked)
      return false;
    // eslint-disable-next-line no-await-in-loop -- the page's own work of one choice at a time
    await (clicks?.clicked(place, element instanceof HTMLInputElement) ?? nextTask());
  }
  // A page may disable the rest once enough are ticked, so they are compared by their names.
  const wanted = new Set(chosen.map((place) => choiceName(names[place]!)));
  const ticked = (readingPage(() => readChoices(document))?.choices ?? []).every(
    ({ element, name, chosen: on }) =>
      !(element instanceof HTMLInputElement) || on === wanted.has(choiceName(name)),
  );
  return ticked && stands();
}
