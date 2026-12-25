import { describe, expect, it } from "vitest";
import { bankNameStands } from "./bank-name";

// ADR 0035 amendment of 2026-12-25: whether a vault item's name is the bank one input's own
// text names. Synthetic sentences; the bank names are public ones, and no digit is real.

const POST =
  "総合口座通帳（通常貯金）に記載されているゆうちょ銀行口座の記号番号の下[number]桁を入力してください。";

describe("bankNameStands", () => {
  it.each([
    ["ゆうちょ銀行", POST],
    ["ゆうちょ", "ゆうちょの口座番号"],
    // NFKC, spaces and case make no difference, on either side.
    ["ﾕｳﾁﾖ銀行", "ユウチヨ銀行の口座番号"],
    ["ゆうちょ　銀行", POST],
    ["ゆうちょ銀行", "ゆうちょ 銀行 口座"],
    ["example bank", "Last [number] digits of your Example Bank account"],
    ["EXAMPLE  BANK", "the example bank account number"],
    ["ExampleBank", "from Example Bank."],
    ["みずほ銀行", "お支払い口座（みずほ銀行）の下[number]桁"],
    ["みずほ銀行", "「みずほ銀行」"],
    ["みずほ銀行", "みずほ銀行"],
    ["りそな銀行", "または りそな銀行 の口座"],
    ["Example Bank", "Example Bank's account number"],
    ["Example Bank", "Example Bank, last digits"],
    // The first place is another bank's, the second its own.
    ["三井住友", "三井住友信託銀行または三井住友の口座"],
    // A name with a generic word in it stays a name.
    ["新生銀行", "新生銀行の口座番号"],
    ["Personal Example", "your personal example account"],
    // A name with characters a pattern reads as its own.
    ["Bank (A+B)", "your bank (a+b) account"],
  ])("finds %s in: %s", (name, text) => {
    expect(bankNameStands(name, [text])).toBe(true);
  });

  it.each([
    ["another bank", "みずほ銀行", POST],
    ["no text", "ゆうちょ銀行", ""],
    ["the start of a longer name", "三井住友", "三井住友信託銀行の口座番号"],
    ["the start of a longer name past a space", "三井住友", "三井住友 信託銀行の口座番号"],
    ["the start of a longer kanji name", "みずほ", "みずほ銀行の口座番号"],
    ["the end of a longer name", "東京銀行", "新東京銀行の口座番号"],
    ["the end of a longer katakana name", "アース銀行", "ホシアース銀行の口座"],
    ["the end of a longer hiragana name", "ちょ銀行", POST],
    ["the end of a longer Latin name", "Example Bank", "your North Example Bank account"],
    ["a part of a Latin word", "Example", "your Examples account"],
    ["the start of a longer Latin name", "Example", "your Example Trust account"],
    ["a name joined by a hyphen before", "Example Bank", "Pre-Example Bank account"],
    ["a name joined by a hyphen after", "Example", "your Example-Direct account"],
    ["a name joined by an ampersand before", "Example Bank", "Smith & Example Bank account"],
    ["a name joined by an ampersand after", "Example", "your Example & Sons account"],
    ["another bank than the one meant", "みずほ銀行", "みずほ銀行以外の口座"],
    ["a bank that cannot be used", "みずほ銀行", "みずほ銀行はご利用いただけません"],
    ["a bank that is not meant in English", "Example Bank", "not your Example Bank account"],
    ["a bank that English says it does not take", "Example Bank", "You can't use Example Bank"],
  ])("does not take %s (%s)", (_why, name, text) => {
    expect(bankNameStands(name, [text])).toBe(false);
  });

  it("reads each sentence and each text by itself", () => {
    expect(
      bankNameStands("ゆうちょ銀行", ["カード番号ではありません。ゆうちょ銀行の口座番号"]),
    ).toBe(true);
    expect(bankNameStands("ゆうちょ銀行", ["口座番号", POST])).toBe(true);
    // A name is never put together out of two texts.
    expect(bankNameStands("ゆうちょ銀行", ["ゆうちょ", "銀行"])).toBe(false);
    expect(bankNameStands("ゆうちょ銀行", [])).toBe(false);
  });

  it.each([
    "銀行",
    "銀行口座",
    "総合口座通帳",
    "お支払い口座",
    "口座番号",
    "ネット銀行",
    "信用金庫",
    "Bank",
    "My bank account",
    "Savings account",
    "Online banking",
    "カード",
    "お客様",
    "お客さま",
    "ご家族",
    "家族の口座",
    "引落口座",
    "お引き落とし口座",
    "給与口座",
    "給与振込口座",
    "生活費用",
    "メインバンク",
    "メイン口座",
    "ネットバンキング",
    "Main account",
    "Joint account",
    "Personal",
    "Personal bank",
    "Family savings",
    "Business checking account",
    "Salary",
    "Other bank",
  ])("takes no generic name: %s", (name) => {
    expect(bankNameStands(name, [name, `${name}の番号`, `your ${name} number`])).toBe(false);
  });

  it.each(["", "   ", "AB", "A1", "三井", "1234", "12-34", "A B"])(
    "takes no name of fewer than three letters: %s",
    (name) => {
      expect(bankNameStands(name, [name, `${name}の口座`])).toBe(false);
    },
  );
});
