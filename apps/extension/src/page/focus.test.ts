import { afterEach, describe, expect, it, vi } from "vitest";
import { typeValue } from "./enter-value";
import { blurElement, focusElement, followFocus } from "./focus";
import { pressElement } from "./script-url-click";

/** Closed shadow roots, which a content script reaches through `dom.openOrClosedShadowRoot`. */
const closedRoots = vi.hoisted(() => new WeakMap<Element, ShadowRoot>());
vi.mock("wxt/browser", () => ({
  browser: {
    dom: {
      openOrClosedShadowRoot: (element: HTMLElement) =>
        closedRoots.get(element) ?? element.shadowRoot,
    },
  },
}));

const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
const cleanups: (() => void)[] = [];

afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

/**
 * Makes the page see what Chrome sends while its window is not focused: the document
 * does not have focus, and focus moves, but no focus event reaches the page. Registered
 * first, so it stops Chrome's own events before any later listener sees them.
 */
function unfocusedWindow(): void {
  vi.spyOn(document, "hasFocus").mockReturnValue(false);
  const swallow = (event: Event) => {
    if (event.isTrusted) event.stopImmediatePropagation();
  };
  for (const type of ["focus", "focusin", "blur", "focusout"]) {
    addEventListener(type, swallow, true);
    cleanups.push(() => removeEventListener(type, swallow, true));
  }
}

/** Records the focus events `targets` get, as `type@id`. */
function record(...targets: HTMLElement[]): string[] {
  const events: string[] = [];
  for (const target of targets)
    for (const type of ["focus", "focusin", "blur", "focusout"]) {
      const listener = (event: Event) => {
        if (event.target === target) events.push(`${type}@${target.id || target.localName}`);
      };
      target.addEventListener(type, listener);
      cleanups.push(() => target.removeEventListener(type, listener));
    }
  return events;
}

describe("focusElement and blurElement", () => {
  it("send no event of their own while Chrome sends them", () => {
    document.body.innerHTML = `<input id="a"><input id="b">`;
    const [a, b] = [...document.querySelectorAll("input")] as [HTMLInputElement, HTMLInputElement];
    a.focus();
    const events = record(a, b);
    expect(focusElement(b)).toBe(true);
    blurElement(b);
    expect(events).toEqual([
      "blur@a",
      "focusout@a",
      "focus@b",
      "focusin@b",
      "blur@b",
      "focusout@b",
    ]);
  });

  it("send the focus move Chrome kept from the page, in Chrome's order", () => {
    document.body.innerHTML = `<input id="a"><input id="b">`;
    const [a, b] = [...document.querySelectorAll("input")] as [HTMLInputElement, HTMLInputElement];
    a.focus();
    unfocusedWindow();
    const events = record(a, b);
    let related: EventTarget | null = null;
    b.addEventListener("focus", (event) => {
      related = event.relatedTarget;
    });
    expect(focusElement(b)).toBe(true);
    blurElement(b);
    expect(events).toEqual([
      "blur@a",
      "focusout@a",
      "focus@b",
      "focusin@b",
      "blur@b",
      "focusout@b",
    ]);
    expect(related).toBe(a);
    expect(document.activeElement).toBe(document.body);
  });

  it("sends nothing when the element cannot take focus", () => {
    document.body.innerHTML = `<input id="a"><div id="plain">Text</div>`;
    const a = document.getElementById("a") as HTMLInputElement;
    const plain = document.getElementById("plain")!;
    a.focus();
    unfocusedWindow();
    const events = record(a, plain);
    expect(focusElement(plain)).toBe(false);
    expect(events).toEqual([]);
  });

  it("lets a page that copies a field on blur see a fill in a window without focus", async () => {
    document.body.innerHTML = `<input id="shown"><input id="sent" type="hidden">`;
    const shown = document.getElementById("shown") as HTMLInputElement;
    const sent = document.getElementById("sent") as HTMLInputElement;
    shown.addEventListener("blur", () => {
      sent.value = shown.value;
    });
    unfocusedWindow();
    expect(await typeValue(shown, "me@example.com", setter)).toBeUndefined();
    expect(sent.value).toBe("me@example.com");
  });

  it("sends the events of a focus move the page makes when a field is full", async () => {
    document.body.innerHTML = `<input id="a" maxlength="2"><input id="b">`;
    const [a, b] = [...document.querySelectorAll("input")] as [HTMLInputElement, HTMLInputElement];
    a.addEventListener("keyup", () => {
      if (a.value.length === 2) b.focus();
    });
    unfocusedWindow();
    const events = record(a, b);
    expect(await typeValue(a, "12", setter)).toBeUndefined();
    expect(events).toEqual([
      "focus@a",
      "focusin@a",
      "blur@a",
      "focusout@a",
      "focus@b",
      "focusin@b",
    ]);
    expect(document.activeElement).toBe(b);
  });

  it("sends the events of a focus move the page makes in a timer", async () => {
    document.body.innerHTML = `<input id="a"><input id="b">`;
    const [a, b] = [...document.querySelectorAll("input")] as [HTMLInputElement, HTMLInputElement];
    a.addEventListener("keyup", () => {
      if (a.value.length === 2) setTimeout(() => b.focus(), 0);
    });
    unfocusedWindow();
    const events = record(a, b);
    expect(await typeValue(a, "12", setter)).toBeUndefined();
    expect(events.filter((event) => event.endsWith("@a"))).toEqual([
      "focus@a",
      "focusin@a",
      "blur@a",
      "focusout@a",
    ]);
  });

  it("sends no second event for a page's focus move while Chrome sends them", async () => {
    document.body.innerHTML = `<input id="a"><input id="b">`;
    const [a, b] = [...document.querySelectorAll("input")] as [HTMLInputElement, HTMLInputElement];
    a.addEventListener("input", () => {
      if (a.value.length === 2) b.focus();
    });
    const events = record(a, b);
    expect(await typeValue(a, "12", setter)).toBeUndefined();
    expect(events).toEqual([
      "focus@a",
      "focusin@a",
      "blur@a",
      "focusout@a",
      "focus@b",
      "focusin@b",
    ]);
  });

  it("does not keep a typed value a page encodes as its field is left", async () => {
    document.body.innerHTML = `<input id="a" maxlength="4"><input id="b">`;
    const [a, b] = [...document.querySelectorAll("input")] as [HTMLInputElement, HTMLInputElement];
    a.addEventListener("keyup", () => {
      if (a.value.length === 4) b.focus();
    });
    a.addEventListener("focusout", () => {
      setter.call(a, "8317");
    });
    unfocusedWindow();
    expect(await typeValue(a, "1234", setter)).toBe("refused");
    expect(a.value).toBe("8317");
  });

  /** A page that encodes `input` once, as it is left. */
  function encodes(input: HTMLInputElement): void {
    input.addEventListener("focusout", () => setter.call(input, "8317"), { once: true });
  }

  it.each([
    ["window", false],
    ["window without focus", true],
  ])("keeps a password the page encodes as its field is left in a %s", async (_name, unfocused) => {
    for (const moves of [false, true]) {
      document.body.innerHTML = `<input id="a" type="password"><input id="b">`;
      const [a, b] = [...document.querySelectorAll("input")] as [
        HTMLInputElement,
        HTMLInputElement,
      ];
      if (unfocused && !moves) unfocusedWindow();
      if (moves)
        a.addEventListener("keyup", () => {
          if (a.value.length === 4) b.focus();
        });
      encodes(a);
      const events = record(a);
      // eslint-disable-next-line no-await-in-loop
      expect(await typeValue(a, "1234", setter, { mayEncodeOnLeave: true })).toBeUndefined();
      expect(a.value).toBe("8317");
      expect(events).toEqual(["focus@a", "focusin@a", "blur@a", "focusout@a"]);
      expect(document.activeElement).toBe(moves ? b : document.body);
    }
  });

  it("has a password already in its field encoded in a window without focus", async () => {
    document.body.innerHTML = `<input id="a" type="password" value="1234">`;
    const a = document.getElementById("a") as HTMLInputElement;
    encodes(a);
    unfocusedWindow();
    const events = record(a);
    expect(await typeValue(a, "1234", setter, { mayEncodeOnLeave: true })).toBeUndefined();
    expect(a.value).toBe("8317");
    expect(events).toEqual(["focus@a", "focusin@a", "blur@a", "focusout@a"]);
  });

  it.each([
    ["open", "window", false],
    ["open", "window without focus", true],
    ["closed", "window", false],
    ["closed", "window without focus", true],
  ] as const)(
    "keeps a password encoded in the field of a shadow root (%s) in a %s",
    async (mode, _name, unfocused) => {
      if (unfocused) unfocusedWindow();
      // Left by Pateat, for another field of the same root, and for one outside it.
      for (const to of [undefined, "inside", "outside"]) {
        document.body.innerHTML = `<form><x-field id="host"></x-field><input id="outside"></form>`;
        const host = document.getElementById("host")!;
        const root = host.attachShadow({ mode });
        closedRoots.set(host, root);
        root.innerHTML = `<input id="field" type="password"><input id="inside">`;
        const field = root.getElementById("field") as HTMLInputElement;
        const next = to && (root.getElementById(to) ?? document.getElementById(to));
        field.addEventListener("keyup", () => {
          if (field.value.length === 4 && next) next.focus();
        });
        encodes(field);
        // eslint-disable-next-line no-await-in-loop
        expect(await typeValue(field, "1234", setter, { mayEncodeOnLeave: true })).toBeUndefined();
        expect(field.value).toBe("8317");
      }
    },
  );

  it("sends them in place, before the next key", async () => {
    document.body.innerHTML = `<input id="a"><input id="b">`;
    const [a, b] = [...document.querySelectorAll("input")] as [HTMLInputElement, HTMLInputElement];
    unfocusedWindow();
    const events = record(a, b);
    a.addEventListener("keydown", () => events.push("keydown@a"));
    a.addEventListener("keyup", () => events.push("keyup@a"));
    a.addEventListener("input", () => {
      if (a.value.length === 1) b.focus();
    });
    expect(await typeValue(a, "12", setter)).toBeUndefined();
    expect(events).toEqual([
      "focus@a",
      "focusin@a",
      "keydown@a",
      "blur@a",
      "focusout@a",
      "focus@b",
      "focusin@b",
      "keyup@a",
      "keydown@a",
      "keyup@a",
    ]);
  });

  it.each([
    ["at once", (move: () => void) => move()],
    ["in a timer", (move: () => void) => setTimeout(move, 0)],
  ])("sends them for a move the page's change handler makes %s", async (_when, run) => {
    document.body.innerHTML = `<input id="a"><input id="b">`;
    const [a, b] = [...document.querySelectorAll("input")] as [HTMLInputElement, HTMLInputElement];
    a.addEventListener("change", () => run(() => b.focus()));
    unfocusedWindow();
    const events = record(a, b);
    expect(await typeValue(a, "12", setter)).toBeUndefined();
    expect(events).toEqual([
      "focus@a",
      "focusin@a",
      "blur@a",
      "focusout@a",
      "focus@b",
      "focusin@b",
    ]);
  });

  it("sends them for a move the page makes as the old text is cleared", async () => {
    document.body.innerHTML = `<input id="a" value="old"><input id="b">`;
    const [a, b] = [...document.querySelectorAll("input")] as [HTMLInputElement, HTMLInputElement];
    a.addEventListener("input", () => {
      if (a.value === "") b.focus();
    });
    unfocusedWindow();
    const events = record(a, b);
    expect(await typeValue(a, "12", setter)).toBeUndefined();
    expect(events).toEqual([
      "focus@a",
      "focusin@a",
      "blur@a",
      "focusout@a",
      "focus@b",
      "focusin@b",
    ]);
  });

  it("sends no blur to a field the page's own handler kept from taking focus", async () => {
    document.body.innerHTML = `<input id="a"><input id="b"><input id="c">`;
    const [a, b, c] = [...document.querySelectorAll("input")] as [
      HTMLInputElement,
      HTMLInputElement,
      HTMLInputElement,
    ];
    a.addEventListener("keyup", () => {
      if (a.value.length === 2) b.focus();
    });
    a.addEventListener("focusout", () => c.focus());
    unfocusedWindow();
    const events = record(a, b, c);
    expect(await typeValue(a, "12", setter)).toBeUndefined();
    expect(events).toEqual([
      "focus@a",
      "focusin@a",
      "blur@a",
      "focusout@a",
      "focus@c",
      "focusin@c",
    ]);
  });

  it("sends a blur to a field whose own focus handler moves focus on", async () => {
    document.body.innerHTML = `<input id="a"><input id="b"><input id="c">`;
    const [a, b, c] = [...document.querySelectorAll("input")] as [
      HTMLInputElement,
      HTMLInputElement,
      HTMLInputElement,
    ];
    a.addEventListener("keyup", () => {
      if (a.value.length === 2) b.focus();
    });
    b.addEventListener("focusin", () => c.focus());
    unfocusedWindow();
    const events = record(a, b, c);
    expect(await typeValue(a, "12", setter)).toBeUndefined();
    expect(events).toEqual(
      ["a", "b", "c"].flatMap((id) =>
        ["focus", "focusin", "blur", "focusout"]
          .map((type) => `${type}@${id}`)
          .slice(0, id === "c" ? 2 : 4),
      ),
    );
  });

  it("sends nothing for a move into another frame that took this page's focus", () => {
    document.body.innerHTML = `<input id="a">`;
    const a = document.getElementById("a") as HTMLInputElement;
    a.focus();
    const events = record(a);
    const hasFocus = vi.spyOn(document, "hasFocus").mockReturnValue(true);
    const follow = followFocus();
    a.blur();
    hasFocus.mockReturnValue(false);
    follow();
    follow();
    expect(events).toEqual(["blur@a", "focusout@a"]);
  });

  it("blurs a field inside a shadow root", async () => {
    document.body.innerHTML = `<div id="host"></div>`;
    const root = document.getElementById("host")!.attachShadow({ mode: "open" });
    root.innerHTML = `<input id="field">`;
    const field = root.getElementById("field") as HTMLInputElement;
    unfocusedWindow();
    const events = record(field);
    expect(await typeValue(field, "me", setter)).toBeUndefined();
    expect(events).toEqual(["focus@field", "focusin@field", "blur@field", "focusout@field"]);
    expect(root.activeElement).toBeNull();
  });

  it("finds the focused field inside a closed shadow root (ADR 0070)", async () => {
    document.body.innerHTML = `<form><input id="a"><x-field id="host"></x-field></form>`;
    const host = document.getElementById("host")!;
    const root = host.attachShadow({ mode: "closed" });
    closedRoots.set(host, root);
    root.innerHTML = `<input id="field">`;
    const field = root.getElementById("field") as HTMLInputElement;
    (document.getElementById("a") as HTMLInputElement).focus();
    unfocusedWindow();
    const events = record(field);
    expect(focusElement(field)).toBe(true);
    expect(document.activeElement).toBe(host);
    expect(events).toEqual(["focus@field", "focusin@field"]);
  });

  it("sends a press's focus move in a window without focus, and keeps the button focused", async () => {
    document.body.innerHTML = `<input id="code"><button id="t" type="button">Verify</button>`;
    const input = document.getElementById("code") as HTMLInputElement;
    const button = document.getElementById("t")!;
    input.focus();
    unfocusedWindow();
    const events = record(input, button);
    await pressElement(button);
    expect(events).toEqual(["blur@code", "focusout@code", "focus@t", "focusin@t"]);
    expect(document.activeElement).toBe(button);
  });

  it("counts focus a shadow host delegates to an element inside it", async () => {
    document.body.innerHTML = `<input id="code"><div id="host" tabindex="0"></div>`;
    const host = document.getElementById("host")!;
    const root = host.attachShadow({ mode: "open", delegatesFocus: true });
    root.innerHTML = `<button id="inner">Go</button>`;
    expect(focusElement(host)).toBe(true);
    (document.getElementById("code") as HTMLInputElement).focus();
    await pressElement(host);
    expect(document.activeElement).toBe(host);
    expect(root.activeElement).toBe(root.getElementById("inner"));
  });
});
