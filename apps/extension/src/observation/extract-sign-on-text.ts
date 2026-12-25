import { closestAcross, queryAll } from "../page/shadow";
import { renderedText, shown } from "../page/text";
import { landmarks } from "./extract-controls";
import { notNear, textBlock } from "./extract-near-text";
import { observedText, rawLimit, withoutNumbers } from "./extract-text";

const outside = `${landmarks}, footer, [role~='contentinfo' i]`;
const maxTexts = 3;
/** Elements examined for such a text. */
const scanLimit = 3000;

/** Words of an organisation's own sign-in, in the languages Pateat reads. */
const SIGN_ON =
  /\bsingle[ -]sign[ -]?on\b|\bsso\b|\b(?:school|university|campus|student|staff|work|company|corporate|institution(?:al)?|organi[sz]ation(?:al)?)\b.*\b(?:account|login|log ?in|sign ?in|id)\b|シングルサインオン|統合認証|学認|(?:学校|大学|学内|会社|社内|組織|法人)の?(?:アカウント|ID)/iu;

/**
 * Up to three texts of a login page that say what its buttons sign in with, for the service
 * to tell a button that names no provider (ADR 0085, amended 2026-12-25), as "Click on
 * Student Login at the bottom of the page to log in using UNSW single sign-on (SSO)": a
 * sentence with the name of one of the buttons in it, or with words of an organisation's
 * sign-in, wherever the page shows it outside its header, navigation and footer. Each is
 * read, cut and redacted as the text near a signed-in page's buttons (`nearButtonTexts`),
 * its numbers hidden. `said` are the texts the description carries already.
 */
export function signOnTexts(
  document: Document,
  buttons: readonly string[],
  said: ReadonlySet<string>,
): string[] {
  const names = buttons
    .map((label) => label.toLowerCase())
    .filter((label) => /\p{L}.*\s.*\p{L}/u.test(label));
  const found = new Set<string>();
  for (const element of queryAll(
    document,
    "p, li, dd, td, div, span, strong, h4, h5, h6, legend",
  ).slice(0, scanLimit)) {
    if (found.size >= maxTexts) break;
    if (element.childElementCount > 0 && !textBlock(element, [])) continue;
    if (closestAcross(element, notNear) || closestAcross(element, outside)) continue;
    const text = observedText(renderedText(element, rawLimit));
    const lower = text?.toLowerCase();
    if (!text || !lower || !shown(element)) continue;
    if (!SIGN_ON.test(text) && !names.some((name) => name !== lower && lower.includes(name)))
      continue;
    const kept = withoutNumbers(text);
    // A part of a sentence kept whole, as its `<strong>`, says nothing more.
    if (!said.has(kept) && ![...found].some((other) => other.includes(kept))) found.add(kept);
  }
  return [...found];
}
