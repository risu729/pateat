import type { LoginObservation } from "@pateat/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { extractLoginObservation } from "./extract";

// A secret's chosen characters on a login page's description (ADR 0091): each input stays
// a candidate and carries its place in the group, never the position the page names.
// Synthetic page laid out as Santander International's step 2 was on 2026-12-09.
const hidden = "position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)";
const group = (stem: string, label: string, secret: string, headings: string[]) => `
  <div>Please enter the indicated characters from your ${secret}</div>
  <div style="display:flex">${headings
    .map(
      (heading, at) => `<div>
        <div><div>${heading}</div></div>
        <div><label for="C1__QUE_${stem}${at + 1}" style="${hidden}">${label}</label>
          <input id="C1__QUE_${stem}${at + 1}" name="C1__LOGIN[1].SEEDED${stem}${at + 1}"
            type="password" maxlength="1" autocomplete="off"></div>
      </div>`,
    )
    .join("")}</div>`;
const santander = (password: string[], code: string[]) => `<form id="logon">
  ${group("MW", "MW Seeds", "Log on Password", password)}
  ${group("PIN", "PIN Seeds", "Security Code", code)}
  <button type="button" id="logon-button">Log on</button>
</form>`;

const selects = (positions: number[]) => `<form id="logon">
  <p>Enter characters from your password</p>
  <div>${positions
    .map(
      (position, at) =>
        `<select id="char${at + 1}" aria-label="Character ${position}"><option value="">-</option>${[
          ..."abc123",
        ]
          .map((char) => `<option>${char}</option>`)
          .join("")}</select>`,
    )
    .join("")}</div>
  <button type="submit">Continue</button>
</form>`;

afterEach(() => {
  document.body.innerHTML = "";
  document.title = "";
});

const observe = (html: string): LoginObservation => {
  document.body.innerHTML = html;
  const result = extractLoginObservation();
  if (!result.ok) throw new Error(`no observation: ${result.reason}`);
  return result.observation;
};

describe("a secret's chosen characters on a login page", () => {
  it("marks each input with its group and place, and labels the first by the sentence above", () => {
    const observation = observe(santander(["1st", "2nd", "8th"], ["1st", "2nd", "6th"]));
    expect(observation.complete).toBe(true);
    const members = observation.candidates.filter((candidate) => candidate.characters);
    expect(
      members.map(({ target, label, characters, maxLength }) => ({
        target,
        label,
        characters,
        maxLength,
      })),
    ).toEqual([
      ...[1, 2, 3].map((member) => ({
        target: { by: "id", value: `C1__QUE_MW${member}` },
        label:
          member === 1
            ? "Please enter the indicated characters from your Log on Password"
            : "MW Seeds",
        characters: { group: "k1", member, of: 3 },
        maxLength: 1,
      })),
      ...[1, 2, 3].map((member) => ({
        target: { by: "id", value: `C1__QUE_PIN${member}` },
        label:
          member === 1
            ? "Please enter the indicated characters from your Security Code"
            : "PIN Seeds",
        characters: { group: "k2", member, of: 3 },
        maxLength: 1,
      })),
    ]);
    expect(members.every((member) => member.role === "password")).toBe(true);
  });

  it("describes the page the same whatever positions it asks for", () => {
    const first = observe(santander(["1st", "2nd", "8th"], ["1st", "2nd", "6th"]));
    const second = observe(santander(["4th", "6th", "8th"], ["1st", "3rd", "5th"]));
    expect(second).toEqual(first);
    expect(JSON.stringify(first)).not.toMatch(/\b\d+(?:st|nd|rd|th)\b/u);
  });

  it("describes no title or heading that names a position, and keeps the others", () => {
    document.title = "Enter the 2nd, 5th and 8th characters";
    const page = (heading: string) =>
      `<h1>Log on</h1><h2>${heading}</h2><h3>Second step</h3>${santander(["2nd", "5th", "8th"], ["1st", "2nd", "6th"])}`;
    const observation = observe(page("Characters 2, 5 and 8: the 2nd, 5th and 8th"));
    expect(observation.title).toBeUndefined();
    expect(observation.headings).toEqual(["Log on", "Second step"]);
    expect(JSON.stringify(observation)).not.toMatch(/\b\d+(?:st|nd|rd|th)\b/u);
    // A page without a group keeps such texts, as they name no secret's characters.
    document.title = "The 2nd step";
    expect(observe("<h1>Step 1st of 2</h1><form><input name='q'></form>")).toMatchObject({
      title: "The 2nd step",
      headings: ["Step 1st of 2"],
    });
  });

  it("describes no heading that names positions only by number", () => {
    const observation = observe(
      `<h1>Log on</h1><h2>Characters 2, 5 and 8</h2>${santander(["2nd", "5th", "8th"], ["1st", "2nd", "6th"])}`,
    );
    expect(observation.headings).toEqual(["Log on"]);
  });

  it("marks no group whose positions are every one from the first, and describes none of them", () => {
    document.title = "Enter the 1st, 2nd and 3rd characters";
    const tel = santander(["1st", "2nd", "3rd"], ["1st", "2nd", "3rd"]).replaceAll(
      /type="password"(.*?)>/gsu,
      (_, rest: string) => `type="tel"${rest} aria-describedby="hint">`,
    );
    const observation = observe(
      `<h1>Log on</h1><h2>Characters 1, 2 and 3</h2><p id="hint">Character 1 of 3</p>${tel}`,
    );
    expect(observation.candidates.some((candidate) => candidate.characters)).toBe(false);
    expect(observation.title).toBeUndefined();
    expect(observation.headings).toEqual(["Log on"]);
    const members = observation.candidates.filter((candidate) => candidate.role === "tel");
    expect(members).toHaveLength(6);
    expect(members.every((member) => member.description === undefined)).toBe(true);
    expect(JSON.stringify(observation)).not.toMatch(/\b\d+(?:st|nd|rd|th)\b|Character \d/u);
  });

  it("describes no heading that names a position next to selects it cannot mark", () => {
    const page = selects([1, 2, 3]).replace("<p>", '<input id="user" autocomplete="username"><p>');
    const observation = observe(`<h1>Log on</h1><h2>Characters 1, 2 and 3</h2>${page}`);
    expect(observation.headings).toEqual(["Log on"]);
    expect(JSON.stringify(observation)).not.toMatch(/Character \d/u);
  });

  it("shows a group of selects as select candidates without the position each names", () => {
    const observation = observe(selects([2, 4, 5]));
    expect(observation.complete).toBe(true);
    const members = observation.candidates.filter((candidate) => candidate.characters);
    expect(
      members.map(({ role, target, label, characters }) => ({ role, target, label, characters })),
    ).toEqual([
      {
        role: "select",
        target: { by: "id", value: "char1" },
        label: "Enter characters from your password",
        characters: { group: "k1", member: 1, of: 3 },
      },
      {
        role: "select",
        target: { by: "id", value: "char2" },
        label: undefined,
        characters: { group: "k1", member: 2, of: 3 },
      },
      {
        role: "select",
        target: { by: "id", value: "char3" },
        label: undefined,
        characters: { group: "k1", member: 3, of: 3 },
      },
    ]);
    expect(JSON.stringify(observation)).not.toMatch(/Character \d/u);
  });
});
