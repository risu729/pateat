import { afterEach, describe, expect, it, vi } from "vitest";
import { extractAccountListObservation } from "../observation/extract";
import {
  accountEntries,
  accountSwitchControls,
  entryControls,
  listChoice,
  otherAccountMiss,
} from "./account-list";
import { pressElement } from "./script-url-click";

/** One row of Wise's list: a clickable label whose only button is an arrow without words. */
const row = (
  id: string,
  title: string,
  { subtitle = "", icon = "<svg width='16' height='16'></svg>" } = {},
) => `
  <li aria-disabled="false"><fieldset>
    <label for="${id}__control" style="cursor: pointer; display: flex">
      <div><span><div id="${id}__title">${title}</div>${
        subtitle ? `<div id="${id}__subtitle">${subtitle}</div>` : ""
      }</span></div>
      <div><button type="button" id="${id}__control" aria-live="off">${icon}</button></div>
    </label>
  </fieldset></li>`;

// Wise's "Welcome back" page in the owner's Chrome on 2026-12-25, with made-up texts.
const wiseRows = `
  <h1>Welcome back</h1>
  <div>
    ${row("r0", "Taro", { subtitle: "t***@example.com" })}
    ${row("r1", "Log in to another account")}
    <button type="button"><span>Create a new account</span></button>
  </div>`;
const other = { by: "text", value: "Log in to another account" } as const;
const input = { username: "taro@example.com", others: [], othersComplete: true };

afterEach(() => {
  document.body.replaceChildren();
});

describe("a list whose rows are labels of buttons without words", () => {
  it("describes the row for another account by its label", () => {
    document.body.innerHTML = wiseRows;
    const result = extractAccountListObservation();
    if (!result.ok) throw new Error(result.reason);
    expect(result.observation.complete).toBe(true);
    expect(result.observation.accounts).toEqual(["Taro [email]"]);
    expect(result.observation.accountEntries).toBe(1);
    expect(result.observation.candidates.map(({ target }) => target)).toEqual([
      other,
      { by: "text", value: "Create a new account" },
    ]);
  });

  it("clicks that row's button when the shown address does not fit", async () => {
    document.body.innerHTML = wiseRows;
    expect(accountEntries(document)).toHaveLength(1);
    expect(otherAccountMiss(document)).toBeUndefined();
    const choice = listChoice(document, { ...input, other });
    if (choice.click !== "other") throw new Error(choice.click);
    expect(accountSwitchControls(document)).toEqual([choice.element]);
    const clicked = vi.fn<() => void>();
    document.querySelector("#r1__control")!.addEventListener("click", clicked);
    const account = vi.fn<() => void>();
    document.querySelector("#r0__control")!.addEventListener("click", account);
    await pressElement(choice.element);
    expect(clicked).toHaveBeenCalledTimes(1);
    expect(account).not.toHaveBeenCalled();
  });

  it("keeps a button that its label does not name", () => {
    const plain = row("r1", "Log in to another account");
    const buttons = [
      row("r1", "Log in to another account", { icon: "Open" }),
      plain.replace("<button", '<button aria-label="Remove"'),
      plain.replace("<button", '<button title="Remove"'),
      plain.replace('for="r1__control"', 'for="r9"'),
      plain.replace("cursor: pointer; ", ""),
      row("r1", ""),
    ];
    for (const button of buttons) {
      document.body.innerHTML = button;
      expect(entryControls(document)).toEqual([document.querySelector("button")]);
    }
    document.body.innerHTML = plain;
    expect(entryControls(document)).toEqual([document.querySelector("label")]);
  });

  it("clicks no label whose button is disabled", () => {
    const plain = row("r1", "Log in to another account");
    const rows = [
      plain.replace("<button", "<button disabled"),
      plain.replace("<button", '<button aria-disabled="true"'),
      plain.replace("<fieldset", "<fieldset disabled"),
    ];
    for (const disabled of rows) {
      document.body.innerHTML = disabled;
      expect(accountSwitchControls(document)).toEqual([]);
    }
  });

  it("describes a passkey button by its own locator, not by its label", () => {
    document.body.innerHTML = `<ul>${row("r0", "Taro", { subtitle: "t***@example.com" })}
      ${row("passkey", "Sign in with a passkey").replaceAll("passkey__control", "passkey-login")}</ul>`;
    const result = extractAccountListObservation();
    if (!result.ok) throw new Error(result.reason);
    const targets = result.observation.candidates.map(({ target }) => target);
    expect(targets).toEqual([{ by: "id", value: "passkey-login" }]);
  });

  it("does not click a label whose button submits a form with a shown field", () => {
    document.body.innerHTML = `<form><input name="q">${row(
      "r1",
      "Log in to another account",
    ).replace('type="button"', 'type="submit"')}</form>`;
    expect(accountSwitchControls(document)).toEqual([]);
  });
});
