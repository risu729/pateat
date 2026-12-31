import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { observedPath } from "../observation/path";
import { takeKeysOnly } from "../page/cancelled-keys-fixture";
import { installLoginContent } from "./content";

// A secret's chosen characters (ADR 0091), as a login's fill puts them in: the content
// script reads the positions the page names, asks the background for those characters
// alone, and types each into its input while the page still names the same positions.
// Synthetic page and characters.
type Listener = (
  message: unknown,
  sender: { id: string },
  respond: (value: unknown) => void,
) => boolean | undefined;
const { sent, listeners, onAsk } = vi.hoisted(() => ({
  sent: [] as Record<string, unknown>[],
  listeners: [] as Listener[],
  onAsk: { current: undefined as (() => void) | undefined },
}));

vi.mock("wxt/browser", () => ({
  browser: {
    runtime: {
      id: "synthetic-extension",
      onMessage: {
        addListener: (listener: Listener) => listeners.push(listener),
        removeListener: () => undefined,
      },
    },
  },
}));
vi.mock("../messaging/protocol", () => ({
  sendMessage: async (_channel: string, message: Record<string, unknown>) => {
    sent.push(message);
    if (message["type"] === "login.operation.authorize") return true;
    if (message["type"] === "login.keypad.press") return true;
    // The background answers the characters at the positions asked; the page may change
    // while it answers.
    if (message["type"] === "login.characters") {
      onAsk.current?.();
      return { ok: true, characters: (message["positions"] as number[]).map(String) };
    }
    return { ok: false, reason: "stale-document" };
  },
}));

let uninstall: (() => void) | undefined;
beforeEach(() => {
  sent.length = 0;
  listeners.length = 0;
  onAsk.current = undefined;
  vi.useFakeTimers();
});
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  vi.restoreAllMocks();
  vi.useRealTimers();
  document.body.innerHTML = "";
});

async function ask(message: Record<string, unknown>) {
  const token = sent.find((entry) => typeof entry["token"] === "string")?.["token"];
  const answer: { value?: unknown } = {};
  for (const listener of listeners)
    listener({ version: 1, token, ...message }, { id: "synthetic-extension" }, (value) => {
      answer.value = value;
    });
  for (let tick = 0; tick < 100 && answer.value === undefined; tick += 1)
    // eslint-disable-next-line no-await-in-loop
    await vi.advanceTimersByTimeAsync(100);
  return answer.value;
}
let operations = 0;
/** The page's answer to the fill of the group's secret, as the worker sends it (`login.execute`). */
async function fill(): Promise<unknown> {
  operations += 1;
  const answer = await ask({
    type: "login.execute",
    operation: {
      version: 1,
      attemptId: "attempt-characters",
      operationId: `operation-${operations}`,
      policyRevision: 1,
      expiresAt: Date.now() + 60_000,
      document: { origin: self.origin, tabId: 1, frameId: 0, documentId: "document-characters" },
      stepIndex: 0,
      step: {
        kind: "fill",
        effect: "prepare",
        path: observedPath(location.pathname),
        fields: [{ slot: "password", target: { by: "id", value: "pw1" }, characters: 3 }],
      },
    },
    // The worker sends no value in the secret's place.
    values: [{ slot: "password", value: "", secret: "password" }],
  });
  if (typeof answer !== "object" || answer === null) return answer;
  const {
    operationId: _operation,
    documentId: _document,
    ...rest
  } = answer as Record<string, unknown>;
  return rest;
}
/** Three password inputs of one character under the headings that name their positions. */
const page = (headings: string[]) =>
  `<form><p>Please enter the indicated characters from your password</p><div style="display:flex">${headings
    .map(
      (heading, at) =>
        `<div><div id="heading${at + 1}">${heading}</div><input type="password" id="pw${at + 1}" name="pw${at + 1}" maxlength="1"></div>`,
    )
    .join("")}</div><button type="button" id="login">Log on</button></form>`;
/** Three selects under the same headings, each option's text from `text` of its value. */
const selects = (text: (value: string) => string) =>
  page(["2nd", "5th", "9th"]).replaceAll(
    /<input type="password" (id="pw\d" name="pw\d") maxlength="1">/gu,
    (_, attributes: string) =>
      `<select ${attributes}><option value="">-</option>${[..."0123456789"]
        .map((value) => `<option value="${value}">${text(value)}</option>`)
        .join("")}</select>`,
  );
const typed = () =>
  [...document.querySelectorAll<HTMLInputElement | HTMLSelectElement>("input, select")].map(
    (control) => control.value,
  );
async function install(headings: string[] | string) {
  document.body.innerHTML = typeof headings === "string" ? headings : page(headings);
  uninstall?.();
  listeners.length = 0;
  sent.length = 0;
  uninstall = installLoginContent();
  await vi.advanceTimersByTimeAsync(200);
}
const requests = () => sent.filter((entry) => entry["type"] === "login.characters");

describe("a secret's chosen characters fill", () => {
  it("asks for the positions the page names and types each character into its input", async () => {
    await install(["2nd", "5th", "9th"]);
    expect(await fill()).toEqual({ ok: true, mutation: "possible" });
    expect(requests()).toMatchObject([{ slot: "password", positions: [2, 5, 9] }]);
    expect(typed()).toEqual(["2", "5", "9"]);
  });

  it.each([false, true])(
    "presses the keys of a page that takes them only from its own (ADR 0067), read-only: %s",
    async (readOnly) => {
      await install(["2nd", "5th", "9th"]);
      const inputs = [...document.querySelectorAll("input")];
      const pressed = takeKeysOnly(inputs, { readOnly });
      expect(await fill()).toEqual({ ok: true, mutation: "possible" });
      expect([inputs.map((input) => input.value), pressed]).toEqual([
        ["2", "5", "9"],
        ["2", "5", "9"],
      ]);
    },
  );

  it("types the 1st, 2nd and 3rd characters when the page asks for them", async () => {
    await install(["1st", "2nd", "3rd"]);
    expect(await fill()).toEqual({ ok: true, mutation: "possible" });
    expect(requests()).toMatchObject([{ positions: [1, 2, 3] }]);
    expect(typed()).toEqual(["1", "2", "3"]);
  });

  it("types nothing once the page named another position while the background answered", async () => {
    await install(["2nd", "5th", "9th"]);
    onAsk.current = () => {
      document.getElementById("heading3")!.textContent = "10th";
    };
    expect(await fill()).toMatchObject({ ok: false, reason: "cancelled", detail: "field-changed" });
    expect(typed()).toEqual(["", "", ""]);
  });

  it("types nothing more once the page named another position between inputs", async () => {
    await install(["2nd", "5th", "9th"]);
    document.getElementById("pw1")!.addEventListener("input", () => {
      document.getElementById("heading2")!.textContent = "6th";
    });
    expect(await fill()).toMatchObject({ ok: false, reason: "cancelled", detail: "field-changed" });
    expect(typed()).toEqual(["2", "", ""]);
  });

  it("chooses the option that says each character in a select", async () => {
    await install(selects((value) => value));
    expect(await fill()).toEqual({ ok: true, mutation: "possible" });
    expect(typed()).toEqual(["2", "5", "9"]);
  });

  it("chooses nothing in selects whose values are indexes of other characters", async () => {
    await install(selects((value) => "ABCDEFGHIJ"[Number(value)]!));
    expect(await fill()).toMatchObject({ ok: false, reason: "value-mismatch" });
    expect(typed()).toEqual(["", "", ""]);
  });

  it("ends at once, as a cancel that fills nothing again, once the page emptied an input as it loaded", async () => {
    await install(["2nd", "5th", "9th"]);
    // Browser Mode has already loaded; the fill starts while the page still loads, and the
    // page clears the first input as it finishes loading, after the characters went in.
    const ready = vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
    document.getElementById("pw3")!.addEventListener("change", () => {
      ready.mockReturnValue("complete");
      (document.getElementById("pw1") as HTMLInputElement).value = "";
    });
    // A step that was sent nothing would be retried (`mutation: "none"`); this one was
    // given characters, so it neither reconciles as a possible submission nor retries.
    expect(await fill()).toMatchObject({ ok: false, reason: "cancelled", detail: "form-changed" });
    expect(requests()).toHaveLength(1);
    expect(typed()).toEqual(["", "5", "9"]);
  });
});
