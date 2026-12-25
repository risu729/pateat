import {
  cardFormRequestSchema,
  maskedCardFormRequest,
  type LoginObservation,
} from "@pateat/contracts";
import * as v from "valibot";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { extractCardObservation, radioGroups } from "./extract-card";

// ADR 0035 amendment of 2026-12-11: one document of a payment page described for the card
// judgement. Synthetic pages; every number below is made up.

let title = "";
beforeEach(() => {
  title = document.title;
});
afterEach(() => {
  document.body.innerHTML = "";
  document.title = title;
});

function described(): LoginObservation & { complete: boolean } {
  const result = extractCardObservation(document);
  if (!result.ok) throw new Error(result.reason);
  return result.observation;
}

/** Whether the description is one the card judgement takes, as a frame's own page. */
const judgeable = (observation: LoginObservation) =>
  v.is(cardFormRequestSchema, { version: 1, document: "frame", observation });

describe("a payment page's description (ADR 0035 amendment of 2026-12-11)", () => {
  it("describes an Oracle-like card form, its brand radio group and expiry selects included", () => {
    document.title = "Add payment method - Order 12345 - ¥3,000";
    document.body.innerHTML = `<h1>Payment for order 4567</h1>
      <form id="card">
        <div><span>Card Type</span><div>
          <label><input type="radio" name="cardType" value="VISA"> Visa</label>
          <label><input type="radio" name="cardType" value="MC"> Mastercard</label>
          <label><input type="radio" name="cardType" value="AMEX"> Amex</label>
          <label><input type="radio" name="cardType" value="JCB"> JCB</label>
        </div></div>
        <label>Card Holder Name <input id="holder" name="holder"></label>
        <label>Card Number <input id="number" name="number" inputmode="numeric" maxlength="19"></label>
        <label>Expiration Month <select id="expMonth"><option>01</option></select></label>
        <label>Expiration Year <select id="expYear"><option>2030</option></select></label>
        <label>CVN (3 or 4 digits) <input id="cvn" type="password" maxlength="4"></label>
        <label><input type="checkbox" id="save"> Save this card</label>
        <button type="submit">Pay ¥3,000</button>
      </form>`;
    const observation = described();
    expect(observation.complete).toBe(true);
    expect(observation.title).toBe("Add payment method - Order [number] - ¥[number]");
    expect(observation.headings).toEqual(["Payment for order [number]"]);
    expect(observation.candidates).toEqual([
      {
        id: "c1",
        role: "radio-group",
        label: "Card Type",
        target: { by: "name", value: "cardType" },
        group: "f1",
      },
      {
        id: "c2",
        role: "text",
        label: "Card Holder Name",
        target: { by: "id", value: "holder" },
        group: "f1",
      },
      {
        id: "c3",
        role: "text",
        label: "Card Number",
        maxLength: 19,
        inputMode: "numeric",
        target: { by: "id", value: "number" },
        group: "f1",
      },
      {
        id: "c4",
        role: "select",
        label: "Expiration Month",
        target: { by: "id", value: "expMonth" },
        group: "f1",
      },
      {
        id: "c5",
        role: "select",
        label: "Expiration Year",
        target: { by: "id", value: "expYear" },
        group: "f1",
      },
      {
        id: "c6",
        role: "password",
        label: "CVN ([number] or [number] digits)",
        maxLength: 4,
        target: { by: "id", value: "cvn" },
        group: "f1",
      },
    ]);
    expect(judgeable(observation)).toBe(true);
    // No value, choice or number of the page is in it.
    const { title: shownTitle, headings, candidates } = observation;
    expect(JSON.stringify([shownTitle, headings, candidates])).not.toMatch(
      /VISA|Mastercard|JCB|3,000|\d{3}/u,
    );
  });

  it("describes a top page whose card inputs are all in frames without candidates", () => {
    document.body.innerHTML = `<h2>Payment</h2><iframe title="Secure card input"></iframe>`;
    const observation = described();
    expect(observation.candidates).toEqual([]);
    expect(observation.complete).toBe(true);
  });

  it("carries autocomplete tokens and leaves out buttons, links, checkboxes and search boxes", () => {
    document.body.innerHTML = `<form role="search"><input name="q" type="search"></form>
      <form>
        <input id="cc" autocomplete="cc-number" placeholder="1234 1234 1234 1234">
        <input id="exp" autocomplete="cc-exp" placeholder="MM / YY">
        <input id="csc" autocomplete="cc-csc" placeholder="CVC">
        <a href="/help">Help</a><input type="checkbox" id="agree"><button>Pay</button>
      </form>`;
    const observation = described();
    expect(
      observation.candidates.map(({ role, autocomplete, placeholder }) => ({
        role,
        autocomplete,
        placeholder,
      })),
    ).toEqual([
      {
        role: "text",
        autocomplete: "cc-number",
        placeholder: "[number] [number] [number] [number]",
      },
      { role: "text", autocomplete: "cc-exp", placeholder: "MM / YY" },
      { role: "text", autocomplete: "cc-csc", placeholder: "CVC" },
    ]);
    expect(judgeable(observation)).toBe(true);
  });

  it("is incomplete only when an input that hints at a card has no locator", () => {
    // Visible names with a number locate nothing on a payment page.
    document.body.innerHTML = `<form>
      <label>Address line 1 <input></label>
      <label>Card number <input id="n"></label>
    </form>`;
    let observation = described();
    expect(observation.complete).toBe(true);
    expect(observation.candidates.map((candidate) => candidate.target)).toEqual([
      { by: "id", value: "n" },
    ]);
    document.body.innerHTML = `<form>
      <label>Card number 1 <input maxlength="4"></label><label>Card number 2 <input maxlength="4"></label>
    </form>`;
    observation = described();
    expect(observation.complete).toBe(false);
    expect(observation.candidates).toEqual([]);
    // A visible name without a number locates the input.
    document.body.innerHTML = `<form><label>Card number <input></label></form>`;
    observation = described();
    expect(observation.complete).toBe(true);
    expect(observation.candidates[0]?.target).toEqual({ by: "label", value: "Card number" });
  });

  it("puts the inputs that hint at a card first when the page holds more than it describes", () => {
    document.body.innerHTML = `<form>${Array.from(
      { length: 50 },
      (_, at) =>
        `<input name="field-${"abcdefghijklmnopqrstuvwxy"[at % 25]}${at >= 25 ? "x" : ""}">`,
    ).join("")}<input name="cardnumber"></form>`;
    const observation = described();
    expect(observation.candidates).toHaveLength(48);
    expect(observation.complete).toBe(true);
    expect(observation.candidates.at(-1)?.target).toEqual({ by: "name", value: "cardnumber" });
  });

  it("hides numbers in attribute locators that may carry an account, as a signed-in page", () => {
    document.body.innerHTML = `<form>
      <input id="member-12345678" name="taro@example.com" aria-label="Name on card">
    </form>`;
    const observation = described();
    expect(observation.candidates[0]?.target).toEqual({ by: "label", value: "Name on card" });
  });

  it("names an input by an id with a long number when nothing else does, as JP BANK CARD's", () => {
    // ADR 0035 amendment of 2026-12-25: its page's own structure, seen on 2026-12-25.
    const id = (name: string) => `vp-view-VC8403-001_RS0001_${name}`;
    const input = (name: string, length: number, as = name) =>
      `<input type="text" id="${id(name)}" name="${id(as)}" maxlength="${length}">`;
    document.body.innerHTML = `<form><table><tbody>
      <tr><th>カードの有効期限 必須</th><td>MONTH/YEAR 〔半角数字〕 ${input("month", 2)} / ${input("year", 2)}</td></tr>
      <tr><th>セキュリティコード 必須</th><td>（3桁の番号）を入力してください。 ${input("cvv2", 3)}</td></tr>
      <tr style="display:none"><th>会員番号下4桁 必須</th><td>${input("simo4", 4, "cvv2")}</td></tr>
      <tr><th>お支払い口座の口座番号下4桁 必須</th><td>${input("debitAcctNo", 4)}</td></tr>
    </tbody></table></form>`;
    const observation = described();
    expect(observation.complete).toBe(true);
    expect(observation.candidates.map((candidate) => candidate.target)).toEqual(
      expect.arrayContaining(
        ["month", "year", "cvv2"].map((name) => ({ by: "id", value: id(name) })),
      ),
    );
    // What leaves the device holds no long number.
    const sent = maskedCardFormRequest({ version: 1, document: "top", observation });
    expect(v.is(cardFormRequestSchema, sent)).toBe(true);
    expect(JSON.stringify(sent.observation.candidates)).not.toMatch(/[0-9]{4}/u);
    expect(sent.observation.candidates.map((candidate) => candidate.id)).toEqual(
      observation.candidates.map((candidate) => candidate.id),
    );
  });

  it.each(["taro12345@example.com", "taro1234@localhost", "4f9d2c7ab13e4f9d2c7ab13e12345678"])(
    "leaves out an input whose only name is %s",
    (id) => {
      document.body.innerHTML = `<form><p>カード番号 有効期限</p><input id="${id}"></form>`;
      expect(described().candidates).toEqual([]);
    },
  );

  it("leaves out an input that hints at no card and only a numbered id names", () => {
    document.body.innerHTML = `<form><label>カード番号<input id="number"></label><input id="el-7361-12"></form>`;
    const observation = described();
    expect(observation.complete).toBe(true);
    expect(observation.candidates.map((candidate) => candidate.target)).toEqual([
      { by: "id", value: "number" },
    ]);
  });
});

describe("radio groups on a payment page", () => {
  const radios = (name: string, form = true) =>
    `${form ? "<form>" : ""}<fieldset><legend>Card brand</legend>
      <label><input type="radio" name="${name}"> Visa</label>
      <label><input type="radio" name="${name}"> JCB</label></fieldset>${form ? "</form>" : ""}`;

  it("labels a group by its legend and locates it by its name", () => {
    document.body.innerHTML = radios("brand");
    expect(radioGroups(document).map(({ draft, target }) => [draft.label, target])).toEqual([
      ["Card brand", { by: "name", value: "brand" }],
    ]);
    document.body.innerHTML = `<div role="radiogroup" aria-label="Card type">
      <input type="radio" name="kind"><input type="radio" name="kind"></div>`;
    expect(radioGroups(document).map(({ draft }) => draft.label)).toEqual(["Card type"]);
  });

  it("leaves out a group it cannot name alone, shows once, or holds a token or address", () => {
    for (const html of [
      // Another element shares the name.
      `${radios("brand")}<input name="brand">`,
      // The same name in two forms.
      `${radios("brand")}${radios("brand")}`,
      // One radio button alone.
      `<form><input type="radio" name="one"></form>`,
      // Hidden or disabled.
      `<form style="display: none">${radios("brand", false)}</form>`,
      `<form><input type="radio" name="d" disabled><input type="radio" name="d" disabled></form>`,
      // A name that holds an address or a long number.
      radios("taro@example.com"),
      radios("card-123456789"),
    ]) {
      document.body.innerHTML = html;
      expect(radioGroups(document), html).toEqual([]);
    }
  });

  it("reads a document and a radio group container through the platform, whatever the page names its elements", () => {
    // A form named `getElementsByName` hides `document.getElementsByName`.
    document.body.innerHTML = `<form name="getElementsByName">${radios("brand", false)}</form>`;
    expect(Reflect.get(document, "getElementsByName")).toBeInstanceOf(HTMLFormElement);
    expect(radioGroups(document).map(({ draft, target }) => [draft.label, target])).toEqual([
      ["Card brand", { by: "name", value: "brand" }],
    ]);
    // A radio group container that is a form, with a control named `getAttribute`.
    document.body.innerHTML = `<form role="radiogroup" aria-label="Card type">
      <input type="radio" name="kind"><input type="radio" name="kind">
      <input type="hidden" name="getAttribute"></form>`;
    const form = document.querySelector("form")!;
    expect(Reflect.get(form, "getAttribute")).toBeInstanceOf(HTMLInputElement);
    expect(radioGroups(document).map(({ draft, target }) => [draft.label, target])).toEqual([
      ["Card type", { by: "name", value: "kind" }],
    ]);
  });

  it("counts a styled radio button whose label shows", () => {
    document.body.innerHTML = `<form>
      <label><input type="radio" name="brand" style="opacity: 0; position: absolute"> Visa</label>
      <label><input type="radio" name="brand" style="opacity: 0; position: absolute"> JCB</label>
    </form>`;
    expect(radioGroups(document)).toHaveLength(1);
  });
});
