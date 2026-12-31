import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { noteFillWrite, recordFillEdits } from "../page/fill-edits";
import { findKeypad } from "../page/keypad";
import { typeOnKeypad } from "../page/keypad-typing";
import { createIdentityPage } from "./content-identity-page";

// A page after the login that only confirms who the person is (ADR 0035 amendment of
// 2026-12-31), as the document sees it: it says whether it shows one, and presses its one button
// only while the page stays what it was. Synthetic pages and values only.
const { sent, worker } = vi.hoisted(() => ({
  sent: [] as Record<string, unknown>[],
  worker: { allows: undefined as undefined | (() => unknown) },
}));
vi.mock("../messaging/protocol", () => ({
  sendMessage: async (_channel: string, message: Record<string, unknown>) => {
    sent.push(message);
    return message["type"] === "login.identity.authorize" ? (worker.allows?.() ?? true) : undefined;
  },
}));

const value = "synthetic-answer";
let acts: string[] = [];
let listening: AbortController;
let stopEdits: () => void;
let identity: ReturnType<typeof createIdentityPage>;
const $ = <Of extends HTMLElement = HTMLInputElement>(selector: string) =>
  document.querySelector<Of>(selector)!;
beforeEach(() => {
  acts = [];
  listening = new AbortController();
  document.addEventListener("click", () => acts.push("click"), { signal: listening.signal });
  document.addEventListener(
    "submit",
    (event) => {
      event.preventDefault();
      acts.push("submit");
    },
    { signal: listening.signal },
  );
  document.body.innerHTML = `<h1>秘密のこたえの確認</h1><form action="/auth" method="post">
    <label for="v">秘密のこたえ</label><input id="v"><p id="note"></p>
    <button>本人確認</button></form>`;
  // As at document_start: the record of the person's edits is there before the page is.
  const loading = vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
  stopEdits = recordFillEdits(document, window);
  loading.mockRestore();
  identity = createIdentityPage({ token: "synthetic-token", cancelled: false });
});
afterEach(() => {
  listening.abort();
  identity.stop();
  stopEdits();
  delete (window as unknown as Record<symbol, unknown>)[Symbol.for("pateat.fillEdits")];
  sent.length = 0;
  worker.allows = undefined;
  document.body.innerHTML = "";
});
const look = () =>
  identity.look({
    version: 1,
    type: "login.identity.look",
    token: "synthetic-token",
    pressId: "synthetic-press",
    path: location.pathname,
    origin: location.origin,
    target: { by: "id", value: "v" },
    value: { name: "秘密の答え" },
  });
/** Types as the fill of a verification page does. */
function type(text = value) {
  const input = $("#v");
  noteFillWrite(window, input);
  input.value = text;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
const press = (typed = value) =>
  identity.press({
    version: 1,
    type: "login.identity.press",
    token: "synthetic-token",
    pressId: "synthetic-press",
    expiresAt: Date.now() + 5000,
    value: typed,
  });

describe("the press of a page that only confirms who the person is", () => {
  it("asks the worker and presses once, without telling the value", async () => {
    expect(await look()).toEqual({ ok: true });
    type();
    expect(await press()).toEqual({ ok: true });
    expect(acts).toEqual(["click", "submit"]);
    expect(sent.map((message) => message["type"])).toEqual(["login.identity.authorize"]);
    expect(JSON.stringify(sent)).not.toContain(value);
    // It is spent.
    expect(await press()).toEqual({ ok: false, reason: "page-changed" });
    expect(acts).toEqual(["click", "submit"]);
  });

  it.each<[string, () => void, string]>([
    [
      "the page then names another purpose",
      () => ($("#note").textContent = "退会します。"),
      "other-purpose",
    ],
    ["the page shows an error", () => ($("#note").textContent = "こたえが違います。"), "error"],
    ["the value is another one", () => type("other"), "value-refused"],
    ["another field appears", () => $("form").append(document.createElement("input")), "fields"],
    [
      "the button is another one",
      () => $("button").replaceWith($("button").cloneNode(true)),
      "page-changed",
    ],
    ["the worker does not agree", () => (worker.allows = () => false), "not-allowed"],
  ])("does not press when %s", async (_name, change, reason) => {
    expect(await look()).toEqual({ ok: true });
    type();
    change();
    expect(await press()).toEqual({ ok: false, reason });
    expect(acts).toEqual([]);
  });

  it("does not press a page that sent its form by itself", async () => {
    expect(await look()).toEqual({ ok: true });
    type();
    $<HTMLFormElement>("form").requestSubmit();
    expect(await press()).toEqual({ ok: true, itself: true });
    expect(acts).toEqual(["submit"]);
  });

  it("presses once after the page's own keys typed the value", async () => {
    const keys = [..."1234567890"].map((key) => `<button type="button">${key}</button>`);
    $("#note").innerHTML = `<span class="pad">${keys.join("")}</span>`;
    const input = $("#v");
    input.readOnly = true;
    $(".pad").addEventListener("click", ({ target }) => {
      if (target instanceof HTMLButtonElement) input.value += target.textContent;
    });
    expect(await look()).toEqual({ ok: true });
    noteFillWrite(window, input);
    expect(await typeOnKeypad(input, "4321", () => findKeypad(document, input))).toBeUndefined();
    acts = [];
    expect(await press("4321")).toEqual({ ok: true });
    expect(acts).toEqual(["click", "submit"]);
  });

  it("tells of an error that the page shows after the press", async () => {
    await look();
    type();
    await press();
    $("#note").textContent = "こたえが違います。";
    await vi.waitFor(() =>
      expect(sent.at(-1)).toMatchObject({
        type: "login.identity.refused",
        pressId: "synthetic-press",
      }),
    );
  });
});
