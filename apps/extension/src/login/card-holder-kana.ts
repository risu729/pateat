// A Japanese name written in Latin letters, read in katakana (ADR 0035 amendment of
// 2026-12-27). Latin letters mostly drop a long vowel (SATO for サトウ), so common names are
// looked up first; the reading of any other is a guess the person sees in the form.

const rows: readonly [consonant: string, kana: string][] = [
  ["", "アイウエオ"],
  ["K", "カキクケコ"],
  ["S", "サシスセソ"],
  ["T", "タチツテト"],
  ["N", "ナニヌネノ"],
  ["H", "ハヒフヘホ"],
  ["M", "マミムメモ"],
  ["R", "ラリルレロ"],
  ["G", "ガギグゲゴ"],
  ["Z", "ザジズゼゾ"],
  ["D", "ダヂヅデド"],
  ["B", "バビブベボ"],
  ["P", "パピプペポ"],
];
/** The two-letter sounds of small ャ, ュ and ョ: the letters before A, U and O. */
const glides: readonly [consonants: string, kana: string][] = [
  ["KY", "キ"],
  ["SH SY", "シ"],
  ["CH TY", "チ"],
  ["NY", "ニ"],
  ["HY", "ヒ"],
  ["MY", "ミ"],
  ["RY", "リ"],
  ["GY", "ギ"],
  ["J ZY JY", "ジ"],
  ["BY", "ビ"],
  ["PY", "ピ"],
];
const syllables = new Map<string, string>([
  ...rows.flatMap(([consonant, kana]) =>
    [..."AIUEO"].map((vowel, at): [string, string] => [consonant + vowel, kana[at]!]),
  ),
  ...glides.flatMap(([consonants, kana]) =>
    consonants
      .split(" ")
      .flatMap((consonant) =>
        [..."AUO"].map((vowel, at): [string, string] => [consonant + vowel, kana + "ャュョ"[at]!]),
      ),
  ),
  ["SHI", "シ"],
  ["CHI", "チ"],
  ["TSU", "ツ"],
  ["FU", "フ"],
  ["JI", "ジ"],
  ["YA", "ヤ"],
  ["YU", "ユ"],
  ["YO", "ヨ"],
  ["WA", "ワ"],
  ["SHE", "シェ"],
  ["CHE", "チェ"],
  ["JE", "ジェ"],
]);

/** `word` read letter by letter, or undefined when a part of it is no Japanese sound. */
function spelled(word: string): string | undefined {
  const letters = word
    .normalize("NFD")
    .toUpperCase()
    // A line or circumflex over a vowel makes it long: Ō is OU, Ū is UU.
    .replaceAll(/O[\u0302\u0304]/gu, "OU")
    .replaceAll(/U[\u0302\u0304]/gu, "UU")
    // OH before a consonant or at the end is a long O: OHNO, SATOH.
    .replace(/^OH(?![AIUEO])/u, "OO")
    .replaceAll(/OH(?![AIUEO])/gu, "OU");
  let kana = "";
  for (let at = 0; at < letters.length;) {
    const size = [3, 2, 1].find((length) => syllables.has(letters.slice(at, at + length)));
    if (size !== undefined) {
      kana += syllables.get(letters.slice(at, at + size))!;
      at += size;
      continue;
    }
    const rest = letters.slice(at);
    if (/^N(?:['\u2019-]|(?![AIUEOY]))/u.test(rest) || /^M(?=[BMP])/u.test(rest)) {
      kana += "ン";
      at += /^N['\u2019-]/u.test(rest) ? 2 : 1;
    } else if (/^(?:([KSTPGZDB])\1|TCH)/u.test(rest)) {
      kana += "ッ";
      at += 1;
    } else return undefined;
  }
  return kana || undefined;
}

/** A reading without its long vowels, as Latin letters mostly write it. */
const short = (kana: string) =>
  kana
    .replaceAll(/([オコソトノホモヨロゴゾドボポョ])[ウオ]+/gu, "$1")
    .replaceAll(/([ウクスツヌフムユルグズヅブプュ])ウ/gu, "$1");

/**
 * Common family names by reading, the more common of two alike in Latin letters first. One
 * that is as common a given name (イズミ, ミナミ, ユウキ) is left out, as it would tell a
 * card's family name wrongly (`commonFamilyName`).
 */
const familyNames = `
サトウ スズキ タカハシ タナカ イトウ ワタナベ ヤマモト ナカムラ コバヤシ カトウ ヨシダ ヤマダ ササキ ヤマグチ
マツモト イノウエ キムラ ハヤシ サイトウ シミズ ヤマザキ ヤマサキ モリ イケダ ハシモト アベ イシカワ ヤマシタ
ナカジマ ナカシマ イシイ オガワ マエダ オカダ ハセガワ フジタ ゴトウ コンドウ ムラカミ エンドウ アオキ サカモト
フクダ オオタ ニシムラ フジイ カネコ オカモト フジワラ ミウラ ナカノ ナカガワ ハラダ マツダ タケウチ オノ タムラ
ナカヤマ ワダ イシダ モリタ ウエダ ハラ ウチダ シバタ サカイ ミヤザキ ヨコヤマ タカギ アンドウ ミヤモト オオノ
コジマ タニグチ イマイ クドウ タカダ マスダ マルヤマ スギヤマ ムラタ オオツカ ニイミ コヤマ フジモト ヒラノ
カワノ コウノ ウエノ タケダ ノグチ マツオ キクチ ノムラ アライ ワタベ サノ スギモト オオニシ ハマダ イチカワ
フルカワ ミズノ コマツ シマダ コダマ キタムラ サクライ ヤスダ カワグチ ヨシカワ ニシダ ヤノ ホンダ マツイ
イワサキ クボ クボタ カワカミ カワサキ カワムラ ヒガシ ヒグチ サカグチ ツチヤ オオシマ オオイシ オオハシ オオヤマ
オオクボ オオモリ オオカワ オオバ オオサワ オオタニ オオイ オオキ オチ オオウチ オオムラ オオハラ オオエ オオサカ
オオクマ オオタケ オオヤ オオトモ オオスギ オオヌキ オオヌマ
ナイトウ ムトウ スドウ シンドウ カンドウ キドウ ホンジョウ コウダ コウヤマ コウモト トウドウ ドウモト シンジョウ ホウジョウ キトウ バンドウ トウジョウ オオヒラ トオヤマ
ホリ ホリエ ホリウチ カワイ カワダ カワシマ ナガイ ナガタ ナカタ ナカダ ナカニシ ナカザワ ナカオ ニシカワ ニシヤマ
ニシ ニシオ ニシノ キタガワ キノシタ クロダ クロキ クマガイ コニシ コイケ コイズミ サワダ シマ シブヤ
スガワラ スギウラ セキ セキグチ タカノ タカヤマ タグチ タシロ タケナカ タニ タニカワ タバタ チバ ツジ テラダ トダ
ナガノ ナリタ ノダ ハタナカ ハットリ ババ ヒラタ ヒラヤマ ヒロセ フクイ フクシマ フジサワ フジカワ ホシノ
マツウラ マツシタ マツナガ マツムラ ミヤタ ミヤシタ ミヤガワ ムカイ モチヅキ モリモト ヤギ ヤジマ ヤマウチ ヤマネ
ヤマナカ ヤマムラ ヤマカワ ヨシムラ ヨシオカ ヨシノ ワカバヤシ オカ オカザキ オカムラ オカベ オザワ オザキ オダ
アキヤマ アサノ アダチ アラキ アラカワ イイダ イイヅカ イガラシ イシハラ イシバシ イワタ イワモト ウチヤマ
エノモト カタヤマ カタオカ カマタ カンノ キシ キシモト クリハラ コンノ シオタ スエナガ ソウマ ミカミ
`
  .trim()
  .split(/\s+/u);
/**
 * Common given names with a long vowel their Latin letters drop. Names that end in ロウ or
 * ゾウ and sounds as ショウ and リュウ need no entry (`lengthened`).
 */
const givenNames = `
ユウ ユウタ ユウト ユウヤ ユウジ ユウスケ ユウマ ユウイチ ユウダイ ユウヘイ ユウゴ ユウサク ユウセイ ユウゾウ ユウコ
ユウキチ ユウイチロウ ユウジロウ ユウタロウ ユウノスケ コウ コウジ コウヘイ コウキ コウスケ コウタ コウイチ コウセイ
コウヨウ コウシ コウゾウ コウダイ コウメイ コウヤ コウサク コウタロウ コウイチロウ コウジロウ コウノスケ ソウ ソウタ
ソウマ ソウスケ ソウイチロウ ソウタロウ ソウジ ソウシ ソウイチ トオル トウマ ヨウスケ ヨウヘイ ヨウイチ ヨウコ
ヨウジ ヨウタ ヨウ ヨウイチロウ ヨウタロウ ゴウ ゴウタ ジュウロウ
`
  .trim()
  .split(/\s+/u);

const byShort = (names: readonly string[]) => Map.groupBy(names, short);
const known = { family: byShort(familyNames), given: byShort(givenNames) };

/** A reading of no common name with the long vowels its sounds nearly always have. */
function lengthened(kana: string, part: "family" | "given"): string {
  const long = kana
    .replaceAll(/ョ(?![ウオンッ])/gu, "ョウ")
    .replaceAll(/([リチキギ]ュ)(?![ウンッ])/gu, "$1ウ")
    .replaceAll(/シュ(?![ウンッカリ])/gu, "シュウ");
  // TARO, ICHIRO and KENZO, but not HIRO or KOKORO.
  return part === "given" ? long.replace(/(?<![ヒコ])ロ$|ゾ$/u, "$&ウ") : long;
}

/** Whether a word in Latin letters is a common Japanese family name. */
export function commonFamilyName(word: string): boolean {
  const kana = spelled(word);
  return kana !== undefined && known.family.has(short(kana));
}

/**
 * The katakana of one word of a Japanese name in Latin letters: a common name's reading,
 * else its letters', with a long vowel where its sounds nearly always have one. A long
 * vowel the word writes itself (OHNO, YUUKI) is kept. Undefined for a word that is not
 * Japanese, as SMITH.
 */
export function kanaOf(word: string, part: "family" | "given"): string | undefined {
  const kana = spelled(
    // KENICHI and SHINYA are ケンイチ and シンヤ: no given name holds ニャ, and few ニチ.
    part === "given" ? word.replaceAll(/(?<=[AIUEO])N(?=ICHI|Y[AUO])/giu, "N'") : word,
  );
  if (kana === undefined) return undefined;
  const alike = known[part].get(short(kana)) ?? [];
  const written = short(kana) !== kana;
  return alike.find((name) => !written || short(name) !== name) ?? lengthened(kana, part);
}
