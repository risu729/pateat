import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { observedPath } from "../observation/path";
import { createPageMoneyWatch } from "./content-page-money";

// What a top document of a tab with a login says of its pages: whether they may move money
// (ADR 0035 amendment of 2026-12-30). Synthetic pages only.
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
const said = () =>
  sent.map(({ path, money, back }) => ({ path, money, ...(back ? { back } : {}) }));
const here = () => observedPath(location.pathname);
const shown = () => dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
/** Long enough for a look to follow the change before it. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 400));

function install(html: string, asked = true, top = true) {
  document.body.innerHTML = html;
  watch = createPageMoneyWatch(top);
  watch.answered(asked || undefined);
}

describe("a document that says whether its pages may move money", () => {
  it("says so once for each path, and once more when money shows after all", async () => {
    install(menu);
    await vi.waitFor(() => expect(said()).toEqual([{ path: here(), money: false }]));
    document.body.insertAdjacentHTML("beforeend", "<p>ようこそ</p>");
    await settle();
    expect(sent).toHaveLength(1);
    document.body.insertAdjacentHTML("beforeend", "<p>口座残高 1,000円</p>");
    await vi.waitFor(() => expect(said().at(-1)).toEqual({ path: here(), money: true }));
    document.body.innerHTML = menu;
    await settle();
    expect(sent).toHaveLength(2);
  });
  it("follows a page that changes in place, also without a change of its elements", async () => {
    install("<h1>振込</h1>");
    await vi.waitFor(() => expect(said()).toEqual([{ path: here(), money: true }]));
    document.body.innerHTML = menu;
    await settle();
    history.pushState(null, "", "/synthetic/details");
    await vi.waitFor(() =>
      expect(said().at(-1)).toEqual({ path: "/synthetic/details", money: false }),
    );
  });
  it("sends no text of the page", async () => {
    install("<h1>振込</h1><p>1,000円</p>");
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    expect(sent[0]).toEqual({
      version: 1,
      type: "login.document.page-money",
      path: here(),
      money: true,
    });
  });
  it("says nothing unasked but that the browser shows it again, and nothing in a frame", async () => {
    install(menu, false);
    await settle();
    expect(sent).toEqual([]);
    shown();
    expect(said()).toEqual([{ path: here(), money: false, back: true }]);
    watch?.stop();
    sent.length = 0;
    install(menu, true, false);
    await settle();
    shown();
    expect(sent).toEqual([]);
  });
});
