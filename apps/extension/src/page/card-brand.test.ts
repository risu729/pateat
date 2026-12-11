import { describe, expect, it } from "vitest";
import { brandsNamed } from "./card-brand";

describe("brandsNamed", () => {
  it("reads brand names in English and Japanese, full-width ones too", () => {
    expect(brandsNamed("VISA")).toEqual(["Visa"]);
    expect(brandsNamed("ＪＣＢ")).toEqual(["JCB"]);
    expect(brandsNamed("マスターカード")).toEqual(["Mastercard"]);
    expect(brandsNamed("American Express")).toEqual(["Amex"]);
    expect(brandsNamed("ダイナースクラブ")).toEqual(["Diners Club"]);
    expect(brandsNamed("銀聯")).toEqual(["UnionPay"]);
  });

  it("names no brand inside another word, and every brand a text lists", () => {
    expect(brandsNamed("revisable")).toEqual([]);
    expect(brandsNamed("mastermind")).toEqual([]);
    expect(brandsNamed("Visa / Mastercard / JCB")).toEqual(["Visa", "Mastercard", "JCB"]);
  });
});
