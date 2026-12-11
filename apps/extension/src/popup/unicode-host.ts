// How the popup writes an internationalized domain name readably: the browser gives a
// host in its ASCII form, each label of a non-ASCII name as `xn--` and its Punycode (RFC
// 3492), which says nothing to the person, so the popup shows the name decoded beside it.
// The path import keeps Node's deprecated core `punycode` module out of the resolution; the
// file is CommonJS, so it is read through its default export.
import punycode from "punycode/punycode.js";

/**
 * Scripts whose letters look like Latin ones (`а` for `a`): a label with any of them
 * shows as Punycode, as a name made with them can pass for another site's.
 */
const lookalikes = /[\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Armenian}\p{Script=Cherokee}]/u;

/** Characters of no one script, as digits, hyphens and `ー`, which any label may hold. */
const shared = /[\p{Script=Common}\p{Script=Inherited}]/u;

/** The scripts a label's letters are told apart by; any other is `Other`. */
const scripts = [
  "Latin",
  "Han",
  "Hiragana",
  "Katakana",
  "Hangul",
  "Bopomofo",
  "Arabic",
  "Hebrew",
  "Thai",
  "Lao",
  "Khmer",
  "Myanmar",
  "Devanagari",
  "Bengali",
  "Gurmukhi",
  "Gujarati",
  "Tamil",
  "Telugu",
  "Kannada",
  "Malayalam",
  "Sinhala",
  "Tibetan",
  "Georgian",
  "Ethiopic",
].map((name) => [name, new RegExp(`\\p{Script=${name}}`, "u")] as const);

/**
 * The scripts one label may mix, as Chrome shows such names decoded: ASCII Latin with the
 * scripts written together in Japanese, Korean or Chinese.
 */
const combinations = [
  ["Latin", "Han", "Hiragana", "Katakana"],
  ["Latin", "Han", "Hangul"],
  ["Latin", "Han", "Bopomofo"],
];

/**
 * Whether a decoded label is shown as it is: none of its letters is of a script that
 * looks like Latin ({@link lookalikes}), and its letters are of one script, or only of
 * ASCII Latin and scripts one CJK language writes together ({@link combinations}).
 */
function readableLabel(label: string): boolean {
  if (lookalikes.test(label)) return false;
  const found = new Set<string>();
  let nonAsciiLatin = false;
  for (const character of label) {
    if (shared.test(character)) continue;
    const script = scripts.find(([, pattern]) => pattern.test(character))?.[0] ?? "Other";
    found.add(script);
    nonAsciiLatin ||= script === "Latin" && character > "\u007f";
  }
  if (found.size <= 1) return true;
  return (
    !nonAsciiLatin &&
    combinations.some((allowed) => [...found].every((script) => allowed.includes(script)))
  );
}

/**
 * `host` (ASCII, as the browser writes it) with its `xn--` labels decoded to Unicode
 * text, but only when the browser encodes that text back to `host` itself and each label
 * is readable without passing for another name ({@link readableLabel}); otherwise, as for
 * a label that does not decode or decodes to ASCII, `host` as it is.
 */
export function unicodeHost(host: string): string {
  let decoded: string;
  try {
    decoded = punycode.toUnicode(host);
  } catch {
    return host;
  }
  if (decoded === host || URL.parse(`https://${decoded}`)?.hostname !== host) return host;
  return decoded.split(".").every(readableLabel) ? decoded : host;
}
