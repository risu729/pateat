// What the model check of ADR 0092 (Matching, step 3) may read of a mail or SMS: its text
// with every code replaced by `[code]` and every link by `[link]`, so neither a code nor a
// sign-in URL leaves the service.

/** A URL written in a text: a scheme's or a `www.` host's, up to the next space or quote. */
const URL_IN_TEXT = /(?:\b[a-z][a-z0-9+.-]*:\/\/|\bwww\.)[^\s<>"'`()[\]{}「」『』（）【】]+/giu;

const escape = (text: string) => text.replaceAll(/[.*+?^${}()|[\]\\]/gu, "\\$&");

/**
 * `text` with every link and code masked: the links fumi offered and every other URL as
 * `[link]` first, since a URL may hold a code; then each code as fumi's text wrote it
 * (`display`) and as it is typed (`value`); then any run of its digits split by spaces or
 * hyphens (`482 913`, `482-913`), wherever it stands.
 */
export function maskSource(
  text: string,
  source: {
    codes: readonly { value: string; display: string }[];
    links: readonly { url: string }[];
  },
): string {
  let masked = text;
  const longestFirst = (values: string[]) =>
    [...new Set(values.filter((value) => value !== ""))].toSorted((a, b) => b.length - a.length);
  for (const url of longestFirst(source.links.map((link) => link.url)))
    masked = masked.replaceAll(url, "[link]");
  masked = masked.replaceAll(URL_IN_TEXT, "[link]");
  for (const written of longestFirst(source.codes.flatMap((code) => [code.display, code.value])))
    masked = masked.replaceAll(written, "[code]");
  for (const value of longestFirst(source.codes.map((code) => code.value))) {
    const digits = value.replaceAll(/\D/gu, "");
    if (digits.length < 4) continue;
    const spread = new RegExp([...digits].map(escape).join("[ \\t-]?"), "gu");
    masked = masked.replaceAll(spread, "[code]");
  }
  return masked;
}
