import { collapseText, fieldInputTypes, fieldName, renderedText, shown } from "./text";
import { splitCodeOf, visible } from "./code-submission";
import { nodeProperty } from "./form-native";
import { isElement, isHtmlElement, isText } from "./node-kind";
import { composedParent, queryAll, readOnce } from "./shadow";

// The name of a field that the page names by nothing of its own but a `<label>` beside it
// that is tied to no control (ADR 0037 amendment of 2027-01-01).

const nameLimit = 120;

/** How many wrappers of a field its label may stand beside, as in a page's description. */
const wrapperDepth = 3;

const fields = "input:not([type='hidden' i]), select, textarea";
const controls = `${fields}, button`;

/**
 * A name that no `{ by: "label" }` locator takes: it holds a number, as a length hint such as
 * 「数字3桁でご入力ください」, or is an example address or a masked value.
 */
const sample = /\p{Number}|\S[@＠]\S|[*●•＊]{3}/u;

const holdsControl = (node: Node) =>
  isElement(node) &&
  (Element.prototype.matches.call(node, controls) || queryAll(node, controls).length > 0);

/** The nodes before `node` under its parent, the nearest first. */
function* before(node: Node): Generator<Node> {
  let sibling = nodeProperty(node, "previousSibling");
  for (; sibling; sibling = nodeProperty(sibling, "previousSibling")) yield sibling;
}

/** A node's shown text, collapsed; cut a little beyond what a name may hold. */
const textOf = (node: Node) =>
  isText(node)
    ? collapseText(node.data)
    : isElement(node)
      ? collapseText(renderedText(node, nameLimit * 4) ?? "")
      : "";

/**
 * The text of the `<label>` right before a shown fillable input that the page ties to no
 * control: it has no `for` and holds no control. Saison Asset Management's sign-in page writes
 * `<div><label><span>部店</span></label></div>` before the wrappers of an input without an `id`
 * or a `name` (2027-01-01, [#2364](https://github.com/risu729/pateat/issues/2364)).
 *
 * Only for an input with no `id`, `name` or test attribute and no {@link fieldName} that a
 * locator could take. The nearest text before the input, or before one of its first wrappers,
 * must be that label's alone. Nothing before the label in its parent may hold a control: a
 * label there may belong to the field before it. The search ends at another control, at a
 * wrapper that holds another field, and at the form.
 */
function readUntiedName(input: HTMLInputElement): string | undefined {
  if (!fieldInputTypes.has(input.type) || !shown(input)) return undefined;
  const tied = fieldName(input);
  if (tied !== undefined && !sample.test(tied)) return undefined;
  let node: Element | null = input;
  for (let depth = 0; node && depth <= wrapperDepth; depth += 1) {
    if (isHtmlElement(node, "form") || isHtmlElement(node, "body")) return undefined;
    if (queryAll(node, fields).length > 1) return undefined;
    for (const sibling of before(node)) {
      if (holdsControl(sibling)) return undefined;
      const text = textOf(sibling);
      if (!text) continue;
      const label = labelIn(sibling);
      return label &&
        !label.hasAttribute("for") &&
        textOf(label) === text &&
        text.length <= nameLimit &&
        ![...before(sibling)].some(holdsControl)
        ? text
        : undefined;
    }
    node = composedParent(node);
  }
  return undefined;
}

/** The document's inputs that {@link readUntiedName} names, with their names. */
const untiedNames = (document: Document) =>
  new Map(
    queryAll<HTMLInputElement>(
      document,
      "input:not([id], [name], [data-testid], [data-test])",
    ).flatMap((input) => {
      const name = readUntiedName(input);
      return name === undefined ? [] : [[input as Element, name] as const];
    }),
  );

/** The name {@link readUntiedName} gives a field. */
export const untiedName = (field: Element): string | undefined =>
  readOnce(field.ownerDocument, untiedNames).get(field);

/**
 * The fields an `untied` label locator names: those whose {@link untiedName} is `value`. None
 * when the only one is an input of a code split into one input per digit, which `code-boxes`
 * names.
 */
export function untiedFields(document: Document, value: string): Element[] {
  const named = [...readOnce(document, untiedNames)].flatMap(([field, name]) =>
    name === value ? [field] : [],
  );
  const [only, ...more] = named;
  return only && more.length === 0 && splitCodeOf(only as HTMLInputElement, visible) ? [] : named;
}

/** The one `<label>` that `node` is or holds. */
function labelIn(node: Node): Element | undefined {
  if (!isElement(node)) return undefined;
  const labels = isHtmlElement(node, "label") ? [node] : queryAll(node, "label");
  return labels.length === 1 ? labels[0] : undefined;
}
