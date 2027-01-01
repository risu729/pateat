import { choiceName } from "@pateat/contracts";
import { nextFrame, nextTask } from "./frames";
import {
  composedParent,
  containsAcross,
  queryAll,
  readingPage,
  shadowRootOf,
  shadowRoots,
} from "./shadow";

// Whether a page took the clicks on its pictures (ADR 0092, third amendment of 2026-12-31). A
// picture is no checkbox: a page marks a chosen one by its look, by a copy of it elsewhere or by
// a value of its form, or ignores the click. So the part of the page around the choices is
// compared before and after each click. Nothing of it leaves this file but whether it changed.

/** The choices as the page shows them, and the part of the page that holds them. */
export interface ShownChoices {
  area: Element;
  choices: readonly { name: string; element: HTMLElement }[];
}

/** A part of the page with more elements is not compared, so its clicks count as not taken. */
const MAX_ELEMENTS = 3000;
/** How long a click's change is waited for: a bound only, as each change of the page is heard. */
const CHANGE_BOUND_MS = 1000;

/** What marks a picture by its look alone. */
const looks = [
  "content",
  "display",
  "visibility",
  "opacity",
  "filter",
  "transform",
  "background-color",
  "background-image",
  "border-top-color",
  "border-top-width",
  "outline-style",
  "outline-color",
  "outline-width",
  "box-shadow",
];
const lookOf = (element: Element): string => {
  const view = element.ownerDocument.defaultView!;
  return [undefined, "::before", "::after"]
    .map((part) => {
      const style = view.getComputedStyle(element, part);
      return looks.map((name) => style.getPropertyValue(name)).join(";");
    })
    .join("|");
};
const textOf = (element: Element): string =>
  [...element.childNodes]
    .flatMap((node) => (node.nodeType === Node.TEXT_NODE ? node.nodeValue?.trim() || [] : []))
    .join(" ");
/** What a control of the form holds; what a script sets there no attribute tells of. */
function valueOf(element: Element): string | undefined {
  if (element instanceof HTMLInputElement)
    return ["checkbox", "radio"].includes(element.type) ? `${element.checked}` : element.value;
  return element instanceof HTMLSelectElement || element instanceof HTMLTextAreaElement
    ? element.value
    : undefined;
}

/** A fact of an element, by its place in the area, so that a page may draw it anew. */
type Fact = { path: string; kind: "element" | "attribute" | "value" | "text" | "look"; is: string };
type Facts = ReadonlyMap<string, Fact>;
type State = {
  facts: Facts;
  /** The place of the picture's own part: the largest one around it without another choice. */
  cell: string;
  /** Every choice's part. */
  cells: readonly string[];
  /** How often the area shows the picture outside its own part. */
  copies: number;
};
const within = (path: string, part: string) => path === part || path.startsWith(`${part}/`);

/** The part of the area that is `place`'s alone. */
function cellOf({ area, choices }: ShownChoices, place: number): Element {
  let cell: Element = choices[place]!.element;
  for (let part = composedParent(cell); part && part !== area; part = composedParent(part)) {
    const around = part;
    if (choices.some(({ element }, at) => at !== place && containsAcross(around, element))) break;
    cell = part;
  }
  return cell;
}

function stateOf(shown: ShownChoices, place: number): State | undefined {
  const { area, choices } = shown;
  const paths = new Map<Element, string>();
  const walk = (element: Element, path: string) => {
    if (paths.size > MAX_ELEMENTS) return;
    paths.set(element, path);
    for (const [tree, mark] of [
      [shadowRootOf(element), "#"],
      [element, ""],
    ] as const)
      for (const [at, child] of [...(tree?.children ?? [])].entries())
        walk(child, `${path}/${mark}${at}`);
  };
  walk(area, "");
  const own = cellOf(shown, place);
  const cell = paths.get(own);
  if (paths.size > MAX_ELEMENTS || cell === undefined) return undefined;
  const facts = new Map<string, Fact>();
  const fact = (path: string, kind: Fact["kind"], is: string, name = "") =>
    facts.set(`${path} ${kind} ${name}`, { path, kind, is });
  for (const [element, path] of paths) {
    fact(path, "element", element.localName);
    for (const { name, value } of element.attributes) fact(path, "attribute", value, name);
    const value = valueOf(element);
    if (value !== undefined) fact(path, "value", value);
    // A text elsewhere may be a clock's, so only one at the picture itself counts.
    if (!within(path, cell)) continue;
    fact(path, "text", textOf(element));
    fact(path, "look", lookOf(element));
  }
  const { name, element: picture } = choices[place]!;
  const source = picture.getAttribute("src");
  const known =
    !!source &&
    choices.every(({ element }, at) => at === place || element.getAttribute("src") !== source);
  const cells = choices.flatMap((_, at) => paths.get(cellOf(shown, at)) ?? []);
  const copies = queryAll(area, "*").filter(
    (element) =>
      !cells.some((part) => within(paths.get(element) ?? "", part)) &&
      [...element.attributes].some(
        (attribute) =>
          (["alt", "aria-label"].includes(attribute.name) &&
            choiceName(attribute.value) === choiceName(name)) ||
          (known && attribute.value.includes(source)),
      ),
  ).length;
  return { facts, cell, cells, copies };
}

/** The facts that two states of the page differ in. */
const differing = (before: State, after: State): string[] =>
  [...new Set([...before.facts.keys(), ...after.facts.keys()])].filter(
    (key) => before.facts.get(key)?.is !== after.facts.get(key)?.is,
  );

/** The parts of a list that a page keeps in one value, each whole. */
const partsOf = (text: string): string[] => text.split(/[\s,;|、[\]{}"']+/u).filter(Boolean);

/** What a click on a picture changed: the facts, as they were and became, or the copies of it. */
type Change = { place: number; keys: readonly string[]; before: State; after: Facts };
/** Whether what a click changed still holds. */
function holds({ keys, before, after }: Change, now: State): boolean {
  if (now.copies > before.copies) return true;
  return keys.some((key) => {
    const is = now.facts.get(key)?.is;
    const became = after.get(key);
    // A look may still have been on its way to what it became.
    if (became?.kind === "look") return is !== undefined && is !== before.facts.get(key)?.is;
    if (is === became?.is) return true;
    // One value or attribute may name all that was chosen, one after another.
    if (became?.kind !== "value" && became?.kind !== "attribute") return false;
    const parts = partsOf(became.is);
    const kept = new Set(partsOf(is ?? ""));
    return parts.length > 0 && parts.every((part) => kept.has(part));
  });
}

/**
 * Compares the page around each click on a picture. A click counts as taken once a picture's own
 * part changed (its elements, attributes, values, text or drawn look), a copy of the picture came
 * to stand elsewhere, or, within one frame, an attribute, an element or a value elsewhere in the
 * area changed. What changes without a click, as an animation, does not count, nor does a text
 * elsewhere.
 */
export function watchTaken(read: () => ShownChoices | undefined) {
  const changes: Change[] = [];
  const moving = new Set<string>();
  let before: State | undefined;
  let missed = false;

  const state = (place: number) => {
    return readingPage(() => {
      const shown = read();
      return shown?.choices[place] && stateOf(shown, place);
    });
  };
  /** What a click on `place` changed by now; `late` once a frame passed. */
  function changed(place: number, late: boolean): Change | undefined {
    const now = before && state(place);
    if (!before || !now) return undefined;
    const { facts, cell, cells, copies } = before;
    const keys = differing(before, now).filter((key) => {
      if (moving.has(key)) return false;
      const { path } = (now.facts.get(key) ?? facts.get(key))!;
      return within(path, cell) || (!late && !cells.some((part) => within(path, part)));
    });
    return keys.length || now.copies > copies
      ? { place, keys, before, after: now.facts }
      : undefined;
  }
  /** Hears each change of the page until a click on `place` changed something, or the bound. */
  function awaitChange(place: number): Promise<Change | undefined> {
    return new Promise((resolve) => {
      const end = (change: Change | undefined) => {
        clearTimeout(limit);
        observer.disconnect();
        resolve(change);
      };
      const observer = new MutationObserver(() => {
        const change = changed(place, true);
        if (change) end(change);
      });
      for (const root of [document, ...shadowRoots(document)])
        observer.observe(root, {
          subtree: true,
          childList: true,
          attributes: true,
          characterData: true,
        });
      const limit = setTimeout(() => end(changed(place, true)), CHANGE_BOUND_MS);
    });
  }
  return {
    /** Before a click on `place`: notes for a frame what changes without one. */
    async idle(place: number): Promise<void> {
      const first = state(place);
      await nextFrame();
      before = state(place);
      if (first && before) for (const key of differing(first, before)) moving.add(key);
    },
    /** After the click on `place`: resolves once the page took it, or did not in time. */
    async clicked(place: number, checkbox: boolean): Promise<void> {
      // Whether a checkbox is ticked says it itself.
      if (checkbox) return nextTask();
      await nextFrame();
      if (missed) return;
      const change = changed(place, false) ?? (await awaitChange(place));
      if (change) changes.push(change);
      else missed = true;
    },
    /** Whether the page took every click and still shows so, as one that keeps the last alone does not. */
    all(): boolean {
      return (
        !missed &&
        changes.every((change) => {
          const now = state(change.place);
          return now !== undefined && holds(change, now);
        })
      );
    },
  };
}
export type ChoicesTaken = ReturnType<typeof watchTaken>;
