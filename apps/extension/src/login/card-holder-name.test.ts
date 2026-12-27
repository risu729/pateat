import { describe, expect, it } from "vitest";
import { kanaOf } from "./card-holder-kana";
import { holderNameHalves, holderNameValue } from "./card-holder-name";

// ADR 0035 amendment of 2026-12-27: a card's holder name in the half and script a payment
// form's input asks for. Common example names only.

describe("kanaOf", () => {
  it.each([
    ["YAMADA", "ヤマダ"],
    ["Tanaka", "タナカ"],
    ["HATTORI", "ハットリ"],
    ["HOMMA", "ホンマ"],
    ["NAMBA", "ナンバ"],
    // Latin letters drop the long vowel of these.
    ["SATO", "サトウ"],
    ["ITO", "イトウ"],
    ["OTA", "オオタ"],
    ["KONDO", "コンドウ"],
    ["HONJO", "ホンジョウ"],
    // Two names alike: the more common one, unless the word writes its long vowel.
    ["ONO", "オノ"],
    ["OHNO", "オオノ"],
    ["OONO", "オオノ"],
    ["OUCHI", "オオウチ"],
    ["OCHI", "オチ"],
    ["SATOH", "サトウ"],
    ["SATŌ", "サトウ"],
    ["INOUE", "イノウエ"],
    ["KODAMA", "コダマ"],
    ["OHYAMA", "オオヤマ"],
    ["TOHYAMA", "トオヤマ"],
    ["CHUJO", "チュウジョウ"],
    ["KUNICHIKA", "クニチカ"],
    // Kunrei spellings.
    ["HUZII", "フジイ"],
    ["TUTIYA", "ツチヤ"],
  ])("reads the family name %s as %s", (word, kana) => {
    expect(kanaOf(word, "family")).toBe(kana);
  });

  it.each([
    ["TARO", "タロウ"],
    ["HANAKO", "ハナコ"],
    ["ICHIRO", "イチロウ"],
    ["HIRO", "ヒロ"],
    ["MASAHIRO", "マサヒロ"],
    ["KOKORO", "ココロ"],
    ["KENZO", "ケンゾウ"],
    ["SHOTA", "ショウタ"],
    ["RYOKO", "リョウコ"],
    ["RYUJI", "リュウジ"],
    ["SHUNSUKE", "シュンスケ"],
    ["SHUHEI", "シュウヘイ"],
    ["YUTO", "ユウト"],
    ["YUKI", "ユキ"],
    ["YUUKI", "ユウキ"],
    ["KOTARO", "コウタロウ"],
    ["YOUSUKE", "ヨウスケ"],
    ["KENICHI", "ケンイチ"],
    ["SHINYA", "シンヤ"],
    ["JUN'ICHI", "ジュンイチ"],
    ["JUN\u2019ICHI", "ジュンイチ"],
    ["YU", "ユウ"],
    ["TAKU", "タク"],
  ])("reads the given name %s as %s", (word, kana) => {
    expect(kanaOf(word, "given")).toBe(kana);
  });

  it.each(["SMITH", "LEE", "XAVIER", "", "4", "山田"])("reads no Japanese name in %j", (word) => {
    expect(kanaOf(word, "family")).toBeUndefined();
    expect(kanaOf(word, "given")).toBeUndefined();
  });
});

describe("holderNameHalves", () => {
  it.each([
    ["TARO YAMADA", "YAMADA", "TARO"],
    ["YAMADA TARO", "YAMADA", "TARO"],
    ["  taro   yamada ", "yamada", "taro"],
    ["ＴＡＲＯ　ＹＡＭＡＤＡ", "YAMADA", "TARO"],
    ["SATO YUKI", "SATO", "YUKI"],
    ["YAMADA, TARO", "YAMADA", "TARO"],
    ["YAMADA/TARO", "YAMADA", "TARO"],
    ["MR TARO YAMADA", "YAMADA", "TARO"],
    ["Mr. Taro Yamada", "Yamada", "Taro"],
    // Neither word, or both, is a common family name: given name first, as on a card.
    ["JOHN SMITH", "SMITH", "JOHN"],
    ["HARA MORI", "MORI", "HARA"],
    ["JOHN Q SMITH", "SMITH", "JOHN Q"],
    ["山田 太郎", "山田", "太郎"],
    ["ﾔﾏﾀﾞ ﾀﾛｳ", "ヤマダ", "タロウ"],
  ])("splits %j", (stored, family, given) => {
    expect(holderNameHalves(stored)).toMatchObject({ family, given });
  });

  it.each(["YAMADA", "", "山田太郎", ", TARO"])("does not split %j", (stored) => {
    expect(holderNameHalves(stored)).toBeUndefined();
  });
});

describe("holderNameValue", () => {
  const name = "TARO YAMADA";
  it.each([
    [name, {}, name],
    ["  TARO YAMADA ", {}, name],
    [name, { part: "family" }, "YAMADA"],
    [name, { part: "given" }, "TARO"],
    [name, { part: "family", format: "kana" }, "ヤマダ"],
    [name, { part: "given", format: "kana" }, "タロウ"],
    [name, { format: "kana" }, "ヤマダ　タロウ"],
    [name, { format: "half-kana" }, "ﾔﾏﾀﾞ ﾀﾛｳ"],
    [name, { part: "family", format: "hiragana" }, "やまだ"],
    ["やまだ たろう", { part: "given", format: "kana" }, "タロウ"],
    ["山田 太郎", { part: "family", format: "kanji" }, "山田"],
    ["山田 太郎", { format: "kanji" }, "山田 太郎"],
  ] as const)("makes %j for %j", (stored, input, value) => {
    expect(holderNameValue(stored, input)).toBe(value);
  });

  it.each([
    ["", {}],
    ["YAMADA", { part: "family" }],
    ["YAMADA", { format: "kana" }],
    [name, { part: "family", format: "kanji" }],
    ["山田 太郎", { part: "family", format: "kana" }],
    ["JOHN SMITH", { part: "given", format: "kana" }],
    // One half that is not Japanese leaves the other out too.
    ["TARO SMITH", { part: "given", format: "kana" }],
  ] as const)("leaves the input to the person: %j for %j", (stored, input) => {
    expect(holderNameValue(stored, input)).toBeUndefined();
  });
});
