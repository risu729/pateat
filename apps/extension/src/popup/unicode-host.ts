// How the popup writes an internationalized domain name readably: the browser gives a
// host in its ASCII form, each label of a non-ASCII name as `xn--` and its Punycode (RFC
// 3492), which says nothing to the person, so the popup shows the name decoded beside it.
// The path import keeps Node's deprecated core `punycode` module out of the resolution; the
// file is CommonJS, so it is read through its default export.
import punycode from "punycode/punycode.js";

/** The scripts written together in Japanese, Korean or Chinese, by name. */
const cjk = ["Han", "Hiragana", "Katakana", "Hangul", "Bopomofo"].map(
  (name) => [name, new RegExp(`^\\p{Script=${name}}$`, "u")] as const,
);

/** The scripts one label may hold together: one CJK language's. */
const languages = [
  ["Han", "Hiragana", "Katakana"],
  ["Han", "Hangul"],
  ["Han", "Bopomofo"],
];

/** The Japanese prolonged sound mark, of no one script, which follows a kana. */
const PROLONGED = "\u30fc";

/**
 * Whether a decoded label is shown as it is: each of its characters an ASCII digit or
 * hyphen, or of the scripts one CJK language writes together ({@link languages}: Han
 * with Hiragana and Katakana, with Hangul, or with Bopomofo), `ー` only after a kana, and
 * no combining mark left once the browser composed it. ASCII letters are never mixed with
 * those scripts in one label, as a Han `丨` or Katakana `ロ` among them can pass for a
 * Latin letter (`goog丨e.com`). Any other letter, as a non-ASCII Latin one (`ı`, `ɑ`),
 * one of a script that looks like Latin (Cyrillic `а`, Lisu `ꓮ`) or of any other script,
 * keeps the label in Punycode: a name made with it can pass for another site's.
 */
function readableLabel(label: string): boolean {
  if (/\p{M}/u.test(label)) return false;
  const found = new Set<string>();
  let letters = false;
  let previous = "";
  for (const character of label) {
    const after = previous;
    previous = character;
    if (/^[0-9-]$/u.test(character)) continue;
    if (/^[a-z]$/u.test(character)) {
      letters = true;
      continue;
    }
    if (character === PROLONGED) {
      if (!/^[\p{Script=Hiragana}\p{Script=Katakana}\u30fc]$/u.test(after)) return false;
      continue;
    }
    const script = cjk.find(([, pattern]) => pattern.test(character))?.[0];
    if (!script) return false;
    found.add(script);
  }
  if (letters && found.size) return false;
  return languages.some((allowed) => [...found].every((script) => allowed.includes(script)));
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
