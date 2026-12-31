import { cardFormRequestSchema, loginObservationSchema } from "@pateat/contracts";
import * as v from "valibot";
import { afterEach, describe, expect, it } from "vitest";
import { noteKeypadEntry } from "../page/keypad";
import { extractLoginObservation, extractSignedInObservation } from "./extract";
import { extractCardObservation } from "./extract-card";

// Read-only inputs entered on the page's software keyboard (ADR 0067 amendment of
// 2026-12-31), as each description of a page reads them. Synthetic pages.

afterEach(() => {
  document.body.innerHTML = "";
});

const pad = (attributes = "") =>
  `<div ${attributes}>${[..."8753142609"].map((digit) => `<button type="button">${digit}</button>`).join("")}</div>`;
const go = '<button id="go">次へ</button>';

type Result = ReturnType<typeof extractLoginObservation>;
/** What the service would take of a page's inputs, once its schema took the description. */
function inputs(result: Result) {
  if (!result.ok) throw new Error(result.reason);
  const { complete, candidates } = v.parse(loginObservationSchema, result.observation);
  expect(complete).toBe(true);
  return candidates.filter(({ role }) => ["text", "tel", "password", "number"].includes(role));
}

describe("a read-only input entered on the page's software keyboard", () => {
  it("is described on a login page whatever it asks for, with its keypad", () => {
    document.body.innerHTML = `<main><form><label>会員番号<input id="member" readonly></label>
      <label>暗証番号<input id="pin" type="password" readonly></label>${pad('id="keys"')}${go}</form></main>`;
    const keypad = { by: "id", value: "keys" };
    expect(inputs(extractLoginObservation())).toMatchObject([
      { role: "text", target: { by: "id", value: "member" }, keypad },
      { role: "password", target: { by: "id", value: "pin" }, keypad },
    ]);
  });

  it("is described without a keypad when nothing locates one laid over the page", () => {
    document.body.innerHTML = `<form><label>暗証番号<input id="pin" type="password" readonly></label>${go}</form>${pad()}`;
    const [pin, ...others] = inputs(extractLoginObservation());
    expect(others).toEqual([]);
    expect(pin).toMatchObject({ role: "password", target: { by: "id", value: "pin" } });
    expect(pin).not.toHaveProperty("keypad");
  });

  it("carries its place alone as a part of an identifier split over several inputs", () => {
    document.body.innerHTML = `<main><form><div>お客さま番号を入力してください。</div>
      <p>${[1, 2, 3].map((part) => `<input id="no${part}" name="kyakuNo${part}" maxlength="4" readonly>`).join("-")}</p>
      ${pad('id="keys"')}${go}</form></main>`;
    const parts = inputs(extractLoginObservation());
    expect(parts.map(({ split }) => split?.part)).toEqual([1, 2, 3]);
    expect(parts.some((part) => "keypad" in part)).toBe(false);
  });

  it("is described after the login and on a payment page, as any field there", () => {
    document.body.innerHTML = `<main><h1>ご本人様確認</h1><form><label>セキュリティコード
      <input id="code" type="password" maxlength="3" readonly></label>${pad()}${go}</form></main>`;
    expect(inputs(extractSignedInObservation())).toMatchObject([
      { role: "password", target: { by: "id", value: "code" }, maxLength: 3 },
    ]);
    const card = extractCardObservation(document);
    if (!card.ok) throw new Error(card.reason);
    expect(card.observation.candidates).toContainEqual(
      expect.objectContaining({ target: { by: "id", value: "code" } }),
    );
    expect(
      v.is(cardFormRequestSchema, {
        version: 1,
        document: "frame",
        observation: card.observation,
      }),
    ).toBe(true);
  });

  it("leaves the keys out after the login, so the form's own button stays", () => {
    const keys = [..."0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"]
      .map((key, at) => `<button type="button" id="k-${at}">${key}</button>`)
      .join("");
    document.body.innerHTML = `<main><form><input id="pin" type="password" readonly><div>${keys}</div>${go}</form></main>`;
    const result = extractSignedInObservation();
    if (!result.ok) throw new Error(result.reason);
    expect(result.observation.candidates.map(({ target }) => target.value)).toEqual(["pin", "go"]);
  });

  it("is left out of a continuation once it was entered", () => {
    document.body.innerHTML = `<main><form><input id="member" readonly value="123">
      <input id="pin" type="password">${pad('id="keys"')}${go}</form></main>`;
    noteKeypadEntry(document.querySelector("input")!);
    const known = [{ by: "id" as const, value: "member" }];
    expect(inputs(extractLoginObservation(document, known))).toMatchObject([
      { target: { by: "id", value: "pin" } },
    ]);
  });

  it("is a field that cannot be filled without the ten digits, or when it opens a picker", () => {
    for (const html of [
      `<label>会員番号<input id="member" readonly></label>`,
      `<label>来店日<input id="day" readonly aria-haspopup="dialog"></label>${pad()}`,
    ]) {
      document.body.innerHTML = `<main><form>${html}<input id="pin" type="password">${go}</form></main>`;
      expect(extractLoginObservation()).toMatchObject({
        ok: true,
        observation: { complete: false },
      });
    }
  });
});
