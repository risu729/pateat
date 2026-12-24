import { afterEach, describe, expect, it, vi } from "vitest";
import { typeValue } from "./enter-value";

const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;

afterEach(() => {
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

function field(attributes = ""): HTMLInputElement {
  document.body.innerHTML = `<input ${attributes}>`;
  return document.querySelector("input")!;
}

/** A page whose handler for `event` replaces the whole typed value with `held`. */
function rewriteOn(event: "input" | "change" | "blur", typed: string, held: string) {
  const input = field();
  input.addEventListener(event, () => {
    if (input.value === typed) input.value = held;
  });
  return input;
}

/** Every kind of rewrite after typing, and one of each outcome after `change` and blur. */
const refusedRewrites = [
  ["input", "1234", "1235"],
  ["input", "1234", "1243"],
  ["input", "pass", "past"],
  ["input", "abcd", "abdc"],
  ["input", "1234", "••35"],
  ["input", "is", "ıſ"],
  ["change", "1234", "1235"],
  ["blur", "1234", "4321"],
] as const;

const keptRewrites = [
  ["input", "pa55", "••••"],
  ["input", "pa55", "****"],
  ["input", "1234", "＊＊＊4"],
  ["input", "1234", "・・●∙"],
  ["input", "ab1", "AB1"],
  ["input", "AbC", "abc"],
  ["input", "ab1", "ＡＢ１"],
  ["input", "ａｂ", "AB"],
  ["input", "card", "c••D"],
  ["input", "1234", "∗○◦4"],
  ["input", "straße", "STRAẞE"],
  ["change", "ab1", "AB1"],
  ["change", "ab1", "ＡＢ１"],
  ["blur", "pa55", "••••"],
  ["blur", "ａｂ", "ab"],
] as const;

describe("typing into a page that rewrites the value at the same length", () => {
  it.each(refusedRewrites)("refuses a %s rewrite of %j into %j", async (event, typed, held) => {
    const input = rewriteOn(event, typed, held);
    expect(await typeValue(input, typed, setter)).toBe("refused");
    expect(input.value).toBe(held);
  });

  it.each(keptRewrites)("keeps a %s rewrite of %j into %j", async (event, typed, held) => {
    const input = rewriteOn(event, typed, held);
    expect(await typeValue(input, typed, setter)).toBeUndefined();
    expect(input.value).toBe(held);
  });

  it("refuses a rewrite the width fold does not cover, such as hiragana into katakana", async () => {
    const input = rewriteOn("input", "あい", "アイ");
    expect(await typeValue(input, "あい", setter)).toBe("refused");
  });

  it("refuses a same-length mask the page writes for a key it cancelled", async () => {
    // A cancelled key leaves only the width rule: the page could have written any character.
    const input = field();
    input.addEventListener("keydown", (event) => {
      if (event.key.length !== 1) return;
      event.preventDefault();
      input.value += "•";
    });
    expect(await typeValue(input, "1234", setter)).toBe("refused");
    expect(input.value).toBe("••••");
  });

  it("refuses a substitution the page writes for a key it cancelled", async () => {
    const input = field();
    input.addEventListener("keydown", (event) => {
      if (event.key !== "4") return;
      event.preventDefault();
      input.value += "5";
    });
    expect(await typeValue(input, "1234", setter)).toBe("refused");
    expect(input.value).toBe("1235");
  });

  it("keeps a same-length mask within `maxlength` and refuses one beyond it", async () => {
    const fits = field('maxlength="4"');
    fits.addEventListener("input", () => (fits.value = "•".repeat(fits.value.length)));
    expect(await typeValue(fits, "1234", setter)).toBeUndefined();
    expect(fits.value).toBe("••••");
    // Typing sets the value past `maxlength`, as a person's keyboard could not.
    const over = field('maxlength="3"');
    over.addEventListener("input", () => (over.value = "•".repeat(over.value.length)));
    expect(await typeValue(over, "1234", setter)).toBe("refused");
    expect(over.value).toBe("••••");
  });
});

describe("typing into a password input the page encodes as it is left (ADR 0010, #1325)", () => {
  const encode = { mayEncodeOnLeave: true };
  const encoded = (value: string) =>
    [...value].map((character) => String.fromCodePoint(character.codePointAt(0)! + 1)).join("");
  /** A password input, with a second input to move focus to. */
  function password(attributes = "") {
    document.body.innerHTML = `<input type="password" ${attributes}><input id="next">`;
    const [input, next] = [...document.querySelectorAll("input")];
    return { input: input!, next: next! };
  }
  /** Encodes `input` once per entry, on `event`. */
  function encodeOn(input: HTMLInputElement, event: string, times = 1) {
    let left = times;
    input.addEventListener(event, () => {
      if (input.value !== "" && left-- > 0) setter.call(input, encoded(input.value));
    });
  }
  /** Moves focus on once the input is full, in `event`'s handler, as a page does. */
  function moveOn(input: HTMLInputElement, next: HTMLInputElement, event: string, length = 4) {
    input.addEventListener(event, () => {
      if ([...input.value].length === length && document.activeElement === input) next.focus();
    });
  }

  it.each(["blur", "focusout"])("keeps a value encoded on the %s Pateat makes", async (event) => {
    const { input } = password();
    encodeOn(input, event);
    expect(await typeValue(input, "1234", setter, encode)).toBeUndefined();
    expect(input.value).toBe("2345");
  });

  it.each(["input", "keyup"])(
    "keeps one encoded as the page moves focus on in the last %s",
    async (event) => {
      const { input, next } = password();
      encodeOn(input, "focusout");
      moveOn(input, next, event);
      expect(await typeValue(input, "1234", setter, encode)).toBeUndefined();
      expect(input.value).toBe("2345");
      expect(document.activeElement).toBe(next);
    },
  );

  it("keeps one encoded in a timer after the input was left", async () => {
    const { input } = password();
    input.addEventListener("blur", () => setTimeout(() => (input.value = "9876")));
    expect(await typeValue(input, "1234", setter, encode)).toBeUndefined();
    expect(input.value).toBe("9876");
  });

  it("keeps one the page encoded in a handler on the document's capture phase", async () => {
    const { input } = password();
    const onBlur = () => (input.value = "9876");
    document.addEventListener("blur", onBlur, { capture: true, once: true });
    expect(await typeValue(input, "1234", setter, encode)).toBeUndefined();
    expect(input.value).toBe("9876");
  });

  it("counts characters as whole code points", async () => {
    const { input } = password();
    input.addEventListener("blur", () => (input.value = "9😀8"));
    expect(await typeValue(input, "1a😀", setter, encode)).toBeUndefined();
    const other = password().input;
    // Four UTF-16 units either way, but three characters for four.
    other.addEventListener("blur", () => (other.value = "9😀8"));
    expect(await typeValue(other, "1234", setter, encode)).toBe("refused");
  });

  it("refuses it without the option, and in an input of another type", async () => {
    const { input } = password();
    encodeOn(input, "blur");
    expect(await typeValue(input, "1234", setter)).toBe("refused");
    for (const type of ["text", "tel", "number"]) {
      const plain = field(`type="${type}"`);
      encodeOn(plain, "blur");
      // eslint-disable-next-line no-await-in-loop
      expect(await typeValue(plain, "1234", setter, encode)).toBe("refused");
    }
    // One the page shows as text by the time it is checked is no password input either.
    const shown = password().input;
    encodeOn(shown, "blur");
    shown.addEventListener("blur", () => (shown.type = "text"));
    expect(await typeValue(shown, "1234", setter, encode)).toBe("refused");
  });

  it.each(["input", "keyup", "change"])(
    "refuses a rewrite on `%s` before the input is left",
    async (event) => {
      const { input } = password();
      input.addEventListener(event, () => {
        if (input.value === "1234") input.value = "2345";
      });
      let changes = 0;
      input.addEventListener("change", () => changes++);
      expect(await typeValue(input, "1234", setter, encode)).toBe("refused");
      expect(input.value).toBe("2345");
      expect(changes).toBe(event === "change" ? 1 : 0);
    },
  );

  it("refuses a rewrite on `input` that the page follows with a move of focus", async () => {
    const { input, next } = password();
    input.addEventListener("input", () => {
      if (input.value === "1234") input.value = "2345";
    });
    moveOn(input, next, "keyup");
    expect(await typeValue(input, "1234", setter, encode)).toBe("refused");
  });

  it("refuses a value the page changed as it was typed and encoded as it was left", async () => {
    const { input } = password();
    input.addEventListener("input", () => (input.value = input.value.toUpperCase()));
    encodeOn(input, "blur");
    expect(await typeValue(input, "abcd", setter, encode)).toBe("refused");
  });

  it("refuses a value encoded when the page left the input before its last character", async () => {
    const { input, next } = password();
    encodeOn(input, "blur");
    moveOn(input, next, "keyup", 2);
    expect(await typeValue(input, "1234", setter, encode)).toBe("refused");
  });

  it.each(["123", "12345", "••••••"])("refuses one it left %j instead of 1234", async (held) => {
    const { input } = password();
    input.addEventListener("blur", () => (input.value = held));
    expect(await typeValue(input, "1234", setter, encode)).toBe("refused");
  });

  it("refuses an encoded value longer than `maxlength`", async () => {
    const { input } = password('maxlength="4"');
    input.addEventListener("blur", () => (input.value = "9😀87"));
    expect(await typeValue(input, "1234", setter, encode)).toBe("refused");
  });

  it.each(["change", "a timer"])(
    "refuses one the page changed again on %s after it left the input itself",
    async (when) => {
      for (const again of ["3456", "1234"]) {
        const { input, next } = password();
        encodeOn(input, "focusout");
        moveOn(input, next, "keyup");
        const rewrite = () => (input.value = again);
        input.addEventListener("change", () => {
          if (when === "change") rewrite();
          else setTimeout(rewrite);
        });
        // eslint-disable-next-line no-await-in-loop
        expect(await typeValue(input, "1234", setter, encode)).toBe("refused");
        expect(input.value).toBe(again);
      }
    },
  );

  it("leaves one the page emptied after encoding it to the checks before the click", async () => {
    const { input, next } = password();
    encodeOn(input, "focusout");
    moveOn(input, next, "keyup");
    input.addEventListener("change", () => (input.value = ""));
    expect(await typeValue(input, "1234", setter, encode)).toBeUndefined();
  });

  it("refuses one encoded after a cancelled key, which the page wrote itself", async () => {
    for (const cancelled of ["2", "4"])
      for (const moves of [false, true]) {
        const { input, next } = password();
        input.addEventListener("keydown", (event) => {
          if (event.key !== cancelled) return;
          event.preventDefault();
          input.value += event.key;
        });
        encodeOn(input, "focusout");
        if (moves) moveOn(input, next, "keyup");
        // eslint-disable-next-line no-await-in-loop
        expect(await typeValue(input, "1234", setter, encode)).toBe("refused");
        expect(input.value).toBe("2345");
      }
  });

  it("takes no `blur` a page's script sends to an input that keeps focus for leaving it", async () => {
    const { input } = password();
    input.addEventListener("keyup", () => {
      if (input.value === "1234") input.dispatchEvent(new FocusEvent("blur"));
    });
    input.addEventListener("change", () => (input.value = "2345"));
    expect(await typeValue(input, "1234", setter, encode)).toBe("refused");
  });

  it("gives the cause of a check that stopped it, also with an encoded value", async () => {
    const { input } = password();
    encodeOn(input, "blur");
    const between = () => (input.value === "2345" ? "page-changed" : undefined);
    expect(await typeValue(input, "1234", setter, { ...encode, between })).toBe("page-changed");
  });

  it("types over an encoded value again", async () => {
    // As a bank's page that marks the encoded field and empties it at the next key.
    const { input } = password();
    let marked = false;
    input.addEventListener("focusout", () => {
      if (!marked && input.value !== "") input.value = encoded(input.value);
      marked = input.value !== "";
    });
    input.addEventListener("keydown", () => {
      if (marked) input.value = "";
      marked = false;
    });
    for (let round = 0; round < 2; round += 1) {
      // eslint-disable-next-line no-await-in-loop
      expect(await typeValue(input, "1234", setter, encode)).toBeUndefined();
      expect(input.value).toBe("2345");
    }
  });

  describe("that already holds the value", () => {
    /** Types `1234` into `input`, which holds it, and records its events and `beforeInput`. */
    async function refill(input: HTMLInputElement, next?: HTMLInputElement) {
      const events: string[] = [];
      for (const type of ["focus", "keydown", "input", "change", "blur"])
        input.addEventListener(type, () => events.push(type), true);
      next?.addEventListener("focus", () => events.push("next"));
      const result = await typeValue(input, "1234", setter, {
        ...encode,
        beforeInput: () => events.push(`in:${input.value}`),
      });
      return { result, events };
    }

    it("focuses and leaves it, so the page encodes it", async () => {
      const { input } = password('value="1234"');
      encodeOn(input, "focusout");
      expect(await refill(input)).toEqual({
        result: undefined,
        events: ["focus", "in:1234", "blur"],
      });
      expect(input.value).toBe("2345");
      expect(document.activeElement).toBe(document.body);
    });

    it("leaves one that has focus already", async () => {
      const { input } = password('value="1234"');
      input.focus();
      encodeOn(input, "focusout");
      expect(await refill(input)).toEqual({ result: undefined, events: ["in:1234", "blur"] });
      expect(input.value).toBe("2345");
    });

    it("keeps one a page leaves as it is, and one it encodes as it moves focus on", async () => {
      const kept = password('value="1234"').input;
      expect((await refill(kept)).result).toBeUndefined();
      expect(kept.value).toBe("1234");
      const { input, next } = password('value="1234"');
      encodeOn(input, "focusout");
      input.addEventListener("focus", () => next.focus());
      expect((await refill(input, next)).result).toBeUndefined();
      expect(input.value).toBe("2345");
      expect(document.activeElement).toBe(next);
    });

    it.each([
      ["clears it at once", (run: () => void) => run(), ""],
      ["clears it in a microtask", (run: () => void) => queueMicrotask(run), ""],
      ["changes it", (run: () => void) => run(), "other"],
    ])("types it when the page %s on focus", async (_what, run, held) => {
      const { input } = password('value="1234"');
      input.addEventListener("focus", () => run(() => (input.value = held)), { once: true });
      encodeOn(input, "focusout");
      const { result, events } = await refill(input);
      expect(result).toBeUndefined();
      expect(input.value).toBe("2345");
      expect(events.filter((event) => event.startsWith("in:"))).toEqual(["in:1234"]);
      expect(events.filter((event) => event === "keydown")).toHaveLength(4);
      expect(events.slice(-2)).toEqual(["change", "blur"]);
    });

    it("types it when the page empties it as it is left", async () => {
      // As a framework whose state never got the value the browser restored.
      const { input } = password('value="1234"');
      let known = "";
      input.addEventListener("input", () => (known = input.value));
      input.addEventListener("blur", () => (input.value = known));
      const { result, events } = await refill(input);
      expect(result).toBeUndefined();
      expect(input.value).toBe("1234");
      expect(events.filter((event) => event === "keydown")).toHaveLength(4);
      expect(events.filter((event) => event.startsWith("in:"))).toEqual(["in:1234"]);
    });

    it("refuses one the page changes to another length as it is left", async () => {
      const { input } = password('value="1234"');
      input.addEventListener("blur", () => (input.value = "123"));
      expect((await refill(input)).result).toBe("refused");
    });

    it("gives the cause of the check once focus reached it, before it is left", async () => {
      const { input } = password('value="1234"');
      const events: string[] = [];
      input.addEventListener("blur", () => events.push("blur"));
      const typed = typeValue(input, "1234", setter, {
        ...encode,
        between: () => "page-changed",
        beforeInput: () => events.push("in"),
      });
      expect(await typed).toBe("page-changed");
      expect(events).toEqual([]);
    });

    it("leaves an input of another type as it is", async () => {
      const input = field('value="1234"');
      expect(await refill(input)).toEqual({ result: undefined, events: ["in:1234"] });
    });
  });

  it("stops listening however the typing ends", async () => {
    const added = vi.spyOn(window, "addEventListener");
    const removed = vi.spyOn(window, "removeEventListener");
    const ends: [string, () => Promise<unknown>][] = [
      ["kept", () => typeValue(password().input, "1234", setter, encode)],
      ["prefilled", () => typeValue(password('value="12"').input, "12", setter, encode)],
      [
        "refused",
        () => {
          const { input } = password();
          input.addEventListener("input", () => (input.value = ""));
          return typeValue(input, "1234", setter, encode);
        },
      ],
      [
        "stopped",
        () => typeValue(password().input, "12", setter, { ...encode, between: () => "gone" }),
      ],
      [
        "thrown",
        () =>
          typeValue(
            password().input,
            "12",
            () => {
              throw new Error("setter");
            },
            encode,
          ).catch(() => "thrown"),
      ],
    ];
    const blurs = (spy: typeof added | typeof removed) =>
      spy.mock.calls.filter(([type]) => type === "blur").map(([, listener]) => listener);
    for (const [index, [end, run]] of ends.entries()) {
      // eslint-disable-next-line no-await-in-loop
      await run();
      expect(blurs(added), end).toHaveLength(index + 1);
      expect(blurs(removed), end).toEqual(blurs(added));
    }
    // Without the option, or in a text input, nothing listens at all.
    await typeValue(password().input, "12", setter);
    await typeValue(field(), "12", setter, encode);
    expect(blurs(added)).toHaveLength(ends.length);
  });
});
