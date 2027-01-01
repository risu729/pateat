import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { observedPath } from "../observation/path";
import { createChoiceCode } from "./content-choice-code";

// The press of the button beside the pictures or checkboxes that a mail named (ADR 0092, third
// amendment of 2026-12-31), in the document that chose them. The two pages have the build of real
// ones, with invented words.
const { sent, state } = vi.hoisted(() => ({
  sent: [] as Record<string, unknown>[],
  state: { allows: true as unknown, asked: undefined as (() => void) | undefined },
}));
vi.mock("../messaging/protocol", () => ({
  sendMessage: async (_channel: string, message: Record<string, unknown>) => {
    sent.push(message);
    if (message["type"] !== "login.choice-code.authorize") return undefined;
    state.asked?.();
    return state.allows;
  },
}));

const token = "synthetic-token";
const start = location.href;
const all =
  "カイト ランプ ボート ドラム リンゴ カメラ メガネ トケイ クルマ サカナ イチ ニ サン ヨン ゴ".split(
    " ",
  );
const more = [...all, "ロク", "ナナ", "ハチ", "キュウ", "ゼロ"];
const picture =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='30' height='30'/%3E";
const image = (name: string) => `<img src="${picture}" width="30" height="30" alt="${name}">`;
/** What the page's buttons were pressed for, with what was chosen by then. */
let pressed: string[] = [];
let choice: ReturnType<typeof createChoiceCode>;
const context = { token, cancelled: false };
const $ = <E extends HTMLElement = HTMLInputElement>(selector: string) =>
  document.querySelector<E>(selector)!;

type Page = { deaf?: boolean; body?: string };
/** A login's step: 15 pictures in plain elements, each copied into a row of slots by a click. */
function gallery({ deaf = false, body = "" }: Page = {}) {
  document.body.innerHTML = `<h2>ワンタイムパスワード認証</h2><form action="/verify">
    <h4>選択する順番は問いません。届いたワンタイムパスワードと同じ種類の画像をお選びください。</h4>${body}
    <div class="gallery">${all.map((name) => `<div class="item">${image(name)}</div>`).join("")}</div>
    <div class="slots"></div>
    <input type="submit" value="戻る"><input type="submit" value="認証する" disabled></form>`;
  for (const item of document.querySelectorAll(".gallery img"))
    item.addEventListener("click", () => {
      if (!deaf) $(".slots").append(item.cloneNode());
      $("[value='認証する']").disabled = $(".slots").children.length < 2 && !deaf;
    });
  $("form").addEventListener("submit", (event) => {
    event.preventDefault();
    const names = [...document.querySelectorAll<HTMLImageElement>(".slots img")];
    pressed.push(
      `${((event as SubmitEvent).submitter as HTMLInputElement).value}: ${names.map(({ alt }) => alt).join(" ")}`,
    );
  });
}
/** A page after a login: 20 checkboxes with a picture each. */
function boxes({ body = "" }: Page = {}) {
  document.body.innerHTML = `<main><h1>ワンタイムパスワード入力</h1><form action="/verify">
    <p>ご登録のメールアドレスに送信したワンタイムパスワードと同じ画像を選択してください。順番は問いません。</p>${body}
    <ul>${more.map((name, at) => `<li><input type="checkbox" id="verification${at + 1}"><label for="verification${at + 1}">${image(name)}</label></li>`).join("")}</ul>
    <button>認証</button></form></main>`;
  $("form").addEventListener("submit", (event) => {
    event.preventDefault();
    const names = [...document.querySelectorAll<HTMLInputElement>(":checked")];
    pressed.push(
      `認証: ${names.map((box) => box.labels![0]!.querySelector("img")!.alt).join(" ")}`,
    );
  });
}
type Press = { login?: true; expiresAt?: number };
const choose = (names: string[], chosen: number[], press: Press | null = {}) =>
  choice.choose({
    version: 1,
    type: "login.choice-code.choose",
    token,
    path: observedPath(location.pathname),
    names,
    chosen,
    ...(press ? { press: { id: "press-1", expiresAt: Date.now() + 5000, ...press } } : {}),
  });
const types = () => sent.map(({ type, last }) => (last ? "last" : type));

beforeEach(() => {
  pressed = [];
  sent.length = 0;
  state.allows = true;
  state.asked = undefined;
  context.cancelled = false;
  choice = createChoiceCode(context, { top: true });
});
afterEach(() => {
  choice.stop();
  history.replaceState(null, "", start);
  document.body.innerHTML = "";
});
const left = (reason: string) => ({ ok: true, press: { ok: false, reason } });
const done = { ok: true, press: { ok: true } };
const itself = { ok: true, press: { ok: true, itself: true } };

describe("the button after a login's pictures", () => {
  it("is pressed once, with exactly the named ones chosen", async () => {
    gallery();
    expect(await choose(all, [0, 4, 10, 13], { login: true })).toEqual(done);
    expect(pressed).toEqual(["認証する: カイト リンゴ イチ ヨン"]);
    expect(types()).toEqual(["last", "login.choice-code.authorize"]);
    expect(sent.at(-1)).toEqual({
      version: 1,
      type: "login.choice-code.authorize",
      token,
      pressId: "press-1",
      destinations: [],
    });
    expect(JSON.stringify(sent)).not.toMatch(/カイト|リンゴ/u);
  });

  it("is left where the command asks for no press", async () => {
    gallery();
    expect(await choose(all, [0, 4], null)).toEqual({ ok: true });
    expect(pressed).toEqual([]);
    expect(sent).toEqual([]);
  });

  it("is left where the page shows nothing of the clicks", async () => {
    gallery({ deaf: true });
    expect(await choose(all, [0, 4], { login: true })).toEqual(left("not-taken"));
    expect(pressed).toEqual([]);
    expect(types()).toEqual(["last"]);
  });

  it("is left where an amount shows, though they are chosen", async () => {
    gallery({ body: "<p>ご請求額 12,000円</p>" });
    expect(await choose(all, [0, 4], { login: true })).toEqual(left("amount"));
    expect($(".slots").children).toHaveLength(2);
    expect(pressed).toEqual([]);
  });
});

describe("a page that stays after the press", () => {
  const refused = { version: 1, type: "login.choice-code.refused", token, pressId: "press-1" };
  const told = () => sent.filter(({ type }) => type === refused.type);
  const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

  it("tells once that it shows an error", async () => {
    gallery();
    expect(await choose(all, [0, 4], { login: true })).toEqual(done);
    $("form").prepend("ワンタイムパスワードを確認しています。");
    await wait(400);
    expect(told()).toEqual([]);
    $("form").prepend("ワンタイムパスワードが正しくありません。");
    await vi.waitFor(() => expect(told()).toEqual([refused]));
    $("form").prepend("もう一度お試しください。");
    await wait(400);
    expect(told()).toHaveLength(1);
  });

  it("tells that it shows one in place of the choices", async () => {
    boxes();
    expect(await choose(more, [2, 5])).toEqual(done);
    $("main").innerHTML = "<p>認証に失敗しました。</p>";
    await vi.waitFor(() => expect(told()).toEqual([refused]));
  });

  it("tells that nothing is chosen any more", async () => {
    gallery();
    expect(await choose(all, [0, 4], { login: true })).toEqual(done);
    $(".slots").replaceChildren();
    await vi.waitFor(() => expect(told()).toEqual([refused]));
  });

  it("tells that a dialog shows one", async () => {
    boxes();
    document.body.insertAdjacentHTML("beforeend", '<div role="dialog">入力できません</div>');
    $<HTMLElement>("[role='dialog']").style.cssText = "position:absolute;top:2000px";
    expect(await choose(more, [2, 5])).toEqual(done);
    $("main").append("処理");
    await wait(400);
    expect(told()).toEqual([]);
    document.body.insertAdjacentHTML(
      "beforeend",
      '<div role="dialog"><p>画像の選択に誤りがあります。</p><button>閉じる</button></div>',
    );
    await vi.waitFor(() => expect(told()).toEqual([refused]));
  });

  it("tells of an alert beside the choices that is no progress", async () => {
    boxes();
    expect(await choose(more, [2, 5])).toEqual(done);
    $("main").insertAdjacentHTML("beforeend", '<p role="alert">時間をおいてお試しください</p>');
    await vi.waitFor(() => expect(told()).toEqual([{ ...refused, alert: true }]));
    $("[role='alert']").append("。");
    await wait(400);
    expect(told()).toHaveLength(1);
    // What the page says after it is no mere alert.
    $("[role='alert']").textContent = "画像が正しくありません。";
    await vi.waitFor(() => expect(told()).toEqual([{ ...refused, alert: true }, refused]));
  });

  it.each([
    ["works on them", '<p role="alert">認証しています。しばらくお待ちください。</p>', false],
    ["took them", '<p role="alert">認証に成功しました。</p>', false],
    ["took them, in their place", '<p role="alert">認証に成功しました。</p>', true],
    ["shows a notice in their place", '<p role="alert">メンテナンスのお知らせ</p>', true],
    ["says something else there", '<p class="error-log">ただいまご利用できません。</p>', true],
  ])("tells nothing where it %s", async (_name, html, replaced) => {
    boxes();
    expect(await choose(more, [2, 5])).toEqual(done);
    if (replaced) $("main").innerHTML = html;
    else $("main").insertAdjacentHTML("beforeend", html);
    await wait(500);
    expect(told()).toEqual([]);
  });

  it.each<[string, () => void]>([
    ["shows another path", () => history.replaceState(null, "", "/home")],
    ["is cancelled", () => choice.stop()],
  ])("tells nothing once it %s", async (_name, act) => {
    boxes();
    expect(await choose(more, [2, 5])).toEqual(done);
    act();
    $("main").innerHTML = "<p>認証に失敗しました。</p>";
    await wait(400);
    expect(told()).toEqual([]);
  });
});

describe("the button after a page's checkboxes", () => {
  it("is pressed once, with exactly the named ones ticked", async () => {
    boxes();
    expect(await choose(more, [2, 5, 11, 14, 17, 19])).toEqual(done);
    expect(pressed).toEqual(["認証: ボート カメラ ニ ゴ ハチ ゼロ"]);
  });

  it("is left where the worker does not agree, or does not answer", async () => {
    for (const answer of [false, undefined]) {
      state.allows = answer;
      choice.stop();
      choice = createChoiceCode(context, { top: true });
      boxes();
      // eslint-disable-next-line no-await-in-loop
      expect(await choose(more, [2, 5])).toEqual(left("not-allowed"));
    }
    expect(pressed).toEqual([]);
  });

  it("names the other origin its form is sent to", async () => {
    boxes();
    $<HTMLFormElement>("form").action = "https://id.login.example/verify";
    expect(await choose(more, [2, 5])).toEqual(done);
    expect(sent.at(-1)).toMatchObject({ destinations: ["https://id.login.example/verify"] });
  });

  it("is left where its form is sent where no rule allows it", async () => {
    boxes();
    $<HTMLFormElement>("form").action = "mailto:holder@mail.example";
    expect(await choose(more, [2, 5])).toEqual(left("destination"));
    expect(pressed).toEqual([]);
  });

  it("is left where it stays disabled", async () => {
    boxes();
    $<HTMLButtonElement>("button").disabled = true;
    expect(await choose(more, [2, 5], { expiresAt: Date.now() + 2500 })).toEqual(
      left("button-disabled"),
    );
  });

  it("waits for one that is enabled a little later", async () => {
    boxes();
    $<HTMLButtonElement>("button").disabled = true;
    setTimeout(() => ($<HTMLButtonElement>("button").disabled = false), 1500);
    expect(await choose(more, [2, 5])).toEqual(done);
    expect(pressed).toEqual(["認証: ボート カメラ"]);
  });
});

describe("a page that changes before the press", () => {
  it.each<[string, () => void, string]>([
    [
      "shows an error",
      () => $("form").prepend("ワンタイムパスワードが正しくありません。"),
      "error",
    ],
    ["takes a choice back", () => ($("#verification3").checked = false), "choices"],
    ["has one more ticked", () => ($("#verification1").checked = true), "choices"],
    [
      "draws another button",
      () => ($<HTMLElement>("button").outerHTML = "<button>認証</button>"),
      "page-changed",
    ],
    [
      "sends its form elsewhere",
      () => ($<HTMLFormElement>("form").action = "https://id.login.example/verify"),
      "page-changed",
    ],
    ["shows an amount", () => $("form").prepend("合計 3,000円"), "amount"],
    ["is cancelled", () => (context.cancelled = true), "page-changed"],
  ])("while the worker answers and %s keeps its button", async (_name, change, reason) => {
    boxes();
    state.asked = change;
    expect(await choose(more, [2, 5])).toEqual(left(reason));
    expect(pressed).toEqual([]);
  });
});

describe("a person who uses the page meanwhile", () => {
  it.each<[string, () => Promise<unknown>]>([
    ["clicks elsewhere", () => userEvent.click($("h1"))],
    ["presses a key", () => userEvent.keyboard("{Shift}")],
  ])("has the button left to them when they %s", async (_name, act) => {
    boxes();
    const answer = choose(more, [2, 5]);
    await vi.waitFor(() => expect(document.querySelectorAll(":checked")).toHaveLength(2));
    await act();
    expect(await answer).toEqual(left("touched"));
    expect(pressed).toEqual([]);
  });

  it("has nothing pressed after a click among the choices", async () => {
    gallery();
    const answer = choose(all, [0, 4], { login: true });
    await vi.waitFor(() => expect($(".slots").children).toHaveLength(2));
    await userEvent.click($(".item:nth-child(3) img"));
    expect((await answer).press).not.toEqual({ ok: true });
    expect(pressed).toEqual([]);
  });
});

describe("a page that goes on by itself after the last choice", () => {
  it("counts as sent when it submits its form", async () => {
    boxes();
    $("#verification6").addEventListener("change", () =>
      $<HTMLFormElement>("form").requestSubmit(),
    );
    expect(await choose(more, [2, 5])).toEqual(itself);
    expect(pressed).toHaveLength(1);
    expect(types()).toEqual(["last"]);
  });

  it("counts as sent when it shows another path", async () => {
    boxes();
    $("#verification6").addEventListener("change", () => history.pushState(null, "", "/next"));
    expect(await choose(more, [2, 5])).toEqual(itself);
    expect(pressed).toEqual([]);
  });

  it("is not taken for one that reads its form at each choice", async () => {
    boxes();
    for (const box of document.querySelectorAll("li input"))
      box.addEventListener("change", () => new FormData($<HTMLFormElement>("form")));
    expect(await choose(more, [2, 5])).toEqual(done);
    expect(pressed).toHaveLength(1);
  });

  it("is not pressed when it sent its form at an earlier one", async () => {
    boxes();
    $("#verification3").addEventListener("change", () =>
      $<HTMLFormElement>("form").requestSubmit(),
    );
    expect(await choose(more, [2, 5])).toEqual(left("page-changed"));
    expect(pressed).toHaveLength(1);
  });
});
