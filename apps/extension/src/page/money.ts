import { pageShowsAmount } from "./amount";
import { namesMoneyMove } from "./code-source";
import { chromeSelector } from "./landmarks";
import { closestAcross, queryAll, readingPage } from "./shadow";
import { buttonText, isButton, isScriptButton, readBehindModal, renderedText } from "./text";

/** How much of a heading is read; a longer one names no single thing. */
const headingLimit = 300;

/**
 * Whether the page may move money (ADR 0035 amendment of 2026-12-30), read also behind an open
 * dialog, as a dialog may ask over the form it is for: it shows an amount anywhere
 * (`pageShowsAmount`), or its title, a shown heading or a shown button names a transfer, a
 * payment, an order, a withdrawal, a sale or the like (`namesMoneyMove`). A link says where it
 * leads, and so do a heading of the navigation and a button of the header or the navigation,
 * which a site shows on every page: none of them is read. Only this flag leaves the function.
 */
export const pageMovesMoney = (document: Document): boolean =>
  readingPage(() =>
    readBehindModal(
      document,
      () =>
        pageShowsAmount(document) ||
        namesMoneyMove(document.title) ||
        queryAll(document, "h1, h2, h3, h4, h5, h6, legend, [role~='heading' i]").some(
          (heading) =>
            !closestAcross(heading, "nav, [role='navigation' i]") &&
            namesMoneyMove(renderedText(heading, headingLimit) ?? ""),
        ) ||
        queryAll(document, "button, input, [role='button' i], a").some(
          (button) =>
            (isButton(button) || isScriptButton(button)) &&
            !closestAcross(button, chromeSelector) &&
            namesMoneyMove(buttonText(button) ?? ""),
        ),
    ),
  );
