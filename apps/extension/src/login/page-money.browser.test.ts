import { afterEach, describe, expect, it } from "vitest";
import { moneySigns } from "../page/money";
import { createPageMoney } from "./page-money";

// Which page asks for a passkey while a login still answers: its own second factor, whatever the
// page says of money, or a page someone opened since (ADR 0035 amendment of 2026-12-30). The
// real reading of synthetic pages, as banks and brokers have them.
afterEach(() => {
  document.title = "";
  document.body.innerHTML = "";
});
const signsOf = (html: string) => {
  document.title = "Synthetic";
  document.body.innerHTML = html;
  return moneySigns(document);
};
const ask = `<button type="button">パスキーで認証する</button>`;
const fee = "<p>国内株式手数料0円</p>";
const signIn = (extra = "") =>
  `<h1>ログイン</h1><form>${extra}<input type="password"><button>ログイン</button></form>`;
const transfer = `<h1>振込内容の確認</h1><form><p>1,000円</p>${ask}</form>`;

/** What is told of the page `html` after a login; `pressed`: from a home page, with a press. */
async function leaves(
  html: string,
  { pressed, login = signIn() }: { pressed: boolean; login?: string },
) {
  let value: unknown;
  const store = createPageMoney({
    getValue: async () => value,
    setValue: async (next: unknown) => {
      value = next;
    },
  });
  const page = (documentId: string) => ({ documentId, path: `/${documentId}` });
  await store.announced(1, page("login"));
  await store.reported(1, { ...page("login"), signs: signsOf(login) });
  await store.loginActed(1, "attempt", true);
  await store.announced(1, page("home"));
  const signs = signsOf("<h1>マイページ</h1>");
  await store.reported(1, { ...page("home"), signs, ...(pressed ? { pressed: true } : {}) });
  await store.announced(1, page("asking"));
  return store.leftLogin(1, "attempt", page("asking"), signsOf(html));
}

describe("a page that asks for the passkey while the login still answers", () => {
  it.each([
    ["a heading on fraud", `<h2>不正取引防止のため、パスキーで認証してください</h2>${ask}`],
    ["a heading on safety", `<h1>安全なお取引のために</h1>${ask}`],
    ["a button to stop", `<h1>認証</h1><form>${ask}<button>お取引を中止する</button></form>`],
    ["another factor", `<h1>認証</h1><form>${ask}<button>取引パスワードで認証する</button></form>`],
    ["a call's charge", `<h1>認証</h1><form><p>通話料金 0570-000-000</p>${ask}</form>`],
    ["a fee", `<h1>認証</h1><form>${fee}${ask}</form>`],
    [
      "a home page behind its dialog",
      `<main aria-hidden="true"><h1>マイページ</h1><button>注文</button></main>
        <div role="dialog" aria-modal="true"><h2>本人確認</h2>${ask}</div>`,
    ],
  ])("is the login's where the site led to it, with %s", async (_name, html) => {
    const { amount, words } = signsOf(html);
    // It does say something of money, which only a press before it makes count.
    expect(amount === "asked" || words.length > 0).toBe(true);
    expect(await leaves(html, { pressed: false })).toBe(false);
    expect(await leaves(html, { pressed: true })).toBe(true);
  });
  it("is not where a press led to a transfer", async () => {
    expect(await leaves(transfer, { pressed: true })).toBe(true);
    // The limit ADR 0035 records: opened by its address, nothing was pressed.
    expect(await leaves(transfer, { pressed: false })).toBe(false);
  });
  it("does not count a fee that the sign-in form shows too", async () => {
    const html = `<h1>認証</h1><form>${fee}${ask}</form>`;
    const login = signIn(fee);
    expect(await leaves(html, { pressed: true, login })).toBe(false);
    expect(await leaves(transfer, { pressed: true, login })).toBe(true);
  });
});
