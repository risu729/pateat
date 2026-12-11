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
 * Han and Bopomofo characters that pass for a Latin letter, a digit, a stroke or a
 * punctuation mark beside characters of no CJK script, as ASCII digits and hyphens
 * (`123〇6.cn` for `12306.cn`, `0120一456.jp`): those Chromium's IDN spoof checker
 * (`idn_spoof_checker.cc`) lists, `一 ㄧ 丨 乛 七 丅 十 〇 ㄒ ㄚ ㄟ ㄨ ㄩ ㄈ ㆺ ㆳ 工 ㆲ 讠 丁 丶`
 * and the ideographs it reads Kangxi radicals as, `亅 二 亠 冖 宀 巛`; Pateat adds `口` (an
 * `o` or `0`) and `乙` (a `z` or `2`).
 */
const LOOKALIKES =
  /^[\u4e00\u3127\u4e28\u4e5b\u4e03\u4e05\u5341\u3007\u3112\u311a\u311f\u3128\u3129\u3108\u31ba\u31b3\u5de5\u31b2\u8ba0\u4e01\u4e36\u4e85\u4e8c\u4ea0\u5196\u5b80\u5ddb\u53e3\u4e59]$/u;
/** The neighbours beside which a {@link LOOKALIKES} character reads as Han or Bopomofo. */
const LOOKALIKE_NEIGHBOURS = /^[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}\p{scx=Bopomofo}]$/u;

/**
 * Katakana and Han characters that pass for a slash between two characters of no Japanese
 * script (`ノ ン ソ ゾ 丶 乀 乁 丿`), as Chromium's IDN spoof checker lists them. Like
 * Chromium, a label refuses one only with such a neighbour on both sides, so a word that
 * ends in `ン` before a digit or a hyphen (`マンション123.jp`, `パン-1.jp`) stays readable.
 */
const SLASHES = /^[\u30ce\u30f3\u30bd\u30be\u4e36\u4e40\u4e41\u4e3f]$/u;
/** The neighbours beside which a {@link SLASHES} character reads as Japanese. */
const SLASH_NEIGHBOURS = /^[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}]$/u;

/**
 * Whether a character of `characters` (one label's) at `at` passes for another one
 * beside its neighbours: a {@link LOOKALIKES} character beside one outside the scripts
 * that make it read as CJK, on either side; a {@link SLASHES} character between two
 * outside the Japanese scripts. A lookalike rule is checked first, as `丶` is both.
 */
function passesForAnother(characters: readonly string[], at: number): boolean {
  const character = characters[at]!;
  const neighbours = [characters[at - 1], characters[at + 1]];
  if (LOOKALIKES.test(character))
    return neighbours.some(
      (neighbour) => neighbour !== undefined && !LOOKALIKE_NEIGHBOURS.test(neighbour),
    );
  if (SLASHES.test(character))
    return neighbours.every(
      (neighbour) => neighbour !== undefined && !SLASH_NEIGHBOURS.test(neighbour),
    );
  return false;
}

/**
 * Whether a decoded label is shown as it is: each of its characters an ASCII digit or
 * hyphen, or of the scripts one CJK language writes together ({@link languages}: Han
 * with Hiragana and Katakana, with Hangul, or with Bopomofo), `ー` only after a kana, and
 * no combining mark left once the browser composed it. ASCII letters are never mixed with
 * those scripts in one label, as a Han `丨` or Katakana `ロ` among them can pass for a
 * Latin letter (`goog丨e.com`), and one that passes for a digit, a letter or a stroke
 * never stands beside a character of another script, as an ASCII digit or hyphen
 * (`36〇.cn`), nor one that passes for a slash between two (`1ノ2.jp`; {@link
 * passesForAnother}). Any other letter, as a non-ASCII Latin one (`ı`,
 * `ɑ`), one of a script that looks like Latin (Cyrillic `а`, Lisu `ꓮ`) or of any other
 * script, keeps the label in Punycode: a name made with it can pass for another site's.
 */
function readableLabel(label: string): boolean {
  if (/\p{M}/u.test(label)) return false;
  const characters = [...label];
  if (characters.some((_, at) => passesForAnother(characters, at))) return false;
  const found = new Set<string>();
  let letters = false;
  let previous = "";
  for (const character of characters) {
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
