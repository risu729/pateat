import { elementProperty, nodeProperty } from "./form-native";

// What kind of node a page's node is, read from the node rather than with `instanceof`,
// which compares against this realm's constructors only: a frame's document has its own
// realm, so a node of a frame of the page's own origin, which the page's content script
// reads when it describes the page's frames for the card judgement (ADR 0035 amendment of
// 2026-12-11), is no `instanceof Element` there. The shared helpers that walk a page's
// trees and read its text use these, so they read such a document as they read the page.

const html = "http://www.w3.org/1999/xhtml";

/**
 * `node`'s `nodeType`, read once: a walk that tells several kinds of one node apart reads
 * it here and compares, rather than calling each helper below in turn.
 */
export const nodeType = (node: Node): number => nodeProperty(node, "nodeType");

/** Whether a node of `type` is a text node (a CDATA section included, as `Text` holds it). */
export const isTextType = (type: number): boolean =>
  type === Node.TEXT_NODE || type === Node.CDATA_SECTION_NODE;

/** Whether `value`, such as an event's target, is a node, of any realm. */
export function isNode(value: unknown): value is Node {
  try {
    // The getter refuses a receiver that is no node, a window included.
    Reflect.get(Node.prototype, "nodeType", value);
    return true;
  } catch {
    return false;
  }
}

/** Whether `node` is an element, of any realm. */
export const isElement = (node: Node | null | undefined): node is Element =>
  node !== null && node !== undefined && nodeType(node) === Node.ELEMENT_NODE;

/** Whether `node` is a text node (a CDATA section included, as `Text` holds it), of any realm. */
export const isText = (node: Node | null | undefined): node is Text =>
  node !== null && node !== undefined && isTextType(nodeType(node));

/** Whether `element`, known to be an element, is an HTML one, of any realm. */
export const isHtmlNamespace = (element: Element): boolean =>
  elementProperty(element, "namespaceURI") === html;

/** Whether `node` is a document, of any realm. */
export const isDocument = (node: Node | null | undefined): node is Document =>
  node !== null && node !== undefined && nodeType(node) === Node.DOCUMENT_NODE;

/** Whether `node` is a shadow root, of any realm. */
export const isShadowRoot = (node: Node | null | undefined): node is ShadowRoot =>
  node !== null &&
  node !== undefined &&
  nodeType(node) === Node.DOCUMENT_FRAGMENT_NODE &&
  Object.prototype.toString.call(node) === "[object ShadowRoot]";

/**
 * Whether `node` is an HTML element, of any realm, and with `name`, one of that local
 * name, as `<slot>` is an `HTMLSlotElement`.
 */
export function isHtmlElement<Name extends keyof HTMLElementTagNameMap>(
  node: Node | null | undefined,
  name: Name,
): node is HTMLElementTagNameMap[Name];
export function isHtmlElement(node: Node | null | undefined): node is HTMLElement;
export function isHtmlElement(node: Node | null | undefined, name?: string): boolean {
  return (
    isElement(node) &&
    isHtmlNamespace(node) &&
    (name === undefined || elementProperty(node, "localName") === name)
  );
}
