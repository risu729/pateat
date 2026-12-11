// What the model check of ADR 0092 (Matching, step 4) may read of a mail or SMS: its text
// with every code replaced by `[code]` and every link by `[link]`, so neither a code nor a
// sign-in URL leaves the service. A learned keyword (step 3) is looked for in the same
// masked text, so a keyword never matches inside a link.

/**
 * A host name as written in a text, for a case-insensitive `u` pattern: dot-separated
 * labels of letters, digits and hyphens ending in a top-level domain. Shared with the
 * match's `textNamesSite`.
 */
export const HOST_NAME = String.raw`(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+(?:[a-z]{2,63}|xn--[a-z0-9-]{1,59})`;

/** A character of a URL as written in a text: up to a space, a quote or a bracket. */
const URL_CHARACTER = String.raw`[^\s<>"'\x60()[\]{}「」『』（）【】]`;
/** A run of URL characters, with balanced parentheses kept inside (`/wiki/A_(b)`). */
const URL_REST = String.raw`(?:${URL_CHARACTER}|\(${URL_CHARACTER}*\))+`;

/**
 * A URL written in a text: a scheme's or a `www.` host's, or a bare host followed by a
 * port, path, query or fragment (`example.com/magic/abc`). A bare host alone is left, as
 * the model needs the names a text gives.
 */
const URL_IN_TEXT = new RegExp(
  String.raw`(?:\b[a-z][a-z0-9+.-]*:\/\/|\bwww\.)${URL_REST}|(?<![\p{L}\p{N}._-])${HOST_NAME}(?::\d{1,5})?[/?#](?:${URL_REST})?`,
  "giu",
);

/**
 * What may stand between two characters of a code as a text writes it: any run of
 * whitespace (NBSP and the ideographic space included), invisible format characters,
 * hyphens and dashes, dots and middle dots.
 */
const CODE_SEPARATOR = String.raw`[\s\p{Cf}\-‐‑‒–—―－.・·･]*`;

const escape = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&");

/** `url` as a text may also hold it: NFKC-normalized, HTML-escaped and percent-coded. */
function urlForms(url: string): string[] {
  const forms = new Set([url, url.normalize("NFKC")]);
  for (const form of [...forms]) {
    try {
      const decoded = decodeURI(form);
      forms.add(decoded);
      forms.add(encodeURI(decoded));
    } catch {
      // Not valid percent-coding: only the forms already listed are masked.
    }
  }
  for (const form of [...forms]) forms.add(form.replaceAll("&", "&amp;"));
  return [...forms];
}

/**
 * `text` with every link and code masked. The text is NFKC-normalized first, as fumi's
 * extractor reads it, so full-width digits and letters are masked as their ASCII forms.
 * Then the links fumi offered (also HTML-escaped or percent-coded otherwise) and every
 * other URL become `[link]`, since a URL may hold a code; then each code as fumi's text
 * wrote it (`display`) and as it is typed (`value`), ignoring letter case; then its
 * letters and digits however split by `CODE_SEPARATOR` (`482 913`, `482 - 913`,
 * `4 8 2 9 1 3`, `482.913`) when there are at least four of them, wherever they stand.
 */
export function maskSource(
  text: string,
  source: {
    codes: readonly { value: string; display: string }[];
    links: readonly { url: string }[];
  },
): string {
  let masked = text.normalize("NFKC");
  const longestFirst = (values: string[]) =>
    [...new Set(values.filter((value) => value !== ""))].toSorted((a, b) => b.length - a.length);
  for (const url of longestFirst(source.links.flatMap((link) => urlForms(link.url))))
    masked = masked.replaceAll(url, "[link]");
  masked = masked.replaceAll(URL_IN_TEXT, "[link]");
  const codes = source.codes.map((code) => ({
    value: code.value.normalize("NFKC"),
    display: code.display.normalize("NFKC"),
  }));
  for (const written of longestFirst(codes.flatMap((code) => [code.display, code.value])))
    masked = masked.replaceAll(new RegExp(escape(written), "giu"), "[code]");
  for (const value of longestFirst(codes.map((code) => code.value))) {
    const characters = [...value.replaceAll(/[^\p{L}\p{N}]/gu, "")];
    if (characters.length < 4) continue;
    const spread = new RegExp(characters.map(escape).join(CODE_SEPARATOR), "giu");
    masked = masked.replaceAll(spread, "[code]");
  }
  return masked;
}
