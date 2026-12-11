import { afterEach, describe, expect, it } from "vitest";
import {
  isDocument,
  isElement,
  isHtmlElement,
  isHtmlNamespace,
  isNode,
  isShadowRoot,
  isText,
  isTextType,
  nodeType,
} from "./node-kind";

// A frame of the page's own origin has its own realm, whose nodes are no `instanceof` this
// realm's constructors (ADR 0035 amendment of 2026-12-11). Synthetic pages.

afterEach(() => {
  document.body.innerHTML = "";
});

describe("a node's kind, of any realm", () => {
  it("reads the kind of this realm's nodes and of a same-origin frame's", async () => {
    const html = `<p>Text<br><slot></slot></p><svg><a></a></svg>`;
    document.body.innerHTML = html;
    const frame = document.createElement("iframe");
    const loaded = new Promise((resolve) =>
      frame.addEventListener("load", resolve, { once: true }),
    );
    frame.srcdoc = html;
    document.body.append(frame);
    await loaded;
    for (const own of [document, frame.contentDocument!]) {
      const paragraph = own.querySelector("p")!;
      const host = own.createElement("div");
      const root = host.attachShadow({ mode: "open" });
      expect(own === document || !(paragraph instanceof Element)).toBe(true);
      expect(isDocument(own)).toBe(true);
      expect(isElement(own)).toBe(false);
      expect(isElement(paragraph)).toBe(true);
      expect(isText(paragraph.firstChild)).toBe(true);
      expect(isText(paragraph)).toBe(false);
      expect(isShadowRoot(root)).toBe(true);
      expect(isShadowRoot(own.createDocumentFragment())).toBe(false);
      expect(isHtmlElement(paragraph)).toBe(true);
      expect(isHtmlElement(paragraph, "p")).toBe(true);
      expect(isHtmlElement(paragraph, "br")).toBe(false);
      expect(isHtmlElement(paragraph.querySelector("br"), "br")).toBe(true);
      expect(isHtmlElement(paragraph.querySelector("slot"), "slot")).toBe(true);
      // An SVG `<a>` is no HTML element.
      expect(isElement(own.querySelector("svg a"))).toBe(true);
      expect(isHtmlElement(own.querySelector("svg a"))).toBe(false);
      // A node's kind read once, for a walk that tells several apart.
      expect(nodeType(paragraph)).toBe(Node.ELEMENT_NODE);
      expect(isTextType(nodeType(paragraph.firstChild!))).toBe(true);
      expect(isTextType(nodeType(paragraph))).toBe(false);
      expect(isHtmlNamespace(paragraph)).toBe(true);
      expect(isHtmlNamespace(own.querySelector("svg a")!)).toBe(false);
      expect(isElement(null)).toBe(false);
      expect(isText(undefined)).toBe(false);
      // An event's target may be a node, of either realm, or a window.
      expect(isNode(paragraph)).toBe(true);
      expect(isNode(own)).toBe(true);
      expect(isNode(own.defaultView)).toBe(false);
      expect(isNode(null)).toBe(false);
      expect(isNode({ nodeType: 1 })).toBe(false);
    }
  });
});
