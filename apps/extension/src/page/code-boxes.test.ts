import { afterEach, describe, expect, it, vi } from "vitest";
import { acceptsSecret } from "../login/inputs";
import { letterCodeBox, letterCodePage } from "./__fixtures__/letter-code-page";
import { characterMember } from "./chosen-characters";
import { letterBoxes } from "./code-boxes";
import { saysCodeSent } from "./code-page";
import { codeFieldSource } from "./code-source";
import { splitCodeInputs, splitCodeOf } from "./code-submission";
import { pageSigns, shownCodeInputs } from "./sign-in-state";
import { findTargets, visible } from "./targets";

// The boxes of a code split into one input per character that may hold letters (ADR 0027
// amendment of 2026-12-25). Synthetic values only.

afterEach(() => {
  document.body.innerHTML = "";
});

const boxesIn = (html: string) => {
  document.body.innerHTML = html;
  return [...document.querySelectorAll<HTMLInputElement>("input[maxlength='1']")];
};
const inForm = (inputs: string) => `<form>${inputs}</form>`;
const locator = (value: "4" | "5" | "6") => ({ by: "code-boxes" as const, value });

describe("the boxes of a code that may hold letters", () => {
  it("reads Steam's five unnamed boxes as the page's code", () => {
    const boxes = boxesIn(letterCodePage());
    expect(boxes).toHaveLength(5);
    for (const box of boxes) {
      expect(letterBoxes(box)).toEqual(boxes);
      expect(splitCodeOf(box, visible)).toEqual(boxes);
      expect(acceptsSecret(box, "otp")).toBe(true);
      expect(acceptsSecret(box, "password")).toBe(false);
      expect(acceptsSecret(box, "hidden")).toBe(false);
    }
    expect(splitCodeInputs(boxes[0]!, 5, visible)).toEqual(boxes);
    expect(splitCodeInputs(boxes[0]!, 6, visible)).toBeUndefined();
    expect(shownCodeInputs(document)).toEqual(boxes);
    expect(pageSigns(document).code).toBe(true);
    expect(codeFieldSource(boxes[0]!)).toBe("sent");
    expect(saysCodeSent(document)).toBe(true);
    expect(findTargets(document, locator("5"))).toEqual([boxes[0]]);
    expect(findTargets(document, locator("6"))).toEqual([]);
  });

  it("keeps reading them as they fill", () => {
    const boxes = boxesIn(letterCodePage());
    boxes[0]!.value = "Q";
    expect(shownCodeInputs(document)).toEqual(boxes);
  });

  it("takes them outside any form, and beside a hidden trap or a read-only account", () => {
    const loose = boxesIn(letterCodeBox.repeat(6));
    expect(letterBoxes(loose[0]!)).toEqual(loose);
    const beside = boxesIn(
      inForm(
        `<input value="taro" readonly><input name="website" aria-hidden="true">${letterCodeBox.repeat(4)}`,
      ),
    );
    expect(letterBoxes(beside[0]!)).toEqual(beside);
  });

  it.each([
    ["one initial", inForm(letterCodeBox)],
    ["three boxes", inForm(letterCodeBox.repeat(3))],
    ["nine boxes", inForm(letterCodeBox.repeat(9))],
    [
      "a form that asks for something else too",
      inForm(`<input name="city">${letterCodeBox.repeat(5)}`),
    ],
    ["boxes of two forms", inForm(letterCodeBox.repeat(3)) + inForm(letterCodeBox.repeat(3))],
    ["hidden boxes", `<div hidden>${inForm(letterCodeBox.repeat(5))}</div>`],
    ["a form with a list to choose from", inForm(`${letterCodeBox.repeat(5)}<select></select>`)],
    ["a form with a text area", inForm(`${letterCodeBox.repeat(5)}<textarea></textarea>`)],
    ["password boxes", inForm(letterCodeBox.replace('"text"', '"password"').repeat(5))],
    ["postal code boxes", inForm(letterCodeBox.replace("none", "postal-code").repeat(5))],
    [
      "boxes for a search",
      inForm(letterCodeBox.replace("<input", '<input inputmode="search"').repeat(5)),
    ],
  ])("takes no code from %s", (_label, html) => {
    const boxes = boxesIn(html);
    for (const box of boxes) {
      expect(letterBoxes(box)).toBeUndefined();
      expect(acceptsSecret(box, "otp")).toBe(false);
    }
    expect(shownCodeInputs(document)).toEqual([]);
    for (const count of ["4", "5", "6"] as const)
      expect(findTargets(document, locator(count))).toEqual([]);
  });

  it("locates digit boxes too, and both codes of a page that shows two", () => {
    const digit = `<input type="text" inputmode="numeric" maxlength="1">`;
    const digits = boxesIn(inForm(digit.repeat(4)));
    expect(findTargets(document, locator("4"))).toEqual([digits[0]]);
    const two = boxesIn(inForm(digit.repeat(4)) + inForm(letterCodeBox.repeat(4)));
    expect(findTargets(document, locator("4"))).toEqual([two[0], two[4]]);
  });

  const digit = `<input type="text" inputmode="numeric" maxlength="1">`;

  it("takes digit boxes among them, and leaves a code of digit boxes alone as it was", () => {
    const mixed = boxesIn(inForm(digit + letterCodeBox.repeat(3) + digit));
    for (const box of mixed) expect(letterBoxes(box)).toEqual(mixed);
    expect(splitCodeInputs(mixed[0]!, 5, visible)).toEqual(mixed);
    const digits = boxesIn(inForm(digit.repeat(6)));
    for (const box of digits) expect(letterBoxes(box)).toBeUndefined();
    expect(splitCodeOf(digits[3]!, visible)).toEqual(digits);
    // A device's name beside digit boxes never kept them from being a code.
    const beside = boxesIn(inForm(`${digit.repeat(6)}<input name="device">`));
    expect(splitCodeInputs(beside[0]!, 6, visible)).toEqual(beside);
    expect(shownCodeInputs(document)).toEqual(beside);
    expect(findTargets(document, locator("6"))).toEqual([beside[0]]);
  });

  it.each([
    ["an email", `<input type="email">`],
    ["a password", `<input type="password">`],
    ["a number", `<input type="number">`],
    ["a phone number", `<input type="tel">`],
    ["a longer code", `<input autocomplete="one-time-code" maxlength="6">`],
  ])("takes none from a form that also asks for %s", (_label, other) => {
    const boxes = boxesIn(inForm(letterCodeBox.repeat(5) + other));
    for (const box of boxes) {
      expect(letterBoxes(box)).toBeUndefined();
      expect(acceptsSecret(box, "otp")).toBe(false);
    }
    expect(findTargets(document, locator("5"))).toEqual([]);
  });

  it("takes none outside every form beside another field there", () => {
    const boxes = boxesIn(`<input type="search"><input name="city">${letterCodeBox.repeat(5)}`);
    expect(letterBoxes(boxes[0]!)).toBeUndefined();
    document.querySelector("[name='city']")!.remove();
    expect(letterBoxes(boxes[0]!)).toEqual(boxes);
  });

  it("keeps the code while the page locks some of its boxes", () => {
    const boxes = boxesIn(inForm(letterCodeBox.repeat(5)));
    boxes[0]!.disabled = true;
    boxes[1]!.readOnly = true;
    for (const box of boxes) expect(letterBoxes(box)).toEqual(boxes);
    expect(findTargets(document, locator("5"))).toEqual([boxes[0]]);
    // Only the boxes a person can type in now show that the page asks for a code.
    expect(shownCodeInputs(document)).toEqual(boxes.slice(2));
    expect(pageSigns(document).code).toBe(true);
    // No code of five goes in while one is locked.
    const writable = (input: HTMLInputElement) => !input.disabled && !input.readOnly;
    expect(splitCodeInputs(boxes[0]!, 5, writable)).toBeUndefined();
  });

  it("asks no more of a page the more such inputs it has, as a puzzle's 80", () => {
    const styles = (count: number) => {
      boxesIn(letterCodeBox.repeat(count));
      const read = vi.spyOn(window, "getComputedStyle");
      expect(shownCodeInputs(document)).toEqual([]);
      const calls = read.mock.calls.length;
      read.mockRestore();
      return calls;
    };
    expect(styles(80)).toBeLessThanOrEqual(2 * styles(40) + 10);
  });

  it("takes no two groups of one form for one code of ten", () => {
    const boxes = boxesIn(
      inForm(`<p>${letterCodeBox.repeat(5)}</p><p>${letterCodeBox.repeat(5)}</p>`),
    );
    for (const box of boxes) expect(letterBoxes(box)).toBeUndefined();
    expect(findTargets(document, locator("5"))).toEqual([]);
  });

  it("never locates the chosen characters of a password (ADR 0091)", () => {
    const character = (position: string, at: number) =>
      `<div><p>${position}</p><input type="tel" name="char${at + 1}" maxlength="1"></div>`;
    const asked = ["2nd", "4th", "5th", "8th"].map(character).join("");
    const members = boxesIn(inForm(asked));
    expect(members.every(characterMember)).toBe(true);
    expect(shownCodeInputs(document)).toEqual([]);
    for (const member of members) expect(splitCodeOf(member, visible)).toBeUndefined();
    expect(findTargets(document, locator("4"))).toEqual([]);
  });

  it("finds the boxes in shadow trees of one form", () => {
    document.body.innerHTML = inForm("<code-box></code-box>".repeat(5));
    const boxes = [...document.querySelectorAll("code-box")].map((host) => {
      const root = host.attachShadow({ mode: "open" });
      root.innerHTML = letterCodeBox;
      return root.querySelector("input")!;
    });
    expect(letterBoxes(boxes[2]!)).toEqual(boxes);
    expect(findTargets(document, locator("5"))).toEqual([boxes[0]]);
  });
});
