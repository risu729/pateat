import { cardFormRequestSchema, type CardFormRequest } from "@pateat/contracts";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as v from "valibot";
import { extractCardObservation } from "../observation/extract-card";
import { ownInputTexts } from "../observation/input-texts";
import { findTargets } from "../page/targets";
import { asksAccountDigits, fitsAccountNumber } from "./account-words";
import { bankNameStands } from "./bank-name";
import type { CardFillInput } from "./card-fill-wire";
import { installCardFillContent } from "./content-card-fill";
import { cardFillPages, listeners, TOP } from "./content-card-fill-fixture";

// The card verification form of JP BANK CARD's member site, in its own structure as seen on
// 2026-12-26 (#2383): the paying account's input has only an id with a long number and the
// placeholder `1234`, which a hidden row's input has too. Synthetic values only; what is
// checked is every step on the device, from the description to the digits in the input.

vi.mock("wxt/browser", async () => (await import("./content-card-fill-fixture")).browserMock);
vi.mock(
  "../messaging/protocol",
  async () => (await import("./content-card-fill-fixture")).protocolMock,
);
const install = cardFillPages(installCardFillContent);

const id = (name: string) => `vp-view-VC8403-001_RS0001_${name}`;
const input = (name: string, length: number, as = name, more = "") =>
  `<input type="text" id="${id(name)}" name="${id(as)}" maxlength="${length}" ${more}>`;
const page = `<h1>カード情報の確認</h1><form>
  <input type="hidden" name="a" value="1"><input type="hidden" name="b" value="2">
  <input type="hidden" name="c" value="3">
  <table><tbody>
    <tr><th>カードの有効期限（月） 必須</th><td class="onthe_error">〔半角数字〕${input("month", 2)}</td></tr>
    <tr><th>カードの有効期限（年） 必須</th><td class="onthe_error">〔半角数字〕${input("year", 2)}</td></tr>
    <tr><th>セキュリティコード 必須</th><td class="onthe_error">〔半角数字〕${input("cvv2", 3)}</td></tr>
    <tr style="display:none"><th>会員番号下4桁 必須</th>
      <td class="onthe_error">${input("simo4", 4, "cvv2", 'placeholder="1234" disabled')}</td></tr>
    <tr id="vp_alcor_view_Logic_4"><th>お支払い口座の口座番号下4桁 必須</th>
      <td class="onthe_error">〔半角数字〕
        <div class="default_overall clearfix">${input("debitAcctNo", 4, "debitAcctNo", 'placeholder="1234"')}</div>
        <ul class="notes_list"><li>総合口座通帳（通常貯金）に記載されているゆうちょ銀行口座の記号番号の下4桁を入力してください。例）記号：11960 番号12345671⇒「5671」を入力</li></ul>
      </td></tr>
  </tbody></table>
  <button type="submit">次へ</button></form>`;
const element = (name: string) => document.getElementById(id(name)) as HTMLInputElement;
const names = ["month", "year", "cvv2", "simo4", "debitAcctNo"];

/** The description's candidate of an input: the one whose locator finds it alone. */
function candidate(name: string) {
  const described = extractCardObservation(document);
  if (!described.ok) throw new Error(described.reason);
  const observation = described.observation as CardFormRequest["observation"];
  expect(observation.complete).toBe(true);
  expect(v.is(cardFormRequestSchema, { version: 1, document: "top", observation })).toBe(true);
  return observation.candidates.find(({ target }) => {
    const found = findTargets(document, target);
    return found.length === 1 && found[0] === element(name);
  });
}
const inputs = (): CardFillInput[] => {
  const target = (name: string) => candidate(name)!.target as CardFillInput["target"];
  return [
    { field: "card-expiry", part: "month", format: "mm", target: target("month") },
    { field: "card-expiry", part: "year", format: "yy", target: target("year") },
    { field: "card-code", target: target("cvv2") },
    { field: "account-last-4", target: target("debitAcctNo") },
  ];
};

let title = "";
beforeEach(() => {
  title = document.title;
  document.title = "JP BANK カード";
  document.body.innerHTML = page;
});
afterEach(() => {
  document.title = title;
});

describe("a paying account's input that only a placeholder and a numbered id name", () => {
  it("is described once, with its row's heading, and located for itself", () => {
    expect(candidate("debitAcctNo")).toMatchObject({
      label: "お支払い口座の口座番号下[number]桁 必須",
      maxLength: 4,
    });
    expect(candidate("simo4")).toBeUndefined();
  });

  it("is taken for the bank's account digits by its own row's text", async () => {
    const { target } = candidate("debitAcctNo")!;
    install(window, TOP);
    const read = await new Promise<{ labels: string[]; texts: string[] }>((resolve) =>
      listeners.at(-1)!(
        { version: 1, type: "card.account", target },
        { id: "synthetic-extension" },
        (answer) => resolve(answer as never),
      ),
    );
    expect(read).toMatchObject(ownInputTexts(element("debitAcctNo")));
    expect(asksAccountDigits(read)).toBe(true);
    expect(bankNameStands("ゆうちょ銀行", read.texts)).toBe(true);
    // The row's heading says 口座番号, but its explanation means the passbook's number.
    expect(fitsAccountNumber("番号（ゆうちょ記号番号）", read.texts)).toBe(true);
    expect(fitsAccountNumber("口座番号", read.texts)).toBe(false);
    // The example's numbers stay in the page.
    expect(read.texts.join("\n")).not.toMatch(/11960|12345671|5671/u);
  });

  it.each(["auto", "person"] as const)("gets the digits, and no other input (%s)", async (mode) => {
    const named = inputs();
    const { result } = await install(window, TOP).fill(named, mode);
    expect(result).toEqual({ ok: true });
    expect(names.map((name) => element(name).value)).toEqual(["04", "31", "123", "", "6543"]);
  });

  it("gets nothing once the hidden row's input shows too", async () => {
    const named = inputs();
    document.querySelector<HTMLElement>("tr[style]")!.removeAttribute("style");
    element("simo4").disabled = false;
    const { result } = await install(window, TOP).fill(named, "auto");
    expect(result).toMatchObject({ ok: false });
    expect(names.map((name) => element(name).value)).toEqual(["", "", "", "", ""]);
  });
});
