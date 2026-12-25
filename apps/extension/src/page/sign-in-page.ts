import {
  namesJoiningOffer,
  namesSigningIn,
  namesSignInOnly,
  namesProgram,
  namesProgramOffer,
  readsAsSignInPage,
  readsLanguage,
  type SignInWords,
} from "@pateat/contracts";
import { typedFields } from "../observation/extract-controls";
import { siteSearch } from "../observation/extract-candidates";
import { idList, ownLabel } from "../observation/extract-labels";
import { bounded, uncutText } from "../observation/extract-text";
import { areaText, inSiteChrome, mainPart } from "./area-text";
import { headings, signInFieldWords } from "./form-words";
import { presence } from "./presence";
import {
  closestAcross,
  composedOrder,
  composedParent,
  containsAcross,
  controlsOf,
  formOf,
  queryAll,
  treeOf,
} from "./shadow";
import { codeMarked, writable } from "./target-state";
import { autocompleteTokens, visible } from "./targets";
import {
  buttonText,
  collapseText,
  controlContent,
  controlName,
  dialogOf,
  isButton,
  isScriptButton,
  renderedText,
  scriptControls,
} from "./text";

// The page after the one that took the account's username, whose only password input is marked
// `new-password`: read before the login goes on there, and again each time before its password
// is typed and before its button is pressed (ADR 0018 amendment of 2026-12-25). The words are
// judged by `readsAsSignInPage`, the same rule the service checks its description with, and a
// stored step also needs the ones it was learned with.

/** The password input of such a page, the button that signs in with it, and what it says. */
export interface SignInPage {
  readonly input: HTMLInputElement;
  readonly button: HTMLElement;
  readonly words: SignInWords;
}

/** The button being pressed, which may say by now that the sign-in goes on. */
export interface PressedButton {
  readonly button: Element;
  /** What the page said when the step was learned. */
  readonly words: SignInWords;
}

const siteHeader = "header, [role='banner' i]";
/** The most text read of what stands beside a box to tick. */
const rowLimit = 4000;
const choices =
  "input[type='checkbox' i], input[type='radio' i], [role='checkbox' i], [role='switch' i], [role='radio' i]";
/** What a person chooses from instead of typing. */
const pickers =
  "select, input[type='radio' i], input[type='file' i], [role~='radio' i], [role~='radiogroup' i], [role~='combobox' i], [role~='listbox' i]";

/** Whether a picker shows, itself or, for a styled one, by its label. */
const shows = (picker: HTMLElement) =>
  presence(picker) === "visible" ||
  (picker instanceof HTMLInputElement &&
    [...(picker.labels ?? [])].some((label) => visible(label)));

/**
 * The page's one element to type in or choose from, when it is a password input marked
 * `new-password`. A field that only shows a value, as the account's address, the site's
 * search, and a field or picker of the site's header or footer, as of a newsletter's address
 * or a country, do not count, but any second password input does, one that takes no text
 * included, and so does a code's or one of the input's own form wherever it is. An input
 * whose button is `pressed` may take no more text.
 */
function onlyField(document: Document, pressed: boolean): HTMLInputElement | undefined {
  const fields = queryAll<HTMLElement>(document, `${typedFields}, ${pickers}`);
  const input = fields.find(
    (field): field is HTMLInputElement =>
      field instanceof HTMLInputElement && field.type === "password" && visible(field),
  );
  if (
    !input ||
    !(pressed || writable(input)) ||
    presence(input) !== "visible" ||
    !autocompleteTokens(input).includes("new-password") ||
    codeMarked(input)
  )
    return undefined;
  const form = formOf(input);
  const inForm = (field: HTMLElement) =>
    form !== null && (containsAcross(form, field) || formOf(field as HTMLInputElement) === form);
  const others = fields.some((field) => {
    if (field === input) return false;
    if (field instanceof HTMLInputElement && field.type === "password") return visible(field);
    if (field.matches(":disabled, [aria-disabled='true' i]") || siteSearch(field)) return false;
    if (!codeMarked(field) && !inForm(field) && inSiteChrome(field, input)) return false;
    return field.matches(pickers)
      ? shows(field)
      : presence(field) === "visible" && !field.matches("[readonly]");
  });
  return others ? undefined : input;
}

const shownButtons = (controls: Element[]) =>
  controls.filter(
    (control): control is HTMLElement =>
      control instanceof HTMLElement &&
      ((isButton(control) && control.type !== "reset") || isScriptButton(control)) &&
      visible(control),
  );

/** What a button says: its text and its accessible name, or all it holds when it has neither. */
function says(button: HTMLElement): string[] {
  const named = [buttonText(button), controlName(button), uncutText(button.title)].flatMap((text) =>
    text ? [text] : [],
  );
  return named.length ? named : [controlContent(button) ?? ""];
}

/**
 * The buttons of the input's form or, for an input outside every form, of the nearest element
 * around it that also holds a button that signs in, outside the site's header, navigation and
 * footer.
 */
function buttonsBeside(
  input: HTMLInputElement,
  signsIn: (button: HTMLElement) => boolean,
): HTMLElement[] {
  const form = formOf(input);
  if (form)
    return shownButtons([
      ...controlsOf(form, input.ownerDocument),
      ...queryAll(form, `a, ${scriptControls}`),
    ]);
  for (let around = composedParent(input); around; around = composedParent(around)) {
    const buttons = shownButtons(queryAll(around, `button, input, a, ${scriptControls}`)).filter(
      (button) => !inSiteChrome(button, input),
    );
    if (buttons.some(signsIn)) return buttons;
  }
  return [];
}

const ticked = (choice: Element) =>
  choice instanceof HTMLInputElement
    ? choice.checked
    : choice.getAttribute("aria-checked")?.trim().toLowerCase() === "true";
const textOf = (node: Node) =>
  node instanceof Element
    ? collapseText(renderedText(node, rowLimit) ?? "")
    : collapseText(node.textContent ?? "");

/** The first node under `row` that says something, after `choice` when one does. */
function labelIn(row: Node, choice: Element): Node | undefined {
  const said = [...row.childNodes].filter((node) => textOf(node) !== "");
  return (
    said.find((node) => choice.compareDocumentPosition(node) & Node.DOCUMENT_POSITION_FOLLOWING) ??
    said[0]
  );
}

/**
 * What stands beside the boxes to tick and the choices of `root`: the text of each ticked one,
 * and, for each other one, the nodes that name it or say what ticking it brings, which are no
 * words of what the page does. A box is named by its labels or, when they say nothing, by its
 * row: the nearest element around it that says something, or the text right after it. The
 * first text in the row of one that only its `aria-label` names is its label too when it says
 * the same, or offers to join the reward scheme the box joins. So does what else stands beside
 * such a box, apart from the input and the button (`namesProgramOffer`), and a sentence there
 * about what joining brings. No other box, as one for a newsletter, excuses what is beside it.
 */
function besideChoices(root: Element, input: Element, button: Element) {
  const agreed: string[] = [];
  const leave = new Set<Node>();
  const apart = (element: Element | null): element is Element =>
    element !== null && !containsAcross(element, input) && !containsAcross(element, button);
  const controls = `${headings}, ${choices}, ${typedFields}, ${pickers}, button`;
  const free = (node: Node) =>
    !(node instanceof Element) || (!node.matches(controls) && !queryAll(node, controls).length);
  for (const choice of queryAll(root, choices)) {
    const labels = (choice instanceof HTMLInputElement ? [...(choice.labels ?? [])] : []).filter(
      (label) => textOf(label) !== "",
    );
    const by = (choice.getAttribute("aria-labelledby") ?? "").split(/\s+/u).flatMap((id) => {
      const label = id && treeOf(choice).getElementById(id);
      return label ? [label] : [];
    });
    const aria = collapseText(choice.getAttribute("aria-label") ?? "");
    let named: Node[] = [...by, ...labels];
    if (!named.length) {
      let row: Element = choice;
      let above = composedParent(row);
      while (!textOf(row) && apart(above)) {
        row = above;
        above = composedParent(row);
      }
      let node: Node | null = row;
      while (node && !textOf(node) && (node === row || free(node))) node = node.nextSibling;
      named = node && (node === row || free(node)) ? [node] : [];
      if (aria) {
        const label = node === row ? labelIn(row, choice) : named[0];
        const text = label && free(label) ? textOf(label) : "";
        const repeats = text !== "" && aria.toLowerCase().includes(text.toLowerCase());
        named =
          label && (repeats || (namesProgram(`${aria} ${text}`) && namesProgramOffer(text)))
            ? [label]
            : [];
      }
    }
    if (aria || by.length) named.unshift(choice);
    if (ticked(choice)) {
      agreed.push(
        ...named.map((node) => node.textContent ?? ""),
        ...["aria-label", "title"].map((name) => choice.getAttribute(name) ?? ""),
      );
      continue;
    }
    // A row that also holds a heading or a ticked box says more than this one's name.
    for (const node of named)
      if (
        !(node instanceof Element) ||
        (apart(node) &&
          !queryAll(node, `${headings}, ${choices}`).some(
            (held) => held.matches(headings) || ticked(held),
          ))
      )
        leave.add(node);
    let around: Element | null = choice;
    while (around && !named.every((node) => containsAcross(around!, node)))
      around = composedParent(around);
    if (!around || !namesProgram([aria, ...named.map(textOf)].join(" "))) continue;
    for (const area of apart(around) ? [around, composedParent(around)] : [around])
      for (const node of area?.childNodes ?? []) {
        if (!free(node)) continue;
        const text = textOf(node);
        if (namesJoiningOffer(text) || (apart(area) && namesProgramOffer(text))) leave.add(node);
      }
  }
  return { agreed: agreed.map(collapseText).filter(Boolean), leave };
}

/** The main headings of the page around the input, or of its dialog. */
const mainHeadings = (input: HTMLInputElement) =>
  queryAll(input.ownerDocument, headings).filter(
    (heading) =>
      dialogOf(heading) === dialogOf(input) &&
      (heading.getAttribute("aria-level") ?? heading.localName.slice(1)) === "1",
  );

/** What the elements describing `control` say, shown or hidden, as it is announced with it. */
const descriptions = (control: Element) => [
  ...idList(control, "aria-describedby").map(
    (id) => treeOf(control).getElementById(id)?.textContent ?? "",
  ),
  control.getAttribute("aria-description") ?? "",
  control.getAttribute("title") ?? "",
];

/** A text cut and redacted as a described label is. */
const cut = (text: string) => bounded(uncutText(text) ?? "");

/**
 * The page's password input marked `new-password`, the button that signs in with it and what
 * the page says, while the page asks for nothing else and its words are those of a sign-in
 * page (owner decision, 2026-12-25, ADR 0018); undefined on any other page. Read are the
 * page's whole main part, or the dialog the input is in, up to its form and shortly after it,
 * and its main headings; the site's header, but for its own main heading, its navigation and
 * footer, links and boxes not ticked do not count. The button may still be disabled, as before the password is typed, and one
 * that is `pressed` may say that the sign-in goes on. Whether the login typed the account's
 * username on the page before is the caller's to know.
 */
export function signInPage(document: Document, pressed?: PressedButton): SignInPage | undefined {
  const input = onlyField(document, pressed !== undefined);
  if (!input || !readsLanguage(closestAcross(input, "[lang]")?.getAttribute("lang")))
    return undefined;
  const busy = (button: Element) =>
    button === pressed?.button &&
    !namesSignInOnly(buttonText(button) ?? "") &&
    namesSigningIn(buttonText(button) ?? controlContent(button) ?? "?");
  const signsIn = (button: HTMLElement) =>
    namesSignInOnly(buttonText(button) ?? "") || busy(button);
  const buttons = buttonsBeside(input, signsIn);
  const [button, ...more] = buttons.filter(
    (other) => signsIn(other) && composedOrder(input, other) < 0,
  );
  if (!button || more.length) return undefined;
  const root = dialogOf(input) ?? closestAcross(input, mainPart) ?? document.documentElement;
  const { agreed, leave } = besideChoices(root, input, button);
  const place = { input, button, form: formOf(input) };
  const area = areaText(root, place, leave);
  const over = (heading: Element) => areaText(heading, place, leave)?.headings ?? [];
  const outside = mainHeadings(input).filter((heading) => !containsAcross(root, heading));
  const [main, banner] = [
    outside.filter((heading) => !inSiteChrome(heading, input)),
    mainHeadings(input).filter(
      (heading) => inSiteChrome(heading, input) && closestAcross(heading, siteHeader),
    ),
  ].map((found) => found.flatMap(over));
  // A button that shows it is busy is read as the one that was pressed.
  const working = pressed !== undefined && busy(button);
  const said = signInFieldWords(input, working ? undefined : button, (heading) =>
    inSiteChrome(heading, input),
  );
  if (!area || !said) return undefined;
  const names = [ownLabel(input), input.placeholder].filter((text) => text.trim() !== "");
  if (
    !readsAsSignInPage(
      {
        submit: working ? (controlContent(button) ?? "") : buttonText(button)!,
        title: document.title,
        headings: [...main!, ...area.headings],
        banner: banner!,
        names,
        described: [input, button].flatMap(descriptions),
        near: [...area.lines, ...agreed],
        buttons: buttons.flatMap(says),
      },
      working,
    )
  )
    return undefined;
  const [title, heading, field] = [document.title, said.heading, said.field].map(cut);
  const spoken = working ? pressed.words.button : cut(said.button);
  return spoken
    ? {
        input,
        button,
        words: {
          ...(title ? { title } : {}),
          ...(heading ? { heading } : {}),
          ...(field ? { field } : {}),
          button: spoken,
        },
      }
    : undefined;
}
