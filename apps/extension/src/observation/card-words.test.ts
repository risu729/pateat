import { afterEach, describe, expect, it } from "vitest";
import {
  cardHintIn,
  cardHintInput,
  cardHintInputs,
  cardWordsIn,
  otherCardIn,
  showsCardHint,
} from "./card-words";

// ADR 0035 amendment of 2026-12-11 (「両方」): a document's local card hint. Synthetic pages.

afterEach(() => {
  document.body.innerHTML = "";
});

describe("card words", () => {
  it.each([
    "Card number",
    "cardNumber",
    "card_number",
    "CARDNUMBER",
    "cc-number",
    "CCNumber",
    "ccnum",
    "pan",
    "Expiry date",
    "expirationDate",
    "exp-month",
    "MM/YY",
    "mm / yyyy",
    "CVC",
    "cvv2",
    "CVN",
    "csc",
    "Security code",
    "Cardholder name",
    "Name on card",
    "ＣＶＶ",
    "カード番号",
    "有効期限（月）",
    "セキュリティコード",
    "ｾｷｭﾘﾃｨｺｰﾄﾞ",
    "カード名義",
    "名義人",
  ])("reads %s as a card word", (text) => {
    expect(cardWordsIn(text)).toBe(true);
  });

  it.each([
    "Company",
    "Export",
    "expert",
    "Japan",
    "Phone number",
    "Email",
    "Name",
    "Postal code",
    "cvcx",
    "panel",
    "Password",
  ])("reads no card word in %s, a word inside another word included", (text) => {
    expect(cardWordsIn(text)).toBe(false);
  });

  it("refuses a points, membership, gift, IC, My Number or bank account number", () => {
    for (const text of [
      "ポイントカード番号",
      "会員カード番号",
      "ギフトカード番号",
      "ICカード番号",
      "マイナンバーカード有効期限",
      "口座名義人",
      "Gift card number",
    ]) {
      expect(otherCardIn(text)).toBe(true);
      expect(cardHintIn([text])).toBe(false);
    }
    // Words inside other words name no other card.
    expect(otherCardIn("Basic card number")).toBe(false);
    expect(otherCardIn("logic")).toBe(false);
    expect(cardHintIn(["cardNumber", "ポイント"])).toBe(false);
    expect(cardHintIn([undefined, null, "", "Card number"])).toBe(true);
  });
});

describe("a document's card hint", () => {
  it("reads an input's autocomplete, attributes, placeholder and label", () => {
    document.body.innerHTML = `<form>
      <input id="a" autocomplete="cc-number">
      <input id="b" name="cardnumber">
      <input id="c" placeholder="MM/YY">
      <input id="d" data-testid="cvc-input">
      <label>セキュリティコード <input id="e"></label>
      <input id="f" aria-label="Name on card">
      <label for="g">カード番号</label><input id="g" type="tel">
      <select id="h" name="expMonth"><option>01</option></select>
      <input id="i" name="company">
      <input id="j" placeholder="0000 0000 0000 0000">
      <input id="k" name="email" autocomplete="email" placeholder="Card number">
      <input id="l" name="exportCode">
    </form>`;
    const hinted = (id: string) =>
      cardHintInput(document.getElementById(id) as HTMLInputElement | HTMLSelectElement);
    for (const id of ["a", "b", "c", "d", "e", "f", "g", "h"]) expect(hinted(id)).toBe(true);
    // A company, digits alone, a sign-in field and an export code hint at nothing.
    for (const id of ["i", "j", "k", "l"]) expect(hinted(id)).toBe(false);
  });

  it("takes only shown, enabled inputs, and none when there is no card word", () => {
    document.body.innerHTML = `<form>
      <input name="cardnumber" style="display: none">
      <input name="cvc" disabled>
      <input type="hidden" name="cvv">
      <input type="checkbox" name="cvv-save">
      <input name="address"><input name="ポイントカード番号">
    </form>`;
    expect(cardHintInputs(document)).toEqual([]);
    expect(showsCardHint(document)).toBe(false);
    document.body.insertAdjacentHTML("beforeend", `<input id="shown" autocomplete="cc-csc">`);
    expect(cardHintInputs(document).map((input) => input.id)).toEqual(["shown"]);
    expect(showsCardHint(document)).toBe(true);
  });

  it("reads inputs in shadow trees", () => {
    document.body.innerHTML = `<div id="host"></div>`;
    const root = document.getElementById("host")!.attachShadow({ mode: "open" });
    root.innerHTML = `<input name="card-number">`;
    expect(showsCardHint(document)).toBe(true);
  });
});
