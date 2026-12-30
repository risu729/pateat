import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { observedPath } from "../observation/path";
import { noMoneySigns as none, wordDigest } from "../page/money-signs";
import { createPageMoneyWatch } from "./content-page-money";

// What a top document of a tab with a login says of its pages: what they show of money (ADR 0035 amendment of 2026-12-30). Synthetic pages only.
const { sent } = vi.hoisted(() => ({ sent: [] as Record<string, unknown>[] }));
vi.mock("wxt/browser", () => ({ browser: { runtime: { id: "synthetic-extension" } } }));
vi.mock("../messaging/protocol", () => ({
  sendMessage: async (_channel: string, message: Record<string, unknown>) =>
    void sent.push(message),
}));

const home = location.href;
const menu = `<h1>マイページ</h1><button>お客様情報</button>`;
let watch: ReturnType<typeof createPageMoneyWatch> | undefined;
beforeEach(() => {
  document.title = "Synthetic";
});
afterEach(() => {
  watch?.stop();
  history.replaceState(null, "", home);
  document.body.innerHTML = "";
  sent.length = 0;
});
const said = () => sent.map(({ version: _version, type: _type, ...rest }) => rest);
/** Nothing of money beside something to press. */
const pressable = { ...none, controls: true };
const words = (...texts: string[]) => ({ ...pressable, words: texts.map(wordDigest) });
const here = () => observedPath(location.pathname);
const shown = () => dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
/** Long enough for a look to follow the change before it. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 400));

function install(html: string, asked = true, top = true) {
  document.body.innerHTML = html;
  watch = createPageMoneyWatch(top);
  watch.answered(asked || undefined);
}

describe("a document that says what its pages show of money", () => {
  it("says so once for each path, and again when more shows", async () => {
    install(menu);
    await vi.waitFor(() => expect(said()).toEqual([{ path: here(), signs: pressable }]));
    document.body.insertAdjacentHTML("beforeend", "<p>ようこそ</p>");
    await settle();
    expect(sent).toHaveLength(1);
    document.body.insertAdjacentHTML("beforeend", "<p>口座残高 1,000円</p>");
    await vi.waitFor(() =>
      expect(said().at(-1)).toEqual({ path: here(), signs: { ...pressable, amount: "shown" } }),
    );
    document.body.innerHTML = menu;
    await settle();
    expect(sent).toHaveLength(2);
    document.body.innerHTML = "<h1>振込</h1><button>次へ</button>";
    // What it showed before still counts.
    await vi.waitFor(() =>
      expect(said().at(-1)).toEqual({ path: here(), signs: { ...words("振込"), amount: "shown" } }),
    );
  });
  it("says so again once a page whose headings only named an offer shows a form", async () => {
    install("<h1>積立</h1>");
    const offers = { ...none, offers: [wordDigest("積立")] };
    await vi.waitFor(() => expect(said()).toEqual([{ path: here(), signs: offers }]));
    document.body.insertAdjacentHTML("beforeend", "<form><button>次へ</button></form>");
    await vi.waitFor(() => expect(said().at(-1)).toEqual({ path: here(), signs: words("積立") }));
    document.body.querySelector("form")!.remove();
    await settle();
    expect(sent).toHaveLength(2);
  });
  it("follows a page that changes in place, also back to a path it showed before", async () => {
    install("<h1>振込</h1><button>次へ</button>");
    await vi.waitFor(() => expect(said()).toEqual([{ path: here(), signs: words("振込") }]));
    const first = location.href;
    document.body.innerHTML = menu;
    await settle();
    history.pushState(null, "", "/synthetic/details");
    await vi.waitFor(() =>
      expect(said().at(-1)).toEqual({ path: "/synthetic/details", signs: pressable }),
    );
    history.pushState(null, "", first);
    await vi.waitFor(() => expect(said().at(-1)).toEqual({ path: here(), signs: pressable }));
    expect(sent).toHaveLength(3);
  });
  it("says once for each path that something was pressed, but not when a script did", async () => {
    install(menu);
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    const button = () => document.querySelector("button")!;
    button().click();
    await settle();
    expect(sent).toHaveLength(1);
    // Before the page acts on it, so that a page it leaves at once has said so.
    button().addEventListener("click", () => history.pushState(null, "", "/synthetic/next"), {
      once: true,
    });
    await userEvent.click(button());
    await vi.waitFor(() =>
      expect(said().slice(1)).toEqual([
        { path: observedPath(new URL(home).pathname), signs: pressable, pressed: true },
        { path: "/synthetic/next", signs: pressable },
      ]),
    );
    await userEvent.keyboard("a");
    await userEvent.click(button());
    await settle();
    expect(said().slice(3)).toEqual([{ path: "/synthetic/next", signs: pressable, pressed: true }]);
  });
  it("sends no text of the page", async () => {
    install("<h1>振込</h1><p>1,000円</p>");
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({
      version: 1,
      type: "login.document.page-money",
      path: here(),
      signs: { ...words("振込"), amount: "shown", controls: false },
    });
    expect(JSON.stringify(sent)).not.toMatch(/振込|1,000/u);
  });
  it("says nothing unasked but that the browser shows it again, and nothing in a frame", async () => {
    install(menu, false);
    await settle();
    expect(sent).toEqual([]);
    shown();
    expect(said()).toEqual([{ path: here(), signs: pressable, back: true }]);
    watch?.stop();
    sent.length = 0;
    install(menu, true, false);
    await settle();
    shown();
    expect(sent).toEqual([]);
  });
});
