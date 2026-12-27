import type { ObservedCandidate } from "@pateat/contracts";
import { describe, expect, it } from "vitest";
import { cardNameFormat, cardNamePart } from "./card-name-input";

// ADR 0035 amendment of 2026-12-27: a holder name's half and script by the input's words.

type Words = Partial<ObservedCandidate>;
const input = (words: Words) => ({ target: { by: "id" as const, value: "holder" }, ...words });
const byId = (value: string) => ({ by: "id" as const, value });

describe("two inputs of one holder name", () => {
  it.each<[string, Words, Words, string | undefined]>([
    [
      "Yahoo! Shopping's kana",
      { label: "姓", placeholder: "セイ", target: byId("card-holder-kana-last-name") },
      { label: "名", placeholder: "メイ", target: byId("card-holder-kana-first-name") },
      "kana",
    ],
    [
      "JAL's Latin letters under kana labels",
      { label: "セイ", placeholder: "例：OOZORA", autocomplete: "cc-family-name" },
      { label: "メイ", placeholder: "例：TABITO", autocomplete: "cc-given-name" },
      undefined,
    ],
    ["English labels", { label: "Last name" }, { label: "First name" }, undefined],
    ["labels in kanji", { label: "姓" }, { label: "名" }, undefined],
    ["kana labels", { label: "セイ" }, { label: "メイ" }, "kana"],
    ["kana in brackets", { label: "姓（セイ）" }, { label: "名（メイ）" }, "kana"],
    ["kana marked required", { label: "セイ（必須）" }, { label: "メイ（必須）" }, "kana"],
    [
      "kana after the field's name",
      { label: "カード名義人名（姓・カナ）" },
      { label: "カード名義人名（名・カナ）" },
      "kana",
    ],
    [
      "half-width kana",
      { label: "名義 セイ（半角カナ）" },
      { label: "名義 メイ（半角カナ）" },
      "half-kana",
    ],
    ["half-width labels", { label: "ｾｲ" }, { label: "ﾒｲ" }, "half-kana"],
    ["hiragana", { label: "せい" }, { label: "めい" }, "hiragana"],
    [
      "an example in kanji",
      { label: "姓", placeholder: "山田" },
      { label: "名", placeholder: "太郎" },
      "kanji",
    ],
    [
      "an example in brackets",
      { label: "姓", placeholder: "（例）ヤマダ" },
      { label: "名", placeholder: "（例）タロウ" },
      "kana",
    ],
    [
      "an instruction, which is no example",
      { label: "姓", placeholder: "姓を入力してください" },
      { label: "名", placeholder: "名を入力してください" },
      undefined,
    ],
    [
      "the width alone",
      { label: "姓", placeholder: "半角" },
      { label: "名", placeholder: "半角" },
      undefined,
    ],
    [
      "the ids alone",
      { label: "カード名義", target: byId("holderLastNameKana") },
      { label: "カード名義", target: byId("holderFirstNameKana") },
      "kana",
    ],
    ["romanized ids", { target: byId("cardNameSei") }, { target: byId("cardNameMei") }, undefined],
  ])("tells each half and its script: %s", (_name, family, given, format) => {
    expect([cardNamePart(input(family)), cardNamePart(input(given))]).toEqual(["family", "given"]);
    expect([cardNameFormat(input(family), true), cardNameFormat(input(given), true)]).toEqual([
      format,
      format,
    ]);
  });

  it.each(["カード名義", "カードの名義人", "氏名", "姓名", "Name on card", "姓 / 名"])(
    "tells no half from %s",
    (label) => {
      expect(cardNamePart(input({ label }))).toBeUndefined();
    },
  );
});

describe("one input of the whole holder name", () => {
  it.each<[string, Words, string | undefined]>([
    ["カード名義", {}, undefined],
    ["カードの名義人", { placeholder: "カードの名義人" }, undefined],
    ["カードの名義 - 必須", { placeholder: "氏名" }, undefined],
    ["カード名義 （半角ローマ字）", {}, undefined],
    ["カード名義（カナまたはローマ字）", {}, undefined],
    ["カード名義", { placeholder: "TARO YAMADA" }, undefined],
    ["Name on card", {}, undefined],
    // The label's own katakana or hiragana asks for no kana.
    ["カードネーム", {}, undefined],
    ["カードホルダー", { placeholder: "カードホルダー" }, undefined],
    ["おなまえ", {}, undefined],
    ["カード名義", { description: "漢字は使えません" }, undefined],
    ["カード名義", { description: "カナ入力不可" }, undefined],
    ["カード名義", { description: "カナで入力してください" }, "kana"],
    ["カード名義（カナ）", {}, "kana"],
    ["カード名義", { placeholder: "ヤマダ タロウ" }, "kana"],
    ["カード名義", { placeholder: "ﾔﾏﾀﾞ ﾀﾛｳ" }, "half-kana"],
    ["カード名義（ふりがな）", {}, "hiragana"],
    ["カード名義（漢字）", {}, "kanji"],
  ])("reads the script of %s %j", (label, more, format) => {
    expect(cardNameFormat(input({ label, ...more }), false)).toBe(format);
  });
});
