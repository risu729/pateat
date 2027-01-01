import { afterEach, describe, expect, it } from "vitest";
import { chooseHere, readChoices } from "./choice-code";
import { watchTaken } from "./choice-taken";

// Whether a page took the clicks on its pictures, by how pages mark a chosen one (ADR 0092, third
// amendment of 2026-12-31). Runs in Chromium, as styles decide some of them.
const names = ["Kite", "Lamp", "Boat", "Drum", "One"];
const source = (at: number) =>
  `data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='4${at}' height='40'/%3E`;
/** The page's items; `on` works on a click on the picture at a place. */
function show(on: (item: HTMLElement, at: number, name: string) => void, extra = "") {
  document.body.innerHTML = `<style>.on { outline: 3px solid red } .slow { transition: opacity 300ms } .dim { opacity: 0.3 }
      @keyframes turn { to { transform: rotate(360deg) } } .turns { animation: turn 1s linear infinite }</style>
    <form onsubmit="return false"><h2>One-time password</h2><p>Choose the pictures our email names.</p>
    <div id="all">${names.map((name, at) => `<div class="item"><img width="40" height="40" src="${source(at)}" alt="${name}"></div>`).join("")}</div>
    <div id="slots"></div><p id="count"></p><input type="hidden" id="value">${extra}<button disabled>Verify</button></form>`;
  document.querySelector("#all")!.addEventListener("click", ({ target }) => {
    const item = (target as Element).closest<HTMLElement>(".item")!;
    const at = [...document.querySelectorAll(".item")].indexOf(item);
    on(item, at, names[at]!);
  });
}
const $ = <E extends HTMLElement = HTMLInputElement>(selector: string) =>
  document.querySelector<E>(selector)!;
/** Clicks the pictures at `places` and says whether the page took each. */
async function taken(places = [1, 3]) {
  const watch = watchTaken(() => readChoices(document, { disabled: true }));
  const clicks = { idle: watch.idle, clicked: watch.clicked, last: () => {} };
  expect(await chooseHere(document, names, places, () => true, clicks)).toBe(true);
  return watch;
}
const later = (work: () => void, ms: number) => void setTimeout(work, ms);
afterEach(() => {
  document.body.innerHTML = "";
});

describe("a picture's click is taken", () => {
  it.each<[string, Parameters<typeof show>[0]]>([
    ["marks it by a class", (item) => item.classList.toggle("on")],
    ["marks the picture by a style", (item) => (item.querySelector("img")!.style.opacity = "0.5")],
    ["puts a mark on it", (item) => item.append(document.createElement("b"))],
    ["writes its number on it", (item, at) => item.append(String(at))],
    ["changes the picture", (item) => (item.querySelector("img")!.src = source(9))],
    ["copies it elsewhere", (item) => $("#slots").append(item.querySelector("img")!.cloneNode())],
    [
      "copies it as a background",
      (_, at) => {
        const slot = document.createElement("i");
        slot.style.backgroundImage = `url("${source(at)}")`;
        $("#slots").append(slot);
      },
    ],
    ["writes it into the form", (_, __, name) => ($("#value").value += `${name},`)],
    ["lists its number in the form", (_, at) => ($("#value").value += `${at === 1 ? 1 : 14} `)],
    [
      "lists it in an attribute elsewhere",
      (_, at) => {
        const list = $<HTMLElement>("#slots");
        list.dataset["sel"] = `${list.dataset["sel"] ?? ""}${at},`;
      },
    ],
    [
      "lists it as JSON",
      (_, at) => {
        const { value } = $("#value");
        $("#value").value = JSON.stringify([...(value ? JSON.parse(value) : []), at]);
      },
    ],
    [
      "draws all anew with a mark",
      (item) => {
        item.classList.add("on");
        const all = $("#all");
        all.innerHTML = String(all.innerHTML);
      },
    ],
    [
      "marks it by a rule for its place",
      (_, at) => {
        const rule = document.createElement("style");
        rule.textContent = `.item:nth-child(${at + 1}) { opacity: 0.4 }`;
        document.head.append(rule);
      },
    ],
    ["marks it a little later", (item) => later(() => item.classList.add("on"), 250)],
    [
      "marks it slowly",
      (item) => {
        item.classList.add("slow");
        requestAnimationFrame(() => item.classList.add("dim"));
      },
    ],
  ])("where the page %s", async (_name, on) => {
    show(on);
    expect((await taken()).all()).toBe(true);
  });

  it("where a checkbox is ticked, which says it itself", async () => {
    show(() => {});
    for (const item of document.querySelectorAll(".item"))
      item.innerHTML = `<label><input type="checkbox">${item.innerHTML}</label>`;
    const watch = await taken();
    expect(document.querySelectorAll(":checked")).toHaveLength(2);
    expect(watch.all()).toBe(true);
  });
});

describe("a picture's click is not taken", () => {
  it.each<[string, Parameters<typeof show>[0]]>([
    ["does nothing", () => {}],
    ["only says something elsewhere", () => ($("#count").textContent += "x")],
    ["takes the first alone", (item, at) => at === 1 && item.classList.add("on")],
    ["takes the last alone", (item, at) => at === 3 && item.classList.add("on")],
    [
      "keeps one chosen at a time",
      (item) => {
        $<HTMLElement>(".on")?.classList.remove("on");
        item.classList.add("on");
      },
    ],
    ["keeps one value at a time", (_, __, name) => ($("#value").value = name)],
    ["keeps one number at a time", (_, at) => ($("#value").value = at === 1 ? "1" : "14")],
    [
      "keeps one number at a time in an attribute",
      (_, at) => ($<HTMLElement>("#slots").dataset["sel"] = at === 1 ? "1," : "14,"),
    ],
    [
      "takes the mark back",
      (item) => {
        item.classList.add("on");
        later(() => item.classList.remove("on"), 60);
      },
    ],
  ])("where the page %s", async (_name, on) => {
    show(on);
    const watch = await taken();
    await new Promise((resolve) => setTimeout(resolve, 100));
    expect(watch.all()).toBe(false);
  });

  it("where what moves would move without it", async () => {
    show(() => {}, "<p id='clock'>0</p>");
    for (const item of document.querySelectorAll(".item")) item.classList.add("turns");
    let count = 0;
    let running = true;
    const tick = () => {
      if (!running) return;
      $<HTMLElement>("#clock").textContent = String((count += 1));
      $<HTMLElement>("#clock").title = String(count);
      requestAnimationFrame(tick);
    };
    tick();
    const watch = await taken();
    running = false;
    expect(watch.all()).toBe(false);
  });

  it("where the choices are gone by now", async () => {
    show((item) => item.classList.add("on"));
    const watch = await taken();
    expect(watch.all()).toBe(true);
    $("form").remove();
    expect(watch.all()).toBe(false);
  });
});
