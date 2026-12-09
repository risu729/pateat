import { describe, expect, it } from "vitest";
import { mentionsPosition, ordinalPosition } from "./ordinal";

// The positions a page names next to the inputs of a secret's chosen characters (ADR 0091).
describe("ordinalPosition", () => {
  it.each([
    ["1st", 1],
    ["2nd", 2],
    ["3rd", 3],
    ["8th", 8],
    ["11th", 11],
    ["12th", 12],
    ["13th", 13],
    ["20th", 20],
    [" 1ST ", 1],
    ["(2nd)", 2],
    ["8th:", 8],
    ["the 4th", 4],
    ["4th character", 4],
    ["4th letter", 4],
    ["first", 1],
    ["Eighth", 8],
    ["twentieth", 20],
    ["the second character", 2],
    ["character 3", 3],
    ["Character 12", 12],
    ["letter 3", 3],
    ["３文字目", 3],
    ["3文字目", 3],
    ["10 桁目", 10],
    ["２桁目", 2],
  ])("reads %j as %i", (text, position) => {
    expect(ordinalPosition(text)).toBe(position);
  });

  it.each([
    "1th",
    "2st",
    "11st",
    "21st",
    "0th",
    "01st",
    "twenty-first",
    "character 0",
    "character 21",
    "digit 1",
    "1st digit",
    "Digit 3",
    "3 characters",
    "3 letters",
    "1st line of address",
    "First name",
    "Please enter the 1st character",
    "MW Seeds",
    "1",
    "",
    "21文字目",
    "3文字",
  ])("reads no position in %j", (text) => {
    expect(ordinalPosition(text)).toBeUndefined();
  });
});

describe("mentionsPosition", () => {
  it.each([
    "Please enter the 2nd and 5th characters",
    "character 3 of your password",
    "パスワードの3文字目",
    "the eighth character",
    "Enter characters 2, 5 and 8 of your password",
    "Characters 2, 5 and 8",
    "Letters 3 and 7",
    "Character #3",
    "character no. 4",
    "Digits 1 and 4 of your PIN",
    "the third digit",
    "ＣＨＡＲＡＣＴＥＲ　３",
  ])("finds a position in %j", (text) => {
    expect(mentionsPosition(text)).toBe(true);
  });

  it.each([
    "Please enter the indicated characters from your Log on Password",
    "First time here?",
    "3 characters",
    "MW Seeds",
    "Your password must be 8 characters long",
    "At least 8 characters, 1 digit and 1 letter",
    "Use letters a-z and digits 0-9",
    "Enter the 6-digit code",
    "Characters from your security code",
    "Remaining characters 140",
    "Maximum characters 25",
  ])("finds none in %j", (text) => {
    expect(mentionsPosition(text)).toBe(false);
  });
});
