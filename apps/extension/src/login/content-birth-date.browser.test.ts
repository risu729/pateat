import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { recordFillEdits } from "../page/fill-edits";
import { createBirthDateWatch, fillBirthDate } from "./content-birth-date";

// A page after the login that asks only for the birth date (ADR 0035 amendment of 2026-12-31),
// as the document sees it: it tells the worker of one, and types and presses only while the page
// stays what it was. Synthetic pages and values only.
const { sent, worker } = vi.hoisted(() => ({
  sent: [] as Record<string, unknown>[],
  worker: { answers: {} as Record<string, () => unknown>, heard: undefined as unknown },
}));
vi.mock("../messaging/protocol", () => ({
  sendMessage: async (_channel: string, message: Record<string, unknown>) => {
    sent.push(message);
    if (message["type"] !== "login.birth-date.authorize") return worker.heard;
    const answer = worker.answers[message["stage"] as string];
    return answer ? answer() : true;
  },
}));

const address = location.href;
let acts: string[] = [];
let listening: AbortController;
let stopEdits: () => void;
let watch: ReturnType<typeof createBirthDateWatch> | undefined;
beforeEach(() => {
  acts = [];
  listening = new AbortController();
  for (const type of ["click", "submit"])
    document.addEventListener(
      type,
      (event) => {
        if (type === "submit") event.preventDefault();
        acts.push(type);
      },
      { capture: true, signal: listening.signal },
    );
});
afterEach(() => {
  listening.abort();
  watch?.stop();
  watch = undefined;
  stopEdits();
  delete (window as unknown as Record<symbol, unknown>)[Symbol.for("pateat.fillEdits")];
  sent.length = 0;
  worker.answers = {};
  worker.heard = undefined;
  document.body.innerHTML = "";
  history.replaceState(null, "", address);
});

const html = ({ button = "<button>Submit</button>", action = "/account/verify-dob" } = {}) =>
  `<h1>Confirm date of birth</h1><form action="${action}" method="post">
    <input type="hidden" name="DateOfBirth">
    <input type="tel" name="DobDay" maxlength="2" placeholder="DD">
    <input type="tel" name="DobMonth" maxlength="2" placeholder="MM">
    <input type="tel" name="DobYear" maxlength="4" placeholder="YYYY">${button}</form>`;
function show(body: string) {
  document.body.innerHTML = body;
  // As at document_start: the record of the person's edits is there before the page is.
  const loading = vi.spyOn(document, "readyState", "get").mockReturnValue("loading");
  stopEdits = recordFillEdits(document, window);
  loading.mockRestore();
}
const $ = <Of extends HTMLElement = HTMLInputElement>(selector: string) =>
  document.querySelector<Of>(selector)!;
const values = () =>
  [...document.querySelectorAll<HTMLInputElement>("input[type='tel']")].map(({ value }) => value);
const context = () => ({ token: "synthetic-token", cancelled: false });
const fill = (username?: string, change: object = {}) =>
  fillBirthDate(context(), {
    version: 1,
    type: "login.birth-date.fill",
    token: "synthetic-token",
    fillId: "synthetic-fill",
    path: location.pathname,
    origin: location.origin,
    expiresAt: Date.now() + 2000,
    date: { year: "1990", month: "04", day: "05" },
    ...(username === undefined ? {} : { account: { username } }),
    ...change,
  });
const asked = () => sent.map(({ stage, destinations }) => [stage, destinations]);
const typed = ["05", "04", "1990"];

describe("the fill of a page that asks only for the birth date", () => {
  it("types each part, asks before it types and before it presses, and presses once", async () => {
    show(html());
    worker.answers = {
      type: () => values().every((value) => value === ""),
      press: () => values().join() === typed.join(),
    };
    expect(await fill()).toEqual({ ok: true });
    expect(values()).toEqual(typed);
    expect(acts).toEqual(["click", "submit"]);
    expect(asked()).toEqual([
      ["type", []],
      ["press", []],
    ]);
    expect(JSON.stringify(sent)).not.toContain("1990");
  });

  it("waits for a button that the page enables once the date is in", async () => {
    show(html({ button: "<button disabled>Submit</button>" }));
    $("form").addEventListener("input", () => {
      if (values().join() === typed.join())
        setTimeout(() => {
          $<HTMLButtonElement>("button").disabled = false;
        }, 50);
    });
    expect(await fill()).toEqual({ ok: true });
    expect(acts).toEqual(["click", "submit"]);
  });

  it.each<[string, () => void, string, string[]]>([
    [
      "shows another field meanwhile",
      () => $("[name=DobMonth]").addEventListener("input", () => $("form").append(text())),
      "page-changed",
      ["05", "04", ""],
    ],
    [
      "undoes a part",
      () =>
        $("[name=DobYear]").addEventListener("input", () => {
          $("[name=DobDay]").value = "";
        }),
      "value-refused",
      ["", "04", "1990"],
    ],
    [
      "marks a part as wrong",
      () =>
        $("[name=DobYear]").addEventListener("input", () =>
          $("[name=DobYear]").setAttribute("aria-invalid", "true"),
        ),
      "value-refused",
      typed,
    ],
    [
      "never enables its button",
      () => ($<HTMLButtonElement>("button").disabled = true),
      "button-disabled",
      typed,
    ],
    [
      "sends its form elsewhere once the date is in",
      () =>
        $("[name=DobYear]").addEventListener("input", () =>
          $("form").setAttribute("action", "https://elsewhere.example/"),
        ),
      "page-changed",
      typed,
    ],
  ])("presses nothing when the page %s", async (_name, prepare, reason, left) => {
    show(html());
    prepare();
    expect(await fill(undefined, { expiresAt: Date.now() + 800 })).toEqual({ ok: false, reason });
    expect(values()).toEqual(left);
    expect(acts).toEqual([]);
  });

  const heading = () => ($("h1").textContent = "Delete your account");
  const cover = () =>
    document.body.insertAdjacentHTML(
      "beforeend",
      '<div style="position:fixed;inset:0;background:white">Synthetic notice</div>',
    );
  it.each<[string, () => unknown, string]>([
    ["its heading names another task", heading, "page-changed"],
    ["a layer lies over it", cover, "page-changed"],
    ["an input is hidden", () => ($("[name=DobDay]").style.display = "none"), "page-changed"],
    [
      "it asks for a CAPTCHA",
      () =>
        document.body.insertAdjacentHTML(
          "beforeend",
          '<iframe title="reCAPTCHA" src="https://www.google.com/recaptcha/api2/anchor?k=synthetic" width="304" height="78"></iframe>',
        ),
      "page-changed",
    ],
    [
      "it was drawn anew with the same values",
      () => {
        const held = values();
        $("form").outerHTML = $("form").outerHTML;
        for (const [at, input] of document
          .querySelectorAll<HTMLInputElement>("[type=tel]")
          .entries())
          input.value = held[at]!;
      },
      "page-changed",
    ],
    [
      "its button was drawn anew",
      () => ($("button").outerHTML = "<button>Submit</button>"),
      "page-changed",
    ],
    [
      "the person typed the same once more",
      async () => {
        await userEvent.clear($("[name=DobDay]"));
        await userEvent.type($("[name=DobDay]"), "05");
      },
      "page-changed",
    ],
    [
      "it shows another account",
      () =>
        $("form").insertAdjacentHTML(
          "beforeend",
          '<input type="hidden" name="email" value="someone@other.example">',
        ),
      "other-account",
    ],
    ["it is at another path", () => history.replaceState(null, "", "/other"), "page-changed"],
    ["its time is over", () => new Promise((resolve) => setTimeout(resolve, 2100)), "page-changed"],
    [
      "it says that the date is wrong",
      () => $("form").insertAdjacentHTML("beforeend", "<span class=error>Not right</span>"),
      "value-refused",
    ],
  ])("presses nothing once %s, right before the press", async (_name, change, reason) => {
    show(html());
    worker.answers = {
      press: async () => {
        await change();
        return true;
      },
    };
    expect(await fill("holder@mail.example")).toEqual({ ok: false, reason });
    expect(acts).toEqual([]);
  });

  it("does not click once the page changes under the pointer", async () => {
    show(html());
    $("button").addEventListener("mousedown", heading);
    expect(await fill()).toEqual({ ok: false, reason: "not-pressed" });
    expect(acts).toEqual([]);
  });

  it("stops typing once the heading names another task", async () => {
    show(html());
    $("[name=DobDay]").addEventListener("input", heading);
    expect(await fill()).toEqual({ ok: false, reason: "page-changed" });
    expect(values()).toEqual(["05", "", ""]);
  });

  it("types on while the page says that the rest is missing", async () => {
    show(html());
    const message = document.createElement("span");
    message.className = "error";
    $("form").append(message);
    $("form").addEventListener("input", () => {
      message.textContent = values().includes("") ? "Please fill in the whole date" : "";
    });
    expect(await fill()).toEqual({ ok: true });
    expect(acts).toEqual(["click", "submit"]);
  });

  it.each(["now", "a moment later"])(
    "presses nothing on a page that sends its form itself %s",
    async (when) => {
      show(html());
      const form = $<HTMLFormElement>("form");
      $("[name=DobYear]").addEventListener("input", () => {
        if (values().join() !== typed.join()) return;
        if (when === "now") form.requestSubmit();
        else setTimeout(() => form.requestSubmit(), 20);
      });
      // The worker takes a moment, as it reads the page and the vault anew.
      worker.answers = { press: () => new Promise((resolve) => setTimeout(resolve, 100, true)) };
      expect(await fill()).toEqual({ ok: true, itself: true });
      expect(acts).toEqual(["submit"]);
    },
  );

  it.each<[string, (form: HTMLFormElement) => void]>([
    ["calls `form.submit()`", (form) => form.submit()],
    ["reads the form to send it by itself", (form) => void new FormData(form)],
  ])("presses nothing on a page whose script %s once the date is in", async (_name, sends) => {
    show(`<iframe name="synthetic-frame" hidden></iframe>${html()}`);
    const form = $<HTMLFormElement>("form");
    form.target = "synthetic-frame";
    $("[name=DobYear]").addEventListener("input", () => {
      if (values().join() === typed.join()) sends(form);
    });
    expect(await fill()).toEqual({ ok: true, itself: true });
    expect(acts).toEqual([]);
  });

  it("presses on a page that read its form before the whole date was in", async () => {
    show(html());
    $("[name=DobMonth]").addEventListener("input", () => void new FormData($("form") as never));
    expect(await fill()).toEqual({ ok: true });
    expect(acts).toEqual(["click", "submit"]);
  });

  it.each<[string, string, object, string]>([
    [
      "that a list has no year for",
      html().replace(
        /<input type="tel" name="DobYear"[^>]*>/u,
        "<select name=DobYear><option>Year</option><option>1995</option></select>",
      ),
      {},
      "value-unfit",
    ],
    [
      "into a form sent by mail",
      html({ action: "mailto:synthetic@mail.example" }),
      {},
      "destination",
    ],
    ["on another origin", html(), { origin: "https://elsewhere.example" }, "page-changed"],
  ])("types nothing %s", async (_name, body, change, reason) => {
    show(body);
    expect(await fill(undefined, change)).toEqual({ ok: false, reason });
    expect(sent).toEqual([]);
    expect(values().every((value) => value === "")).toBe(true);
  });

  it("types nothing when the worker does not let it, and presses nothing once it does not", async () => {
    show(html());
    worker.answers = { type: () => false };
    expect(await fill()).toEqual({ ok: false, reason: "not-allowed" });
    expect(values()).toEqual(["", "", ""]);
    worker.answers = { press: () => false };
    expect(await fill()).toEqual({ ok: false, reason: "not-allowed" });
    expect(values()).toEqual(typed);
    expect(acts).toEqual([]);
  });

  it("types nothing on another path, after its time, or for another account", async () => {
    show(`${html()}`);
    expect(await fill(undefined, { path: "/other" })).toMatchObject({ reason: "page-changed" });
    expect(await fill(undefined, { expiresAt: Date.now() - 1 })).toMatchObject({
      reason: "page-changed",
    });
    // As a site keeps the account that a page is for.
    $("form").insertAdjacentHTML(
      "beforeend",
      '<input type="hidden" name="email" value="someone@other.example">',
    );
    expect(await fill("holder@mail.example")).toEqual({ ok: false, reason: "other-account" });
    expect(sent).toEqual([]);
    expect(values()).toEqual(["", "", ""]);
  });

  it("types nothing into inputs the person used", async () => {
    show(html());
    await userEvent.type($("[name=DobDay]"), "1");
    await userEvent.clear($("[name=DobDay]"));
    expect(await fill()).toEqual({ ok: false, reason: "edited" });
    expect(sent).toEqual([]);
  });

  it("names a destination off the page's origin", async () => {
    show(html({ action: "https://login.elsewhere.example/dob" }));
    worker.answers = { type: () => false };
    await fill();
    expect(asked()).toEqual([["type", ["https://login.elsewhere.example/dob"]]]);
  });
});

function text(): HTMLInputElement {
  const input = document.createElement("input");
  input.name = "surname";
  return input;
}

describe("what the document tells of such a page", () => {
  const told = (shows = "empty") =>
    sent.filter(
      (entry) => entry["type"] === "login.document.birth-date" && entry["shows"] === shows,
    );
  const start = (top = true) => (watch = createBirthDateWatch(context(), top));
  const settle = () => new Promise((resolve) => setTimeout(resolve, 1500));

  it("tells of one that shows later, once it is quiet, and only once", async () => {
    show("<h1>Loading</h1>");
    start().look();
    document.body.innerHTML = html();
    await vi.waitFor(
      () =>
        expect(told()).toEqual([
          {
            version: 1,
            type: "login.document.birth-date",
            token: "synthetic-token",
            path: location.pathname,
            shows: "empty",
          },
        ]),
      { timeout: 3000 },
    );
    watch!.look();
    document.body.append(document.createElement("p"));
    await settle();
    expect(told()).toHaveLength(1);
  });

  it("tells nothing before it is asked to look, in a frame, or once the person typed", async () => {
    show(html());
    start();
    await settle();
    watch!.stop();
    start(false).look();
    await settle();
    await userEvent.type($("[name=DobDay]"), "1");
    await userEvent.clear($("[name=DobDay]"));
    start().look();
    await settle();
    expect(told()).toEqual([]);
  }, 10_000);

  it("tells once more of a page the worker could not fill yet, whenever it asks", async () => {
    show(html());
    worker.heard = false;
    const { look } = start();
    for (let time = 1; time <= 5; time++) {
      look();
      // eslint-disable-next-line no-await-in-loop
      await vi.waitFor(() => expect(told()).toHaveLength(time), { timeout: 3000 });
    }
    worker.heard = undefined;
    // The page's own changes do not ask for it.
    document.body.append(document.createElement("p"));
    await settle();
    expect(told()).toHaveLength(5);
  }, 20_000);

  it("tells once more when the worker asked for it before its answer came", async () => {
    show(html());
    const answer = Promise.withResolvers<boolean>();
    worker.heard = answer.promise;
    const { look } = start();
    look();
    await vi.waitFor(() => expect(told()).toHaveLength(1), { timeout: 3000 });
    look();
    await settle();
    expect(told()).toHaveLength(1);
    worker.heard = undefined;
    answer.resolve(false);
    await vi.waitFor(() => expect(told()).toHaveLength(2), { timeout: 3000 });
  }, 10_000);

  it("tells of an error that shows after the press, and of values that came back", async () => {
    show(html());
    start().look();
    await vi.waitFor(() => expect(told()).toHaveLength(1), { timeout: 3000 });
    expect(await fill()).toEqual({ ok: true });
    $("form").insertAdjacentHTML("beforeend", '<span class="error">Not right</span>');
    await vi.waitFor(() => expect(told("refused")).toHaveLength(1), { timeout: 3000 });
    watch!.stop();
    // As the next document shows them, without a word.
    show(html().replace('placeholder="DD"', 'placeholder="DD" value="05"'));
    start().look();
    await vi.waitFor(() => expect(told("asked").length).toBeGreaterThan(0), { timeout: 3000 });
    expect(told()).toHaveLength(1);
  }, 15_000);

  it("tells of a form that is drawn anew three times at most", async () => {
    show(html());
    start().look();
    for (let time = 1; time <= 4; time++) {
      const count = Math.min(time, 3);
      // eslint-disable-next-line no-await-in-loop
      await (time < 4
        ? vi.waitFor(() => expect(told()).toHaveLength(count), { timeout: 3000 })
        : settle());
      document.body.innerHTML = html();
    }
    expect(told()).toHaveLength(3);
  }, 15_000);
});
