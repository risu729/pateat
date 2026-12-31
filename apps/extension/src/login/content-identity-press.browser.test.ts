import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { noteFillWrite, recordFillEdits } from "../page/fill-edits";
import { createIdentityPage } from "./content-identity-page";

// Whatever the page, the person or the worker does between the look at a page that only confirms
// who the person is and its one press (ADR 0035 amendment of 2026-12-31, "The press"): each
// leaves the button alone, and nothing of the page or the value is told. Synthetic pages only.
const { sent, worker } = vi.hoisted(() => ({
  sent: [] as Record<string, unknown>[],
  worker: { allows: (): unknown => true },
}));
vi.mock("../messaging/protocol", () => ({
  sendMessage: async (_channel: string, message: Record<string, unknown>) => {
    sent.push(structuredClone(message));
    return message["type"] === "login.identity.authorize" ? worker.allows() : undefined;
  },
}));
// The page's quiet is waited for as ever, but a short one, so that each press takes no second.
vi.mock("../page/quiet", async (importActual) => {
  const actual = await importActual<typeof import("../page/quiet")>();
  return {
    ...actual,
    settled: (document: Document, _quiet: number, until: number) =>
      actual.settled(document, 20, until),
  };
});

const value = "synthetic-answer";
const context = { token: "synthetic-token", cancelled: false };
const path = location.pathname;
let acts: string[] = [];
let listening: AbortController;
let stopEdits: () => void;
let identity: ReturnType<typeof createIdentityPage>;
const $ = <Of extends HTMLElement = HTMLInputElement>(selector: string) =>
  document.querySelector<Of>(selector)!;
beforeEach(() => {
  acts = [];
  worker.allows = () => true;
  context.cancelled = false;
  listening = new AbortController();
  const { signal } = listening;
  document.addEventListener("click", () => acts.push("click"), { signal });
  document.addEventListener(
    "submit",
    (event) => {
      event.preventDefault();
      acts.push("submit");
    },
    { signal },
  );
  document.body.innerHTML = `<iframe name="synthetic-frame" hidden></iframe>
    <h1>秘密のこたえの確認</h1><form action="/auth" method="post" target="synthetic-frame">
    <label for="v">秘密のこたえ</label><input id="v" name="answer"><p id="note"></p>
    <button>本人確認</button></form>`;
  // As at document_start: the record of the person's edits is there before the page is.
  const loading = vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
  stopEdits = recordFillEdits(document, window);
  loading.mockRestore();
  identity = createIdentityPage(context);
});
afterEach(() => {
  listening.abort();
  identity.stop();
  stopEdits();
  delete (window as unknown as Record<symbol, unknown>)[Symbol.for("pateat.fillEdits")];
  sent.length = 0;
  document.body.innerHTML = "";
  history.replaceState(null, "", path);
});
const look = (change: object = {}) =>
  identity.look({
    version: 1,
    type: "login.identity.look",
    token: "synthetic-token",
    pressId: "synthetic-press",
    path: location.pathname,
    origin: location.origin,
    target: { by: "id", value: "v" },
    value: { name: "秘密の答え" },
    ...change,
  });
/** Types as the fill of a verification page does. */
function type(text = value) {
  const input = $("#v");
  noteFillWrite(window, input);
  input.value = text;
  input.dispatchEvent(new Event("input", { bubbles: true }));
}
const command = (change: object = {}) => ({
  version: 1 as const,
  type: "login.identity.press" as const,
  token: "synthetic-token",
  pressId: "synthetic-press",
  expiresAt: Date.now() + 5000,
  value,
  ...change,
});
const press = (change?: object) => identity.press(command(change));
/** The page was found, and Pateat typed its value. */
async function typed() {
  expect(await look()).toEqual({ ok: true });
  type();
}
const types = () => sent.map((message) => message["type"]);
const button = () => $<HTMLButtonElement>("button");
const note = (text: string) => () => void ($("#note").textContent = text);

describe("the look before anything is typed", () => {
  it.each<[string, () => void, object, string]>([
    ["the field is gone", () => $("#v").remove(), {}, "field-missing"],
    [
      "its target names two fields",
      () => $("form").insertAdjacentHTML("beforeend", `<input name="answer">`),
      { target: { by: "name", value: "answer" } },
      "field-missing",
    ],
    ["the page shows another path", () => {}, { path: "/other" }, "page-changed"],
    [
      "the page is another origin's",
      () => {},
      { origin: "https://elsewhere.example" },
      "page-changed",
    ],
    ["the login was cancelled", () => (context.cancelled = true), {}, "page-changed"],
    ["a value is there already", () => ($("#v").value = "kept"), {}, "field"],
    [
      "the form goes by mail",
      () => $("form").setAttribute("action", "mailto:synthetic@login.example"),
      {},
      "destination",
    ],
    ["it names another purpose", note("退会します。"), {}, "other-purpose"],
  ])("finds none when %s, and says only why", async (_name, change, asks, reason) => {
    change();
    expect(await look(asks)).toEqual({ ok: false, reason });
    // What was not found is not pressed.
    expect(await press()).toEqual({ ok: false, reason: "page-changed" });
    expect(acts).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("waits for a page that still loads", async () => {
    const heading = $("h1");
    heading.remove();
    const loading = vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
    const looked = look();
    document.body.prepend(heading);
    loading.mockRestore();
    window.dispatchEvent(new Event("load"));
    expect(await looked).toEqual({ ok: true });
  });

  it("forgets the page it found before, with its press", async () => {
    await typed();
    $("#v").value = "";
    expect(await look({ pressId: "synthetic-later" })).toEqual({ ok: true });
    type();
    expect(await press()).toEqual({ ok: false, reason: "page-changed" });
    expect(acts).toEqual([]);
  });
});

/** What keeps the page from being pressed, whenever it happens. */
const changes: [string, () => unknown, string][] = [
  ["the text names another purpose", note("退会します。"), "other-purpose"],
  ["a heading does", () => ($("h1").textContent = "退会のお手続き"), "other-purpose"],
  ["an amount shows", note("1,200円"), "amount"],
  ["an error shows", note("こたえが違います。"), "error"],
  ["another field shows", () => $("form").append(document.createElement("input")), "fields"],
  ["the button says something else", () => (button().textContent = "退会する"), "button"],
  ["the button is a new one", () => button().replaceWith(button().cloneNode(true)), "page-changed"],
  ["the field is a new one", () => $("#v").replaceWith($("#v").cloneNode(true)), "page-changed"],
  [
    "the form goes elsewhere",
    () => $("form").setAttribute("action", "https://elsewhere.example/auth"),
    "page-changed",
  ],
  ["the page shows another path", () => history.replaceState(null, "", "/other"), "page-changed"],
  ["the login was cancelled", () => (context.cancelled = true), "page-changed"],
  ["the page changed the value", () => ($("#v").value = "SYNTHETIC-ANSWER"), "value-refused"],
  [
    "the page holds another account",
    () =>
      $("form").insertAdjacentHTML(
        "beforeend",
        `<input type="hidden" name="email" value="someone@other.example">`,
      ),
    "other-account",
  ],
];
const holder = () => ({ account: { username: "holder@mail.example" } });

describe("the page between the fill and the press", () => {
  it.each(changes)("is not pressed, nor asked about, when %s", async (_name, change, reason) => {
    await typed();
    change();
    expect(await press(holder())).toEqual({ ok: false, reason });
    expect(acts).toEqual([]);
    expect(sent).toEqual([]);
  });

  it.each(changes)(
    "is not pressed when %s while the worker is asked",
    async (_name, change, reason) => {
      await typed();
      worker.allows = () => {
        change();
        return true;
      };
      expect(await press(holder())).toEqual({ ok: false, reason });
      expect(acts).toEqual([]);
      expect(types()).toEqual(["login.identity.authorize"]);
    },
  );

  it("is not pressed when it changes under the pointer", async () => {
    await typed();
    button().addEventListener("mousedown", note("退会します。"));
    expect(await press()).toEqual({ ok: false, reason: "not-pressed" });
    expect(acts).toEqual([]);
  });

  it("is pressed for the account it shows", async () => {
    await typed();
    expect(await press(holder())).toEqual({ ok: true });
    expect(acts).toEqual(["click", "submit"]);
  });

  it("is waited for until it is quiet", async () => {
    await typed();
    const pressed = press();
    // The page still adds what it is about.
    note("退会します。")();
    expect(await pressed).toEqual({ ok: false, reason: "other-purpose" });
    expect(acts).toEqual([]);
  });
});

describe("the person's own hand", () => {
  it.each([
    ["changed the value", "x"],
    ["typed the same value again", undefined],
  ])("%s: the page is theirs to send", async (_name, more) => {
    await typed();
    acts = [];
    if (more) await userEvent.type($("#v"), more);
    else {
      await userEvent.clear($("#v"));
      await userEvent.type($("#v"), value);
    }
    acts = [];
    expect(await press()).toEqual({ ok: false, reason: "edited" });
    expect(acts).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("changed the value while the worker was asked", async () => {
    await typed();
    worker.allows = async () => {
      await userEvent.type($("#v"), "x");
      acts = [];
      return true;
    };
    expect(await press()).toEqual({ ok: false, reason: "edited" });
    expect(acts).toEqual([]);
  });
});

describe("a button the page disables", () => {
  it.each<[string, () => void, () => void]>([
    ["by its state", () => (button().disabled = true), () => (button().disabled = false)],
    [
      "by its ARIA state",
      () => button().setAttribute("aria-disabled", "true"),
      () => button().removeAttribute("aria-disabled"),
    ],
  ])("%s is pressed once it can be", async (_name, disable, enable) => {
    disable();
    await typed();
    const pressed = press();
    // Longer than the page's quiet, so that the press waits for the button itself.
    setTimeout(() => {
      expect(types()).toEqual([]);
      enable();
    }, 80);
    expect(await pressed).toEqual({ ok: true });
    expect(acts).toEqual(["click", "submit"]);
    expect(types()).toEqual(["login.identity.authorize"]);
  });
  it("is not pressed when it never can be, and the worker is not asked", async () => {
    button().disabled = true;
    await typed();
    expect(await press({ expiresAt: Date.now() + 150 })).toEqual({
      ok: false,
      reason: "button-disabled",
    });
    expect(acts).toEqual([]);
    expect(sent).toEqual([]);
  });
  it("is not pressed when it is disabled again meanwhile", async () => {
    await typed();
    worker.allows = () => {
      button().disabled = true;
      return true;
    };
    expect(await press()).toMatchObject({ ok: false });
    expect(acts).toEqual([]);
  });
  it("is not pressed when the page changed while it was waited for", async () => {
    button().disabled = true;
    await typed();
    const pressed = press();
    setTimeout(() => {
      note("退会します。")();
      button().disabled = false;
    }, 80);
    expect(await pressed).toMatchObject({ ok: false });
    expect(acts).toEqual([]);
  });
});

describe("a page that sends its form by itself", () => {
  const form = () => $<HTMLFormElement>("form");
  const ways: [string, () => void, string[]][] = [
    ["asks for its submit", () => form().requestSubmit(), ["submit"]],
    ["submits it by a script", () => form().submit(), []],
    ["reads its data to send", () => void new FormData(form()), []],
  ];
  it.each(ways)("%s once the value is in, and is not pressed", async (_name, sends, own) => {
    expect(await look()).toEqual({ ok: true });
    $("#v").addEventListener("input", sends);
    type();
    expect(await press()).toEqual({ ok: true, itself: true });
    expect(acts).toEqual(own);
    expect(sent).toEqual([]);
  });
  it.each(ways)("%s while the worker is asked", async (_name, sends, own) => {
    await typed();
    worker.allows = () => {
      sends();
      return true;
    };
    expect(await press()).toEqual({ ok: true, itself: true });
    expect(acts).toEqual(own);
  });
  it.each(ways)("%s while its button is waited for", async (_name, sends, own) => {
    button().disabled = true;
    await typed();
    const pressed = press();
    setTimeout(() => {
      sends();
      button().disabled = false;
    }, 80);
    expect(await pressed).toEqual({ ok: true, itself: true });
    expect(acts).toEqual(own);
  });
  it("counts as sent also when the worker did not agree", async () => {
    await typed();
    worker.allows = () => {
      form().requestSubmit();
      return false;
    };
    expect(await press()).toEqual({ ok: true, itself: true });
  });
  it("is pressed when it read the form before the whole value was in", async () => {
    expect(await look()).toEqual({ ok: true });
    $("#v").value = "synth";
    void new FormData(form());
    $("#v").value = "";
    type();
    expect(await press()).toEqual({ ok: true });
    expect(acts).toEqual(["click", "submit"]);
  });
  it("is pressed when another form of it was sent", async () => {
    document.body.insertAdjacentHTML("beforeend", `<form id="other"></form>`);
    await typed();
    $<HTMLFormElement>("#other").requestSubmit();
    acts = [];
    expect(await press()).toEqual({ ok: true });
    expect(acts).toEqual(["click", "submit"]);
  });
});

describe("the worker's word", () => {
  it.each<[string, () => unknown]>([
    ["says no", () => false],
    ["does not answer", () => undefined],
    ["answers something else", () => ({ ok: true })],
    ["is gone", () => Promise.reject(new Error("synthetic"))],
  ])("is needed: it %s", async (_name, allows) => {
    await typed();
    worker.allows = allows;
    expect(await press()).toEqual({ ok: false, reason: "not-allowed" });
    expect(acts).toEqual([]);
    // It is spent, so asking again does not press either.
    worker.allows = () => true;
    expect(await press()).toEqual({ ok: false, reason: "page-changed" });
    expect(acts).toEqual([]);
  });
  it("is asked for each other origin that the form may go to", async () => {
    $("form").setAttribute("action", "https://elsewhere.example/auth?key=1");
    await typed();
    worker.allows = () => false;
    await press();
    expect(sent).toEqual([
      {
        version: 1,
        type: "login.identity.authorize",
        token: "synthetic-token",
        pressId: "synthetic-press",
        destinations: ["https://elsewhere.example/auth?key=1"],
      },
    ]);
    expect(acts).toEqual([]);
  });
  it("does not outlast the press's time", async () => {
    await typed();
    expect(await press({ expiresAt: Date.now() - 1 })).toEqual({
      ok: false,
      reason: "page-changed",
    });
    const expiresAt = Date.now() + 200;
    expect(await look({ pressId: "synthetic-later" })).toMatchObject({ ok: false });
    $("#v").value = "";
    expect(await look({ pressId: "synthetic-later" })).toEqual({ ok: true });
    type();
    worker.allows = () =>
      new Promise((resolve) => setTimeout(() => resolve(true), expiresAt + 50 - Date.now()));
    expect(await press({ pressId: "synthetic-later", expiresAt })).toEqual({
      ok: false,
      reason: "page-changed",
    });
    expect(acts).toEqual([]);
  });
});

describe("what a press leaves behind", () => {
  it("is one press, however often it is asked for at once", async () => {
    await typed();
    await Promise.all([press(), press(), press()]);
    expect(acts).toEqual(["click", "submit"]);
  });
  it("is neither the value nor the username, in the command or a message", async () => {
    await typed();
    const asked = { ...command(), ...holder() };
    expect(await identity.press(asked)).toEqual({ ok: true });
    note("こたえが違います。")();
    await vi.waitFor(() => expect(types()).toContain("login.identity.refused"));
    expect(asked.value).toBe("");
    expect(asked.account.username).toBe("");
    const told = JSON.stringify(sent);
    for (const secret of [value, "holder", "こたえ", "本人確認", "answer"])
      expect(told).not.toContain(secret);
  });
  it("tells of an error in place once, and of none on a page it left", async () => {
    await typed();
    await press();
    note("こたえが違います。")();
    await vi.waitFor(() => expect(types()).toContain("login.identity.refused"));
    note("こたえがまた違います。")();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(types().filter((entry) => entry === "login.identity.refused")).toHaveLength(1);
  });
  it.each<[string, () => void]>([
    ["shows another path", () => history.replaceState(null, "", "/account")],
    ["drew another form", () => $("#v").remove()],
    ["was stopped", () => identity.stop()],
  ])("tells of no error of a page that %s", async (_name, change) => {
    await typed();
    await press();
    change();
    note("こたえが違います。")();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(types()).toEqual(["login.identity.authorize"]);
  });
  it("does not tell of an error when nothing was pressed", async () => {
    await typed();
    worker.allows = () => false;
    await press();
    note("こたえが違います。")();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(types()).toEqual(["login.identity.authorize"]);
  });
});
