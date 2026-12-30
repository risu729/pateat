import { createElement, useState } from "react";
import { createRoot } from "react-dom/client";
import { flushSync } from "react-dom";
import { afterEach, describe, expect, it } from "vitest";
import { retypeLastCharacter } from "./enter-value";

const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
/** Nothing stops the typing. */
const free = { goes: () => true, same: () => true };
const cleanups: (() => void)[] = [];
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  document.body.innerHTML = "";
});

/** An input that holds `value`, and the events it gets. */
function holding(value: string) {
  document.body.innerHTML = `<input type="text">`;
  const input = document.querySelector("input")!;
  input.value = value;
  const events: string[] = [];
  for (const type of ["focus", "keydown", "beforeinput", "input", "keyup", "change", "blur"])
    input.addEventListener(type, () => events.push(`${type}:${input.value}`));
  return { input, events };
}

describe("retypeLastCharacter", () => {
  it("deletes and types the last character, a whole code point, and keeps the focus", async () => {
    const { input, events } = holding("ab😀");
    expect(await retypeLastCharacter(input, "ab😀", setter, free)).toBe(true);
    expect(events).toEqual([
      "focus:ab😀",
      "beforeinput:ab😀",
      "input:ab",
      "keydown:ab",
      "beforeinput:ab",
      "input:ab😀",
      "keyup:ab😀",
    ]);
    expect(document.activeElement).toBe(input);
  });

  it("is seen by a React input", async () => {
    const seen: string[] = [];
    function Field() {
      const [value, setValue] = useState("abc");
      return createElement("input", {
        value,
        onChange: (event: { target: HTMLInputElement }) => {
          seen.push(event.target.value);
          setValue(event.target.value);
        },
      });
    }
    const host = document.body.appendChild(document.createElement("div"));
    const root = createRoot(host);
    cleanups.push(() => root.unmount());
    flushSync(() => root.render(createElement(Field)));
    const input = host.querySelector("input")!;
    await retypeLastCharacter(input, "abc", setter, free);
    expect(seen).toEqual(["ab", "abc"]);
    expect(input.value).toBe("abc");
  });

  it.each([
    ["empties it on focus", "focus", (input: HTMLInputElement) => (input.value = "")],
    [
      "cancels the key",
      "keydown",
      (_input: HTMLInputElement, event: Event) => event.preventDefault(),
    ],
    [
      "writes the cancelled key itself later",
      "keydown",
      (input: HTMLInputElement, event: Event) => {
        event.preventDefault();
        setTimeout(() => (input.value += (event as KeyboardEvent).key), 10);
      },
    ],
    [
      "cancels the deletion",
      "beforeinput",
      (_input: HTMLInputElement, event: Event) => event.preventDefault(),
    ],
    [
      "empties it on the deletion",
      "input",
      (input: HTMLInputElement) => {
        if (input.value === "ab") input.value = "";
      },
    ],
  ])("leaves the same value in a page that %s", async (_name, type, handler) => {
    const { input } = holding("abc");
    input.addEventListener(type, (event) => handler(input, event));
    expect(await retypeLastCharacter(input, "abc", setter, free)).toBe(true);
    expect(input.value).toBe("abc");
  });

  it.each([
    ["puts the character back in the same input", true, "ab", "abc", ["ab", "abc"]],
    ["writes nothing into another page's input", false, "ab", "ab", ["ab"]],
    ["writes nothing once the page emptied the input", true, "", "", ["ab"]],
    ["writes nothing over what the person typed", true, "abd", "abd", ["ab"]],
  ])("stops after the deletion and %s", async (_name, same, left, held, inputs) => {
    const { input, events } = holding("abc");
    let deleted = false;
    input.addEventListener("input", () => {
      if (deleted) return;
      deleted = true;
      input.value = left;
    });
    const checks = { goes: () => !deleted, same: () => same };
    expect(await retypeLastCharacter(input, "abc", setter, checks)).toBe(false);
    expect(input.value).toBe(held);
    expect(events.filter((event) => event.startsWith("input:"))).toEqual(
      inputs.map((value) => `input:${value}`),
    );
    expect(events.filter((event) => event.startsWith("keydown"))).toEqual([]);
  });

  it("stops in the pause after a cancelled key, with the value whole", async () => {
    const { input } = holding("abc");
    let pressed = false;
    input.addEventListener("keydown", (event) => {
      event.preventDefault();
      pressed = true;
    });
    const checks = { goes: () => !pressed, same: () => true };
    expect(await retypeLastCharacter(input, "abc", setter, checks)).toBe(false);
    expect(input.value).toBe("abc");
  });
});
