import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { observedPath } from "../observation/path";
import { installLoginContent } from "./content";
import { createChoiceCode } from "./content-choice-code";

// A mailed one-time password that is chosen on the page (ADR 0092 amendment of 2026-12-31), as
// the document sees it: it names the choices once the worker asks, and clicks those the worker
// names and nothing else. Synthetic pages and words only.
type Listener = (
  message: unknown,
  sender: { id: string },
  respond: (value: unknown) => void,
) => boolean | undefined;
const { sent, listeners, answer } = vi.hoisted(() => ({
  sent: [] as Record<string, unknown>[],
  listeners: [] as Listener[],
  answer: { choices: true as true | undefined },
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
    return message["type"] === "login.document.ready"
      ? { ok: false, reason: "logged-in", ...(answer.choices ? { choices: true } : {}) }
      : undefined;
  },
}));

const names = ["Kite", "Lamp", "Boat", "Drum", "One"];
const html = `<h1>One-time password</h1><form>
  <p>Select what the one-time password in our email names.</p>
  <div>${names.map((name) => `<label><input type="checkbox">${name}</label>`).join("")}</div>
  <button>Verify</button></form>`;
let uninstall: (() => void) | undefined;
let clicks: string[] = [];
let listening: AbortController;
beforeEach(() => {
  clicks = [];
  listening = new AbortController();
  document.addEventListener(
    "click",
    ({ target }) => clicks.push((target as Element).closest("label")?.textContent ?? "other"),
    { capture: true, signal: listening.signal },
  );
});
afterEach(() => {
  uninstall?.();
  uninstall = undefined;
  listening.abort();
  listeners.length = 0;
  sent.length = 0;
  answer.choices = true;
  document.body.innerHTML = "";
});

const path = () => observedPath(location.pathname);
const said = () =>
  sent
    .filter(({ type }) => type === "login.document.choice-code")
    .map(({ names: shown, chosen }) => shown ?? (chosen ? "chosen" : "gone"));
async function install() {
  uninstall = installLoginContent({ top: true });
  await vi.waitFor(() =>
    expect(sent.some(({ type }) => type === "login.document.ready")).toBe(true),
  );
}
const token = () => sent.find(({ token: own }) => own)!["token"];
const choose = (chosen: number[], shown = names) =>
  new Promise((resolve) => {
    const message = {
      version: 1,
      type: "login.choice-code.choose",
      token: token(),
      path: path(),
      names: shown,
      chosen,
    };
    for (const listener of listeners) listener(message, { id: "synthetic-extension" }, resolve);
  });
async function looked() {
  for (let frame = 0; frame < 20; frame++)
    // eslint-disable-next-line no-await-in-loop
    await new Promise((resolve) => requestAnimationFrame(resolve));
}
const boxes = () => [...document.querySelectorAll<HTMLInputElement>("input")];

describe("choices of a mailed password in a document", () => {
  it("are named once, also when they show later, and chosen without a press", async () => {
    await install();
    await looked();
    expect(said()).toEqual([]);
    document.body.innerHTML = html;
    await vi.waitFor(() => expect(said()).toEqual([names]));
    expect(await choose([1, 4])).toEqual({ ok: true });
    expect(clicks).toEqual(["Lamp", "One"]);
    expect(boxes().map(({ checked }) => checked)).toEqual([false, true, false, false, true]);
    await looked();
    // Cleared by the person afterwards, they are theirs.
    for (const box of boxes()) box.checked = false;
    document.body.append("changed");
    await looked();
    expect(said()).toEqual([names]);
  });

  it("are the person's once one is ticked, and not chosen then", async () => {
    document.body.innerHTML = html;
    await install();
    await vi.waitFor(() => expect(said()).toEqual([names]));
    boxes()[2]!.checked = true;
    document.body.append("changed");
    await vi.waitFor(() => expect(said()).toEqual([names, "chosen"]));
    expect(await choose([1])).toEqual({ ok: false });
    expect(clicks).toEqual([]);
  });

  it("are the person's once they clicked a picture that the page marks by its look alone", async () => {
    const drawn = names.map((name) => `<img alt="${name}" width="40" height="40">`).join("");
    document.body.innerHTML = `<form><h2>One-time password</h2><p>Choose what our email names.</p>
      <div>${drawn}</div><button type="button">Verify</button></form>`;
    await install();
    await vi.waitFor(() => expect(said()).toEqual([names]));
    await userEvent.click(document.querySelector("h2")!);
    expect(said()).toEqual([names]);
    await userEvent.click(document.querySelector("img")!);
    expect(said()).toEqual([names, "chosen"]);
    clicks = [];
    expect(await choose([0, 1])).toEqual({ ok: false });
    document.body.append("changed");
    await looked();
    expect(said()).toEqual([names, "chosen"]);
    expect(clicks).toEqual([]);
  });

  it("are told once more to a worker that started again, which still hears of a click", async () => {
    document.body.innerHTML = html;
    const code = createChoiceCode({ token: "synthetic", cancelled: false }, { top: true });
    const expected: unknown[] = [];
    // More often than a document tells of different choices.
    for (let time = 0; time < 12; time++) {
      code.answered(true);
      expected.push(names);
      // eslint-disable-next-line no-await-in-loop
      await vi.waitFor(() => expect(said()).toEqual(expected));
    }
    code.answered(true);
    await userEvent.click(document.querySelector("label")!);
    expect(said()).toContain("chosen");
    code.answered(true);
    await looked();
    expect(said().at(-1)).toBe("chosen");
    code.stop();
  });

  it("are told to be gone also as the worker starts again", async () => {
    document.body.innerHTML = html;
    const code = createChoiceCode({ token: "synthetic", cancelled: false }, { top: true });
    code.answered(true);
    await vi.waitFor(() => expect(said()).toEqual([names]));
    code.answered(true);
    document.body.innerHTML = "";
    await vi.waitFor(() => expect(said()).toEqual([names, "gone"]));
    code.stop();
  });

  it("are told of again after they were gone for a while", async () => {
    document.body.innerHTML = html;
    await install();
    await vi.waitFor(() => expect(said()).toEqual([names]));
    const form = document.querySelector("form")!;
    form.hidden = true;
    await vi.waitFor(() => expect(said()).toEqual([names, "gone"]));
    form.hidden = false;
    await vi.waitFor(() => expect(said()).toEqual([names, "gone", names]));
  });

  it("are left alone once they came and went ten times", async () => {
    document.body.innerHTML = html;
    const form = document.querySelector("form")!;
    const code = createChoiceCode({ token: "synthetic", cancelled: false }, { top: true });
    code.answered(true);
    for (let time = 1; time <= 10; time++) {
      form.hidden = false;
      // eslint-disable-next-line no-await-in-loop
      await vi.waitFor(() => expect(said()).toHaveLength(2 * time - 1));
      form.hidden = true;
      // eslint-disable-next-line no-await-in-loop
      await vi.waitFor(() => expect(said()).toHaveLength(2 * time));
    }
    form.hidden = false;
    await looked();
    expect(said()).toHaveLength(20);
    code.stop();
  });

  it("are not looked for unless the worker asks, nor where words are chosen and money may move", async () => {
    answer.choices = undefined;
    document.body.innerHTML = html;
    await install();
    await looked();
    expect(said()).toEqual([]);
    uninstall?.();
    sent.length = 0;
    answer.choices = true;
    document.body.innerHTML = html.replace("<h1>One-time password", "<h1>Transfer");
    await install();
    await looked();
    expect(said()).toEqual([]);
    // Pictures are told of there too.
    const picture = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E";
    for (const label of document.querySelectorAll("label"))
      label.lastChild!.replaceWith(
        Object.assign(new Image(20, 20), { src: picture, alt: label.textContent }),
      );
    await vi.waitFor(() => expect(said()).toEqual([names]));
  });

  describe("where money may move", () => {
    const picture = "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg'/%3E";
    const transfer = (shown: readonly string[] = names) => `<h1>Transfer to Synthetic Payee</h1>
      <form><p>Select what the one-time password in our email names.</p><p>Amount: $25.00</p>
      <div>${shown
        .map(
          (name) =>
            `<label><input type="checkbox"><img src="${picture}" width="20" height="20" alt="${name}"></label>`,
        )
        .join("")}</div><button>Transfer now</button></form>`;
    /** The clicks on the checkboxes, by their place, and any on something else. */
    const placed = () => {
      const pressed: (number | string)[] = [];
      document.body.addEventListener(
        "click",
        ({ target }) => {
          const place = boxes().indexOf(target as HTMLInputElement);
          pressed.push(place < 0 ? (target as Element).localName : place);
        },
        { signal: listening.signal },
      );
      return pressed;
    };

    it("are chosen without the button, and the page's amount and words are told to no one", async () => {
      document.title = "Synthetic Payee";
      document.body.innerHTML = transfer();
      const submits = vi.fn((event: Event) => event.preventDefault());
      document.querySelector("form")!.addEventListener("submit", submits);
      const pressed = placed();
      await install();
      await vi.waitFor(() => expect(said()).toEqual([names]));
      expect(await choose([1, 3])).toEqual({ ok: true });
      expect(boxes().map(({ checked }) => checked)).toEqual([false, true, false, true, false]);
      expect(pressed).toEqual([1, 3]);
      expect(submits).not.toHaveBeenCalled();
      const told = sent.filter(({ type }) => type === "login.document.choice-code");
      expect(Object.keys(told[0]!).toSorted()).toEqual([
        "names",
        "path",
        "token",
        "type",
        "version",
      ]);
      expect(JSON.stringify(sent)).not.toMatch(/25\.00|Payee|Transfer/u);
      document.title = "";
    });

    it.each(["Account 1234567", "holder@mail.example", "Pay $5"])(
      "are not told of at all beside one named %s",
      async (name) => {
        document.body.innerHTML = transfer([...names, name]);
        await install();
        await looked();
        expect(said()).toEqual([]);
        expect(await choose([0], [...names, name])).toEqual({ ok: false });
        expect(boxes().some(({ checked }) => checked)).toBe(false);
      },
    );

    it("are the person's once they ticked one", async () => {
      document.body.innerHTML = transfer();
      await install();
      await vi.waitFor(() => expect(said()).toEqual([names]));
      await userEvent.click(boxes()[2]!);
      await vi.waitFor(() => expect(said()).toEqual([names, "chosen"]));
      expect(await choose([0])).toEqual({ ok: false });
      expect(boxes().map(({ checked }) => checked)).toEqual([false, false, true, false, false]);
    });
  });
});
