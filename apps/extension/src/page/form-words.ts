import { controls, typedFields } from "../observation/extract-controls";
import { echoIds, idList, liveRegions } from "../observation/extract-labels";
import { uncutText } from "../observation/extract-text";
import { elementProperty } from "./form-native";
import { isElement, isHtmlElement, isText } from "./node-kind";
import { presence } from "./presence";
import { composedOrder, controlsOf, flatParent, queryAll, treeOf } from "./shadow";
import { dialogOf, enqueueFlat, isButton, isScriptButton, scriptControls } from "./text";

// What a form says of its fields and buttons, for a `password-form-field` locator, which
// names a field only while its form says the same (ADR 0037 amendment of 2026-12-25). It
// reads more than a description's labels do, transparent text and text hidden from assistive
// technology too, and tells what it cannot read (`undefined`), so no text the page shows
// beside a field is taken for none. Text drawn by CSS (`content`, a background image) is not
// seen.

export const headings = "h1, h2, h3, h4, h5, h6, [role='heading' i]";
/** Regions whose text may answer what was typed, an `<output>` among them. */
const answers = `${liveRegions}, output`;

const styleOf = (element: Element) =>
  elementProperty(element, "ownerDocument").defaultView!.getComputedStyle(element);

/** Whether the element has a box or, with `display: contents`, its children may. */
export function drawn(element: Element): boolean {
  if (Element.prototype.checkVisibility.call(element)) return true;
  const parent = styleOf(element).display === "contents" ? flatParent(element) : null;
  return parent !== null && drawn(parent);
}

/**
 * The buttons of a form in page order: its native ones but `reset`, and the script buttons
 * inside it.
 */
function formButtons(form: HTMLFormElement): HTMLElement[] {
  const document = elementProperty(form, "ownerDocument");
  return [
    ...controlsOf(form, document).filter(
      (control) => isButton(control) && control.type !== "reset",
    ),
    ...queryAll<HTMLElement>(form, `a, ${scriptControls}`).filter(isScriptButton),
  ]
    .filter((button) => drawn(button) && styleOf(button).visibility === "visible")
    .sort(composedOrder);
}

/** What a read of a form's words needs to know of the whole form. */
interface Reading {
  /** The form's {@link formButtons}, whose text is no field's. */
  readonly buttons: ReadonlySet<Element>;
  /** The elements that may echo a value typed in one of the form's fields (`echoIds`). */
  readonly echoes: ReadonlySet<Element>;
}

const referenced = (element: Element, ids: readonly string[]) =>
  ids.map((id) => treeOf(element).getElementById(id)).filter((found) => found !== null);

/** Whether the text of `element` may repeat what was typed, as a failed sign-in's message. */
function answersTyping(element: Element, { echoes }: Reading): boolean {
  for (let at: Element | null = element; at; at = flatParent(at))
    if (echoes.has(at) || Element.prototype.matches.call(at, answers)) return true;
  return false;
}

/** A piece of a form's text, or a control in it. */
interface Part {
  /** `undefined` when no locator may hold it, or it cannot be read; a control's is blank. */
  readonly text: string | undefined;
  /** The text node or image it is from. */
  readonly from?: Node;
  readonly control?: Element;
}

/** Elements drawn as an image but `<img>`; one with the role must have a name. */
const imageRoles = "[role~='img' i], [role~='image' i]";
const images = `svg, ${imageRoles}`;

/**
 * The name of one of {@link images}, read as an `<img>`'s `alt`: `""` for an `<svg>` without
 * one, `undefined` for an image role without one. A name may be a hidden element's, as an
 * `<svg>`'s `<title>` is. An image inside the element that names another (`naming`) is not
 * read through its own `aria-labelledby`, which may name that element again.
 */
function imageName(image: Element, reading: Reading, naming: boolean): string | undefined {
  const name = joined([
    ...(naming ? [] : referenced(image, idList(image, "aria-labelledby"))).map((named) => {
      const words = wordsOf(partsOf(named, reading, true));
      const hidden = words === "" && uncutText(named.textContent);
      return hidden ? (answersTyping(named, reading) ? undefined : hidden) : words;
    }),
    ...[
      image.getAttribute("aria-label"),
      ...[...image.querySelectorAll(":scope > title")].map((title) => title.textContent),
      image.getAttribute("title"),
    ].map((words) => uncutText(words) ?? ""),
  ]);
  return (name ? answersTyping(image, reading) : image.matches(imageRoles)) ? undefined : name;
}

/** The text under `root` in the order it renders, and between it each control and image. */
function partsOf(root: Element, reading: Reading, naming = false): Part[] {
  const parts: Part[] = [];
  const pending: (ChildNode | undefined)[] = [];
  const nameImage = (element: Element) => {
    if (!Element.prototype.matches.call(element, images)) return;
    const name = imageName(element, reading, naming);
    parts.push({ text: name && ` ${name} `, from: element });
  };
  if (drawn(root)) {
    nameImage(root);
    enqueueFlat(root, pending);
  }
  while (pending.length > 0) {
    const node = pending.pop();
    if (node === undefined) parts.push({ text: " " });
    else if (isText(node)) {
      const parent = node.data.trim() ? flatParent(node) : null;
      if (!parent) parts.push({ text: node.data });
      else if (styleOf(parent).visibility === "visible") {
        const answer = answersTyping(parent, reading) && uncutText(node.data) !== undefined;
        parts.push({ text: answer ? undefined : node.data, from: node });
      }
    } else if (isElement(node) && drawn(node)) {
      if (isHtmlElement(node, "img")) {
        const alt = node.getAttribute("alt");
        const none = alt === null || (alt && answersTyping(node, reading));
        parts.push({ text: none ? undefined : ` ${alt} `, from: node });
        continue;
      }
      if (
        reading.buttons.has(node) ||
        Element.prototype.matches.call(node, `${controls}, ${typedFields}`)
      ) {
        parts.push({ text: " ", control: node });
        continue;
      }
      if (
        elementProperty(node, "localName") === "br" ||
        !styleOf(node).display.startsWith("inline")
      ) {
        parts.push({ text: " " });
        pending.push(undefined);
      }
      nameImage(node);
      enqueueFlat(node, pending);
    }
  }
  return parts;
}

/** The words of `parts`, or `undefined` with an unread one among them. */
function wordsOf(parts: readonly Part[]): string | undefined {
  if (parts.some(({ text }) => text === undefined)) return undefined;
  return uncutText(parts.map(({ text }) => text).join("")) ?? "";
}

/** What `element`'s own attributes and the elements they name (`by`) say of it. */
const attributeWords = (
  element: Element,
  reading: Reading,
  by: readonly string[] = ["aria-labelledby", "aria-describedby"],
) => [
  ...referenced(
    element,
    by.flatMap((attribute) => idList(element, attribute)),
  ).map((named) => wordsOf(partsOf(named, reading))),
  ...["aria-label", "placeholder", "title"].map(
    (name) => uncutText(element.getAttribute(name)) ?? "",
  ),
];

/**
 * All of `words`, or `undefined` with one unread. Only an exact repeat is left out: one that
 * another merely holds, as 「ログイン」 in 「ログイン・新規登録」, tells the form from another.
 */
function joined(words: readonly (string | undefined)[]): string | undefined {
  if (words.includes(undefined)) return undefined;
  return [...new Set(words)].filter(Boolean).join(" ");
}

/**
 * What one button says: its text, read as a field's is, and its name and description, or
 * `undefined` when it says nothing, as an icon alone, or when a part cannot be read, another
 * control inside it included.
 */
function buttonWords(button: HTMLElement, reading: Reading): string | undefined {
  if (answersTyping(button, reading)) return undefined;
  const parts = partsOf(button, reading);
  if (parts.some(({ control }) => control && !reading.buttons.has(control))) return undefined;
  // An image button without an `alt` cannot be read, as any image, whatever its title says.
  if (isHtmlElement(button, "input") && button.type === "image" && !button.hasAttribute("alt"))
    return undefined;
  const own = isHtmlElement(button, "input")
    ? (uncutText(button.type === "image" ? button.alt : button.value) ?? "")
    : wordsOf(parts);
  return joined([own, ...attributeWords(button, reading)]) || undefined;
}

/**
 * The words of the nearest heading before `input` in its dialog or the page around them, but
 * one that `leave` leaves out.
 */
function headingWords(
  input: Element,
  reading: Reading,
  leave: (heading: Element) => boolean = () => false,
): string | undefined {
  const dialog = dialogOf(input);
  for (const heading of queryAll(input.ownerDocument, headings).reverse()) {
    if (composedOrder(heading, input) > 0 || dialogOf(heading) !== dialog || leave(heading))
      continue;
    const words = wordsOf(partsOf(heading, reading));
    if (words !== "") return words;
  }
  return "";
}

/**
 * All that the page says of `input`, a field of `form`; `""` when it says nothing, and
 * `undefined` when part of it cannot be read:
 *
 * - the nearest heading before it;
 * - the form's text from the field to type in before it, or the form's start, up to it, and
 *   from there to the form's last button, or its end with a button outside it, or up to the
 *   next control when another field to type in follows, whose text the rest is;
 * - its labels, wherever they are, but one that text holds already, `aria-label`,
 *   placeholder, title and description.
 */
function fieldWords(
  input: HTMLInputElement,
  form: HTMLFormElement,
  reading: Reading,
): string | undefined {
  const { buttons } = reading;
  const parts = partsOf(form, reading);
  const at = parts.findIndex(({ control }) => control === input);
  if (at < 0) return undefined;
  const typed = ({ control }: Part) =>
    control !== undefined &&
    control.matches(typedFields) &&
    presence(control as HTMLElement) === "visible";
  const after = parts.slice(at + 1);
  const last = [...buttons].every((button) => parts.some(({ control }) => control === button))
    ? after.findLastIndex(({ control }) => control && buttons.has(control))
    : -1;
  const end = after.some(typed)
    ? after.findIndex(({ control }) => control)
    : last < 0
      ? after.length
      : last;
  const around = [
    ...parts.slice(parts.slice(0, at).findLastIndex(typed) + 1, at),
    { text: " " },
    ...after.slice(0, end),
  ];
  const read = new Set(around.map(({ from }) => from));
  const labels = [...(input.labels ?? [])]
    .map((label) => partsOf(label, reading))
    .filter((label) => label.some(({ text, from }) => text?.trim() !== "" && !read.has(from)));
  return joined([
    headingWords(input, reading),
    wordsOf(around),
    ...labels.map(wordsOf),
    ...attributeWords(input, reading),
  ]);
}

/**
 * What the form says of `input`, one of its fields, redacted as any described text: the words
 * of every one of its shown buttons, in order, and those of the field ({@link fieldWords}), or
 * `undefined` when either cannot be read or it has no button. All buttons count rather than one
 * chosen by a rule, so a "Show" or "Continue with …" button that another form has too never
 * stands for the one that acts.
 */
export function formWords(
  input: HTMLInputElement,
  form: HTMLFormElement,
): { button: string; text: string } | undefined {
  const fields = controlsOf(form, elementProperty(form, "ownerDocument"));
  const buttons = formButtons(form);
  const reading = {
    buttons: new Set<Element>(buttons),
    echoes: new Set<Element>(fields.flatMap((field) => referenced(field, echoIds(field)))),
  };
  const said = buttons.map((button) => buttonWords(button, reading));
  const text = said.length > 0 && !said.includes(undefined) && fieldWords(input, form, reading);
  return typeof text === "string" ? { button: said.join(" "), text } : undefined;
}

/**
 * What the page says of a password input and the button that signs in with it, in a form or
 * not, read as {@link formWords} reads a field: the nearest heading before the input that
 * `leave` does not leave out, the input's own names (labels, `aria-label`, placeholder and
 * title), and the button, unless it is not read now; `undefined` when any of them cannot be
 * read or the button says nothing. Less than a form's text, which a page may change while a password is typed.
 */
export function signInFieldWords(
  input: HTMLInputElement,
  button: HTMLElement | undefined,
  leave: (heading: Element) => boolean,
): { heading: string; field: string; button: string } | undefined {
  const reading = {
    buttons: new Set<Element>(button ? [button] : []),
    echoes: new Set<Element>(referenced(input, echoIds(input))),
  };
  const heading = headingWords(input, reading, leave);
  const field = joined([
    ...[...(input.labels ?? [])].map((label) => wordsOf(partsOf(label, reading))),
    ...attributeWords(input, reading, ["aria-labelledby"]),
  ]);
  const said = button ? buttonWords(button, reading) : "";
  return heading === undefined || field === undefined || said === undefined
    ? undefined
    : { heading, field, button: said };
}
