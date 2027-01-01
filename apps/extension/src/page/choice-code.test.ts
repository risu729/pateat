import { afterEach, describe, expect, it } from "vitest";
import { chooseHere, pageChoices } from "./choice-code";

// Runs in Chromium (vitest browser mode) so layout and computed styles decide what shows. The
// two pages below have the build of real ones, with invented words.
afterEach(() => {
  document.title = "";
  document.body.innerHTML = "";
});

const names = ["Kite", "Lamp", "Boat", "Drum", "One", "Two", "Three", "Four"];
const picture =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='40' height='40'/%3E";
const image = (name: string) => `<img src="${picture}" width="40" height="40" alt="${name}">`;

/** Checkboxes whose own box is clipped away and whose label is a picture. */
const boxes = (shown: readonly string[] = names, extra = "") => `
  <style>.box { position: absolute; width: 1px; height: 1px; clip-path: inset(50%); }</style>
  <h1>One-time password</h1>
  <form onsubmit="return false">
    <p>Select the same pictures as in the one-time password sent to you, in any order.</p>
    <ul>${shown
      .map(
        (name, index) =>
          `<li><input class="box" id="c${index}" type="checkbox"><label for="c${index}">${image(name)}</label></li>`,
      )
      .join("")}</ul>${extra}
    <input type="submit" value="Verify" disabled>
  </form>`;

/** Plain pictures, each copied into a row of slots by the page's script when clicked. */
const gallery = (extra = "") => `
  <h2>ワンタイムパスワード認証</h2>
  <form onsubmit="return false">
    <h4>選択する順番は問いません。届いたワンタイムパスワードと同じ種類の画像をお選びください。</h4>
    <div class="gallery">${names.map((name) => `<div class="item">${image(name)}</div>`).join("")}</div>
    <div class="slots"></div>
    <a href="#new">${image("New window")}</a><a href="#new">${image("New window")}</a>${extra}
    <input type="submit" value="戻る"><input type="submit" value="認証する" disabled>
  </form>`;
function show(html: string) {
  document.body.innerHTML = html;
  for (const item of document.querySelectorAll(".gallery img"))
    item.addEventListener("click", () => {
      document.querySelector(".slots")!.append(item.cloneNode());
    });
}
const $ = <E extends HTMLElement = HTMLInputElement>(selector: string) =>
  document.querySelector<E>(selector)!;
const ticked = () =>
  [...document.querySelectorAll<HTMLInputElement>(":checked")].map(({ id }) => id);
const slots = () =>
  [...document.querySelectorAll<HTMLImageElement>(".slots img")].map(({ alt }) => alt);
const always = () => true;

describe("a page's choices", () => {
  it("are its checkboxes by their labels' pictures, though the boxes are clipped away", () => {
    show(boxes());
    expect(pageChoices(document)).toEqual({ names, started: false });
  });

  it("are its pictures, but none in a link", () => {
    show(gallery());
    expect(pageChoices(document)).toEqual({ names, started: false });
  });

  it("are checkboxes by their labels' words, and by their own name", () => {
    show(
      boxes(names)
        .replace(image("Kite"), "Kite")
        .replace(image("Lamp"), "<span>x</span>")
        .replace('id="c1"', 'id="c1" aria-label="Lamp"'),
    );
    expect(pageChoices(document)?.names).toEqual(names);
  });

  it("leave out a checkbox that stands elsewhere in the form", () => {
    show(boxes(names, '<label><input type="checkbox">Remember this browser</label>'));
    expect(pageChoices(document)?.names).toEqual(names);
  });

  it("may stand in two lists, and in no form", () => {
    const [head, tail] = [names.slice(0, 4), names.slice(4)];
    const list = (part: string[]) =>
      `<ul>${part.map((name) => `<li>${image(name)}</li>`).join("")}</ul>`;
    show(
      `<main><p>Choose what your one-time code names.</p>${list(head)}${list(tail)}<button>Go</button></main>`,
    );
    expect(pageChoices(document)?.names).toEqual(names);
  });

  it("are read by their pictures alone where money may move", () => {
    show(boxes().replace("<h1>One-time password", "<h1>Transfer"));
    expect(pageChoices(document)?.names).toEqual(names);
    show(boxes(names, "<p>Total: $25.00</p>"));
    expect(pageChoices(document)?.names).toEqual(names);
    show(boxes(names, "<p>Total: $25.00</p>").replace(image("Kite"), "Kite"));
    expect(pageChoices(document)).toBeUndefined();
  });

  it.each([
    "Transfer limit",
    "$25.00",
    "1,000 円",
    "holder@mail.example",
    "Account 12345",
    "１２３-４５６７",
    "1 2 3 4 5",
    "123 - 4567",
    "123\u20104567",
    "holder＠mail.example",
    "ご注文の商品",
    "お振込先",
    "25 EUR",
  ])("are none where one is named %s", (name) => {
    show(boxes([...names, name]));
    expect(pageChoices(document)).toBeUndefined();
    // Nor where the page chooses by words and says nothing of money.
    show(boxes([...names, "Kettle"]).replace(image("Kettle"), name));
    expect(pageChoices(document)).toBeUndefined();
  });

  it("are read by their pictures where a button beside them moves money", () => {
    const transfer = (html: string) => html.replace('value="Verify"', 'value="Transfer now"');
    show(transfer(boxes()));
    expect(pageChoices(document)?.names).toEqual(names);
    show(transfer(boxes()).replace(image("Kite"), "Kite"));
    expect(pageChoices(document)).toBeUndefined();
  });

  it("are not read by a picture's name where the checkbox itself says another", () => {
    show(
      boxes(names, "<p>Total: $25.00</p>").replace('id="c0"', 'id="c0" aria-label="Person One"'),
    );
    expect(pageChoices(document)).toBeUndefined();
  });

  it("are read with a short number in a name", () => {
    show(boxes([...names, "Room 1234"]));
    expect(pageChoices(document)?.names).toHaveLength(names.length + 1);
  });

  it.each([
    ["too few", () => boxes(names.slice(0, 3))],
    ["two of one name", () => boxes([...names, "ｋｉｔｅ"])],
    ["one without a name", () => boxes(names.slice(0, 4)).replace(image("Kite"), "<i></i>")],
    ["no word of a code", () => boxes().replaceAll(/one-time password/giu, "list")],
    ["no word of choosing", () => boxes().replace("Select", "These are")],
    ["no button", () => boxes().replace('type="submit"', 'type="hidden"')],
    ["a field to type a code into", () => boxes(names, '<input aria-label="Code">')],
    [
      "pictures that are links",
      () => gallery().replaceAll('<div class="item">', '<div><a href="#x">'),
    ],
    ["hidden pictures", () => gallery().replace('class="gallery"', 'style="display: none"')],
    ["a button that keeps them as settings", () => boxes().replace('"Verify"', '"Save"')],
    [
      "more checkboxes than are read",
      () => boxes(names, `<p>${'<input type="checkbox">'.repeat(300)}</p>`),
    ],
  ])("are none with %s", (_name, html) => {
    show(html());
    expect(pageChoices(document)).toBeUndefined();
  });
});

describe("choices of which one is chosen", () => {
  it.each([
    ["a chosen one", () => boxes().replace('id="c2"', 'id="c2" checked')],
    ["a pressed one", () => gallery().replace('class="item"', 'class="item" aria-pressed="true"')],
    ["a copy of a chosen one", () => gallery(`<p>${image("Boat")}</p>`)],
  ])("say so by %s", (_name, html) => {
    show(html());
    expect(pageChoices(document)).toMatchObject({ names, started: true });
  });
});

describe("rows of choices", () => {
  const rows = (size: number, extra = "") => {
    const all = Array.from({ length: 10 }, (_, index) => `Picture ${"ABCDEFGHIJ"[index]}`);
    const row = (part: string[]) =>
      `<div class="row">${part.map((name) => `<p>${image(name)}</p>`).join("")}</div>`;
    const drawn = [];
    for (let start = 0; start < all.length; start += size)
      drawn.push(row(all.slice(start, start + size)));
    show(`<form onsubmit="return false"><h4>Choose what your one-time code names.</h4>
      <div>${drawn.join("")}</div>${extra}<button>Go</button></form>`);
    return all;
  };
  it("are read with a last row that is not full", () => {
    for (const size of [4, 6]) {
      const all = rows(size);
      expect(pageChoices(document)?.names).toEqual(all);
    }
  });
  it("leave out a lone checkbox in elements like the choices'", () => {
    const list = names.map((name) => `<label><input type="checkbox">${name}</label>`).join("");
    show(`<form onsubmit="return false"><h4>Choose what your one-time code names.</h4>
      <div>${list}</div><div><label><input type="checkbox" checked>Remember this browser</label></div>
      <button>Go</button></form>`);
    expect(pageChoices(document)).toEqual({ names, started: false });
  });
  it("leave out a picture that stands apart", () => {
    const all = rows(5, `<div class="logo">${image("Our bank")}</div>`);
    expect(pageChoices(document)?.names).toEqual(all);
  });
});

describe("choosing", () => {
  it("ticks the checkboxes at the places and presses nothing else", async () => {
    show(boxes());
    const pressed: string[] = [];
    document.body.addEventListener("click", ({ target }) =>
      pressed.push((target as HTMLElement).id),
    );
    expect(await chooseHere(document, names, [1, 4, 6], always)).toBe(true);
    expect(ticked()).toEqual(["c1", "c4", "c6"]);
    expect(pressed).toEqual(["c1", "c4", "c6"]);
  });

  it("clicks the pictures, also once the page copied more than the fewest choices", async () => {
    show(gallery());
    expect(await chooseHere(document, names, [0, 2, 3, 5, 6, 7], always)).toBe(true);
    expect(slots()).toEqual(["Kite", "Boat", "Drum", "Two", "Three", "Four"]);
  });

  it("finds the choices again where the page draws them anew after each", async () => {
    show(boxes());
    const on = new Set<string>();
    const draw = () => {
      $("ul").innerHTML = $("ul").innerHTML;
      for (const box of document.querySelectorAll<HTMLInputElement>("li input")) {
        box.checked = on.has(box.id);
        box.addEventListener("change", () => {
          on.add(box.id);
          draw();
        });
      }
    };
    draw();
    expect(await chooseHere(document, names, [1, 4], always)).toBe(true);
    expect(ticked()).toEqual(["c1", "c4"]);
  });

  it("ticks them where the page shows an amount", async () => {
    show(boxes(names, "<p>Total: $25.00</p>"));
    expect(await chooseHere(document, names, [1], always)).toBe(true);
    expect(ticked()).toEqual(["c1"]);
  });

  it("chooses nothing of other names, after the person chose, or once it may not", async () => {
    show(boxes());
    expect(await chooseHere(document, names.toReversed(), [0], always)).toBe(false);
    expect(await chooseHere(document, names, [0], () => false)).toBe(false);
    expect(ticked()).toEqual([]);
    $("#c3").checked = true;
    expect(await chooseHere(document, names, [0], always)).toBe(false);
    expect(ticked()).toEqual(["c3"]);
  });

  it("does so where the page disables the rest once enough are ticked", async () => {
    show(boxes());
    const all = [...document.querySelectorAll<HTMLInputElement>("li input")];
    for (const box of all)
      box.addEventListener("change", () => {
        for (const other of all) other.disabled = !other.checked && ticked().length >= 2;
      });
    expect(await chooseHere(document, names, [1, 6], always)).toBe(true);
    expect(ticked()).toEqual(["c1", "c6"]);
  });

  it("fails where the page keeps only the last one ticked", async () => {
    show(boxes());
    const all = [...document.querySelectorAll<HTMLInputElement>("li input")];
    for (const box of all)
      box.addEventListener("change", () => {
        for (const other of all) if (other !== box) other.checked = false;
      });
    expect(await chooseHere(document, names, [1, 2], always)).toBe(false);
  });

  it("stops where the page takes a choice back or changes", async () => {
    show(boxes());
    $("#c1").addEventListener("click", (event) => event.preventDefault());
    expect(await chooseHere(document, names, [1, 2], always)).toBe(false);
    expect(ticked()).toEqual([]);
    show(boxes());
    $("#c1").addEventListener("click", () => $("ul").remove());
    expect(await chooseHere(document, names, [1, 2], always)).toBe(false);
  });
});
