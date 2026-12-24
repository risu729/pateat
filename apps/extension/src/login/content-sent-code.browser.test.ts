import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { observedPath } from "../observation/path";
import type { ContentSession } from "./content-session";
import { stopSentCodeWatch, watchSentCode } from "./content-sent-code";

const { sent, closedRoots } = vi.hoisted(() => ({
  sent: [] as Record<string, unknown>[],
  /** Closed shadow roots, which a content script reaches through `dom.openOrClosedShadowRoot`. */
  closedRoots: new WeakMap<Element, ShadowRoot>(),
}));
vi.mock("wxt/browser", () => ({
  browser: {
    dom: {
      openOrClosedShadowRoot: (element: HTMLElement) =>
        closedRoots.get(element) ?? element.shadowRoot,
    },
  },
}));
vi.mock("../messaging/protocol", () => ({
  sendMessage: async (_channel: string, message: Record<string, unknown>) => {
    sent.push(message);
    return undefined;
  },
}));

// The watch of the code input a login waits to type a sent code into (ADR 0092), read in
// Chromium for real trusted input. It says only that the person typed, never what, and
// never reads the input's value. Synthetic page and values only.
let context: ContentSession | undefined;
afterEach(() => {
  if (context) stopSentCodeWatch(context);
  context = undefined;
  document.body.innerHTML = "";
  sent.length = 0;
});

const id = (value: string) => ({ by: "id" as const, value });
const $ = <T extends Element = HTMLInputElement>(selector: string) =>
  document.querySelector<T>(selector)!;
/** Starts a watch of `#code`, or of `any` input, on a fresh page and returns its answer. */
function watch(
  html: string,
  path = observedPath(location.pathname),
  timeoutMs = 60_000,
  any = false,
) {
  document.body.innerHTML = html;
  const waits = new AbortController();
  context = { cancelled: false, token: "synthetic-token", waits } as unknown as ContentSession;
  let answer: unknown;
  watchSentCode(
    context,
    {
      version: 1,
      type: "login.sent-code.watch",
      token: "synthetic-token",
      path,
      ...(any ? {} : { target: id("code") }),
      timeoutMs,
    },
    (value) => {
      answer = value;
    },
  );
  return { answer, waits };
}
/** Counts this world's reads of `input.value`, as the watch would make them. */
function countReads(input: HTMLInputElement) {
  const own = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!;
  const reads = vi.fn();
  Object.defineProperty(input, "value", {
    configurable: true,
    get() {
      reads();
      return own.get!.call(this);
    },
    set(value: string) {
      own.set!.call(this, value);
    },
  });
  return reads;
}
const typed = () => sent.filter((message) => message["type"] === "login.document.code-typed");
const form = `<form><h2>We sent a code to your email</h2><input id="code" autocomplete="one-time-code"><input id="other"><button id="go" type="button">Verify</button></form><input id="search">`;

describe("the watch of a sent code's input (ADR 0092)", () => {
  it("says once, without the value, that the person typed into the input", async () => {
    const { answer } = watch(form);
    expect(answer).toEqual({ ok: true });
    const reads = countReads($("#code"));
    await userEvent.type($("#code"), "12");
    await vi.waitFor(() => expect(typed()).toHaveLength(1));
    expect(typed()).toEqual([
      { version: 1, type: "login.document.code-typed", token: "synthetic-token" },
    ]);
    expect(reads).not.toHaveBeenCalled();
    // The watch ended with it.
    await userEvent.type($("#code"), "3");
    expect(typed()).toHaveLength(1);
  });

  it("takes a paste or typing into another input of the input's form", async () => {
    watch(form);
    await userEvent.type($("#other"), "4");
    await vi.waitFor(() => expect(typed()).toHaveLength(1));
  });

  it("ignores a script's input, and typing outside the input's form", async () => {
    watch(form);
    const input = $("#code");
    input.value = "123456";
    input.dispatchEvent(new Event("input", { bubbles: true }));
    input.dispatchEvent(new InputEvent("beforeinput", { bubbles: true }));
    await userEvent.type($("#search"), "x");
    expect(typed()).toEqual([]);
  });

  it("ends when the login stops waiting, or at its bound", async () => {
    const { waits } = watch(form);
    waits.abort();
    await userEvent.type($("#code"), "1");
    expect(typed()).toEqual([]);
    vi.useFakeTimers();
    try {
      watch(form, undefined, 1_000);
      await vi.advanceTimersByTimeAsync(1_000);
    } finally {
      vi.useRealTimers();
    }
    await userEvent.type($("#code"), "1");
    expect(typed()).toEqual([]);
  });

  it("takes typing into an input of the form inside a closed shadow root", async () => {
    document.body.innerHTML = "";
    const host = document.createElement("code-digit");
    const root = host.attachShadow({ mode: "closed" });
    closedRoots.set(host, root);
    root.innerHTML = `<input id="digit">`;
    watch(form);
    $("form").append(host);
    // A root that shows after the watch began is listened to as well.
    const digit = root.querySelector("input")!;
    digit.focus();
    await userEvent.keyboard("7");
    await vi.waitFor(() => expect(typed()).toHaveLength(1));
  });

  it("finds an input the page rendered again, outside any form", async () => {
    watch(`<div><h2>We sent a code to your email</h2><input id="code"></div><input id="search">`);
    $("#code").replaceWith(Object.assign(document.createElement("input"), { id: "code" }));
    await userEvent.type($("#search"), "x");
    expect(typed()).toEqual([]);
    await userEvent.type($("#code"), "1");
    await vi.waitFor(() => expect(typed()).toHaveLength(1));
  });

  it("takes another digit of a code split over inputs outside any form", async () => {
    const digits = Array.from(
      { length: 6 },
      (_, at) =>
        `<input id="${at ? `d${at}` : "code"}" maxlength="1" inputmode="numeric" autocomplete="one-time-code">`,
    ).join("");
    watch(`<h2>We sent a code to your email</h2>${digits}<input id="search">`);
    await userEvent.type($("#search"), "x");
    expect(typed()).toEqual([]);
    await userEvent.type($("#d3"), "5");
    await vi.waitFor(() => expect(typed()).toHaveLength(1));
  });

  it("does not count a tick of a checkbox in the input's form", async () => {
    watch(
      form.replace(
        "</form>",
        `<label><input id="remember" type="checkbox"> Remember this device</label></form>`,
      ),
    );
    await userEvent.click($("#remember"));
    expect($("#remember").checked).toBe(true);
    expect(typed()).toEqual([]);
    await userEvent.type($("#other"), "1");
    await vi.waitFor(() => expect(typed()).toHaveLength(1));
  });

  it("takes typing into any text input when it names none (ADR 0092 of 2026-12-24)", async () => {
    // The page after the person chose where the code goes: its input may not be known yet.
    const { answer } = watch(form, undefined, undefined, true);
    expect(answer).toEqual({ ok: true });
    // The login that leaves the page to the person does not end it.
    stopSentCodeWatch(context!, true);
    await userEvent.click($("#go"));
    expect(typed()).toEqual([]);
    await userEvent.type($("#search"), "1");
    await vi.waitFor(() => expect(typed()).toHaveLength(1));
  });

  it("answers no watch off the path, or for an input that is not there alone", () => {
    expect(watch(form, "/elsewhere").answer).toEqual({ ok: false });
    expect(watch(`<input id="code"><input id="code">`).answer).toEqual({ ok: false });
    expect(watch(`<div id="code"></div>`).answer).toEqual({ ok: false });
  });
});
