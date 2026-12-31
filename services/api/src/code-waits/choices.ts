import { choiceName } from "@pateat/contracts";

// The words of a mailed one-time password that is chosen, not typed (ADR 0092 amendment of
// 2026-12-31): the page shows pictures or checkboxes, and the mail names some of them. Nothing
// here is a site's: words count only by how the mail sets them apart from its sentences.

/** The mark a list writes before a word: `・`, `-`, `*`, `1.`. */
const BULLET = /^(?:[・･•‣◦*＊-]|\d{1,2}[.)．）])\s*/u;
/**
 * A heading above or between words: it opens with a mark, as `■ワンタイムパスワード`,
 * `＜絵文字＞` or `[Pictures]`, ends with a colon, or is a rule of marks alone.
 */
const HEADING = /^[■□◆◇●○◎▼▽▲△★☆※#<＜〈《【〔[［(（]|[:：]$|^[^\p{L}\p{N}]+$/u;
/** One word in quotation marks or brackets, and what may stand between two of them. */
const QUOTED =
  /[「『"\u{201C}【[［<＜〈《](?<word>[^「」『』"\u{201C}\u{201D}【】[\]［］<>＜＞〈〉《》]+)[」』"\u{201D}】\]］>＞〉》]/gu;
const BETWEEN = /^[\s、,，/／・･+＋&と-]*$/u;
const MIN_CHOSEN = 2;

/** The places of `words` among the choices, or none unless each is another choice's name. */
function places(words: readonly string[], known: ReadonlyMap<string, number>): number[] {
  const found = words.map((word) => known.get(choiceName(word)));
  const chosen = found.filter((place) => place !== undefined);
  return chosen.length === words.length &&
    chosen.length >= MIN_CHOSEN &&
    new Set(chosen).size === chosen.length
    ? chosen
    : [];
}

/** The words of a line that holds nothing but quoted ones, as 「A」 「B」 「C」. */
function quotedWords(line: string): string[] {
  const words = [...line.matchAll(QUOTED)].map(({ groups }) => groups!["word"]!);
  return words.length >= MIN_CHOSEN && BETWEEN.test(line.replaceAll(QUOTED, " ")) ? words : [];
}

/**
 * The choices a mail's `text` names as its one-time password, by their places in `choices`,
 * or none where that is not plain. Either one line holds only quoted words, or each word
 * stands on a line of its own; there must be two or more, each another choice's name. Lines of
 * their own may come in several blocks, as pictures and then numbers do, with nothing but
 * headings and empty lines between, and no other line in a block that holds one. So a word the
 * page does not show, a sentence among the words or a word given twice makes it none, and so
 * does a line after them as short as a word: a part of a password is never chosen.
 */
export function chosenIn(text: string, choices: readonly string[]): number[] {
  const known = new Map(choices.map((name, place) => [choiceName(name), place]));
  const lines = text.split(/\r\n|[\n\r\u2028\u2029]/u).map((line) => line.trim());
  const rows = lines
    .map(quotedWords)
    .filter((words) => words.some((word) => known.has(choiceName(word))));
  const wordOf = (line: string) =>
    [line, line.replace(BULLET, "")].find((word) => known.has(choiceName(word)));
  const alone = lines.map(wordOf);
  const first = alone.findIndex((word) => word !== undefined);
  if (rows.length) return rows.length === 1 && first === -1 ? places(rows[0]!, known) : [];
  if (first === -1) return [];
  // The blocks of the first and the last word, whole.
  let from = first;
  while (from > 0 && lines[from - 1]) from -= 1;
  let to = alone.findLastIndex((word) => word !== undefined);
  while (to + 1 < lines.length && lines[to + 1]) to += 1;
  const next = lines.slice(to + 1).find((line) => line !== "");
  const longest = Math.max(...choices.map((name) => name.length));
  if (next !== undefined && next.length <= longest && !HEADING.test(next)) return [];
  const words: string[] = [];
  for (let index = from; index <= to; index += 1) {
    const line = lines[index]!;
    const word = alone[index];
    if (word !== undefined) words.push(word);
    else if (line && !HEADING.test(line)) return [];
  }
  return places(words, known);
}
