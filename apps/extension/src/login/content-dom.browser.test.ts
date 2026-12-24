import { afterEach, describe, expect, it } from "vitest";
import { switchFinder } from "./content-dom";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("a recipe's account switch named by its text", () => {
  const found = (html: string) => {
    document.body.innerHTML = html;
    const accountSwitch = { by: "text", value: "Use another account" } as const;
    return switchFinder({ accountSwitch, otherSwitch: true })!().map((element) => element.id);
  };

  it.each([
    `<a id="switch" href="/other">Use another account</a>`,
    `<button id="switch">Use another account</button>`,
    `<div id="switch" role="button" tabindex="0">Use another account</div>`,
    `<div id="switch" tabindex="0" style="cursor:pointer">Use another account</div>`,
  ])("is found as %s", (html) => {
    expect(found(html)).toEqual(["switch"]);
  });

  it("is a link rather than a script button with its text", () => {
    const button = `<div role="button" tabindex="0">Use another account</div>`;
    expect(found(`<a id="switch" href="/other">Use another account</a>${button}`)).toEqual([
      "switch",
    ]);
  });

  it("is none when two script buttons have its text", () => {
    const button = `<div role="button" tabindex="0">Use another account</div>`;
    expect(found(button + button)).toEqual([]);
  });
});
