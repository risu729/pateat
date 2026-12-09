import { afterEach, describe, expect, it } from "vitest";
import { codeInput } from "../login/inputs";
import { characterGroupFrom, characterGroups, characterMember } from "./chosen-characters";
import { splitCodeOf } from "./code-submission";
import { shownCodeInputs } from "./sign-in-state";
import { splitGroups } from "./split-identifier";
import { visible } from "./targets";

// Chosen characters of a secret (ADR 0091). Synthetic pages; the first is laid out as
// Santander International's step 2 was on 2026-12-09: a sentence that names the secret,
// then one column per character with its position in a heading row above an input whose
// own visually hidden label is the same for all three.
const hidden = "position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)";
const column = (id: string, name: string, label: string, heading: string, extra = "") => `
  <div id="C1__COL_${id}">
    <div id="C1__row_HEAD_${id}"><div class="muted textMedium"><div>${heading}</div></div></div>
    <div id="C1__row_ansRow${id}"><div><div>
      <label for="C1__QUE_${id}" style="${hidden}">${label}</label>
      <input id="C1__QUE_${id}" name="${name}" type="password" maxlength="1" autocomplete="off"${extra}>
    </div></div></div>
  </div>`;
const group = (stem: string, label: string, secret: string, headings: string[], extra = "") => `
  <div>Please enter the indicated characters from your ${secret}</div>
  <div id="C1__FMT_${stem}" style="display:flex">${headings
    .map((heading, at) =>
      column(`${stem}${at + 1}`, `C1__LOGIN[1].SEEDED${stem}${at + 1}`, label, heading, extra),
    )
    .join("")}</div>`;
const santander = (password = ["1st", "2nd", "8th"], code = ["1st", "2nd", "6th"], extra = "") => `
  <form id="logon">
    ${group("MW", "MW Seeds", "Log on Password", password, extra)}
    ${group("PIN", "PIN Seeds", "Security Code", code, extra)}
    <div>Please remember: We will never ask you to enter your FULL Log on Password or Security Code.</div>
    <button type="button" id="cancel">Cancel</button>
    <button type="button" id="logon-button">Log on</button>
  </form>`;

afterEach(() => {
  document.body.innerHTML = "";
});

/** Each group of `html` as its members' names and positions. */
const groupsOf = (html: string) => {
  document.body.innerHTML = html;
  return characterGroups(document).map(({ members, positions }) => ({
    names: members.map((member) => member.name),
    positions,
  }));
};

describe("chosen characters groups", () => {
  it("reads Santander's two groups of three, each position from the heading above its input", () => {
    expect(groupsOf(santander())).toEqual([
      {
        names: ["C1__LOGIN[1].SEEDEDMW1", "C1__LOGIN[1].SEEDEDMW2", "C1__LOGIN[1].SEEDEDMW3"],
        positions: [1, 2, 8],
      },
      {
        names: ["C1__LOGIN[1].SEEDEDPIN1", "C1__LOGIN[1].SEEDEDPIN2", "C1__LOGIN[1].SEEDEDPIN3"],
        positions: [1, 2, 6],
      },
    ]);
    // The label is visually hidden, and the same for each input.
    expect(visible(document.querySelector("label")!)).toBe(true);
    expect(groupsOf(santander(["4th", "6th", "8th"], ["1st", "3rd", "5th"]))).toMatchObject([
      { positions: [4, 6, 8] },
      { positions: [1, 3, 5] },
    ]);
  });

  it("finds a group from its first input, and nothing from another", () => {
    document.body.innerHTML = santander();
    const first = document.getElementById("C1__QUE_PIN1")!;
    expect(characterGroupFrom(first)?.positions).toEqual([1, 2, 6]);
    expect(characterGroupFrom(document.getElementById("C1__QUE_PIN2")!)).toBeUndefined();
  });

  it("finds a recipe field's group at the first positions, which it never marks", () => {
    // A visit may ask for the 1st, 2nd and 3rd characters: no group on its own, but the
    // group a recipe field names, whose value the background never gives whole.
    document.body.innerHTML = santander(["1st", "2nd", "3rd"]);
    expect(groupsOf(document.body.innerHTML)).toMatchObject([{ positions: [1, 2, 6] }]);
    const first = document.getElementById("C1__QUE_MW1")!;
    expect(characterGroupFrom(first)?.positions).toEqual([1, 2, 3]);
  });

  it.each([
    ["a position the page does not name", ["1st", "", "8th"]],
    ["two positions for one input", ["1st", "2nd 3rd", "8th"]],
    ["the same position twice", ["1st", "2nd", "2nd"]],
    ["positions out of page order", ["8th", "2nd", "1st"]],
    ["every position from the first, a whole value", ["1st", "2nd", "3rd"]],
    ["a code's digit labels", ["Digit 1", "Digit 2", "Digit 8"]],
    ["a position in a longer text", ["1st line", "2nd line", "8th line"]],
  ])("refuses %s", (_, headings) => {
    expect(groupsOf(santander(headings as string[], ["1st", "2nd", "6th"]))).toHaveLength(1);
  });

  it("refuses inputs marked one-time-code, of type text, or not of maxlength 1", () => {
    for (const [from, to] of [
      ['autocomplete="off"', 'autocomplete="one-time-code"'],
      ['type="password"', 'type="text"'],
      ['maxlength="1"', 'maxlength="2"'],
    ])
      expect(groupsOf(santander().replaceAll(from!, to!))).toEqual([]);
  });

  it("reads a position from an input's own label too, when it agrees with its area", () => {
    const inputs = ["3rd", "5th", "7th"]
      .map(
        (position, at) =>
          `<div><label for="c${at + 1}">${position} character</label><input id="c${at + 1}" type="tel" maxlength="1"></div>`,
      )
      .join("");
    expect(groupsOf(`<form>${inputs}<button>Go</button></form>`)).toEqual([
      { names: ["", "", ""], positions: [3, 5, 7] },
    ]);
  });

  it("reads groups of selects of single characters, by aria-label", () => {
    const options = `<option value="">-</option>${[..."abc123"].map((character) => `<option>${character}</option>`).join("")}`;
    const selects = ["Character 2", "Character 4", "Character 5"]
      .map((label, at) => `<select name="char${at + 1}" aria-label="${label}">${options}</select>`)
      .join("");
    expect(groupsOf(`<form>${selects}<button>Continue</button></form>`)).toEqual([
      { names: ["char1", "char2", "char3"], positions: [2, 4, 5] },
    ]);
    // A select of longer values, such as a month, is no member.
    expect(
      groupsOf(`<form>${selects.replaceAll("<option>a</option>", "<option>ab</option>")}</form>`),
    ).toEqual([]);
  });

  it("keeps a code split into one input per digit, an identifier split in parts and a postal code apart", () => {
    const digits = [1, 2, 3, 4, 5, 6]
      .map(
        (at) =>
          `<div><span>${at}</span><input name="code${at}" type="tel" inputmode="numeric" maxlength="1"></div>`,
      )
      .join("");
    expect(groupsOf(`<form>${digits}<button>Verify</button></form>`)).toEqual([]);
    const first = document.querySelector("input")!;
    expect(splitCodeOf(first, visible)).toHaveLength(6);
    expect(shownCodeInputs(document)).toHaveLength(6);

    const identifier = [4, 4, 5]
      .map(
        (length, at) =>
          `<input type="text" name="okyakusamaBangou${at + 1}" maxlength="${length}">`,
      )
      .join(" - ");
    expect(groupsOf(`<form>${identifier}<button>Next</button></form>`)).toEqual([]);
    expect(splitGroups(document)).toHaveLength(1);

    expect(
      groupsOf(
        `<form><label>Postal code <input type="tel" name="zip1" maxlength="3"> - <input type="tel" name="zip2" maxlength="4"></label><button>Search</button></form>`,
      ),
    ).toEqual([]);
  });

  it("is never a code input, though a tel input of one character would be", () => {
    const inputs = ["2nd", "4th", "6th"]
      .map(
        (position, at) =>
          `<div><div>${position}</div><input name="pin${at + 1}" type="tel" maxlength="1"></div>`,
      )
      .join("");
    document.body.innerHTML = `<form>${inputs}<button>Log on</button></form>`;
    const tel = document.querySelector("input")!;
    expect(characterMember(tel)).toBe(true);
    expect(codeInput(tel)).toBe(false);
    expect(shownCodeInputs(document)).toEqual([]);
    // Every position from the first is a code's digits, which stay code inputs.
    document.body.innerHTML = `<form>${inputs.replace("2nd", "1st").replace("4th", "2nd").replace("6th", "3rd")}</form>`;
    expect(characterMember(document.querySelector("input")!)).toBe(false);
    expect(shownCodeInputs(document)).toHaveLength(3);
  });
});
