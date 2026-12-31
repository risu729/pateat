import { choiceName } from "@pateat/contracts";

// The words of a mailed one-time password that is chosen, not typed (ADR 0092 amendment of
// 2026-12-31): the page shows pictures or checkboxes, and the mail names some of them. Nothing
// here is a site's: words count only by how the mail sets them apart from its sentences.

/** The mark a list writes before a word: `・`, `-`, `*`, `1.`. */
const BULLET = /^(?:[・･•‣◦*＊-]|\d{1,2}[.)．）])\s*/u;
/** A heading above words: marked, as `■ワンタイムパスワード`, `＜絵文字＞` or `[Pictures]`, or `Code:`. */
const HEADING = /^[■□◆◇●○◎▼▽▲△★☆#<＜〈《【〔[［(（].*[\p{L}\p{N}]|[\p{L}\p{N}].*[:：]$/u;
/** A line drawn between parts of a mail. */
const RULE = /^(?<mark>[-=_*~―─━—＝＿])\k<mark>{2,}$/u;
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

type Quoted = { words: string[]; open: string; alone: boolean };
/** The quoted words of a line, as of 「A」 「B」 「C」, and whether it holds nothing else. */
function quotedIn(line: string): Quoted | undefined {
  const found = [...line.matchAll(QUOTED)];
  return found.length
    ? {
        words: found.map(({ groups }) => groups!["word"]!),
        open: found[0]![0][0]!,
        alone: BETWEEN.test(line.replaceAll(QUOTED, " ")),
      }
    : undefined;
}

/** Lines between empty ones: the headings above them, and the rest. */
type Block = { heads: string[]; body: string[]; lines: string[] };
function blocksOf(lines: readonly string[], isWord: (line: string) => boolean): Block[] {
  const blocks: string[][] = [[]];
  for (const line of lines)
    if (line === "") blocks.push([]);
    else if (!RULE.test(line)) blocks.at(-1)!.push(line);
  return blocks
    .filter((block) => block.length > 0)
    .map((block) => {
      const start = block.findIndex((line) => isWord(line) || !HEADING.test(line));
      const above = start === -1 ? block.length : start;
      return { heads: block.slice(0, above), body: block.slice(above), lines: block };
    });
}

/** Whether a line may be a word the page does not show: short, and no sentence or note. */
const wordish = (line: string, longest: number) =>
  line.length <= Math.max(longest * 2, 10) && !/^※|[。.!！?？]$/u.test(line);

/**
 * The one line of quoted words. None where more of them follow or stand before it, in its part
 * of the mail or the next ones, or where a word without marks stands beside it.
 */
function quotedPlaces(
  blocks: readonly Block[],
  known: ReadonlyMap<string, number>,
  longest: number,
): number[] {
  const rows = blocks.flatMap(({ lines }, block) =>
    lines.flatMap((line, index) => {
      const row = quotedIn(line);
      return row?.words.some((word) => known.has(choiceName(word))) ? [{ row, block, index }] : [];
    }),
  );
  const [only] = rows;
  if (!only?.row.alone || rows.length > 1) return [];
  const own = blocks[only.block]!.lines;
  const others = blocks
    .slice(Math.max(0, only.block - 1), only.block + 2)
    .flatMap(({ lines }) => lines)
    .filter((line) => line !== own[only.index])
    .map(quotedIn);
  const more = others.some(
    (row) =>
      row !== undefined &&
      (row.open === only.row.open ||
        (row.alone && (row.words.length > 1 || /["\u{201C}「『]/u.test(row.open)))),
  );
  // The pictures themselves may stand beside their names.
  const word = [own[only.index - 1], own[only.index + 1]].some(
    (line) =>
      line !== undefined &&
      !HEADING.test(line) &&
      !/\p{Extended_Pictographic}/u.test(line) &&
      wordish(line, longest),
  );
  return more || word ? [] : places(only.row.words, known);
}

/**
 * The choices a mail's `text` names as its one-time password, by their places in `choices`,
 * or none where that is not plain. Either one line holds only quoted words, or each word
 * stands on a line of its own; there must be two or more, each another choice's name. Lines of
 * their own may come in several blocks, as pictures and then numbers do, each with headings
 * above it. So that no part of a password is chosen, a word the page does not show, any other
 * line among the words, a word given twice or more quoted words nearby make it none, and so
 * does a part before or after them with a line that may be a word. A word that reads as a
 * sentence or as a heading cannot be told from one.
 */
export function chosenIn(text: string, choices: readonly string[]): number[] {
  const known = new Map(choices.map((name, place) => [choiceName(name), place]));
  const longest = Math.max(...choices.map((name) => name.length));
  const lines = text.split(/\r\n|[\n\r\u2028\u2029]/u).map((line) => line.trim());
  const wordOf = (line: string) =>
    [line, line.replace(BULLET, "")].find((word) => known.has(choiceName(word)));
  const isWord = (line: string) => wordOf(line) !== undefined;
  const isQuoted = (line: string) =>
    quotedIn(line)?.words.some((word) => known.has(choiceName(word))) === true;
  const blocks = blocksOf(lines, isWord);
  if (lines.some(isQuoted)) return lines.some(isWord) ? [] : quotedPlaces(blocks, known, longest);
  const first = blocks.findIndex(({ body }) => body.some(isWord));
  if (first === -1) return [];
  const last = blocks.findLastIndex(({ body }) => body.some(isWord));
  const named = blocks.slice(first, last + 1);
  // A title and what a part holds, as `■One-time password` and `＜Pictures＞`; more, or a marked
  // line under `Code:`, may be words.
  const odd = ({ heads }: Block) =>
    heads.length > 2 || (heads.length === 2 && /[:：]$/u.test(heads[0]!));
  const unsure = ({ heads, body }: Block) =>
    body.some((line) => wordish(line, longest)) || (body.length === 0 && heads.length > 1);
  // One heading alone belongs to the part under it.
  const filled = ({ heads, body }: Block) => body.length > 0 || heads.length > 1;
  const before = blocks.slice(0, first).findLast(filled);
  const after = blocks.slice(last + 1).find(filled);
  // One line above the first heading is who the mail is for.
  const name = before?.lines.length === 1 && blocks[first]!.heads.length > 0;
  if (named.some(odd) || (after && unsure(after)) || (before && !name && unsure(before))) return [];
  return places(
    named.flatMap(({ body }) => body).map((line) => wordOf(line) ?? line),
    known,
  );
}
