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

/** The one line of quoted words, with no more of them on the lines around it. */
function quotedPlaces(lines: readonly string[], known: ReadonlyMap<string, number>): number[] {
  const filled = lines.filter((line) => line !== "").map(quotedIn);
  const rows = filled.flatMap((row, index) =>
    row?.words.some((word) => known.has(choiceName(word))) ? [{ row, index }] : [],
  );
  const [only] = rows;
  if (!only?.row.alone || rows.length > 1) return [];
  const beside = [filled[only.index - 1], filled[only.index + 1]];
  return beside.some((other) => other?.open === only.row.open) ? [] : places(only.row.words, known);
}

/** Lines between empty ones: without the headings above them, and whether there are any. */
type Block = { headed: boolean; body: string[] };
function blocksOf(lines: readonly string[], isWord: (line: string) => boolean): Block[] {
  const blocks: string[][] = [[]];
  for (const line of lines)
    if (line === "") blocks.push([]);
    else blocks.at(-1)!.push(line);
  return blocks.map((block) => {
    const drawn = block.filter((line) => !RULE.test(line));
    const start = drawn.findIndex((line) => isWord(line) || !HEADING.test(line));
    const above = start === -1 ? drawn.length : start;
    return { headed: above > 0, body: drawn.slice(above) };
  });
}

/**
 * The choices a mail's `text` names as its one-time password, by their places in `choices`,
 * or none where that is not plain. Either one line holds only quoted words, or each word
 * stands on a line of its own; there must be two or more, each another choice's name. Lines of
 * their own may come in several blocks, as pictures and then numbers do, each with headings
 * above it. A part of a password is never chosen: a word the page does not show, any other line
 * among the words, a word given twice or quoted words on more lines make it none, and so does
 * a part before or after them whose lines are all as short as a word.
 */
export function chosenIn(text: string, choices: readonly string[]): number[] {
  const known = new Map(choices.map((name, place) => [choiceName(name), place]));
  const lines = text.split(/\r\n|[\n\r\u2028\u2029]/u).map((line) => line.trim());
  const wordOf = (line: string) =>
    [line, line.replace(BULLET, "")].find((word) => known.has(choiceName(word)));
  const isWord = (line: string) => wordOf(line) !== undefined;
  const isQuoted = (line: string) =>
    quotedIn(line)?.words.some((word) => known.has(choiceName(word))) === true;
  if (lines.some(isQuoted)) return lines.some(isWord) ? [] : quotedPlaces(lines, known);
  const blocks = blocksOf(lines, isWord).filter(({ headed, body }) => headed || body.length > 0);
  const first = blocks.findIndex(({ body }) => body.some(isWord));
  if (first === -1) return [];
  const last = blocks.findLastIndex(({ body }) => body.some(isWord));
  const words = blocks.slice(first, last + 1).flatMap(({ body }) => body);
  const longest = Math.max(...choices.map((name) => name.length));
  const short = (block: Block | undefined) =>
    block?.body.every((line) => line.length <= longest) === true;
  const filled = ({ body }: Block) => body.length > 0;
  const before = blocks.slice(0, first).findLast(filled);
  const after = blocks.slice(last + 1).find(filled);
  // A name alone above the first heading is who the mail is for.
  const cut = short(after) || (short(before) && (before!.headed || !blocks[first]!.headed));
  return cut
    ? []
    : places(
        words.map((line) => wordOf(line) ?? line),
        known,
      );
}
