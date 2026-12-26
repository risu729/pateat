import { describe, expect, it } from "vitest";
import { namedCards } from "./card-name";

// ADR 0035, second card amendment of 2026-12-25: which card the page's host and the login
// item's name decide. The first case is the owner's example; every other name is made up.

const named = (origin: string, login: string, cards: string[]) =>
  namedCards({ origin, login, cards })
    .filter(({ other }) => !other)
    .map(({ at }) => cards[at]);

describe("the cards a host and a login's name name", () => {
  it.each<[string, string, string, string[], string[]]>([
    [
      "the owner's example",
      "https://www.jp-bank-card.jp",
      "JP BANKカードWEB",
      ["Example Visa", "JP BANK ALente (Visa)", "Bank of Example"],
      ["JP BANK ALente (Visa)"],
    ],
    [
      "one word on every side",
      "https://card.zentora.example",
      "Zentora card",
      ["Zentora Gold", "Kalmio"],
      ["Zentora Gold"],
    ],
    [
      "any letter case and full width",
      "https://ZENTORA.example",
      "ｚｅｎｔｏｒａ",
      ["ZeNtOrA"],
      ["ZeNtOrA"],
    ],
    [
      "words written as one on one side",
      "https://zentorapay.example",
      "Zentora Pay",
      ["ZENTORA PAY Visa"],
      ["ZENTORA PAY Visa"],
    ],
    [
      "a generic word written onto the name",
      "https://zentoracard.example",
      "Zentora",
      ["Zentora Mastercard"],
      ["Zentora Mastercard"],
    ],
    [
      "Japanese in an internationalized host",
      "https://xn--eckwd4c7c.example",
      "ドメインカード",
      ["ドメインゴールド", "ドメイン 一般カード", "他行"],
      ["ドメイン 一般カード"],
    ],
    [
      "a subdomain that names the company",
      "https://zentora.issuer.example",
      "Zentora",
      ["Zentora", "Kalmio"],
      ["Zentora"],
    ],
    [
      "two cards",
      "https://zentora.example",
      "Zentora",
      ["Zentora A", "Zentora B"],
      ["Zentora A", "Zentora B"],
    ],
    // Both names of the host decide together, so a card of either is one more match.
    [
      "two phrases of the host",
      "https://zentora.kalmio.example",
      "Zentora Kalmio",
      ["Zentora", "Kalmio"],
      ["Zentora", "Kalmio"],
    ],
    // "example bank" is shared, so "example" or "bank" alone names nothing.
    [
      "the longest shared phrase only",
      "https://zentora-bank.example",
      "Zentora Bank",
      ["Zentora Travel", "Kalmio Bank"],
      [],
    ],
    ["a part of a word", "https://zentora.example", "Zentora", ["Zentorado", "Azentora"], []],
    ["a name the login lacks", "https://zentora.example", "Kalmio", ["Zentora", "Kalmio"], []],
    ["a name the host lacks", "https://pay.example", "Kalmio", ["Kalmio"], []],
    ["generic words alone", "https://card.web.example", "Card WEB", ["Card WEB"], []],
    ["a weak word alone", "https://bank.example", "Bank", ["Bank"], []],
    ["a weak word beside a generic one", "https://my-bank.example", "My Bank", ["My Bank"], []],
    ["one letter", "https://z.example", "Z", ["Z"], []],
    ["the public suffix", "https://zentora.co.jp", "co.jp", ["co.jp"], []],
    // A generic word ends a phrase, so "zentora gold" is none of this host's.
    [
      "each side of a generic word by itself",
      "https://zentora-card-gold.example",
      "Zentora Gold",
      ["Zentora Travel", "Kalmio Gold"],
      ["Zentora Travel"],
    ],
    ["an IP address", "https://192.0.2.1", "192", ["192"], []],
    ["a host without a site", "https://localhost", "localhost", ["localhost"], []],
    ["no origin", "zentora", "zentora", ["zentora"], []],
    ["no card", "https://zentora.example", "Zentora", [], []],
    ["empty names", "https://zentora.example", "", ["", "Zentora"], []],
    [
      "a card network beside the issuer",
      "https://zentora-visa.example",
      "Zentora Visa",
      ["Kalmio Visa", "Zentora Visa"],
      ["Zentora Visa"],
    ],
    [
      "part of a card network's name in a company's",
      "https://zentora-express.example",
      "Zentora Express",
      ["Kalmio American Express", "Zentora Express"],
      ["Zentora Express"],
    ],
  ])("%s", (_name, origin, login, cards, expected) => {
    expect(named(origin, login, cards)).toEqual(expected);
  });

  // A card network names no issuer: each text holds it on a host, in a login and in a card.
  it.each<[string, string, string]>([
    ["https://my.jcb.co.jp", "My JCB", "楽天カード JCB"],
    ["https://www.americanexpress.com", "American Express", "Saison American Express"],
    ["https://american-express.example", "American Express", "Saison American Express"],
    ["https://american-express.example", "American", "Saison American Express"],
    ["https://amex.example", "AMEX", "Zentora Amex"],
    ["https://visa.example", "VISAカード", "Zentora Visa"],
    ["https://visa-jcb.example", "Visa JCB", "Zentora Visa JCB"],
    ["https://jcb-gold.example", "JCB Gold", "楽天カード JCB Gold"],
    ["https://mastercard.example", "Mastercard", "Zentora Mastercard"],
    ["https://master-card.example", "Master Card", "Zentora MasterCard"],
    ["https://dinersclub.example", "Diners Club", "Zentora Diners Club"],
    ["https://diners.example", "Diners", "Zentora Diners Club"],
    ["https://discover.example", "Discover", "Zentora Discover"],
    ["https://unionpay.example", "Union Pay", "Zentora UnionPay"],
    ...[
      "ビザ",
      "ヴィザ",
      "マスターカード",
      "ジェーシービー",
      "アメリカン・エキスプレス",
      "アメリカン・エクスプレス",
      "アメックス",
      "ダイナースクラブ",
      "ダイナース",
      "ディスカバー",
      "ユニオンペイ",
      "銀聯",
      "中国銀聯",
    ].map((name): [string, string, string] => [
      `https://${name.replace("・", "-")}.example`,
      name,
      `Zentora ${name}`,
    ]),
  ])("reads no issuer in a card network's name (%s)", (origin, login, card) => {
    expect(namedCards({ origin, login, cards: [card, login] })).toEqual([]);
  });

  it.each<[string, string, string, string, boolean]>([
    ["a bank", "https://rakuten-card.example", "Rakuten", "Rakuten Bank デビット", true],
    ["a bank in Japanese", "https://paypay-card.example", "PayPay", "PayPay銀行 Visa", true],
    ["a trust bank", "https://zentora.example", "Zentora", "Zentora信託銀行", true],
    ["securities", "https://zentora.example", "Zentora", "Zentora証券 カード", true],
    ["securities in English", "https://zentora.example", "Zentora", "Zentora Securities", true],
    ["an insurer", "https://zentora.example", "Zentora", "Zentora 損害保険", true],
    ["an insurer in English", "https://zentora.example", "Zentora", "Zentora Insurance", true],
    ["a wallet", "https://zentora.example", "Zentora", "Zentora ペイ", true],
    ["a credit union", "https://zentora.example", "Zentora", "Zentora信用金庫", true],
    ["a finance company", "https://zentora.example", "Zentora", "Zentora Finance", true],
    ["none", "https://zentora.example", "Zentora", "Zentora Gold UnionPay", false],
    ["one the login names", "https://zentora.example", "Zentora Bank", "Zentora Bank", false],
    ["one the host names", "https://zentora-bank.example", "Zentora", "Zentora Bank", false],
    [
      "one the host names in English",
      "https://zentora-bank.example",
      "Zentora",
      "Zentora銀行",
      false,
    ],
    [
      "none where the host names a bank",
      "https://zentora-bank.example",
      "Zentora",
      "Zentora Card (Visa)",
      true,
    ],
    [
      "none where the login names a bank",
      "https://zentora.example",
      "Zentora 銀行",
      "Zentora",
      true,
    ],
    ["one within the host's word", "https://paypay-card.example", "PayPay", "PayPay ペイ", false],
    [
      "the owner's example",
      "https://www.jp-bank-card.jp",
      "JP BANKカードWEB",
      "JP BANK ALente (Visa)",
      false,
    ],
  ])("tells a card of another kind of company: %s", (_name, origin, login, card, other) => {
    expect(namedCards({ origin, login, cards: ["Kalmio", card] })).toEqual([{ at: 1, other }]);
  });

  it("needs the name in all three, for every mix of two made-up companies", () => {
    const texts = ["", "Zentora", "Kalmio", "Zentora Kalmio"];
    const hosts = ["card", "zentora", "kalmio", "zentora-kalmio"];
    for (const [h, host] of hosts.entries())
      for (const [l, login] of texts.entries())
        for (const [c, card] of texts.entries()) {
          // Bits: 1 Zentora, 2 Kalmio. Both together are one phrase, which only a card with
          // both holds.
          const shared = h & l;
          const expected = shared !== 0 && (c & shared) === shared;
          expect([host, login, card, named(`https://${host}.example`, login, [card])]).toEqual([
            host,
            login,
            card,
            expected ? [card] : [],
          ]);
        }
  });

  it("leaves the cards' order and each other card out of the decision", () => {
    const cards = ["Kalmio", "Zentora", "Visa"];
    for (let turn = 0; turn < cards.length; turn += 1) {
      cards.push(cards.shift()!);
      expect(named("https://zentora.example", "Zentora", cards)).toEqual(["Zentora"]);
    }
  });
});
