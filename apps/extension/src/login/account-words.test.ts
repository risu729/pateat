import { describe, expect, it } from "vitest";
import { asksAccountDigits, fitsAccountNumber, namesAccountNumber } from "./account-words";

// ADR 0035 amendment of 2026-12-25: which words say a bank account's number, in a custom
// field's name and in an input's own texts. Synthetic names and sentences only.

describe("a custom field's name", () => {
  const says = (name: string | null) => namesAccountNumber(name, "みどり銀行");
  it.each([
    "口座番号",
    "普通口座番号",
    "普通預金口座番号",
    "貯金口座番号",
    "預金口座番号",
    "口座の番号",
    "記号番号",
    "記号・番号",
    "通帳番号",
    "通帳の記号番号",
    "ゆうちょ銀行 口座番号",
    "番号",
    "番号（ゆうちょ記号番号）",
    "番号(通常貯金)",
    "番号【普通】",
    "番号 [ゆうちょ]",
    "口座番号（普通）",
    "口座 番号",
    "Account number",
    "accountNumber",
    "account_number",
    "ACCOUNT NO.",
    "Account no.",
    "Account #",
    "Bank account #",
    "Savings account number (bank)",
    "acct num",
    "A/C No.",
    // The item's own name, whole or without its word for a bank.
    "みどり銀行口座番号",
    "みどり口座番号",
    "番号（みどり銀行）",
    "番号（みどり記号番号）",
  ])("says an account number: %s", (name) => {
    expect(says(name)).toBe(true);
  });

  it.each([
    null,
    "",
    "暗証番号",
    "口座暗証番号",
    "会員番号",
    "お客様番号",
    "お客さま番号",
    "契約者番号",
    "電話番号",
    "携帯番号",
    "カード番号",
    "支店番号",
    "銀行番号",
    "普通番号",
    "番号（会員）",
    "番号（取引用）",
    "番号（お取引番号）",
    "番号（ID）",
    "番号（秘密）",
    "番号（ご利用者番号）",
    "番号（）",
    "番号（ゆうちょ（秘密））",
    "番号（ゆうちょ",
    "口座番号（取引用）",
    "口座番号と暗唱番号",
    "口座番号・暗証番号",
    "口座番号 記号番号",
    "口座番号メモ",
    "みどり番号",
    "あおぞら銀行口座番号",
    "記号",
    "口座",
    "備考",
    "整理番号",
    "Card number",
    "Account PIN number",
    "Account password",
    "Account number passcode",
    "Account number / SSN",
    "Account note",
    "Account notes",
    "Account nominee ID",
    "Account numbers",
    "Member account number",
    "Subaccount number",
    "Routing number",
    "Phone number",
    "Number",
    "Account",
    "Account (number)",
  ])("says none: %s", (name) => {
    expect(says(name)).toBe(false);
  });

  it("takes an item's own name only when that says no other number", () => {
    expect(namesAccountNumber("Example account number", "Example Bank")).toBe(true);
    expect(namesAccountNumber("Example Bank account number", "Example Bank")).toBe(true);
    expect(namesAccountNumber("番号（みどりカード）", "みどりカード")).toBe(false);
    expect(namesAccountNumber("みどりカード番号", "みどりカード")).toBe(false);
    expect(namesAccountNumber("口座番号", "みどりカード")).toBe(true);
    // One letter left of the name could be a part of any word.
    expect(namesAccountNumber("緑口座番号", "緑銀行")).toBe(false);
    expect(namesAccountNumber("緑銀行口座番号", "緑銀行")).toBe(true);
    // Nor does a name without letters count.
    expect(namesAccountNumber("口座番号 123", "123")).toBe(false);
  });
});

describe("the kind of account number a field's name says", () => {
  const HEADING = "お支払い口座の口座番号下[number]桁";
  const symbol = [
    ["記号番号の下4桁"],
    [HEADING, "みどり銀行口座の記号番号の下[number]桁を入力してください。"],
    [HEADING, "記号番号（半角）の末尾四桁", "例）記号：[number] 番号[number]"],
    [HEADING, "記号番号の下4桁をご入力ください。"],
    [HEADING, "記号番号の下4桁を半角数字で入力"],
    [HEADING, "（記号番号の下4桁）"],
    ["通帳の記号・番号の末尾4桁"],
    ["記号と番号の下 4 桁"],
    // A row's heading and its explanation as one text.
    [`${HEADING} 必須 〔半角数字〕 通帳に記載されている記号番号の下[number]桁を入力してください。`],
  ];
  // Texts that ask for the 口座番号, or leave open which one they mean.
  const other = [
    [HEADING],
    ["Last 4 digits of your Example Bank account number"],
    ["Account number (last 4 digits)"],
    ["お支払い口座の下4桁"],
    // A sentence that excludes or refuses one of the two.
    [HEADING, "振込用の口座番号ではなく、記号番号の下[number]桁を入力してください。"],
    [HEADING, "記号番号の下[number]桁を入力してください（振込用の口座番号ではありません）。"],
    [HEADING, "記号番号ではありません。"],
    [HEADING, "記号番号の下4桁は入力しないでください"],
    [HEADING, "記号番号の下4桁とは異なります"],
    [HEADING, "記号番号の下4桁は不要です"],
    [HEADING, "記号番号の下4桁を入力するとエラーになります"],
    [HEADING, "記号番号の下4桁を入力しないでください"],
    [HEADING, "記号番号の下4桁を入力してもご利用になれます"],
    // The one for transfers, made from the other.
    [HEADING, "みどり銀行の記号番号を変換した振込用の口座番号の下4桁"],
    [HEADING, "記号番号（振込用に変換した7桁の口座番号）の下4桁"],
    [HEADING, "記号番号は口座番号に変換してください。"],
    [HEADING, "末尾の「1」を除いた記号番号の下4桁を入力してください。"],
    [HEADING, "記号番号の下4桁を入力してください。末尾の「1」は省いてください。"],
    [HEADING, "記号番号の下4桁を入力してください。※末尾の1は含めないでください"],
    // A choice, or both.
    [HEADING, "記号番号の下4桁、または口座番号の下4桁"],
    [HEADING, "記号番号の下4桁 または 口座番号の下4桁"],
    [HEADING, "口座番号の下4桁、記号番号の下4桁"],
    [HEADING, "記号番号の下4桁 口座番号の下4桁を入力してください"],
    [HEADING, "記号番号の下4桁", "振込用の口座番号の下4桁を入力してください"],
    // The two words apart, or another word for the passbook's number.
    [HEADING, "例）記号：[number] 番号[number]"],
    [HEADING, "記号（5桁）・番号（8桁）のうち番号の下4桁"],
    [HEADING, "「記号」「番号」"],
    [HEADING, "通帳番号の下4桁"],
    ["通帳の番号の末尾4桁"],
    [],
  ];

  it.each([
    "口座番号",
    "口座の番号",
    "普通 口座番号",
    "番号（口座番号）",
    "accountNumber",
    "A/C No.",
  ])("is the one for transfers, and not taken for the passbook's: %s", (name) => {
    for (const texts of symbol) expect(fitsAccountNumber(name, texts), texts.join()).toBe(false);
    for (const texts of other) expect(fitsAccountNumber(name, texts), texts.join()).toBe(true);
  });

  it.each([
    "記号番号",
    "通帳の記号・番号",
    "番号（みどり記号番号）",
    "番号",
    "番号（普通）",
    "通帳番号",
    "口座番号（記号番号）",
    null,
  ])("may be the one asked for in any text: %s", (name) => {
    for (const texts of [...symbol, ...other])
      expect(fitsAccountNumber(name, texts), texts.join()).toBe(true);
  });
});

describe("whether an input asks for the end of a bank account's number", () => {
  const BANK = "総合口座通帳に記載されているみどり銀行口座の記号番号の下4桁を入力してください。";

  it.each([
    [["お支払い口座の口座番号下4桁 必須"], [BANK]],
    // The whole row as one label, as JP BANK CARD's page words it, with another bank.
    [
      [
        "お支払い口座の口座番号下[number]桁 必須 〔半角数字〕 総合口座通帳（通常貯金）に記載されているみどり銀行口座の記号番号の下4桁を入力してください。 例）記号：[number] 番号[number] ⇒「[number]」を入力",
      ],
      [BANK],
    ],
    [["記号番号の下 4 桁"], ["記号番号の下 4 桁"]],
    [["お客様の口座番号の下[number]桁"], ["お客様の口座番号の下[number]桁"]],
    [["通帳の番号の末尾四桁"], ["通帳の番号の末尾四桁"]],
    [["口座番号（下4桁）"], [BANK]],
    // The explanation may mention another number where the label names the account.
    [["口座番号下4桁"], ["口座番号下4桁", "カード番号の下4桁ではありません。"]],
    [["カードのお支払い口座下4桁"], ["カードのお支払い口座下4桁"]],
    [["口座番号（下4桁）"], ["口座番号（下4桁）"]],
    // How to write it is no other question.
    [["〔半角数字〕", "必須"], [BANK]],
    [["必須", "口座番号下4桁"], [BANK]],
    // A label that says nothing of it, or none.
    [["下4桁"], ["下4桁", BANK]],
    [[], [BANK]],
    [[], ["Last 4 digits of the bank account your card is paid from"]],
    [["Last 4 digits of your card's bank account"], ["Last 4 digits of your bank account"]],
    [["Account number (last 4 digits)"], ["Account number (last 4 digits)"]],
    [["Last four digits"], ["Last four digits of the account"]],
  ] as [string[], string[]][])("takes %j with %j", (labels, texts) => {
    expect(asksAccountDigits({ labels, texts })).toBe(true);
  });

  it.each([
    ["no text", [], []],
    ["a text that names no account", ["下4桁"], ["下4桁", "みどり銀行"]],
    ["an account it does not mean", ["下4桁"], ["口座番号ではありません。下4桁"]],
    ["a member number's end", ["会員番号下4桁"], ["会員番号下4桁", BANK]],
    ["a card number's end", ["カード番号下4桁"], ["カード番号下4桁", BANK]],
    ["a card's end", ["カードの末尾4桁"], [BANK]],
    ["a card's end past a note", ["カード番号（半角数字）の下４桁"], [BANK]],
    ["a phone number's end beside the account", ["口座のある方の電話番号下4桁"], [BANK]],
    ["a member number", ["会員番号"], [BANK]],
    ["an account a label excludes", ["口座番号ではなく会員番号"], [BANK]],
    ["a customer number", ["お客様番号"], [BANK]],
    ["a member number's end in an unlabelled text", [], ["会員番号下4桁", BANK]],
    ["a card number in English", ["Card number"], ["Card number", "The bank account it is for"]],
    ["a card's end in English", ["Last 4 digits of your credit card"], ["Your bank account"]],
    ["a card number's end in English", ["Card number (last 4 digits)"], ["Your bank account"]],
    ["a member's own number", ["Member account number"], ["Member account number"]],
    ["other counts of digits", ["口座番号の下3桁"], ["口座番号の下3桁"]],
    ["six digits", ["口座番号"], ["口座番号の末尾6桁"]],
    ["three digits in English", [], ["Last 3 digits of your account number"]],
    ["a post code's end", ["口座開設時の郵便番号の下4桁"], [BANK]],
    ["a birth date's end", ["口座名義人の生年月日の下4桁"], [BANK]],
    ["a receipt number's end", ["口座振替の受付番号の下4桁"], [BANK]],
    ["the holder's phone number", [], ["Last 4 digits of the account holder's phone number"]],
    [
      "the holder's other number in a label",
      ["Last 4 digits of account holder's Social Security number"],
      ["Last 4 digits of your bank account"],
    ],
    ["first digits said otherwise", ["口座番号の頭4桁"], [BANK]],
    ["a secret word", ["口座の合言葉"], [BANK]],
    ["an amount beside an account shown", ["引き落とし金額"], ["口座番号下4桁：[number]", BANK]],
    ["an account's end only shown", [], ["ご登録口座：口座番号下4桁 [number]"]],
    ["digits shown past a bracket", [], ["引き落とし金額 口座番号（下4桁）：[number]"]],
    ["digits shown in a bracket", [], ["口座番号下4桁（[number]）"]],
    ["digits shown in a sentence", [], ["口座番号の下4桁は[number]です"]],
    ["digits shown in English", [], ["Account number (last 4 digits): [number]"]],
    [
      "another number's end in brackets",
      ["SSN (last 4 digits)"],
      ["Or enter the last 4 digits of your account number"],
    ],
    ["the account's holder", ["口座名義（カナ）"], [BANK]],
    [
      "another number that an explanation offers the account for",
      ["Last 4 digits of your SSN"],
      ["Or enter the last 4 digits of your account number"],
    ],
    ["a card not the account", ["カード番号ではなく口座の下4桁"], [BANK]],
    ["a whole account number", ["口座番号"], ["口座番号", "みどり銀行の口座"]],
    ["an account's PIN", ["口座の暗証番号"], [BANK]],
    ["an account's PIN in English", ["Bank account PIN"], ["Last 4 digits of the account"]],
    ["an account number's first digits", ["口座番号の上4桁"], [BANK]],
    ["the end of its holder's phone number", ["口座名義人の電話番号（下4桁）"], [BANK]],
    ["a card's last digits", ["Card - last 4 digits"], ["Your bank account"]],
  ] as [string, string[], string[]][])("takes no %s", (_name, labels, texts) => {
    expect(asksAccountDigits({ labels, texts })).toBe(false);
  });
});
