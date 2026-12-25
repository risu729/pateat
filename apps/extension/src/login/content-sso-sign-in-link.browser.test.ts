import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LoginTarget } from "@pateat/contracts";
import { createSsoContent, readSsoIdp, ssoUnsafePage } from "./content-sso";
import { idpNames, labeledEntry } from "./sso-entry-label";
import { ssoLinksResultSchema, type SsoContentCommand } from "./sso-operation-wire";
import * as v from "valibot";

const common = { version: 1 as const, token: "document-token" };
const op = { flowId: "flow", operationId: "operation" };
const target: LoginTarget = { by: "text", value: "JRE IDでログイン" };
const initialTitle = document.title;
/**
 * JRE POINT's login page (#2262), as read in Chrome on 2026-12-25: its title, headings, form
 * and two links outside the form, with synthetic texts elsewhere.
 */
const page = ({
  link = '<a rel="noopener" class="c-btn" target="_blank" href="/login/jreidAuth?service_url=%2Fmember%2F">JRE IDでログイン</a>',
  password = '<input type="password" name="password">',
  h1 = "ログイン",
  h2 = "・JRE IDへの切替が完了している方・2026/2/9以降にJRE POINTの新規会員登録をされた方",
  more = "",
} = {}) => `
  <h1>${h1}</h1>
  <h2>${h2}</h2>
  <ul><li>${link}</li></ul>
  <p><a target="_blank" href="/jreid-guidance/">JRE IDへの切替はこちら</a></p>
  <form action="/login/auth" method="post">
    <label>会員番号 <input type="text" name="loginId"></label>
    <label>パスワード ${password}</label>
    <button type="submit" name="login">ログイン</button>
  </form>
  <h2>初めてご利用の方</h2>
  <a href="/register/">新規会員登録</a>
  ${more}`;
const show = (body: string, title = "ログイン ｜ JR東日本のポイントサービス - JRE POINT") => {
  document.title = title;
  document.body.innerHTML = "<main>" + body + "</main>";
};
function harness() {
  const open = vi.fn<(url: string) => void>();
  const authorize = vi.fn<Parameters<typeof createSsoContent>[1]["authorize"]>(async () => true);
  const run = createSsoContent(document, { cancelled: () => false, authorize, open });
  const clicks: Event[] = [];
  document.body.addEventListener("click", clicked);
  function clicked(event: Event) {
    event.preventDefault();
    clicks.push(event);
  }
  return {
    open,
    authorize,
    run,
    clicks,
    links: async () =>
      v.parse(ssoLinksResultSchema, await run({ ...common, type: "login.sso.links" })).links,
    inspect: async (value = target) =>
      run({ ...common, type: "login.sso.inspect", target: value } satisfies SsoContentCommand),
    prepare: async () => run({ ...common, type: "login.sso.prepare", ...op, target }),
    stop: () => document.body.removeEventListener("click", clicked),
  };
}
let h: ReturnType<typeof harness>;
beforeEach(() => {
  show(page());
  h = harness();
});
afterEach(() => {
  h.stop();
  document.title = initialTitle;
  document.body.innerHTML = "";
});
const url = () => new URL("/login/jreidAuth?service_url=%2Fmember%2F", document.baseURI).href;

describe("a sign-in link beside a login form (#2262)", () => {
  it("is listed with its text, the link about switching left out", async () => {
    expect(await h.links()).toEqual([{ target, label: "JRE IDでログイン", eased: true }]);
  });

  it("names the IdP item called JRE ID", async () => {
    const idp = idpNames({
      origin: "https://id.jreast.co.jp",
      pageOrigin: "https://www.jrepoint.jp",
      itemName: "JRE ID",
      uris: ["https://id.jreast.co.jp"],
    });
    expect(labeledEntry(await h.links(), idp, ["ログイン"])).toMatchObject({ target });
  });

  it("is opened in the same tab, never clicked, after both authorizations", async () => {
    expect(await h.inspect()).toEqual({ ok: true, url: document.URL, destinations: [url()] });
    const prepared = await h.prepare();
    expect(prepared).toMatchObject({ ok: true, destinations: [url()] });
    h.authorize.mockImplementation(async () => {
      expect(h.open).not.toHaveBeenCalled();
      return true;
    });
    const { handle } = prepared as { handle: string };
    expect(await h.run({ ...common, type: "login.sso.commit", ...op, handle })).toEqual({
      ok: true,
    });
    expect(h.authorize.mock.calls.map(([input]) => input.phase)).toEqual(["pointer", "click"]);
    expect(h.open.mock.calls).toEqual([[url()]]);
    expect(h.clicks).toEqual([]);
  });

  it("is clicked as any entry where it opens in the same tab", async () => {
    show(page({ link: '<a href="/login/jreidAuth">JRE IDでログイン</a>' }));
    const { handle } = (await h.prepare()) as { handle: string };
    // The page's heading about registering still needs the rules for such a link.
    expect(await h.links()).toMatchObject([{ eased: true }]);
    await h.run({ ...common, type: "login.sso.commit", ...op, handle });
    expect(h.open).not.toHaveBeenCalled();
    expect(h.clicks).toHaveLength(1);
  });

  it("is an ordinary entry where every page rule lets it be pressed", async () => {
    show(page({ link: '<a href="/a">JRE IDでログイン</a>', h2: "ご案内" }));
    expect(await h.links()).toEqual([{ target, label: "JRE IDでログイン" }]);
  });

  it.each([
    ["its URL", (link: HTMLAnchorElement) => link.setAttribute("href", "/other")],
    ["its tab", (link: HTMLAnchorElement) => link.removeAttribute("target")],
    ["its opener", (link: HTMLAnchorElement) => link.setAttribute("rel", "opener")],
    ["the page's title", () => (document.title = "同意")],
  ])("is not opened once %s changed while it was authorized", async (_name, change) => {
    const { handle } = (await h.prepare()) as { handle: string };
    h.authorize.mockImplementation(async ({ phase }) => {
      if (phase === "click") change(document.querySelector<HTMLAnchorElement>("li a")!);
      return true;
    });
    expect(await h.run({ ...common, type: "login.sso.commit", ...op, handle })).toMatchObject({
      ok: false,
    });
    expect(h.open).not.toHaveBeenCalled();
    expect(h.clicks).toEqual([]);
  });

  it.each([
    ["a named window", 'target="login" href="/a"'],
    ["a new tab with a handle on this page", 'target="_blank" rel="opener" href="/a"'],
    ["a download", 'target="_blank" download href="/a"'],
    ["a script", 'target="_blank" href="javascript:void(0)"'],
  ])("is refused for %s", async (_name, attributes) => {
    show(page({ link: `<a ${attributes}>JRE IDでログイン</a>` }));
    expect(await h.links()).toEqual([]);
    expect(await h.inspect()).toMatchObject({ ok: false });
  });

  it.each([
    ["registers", "JRE ID登録・ログイン"],
    ["grants access", "アクセスを許可してログイン"],
    ["agrees to terms", "規約を承認してログイン"],
    ["does not end in signing in", "JRE IDでログインする方法"],
    ["is in English", "Sign in with JRE ID"],
  ])("is not one where its text %s", async (_name, text) => {
    show(page({ link: `<a target="_blank" href="/a">${text}</a>` }));
    expect(await h.links()).toEqual([]);
    expect(await h.inspect({ by: "text", value: text })).toMatchObject({ ok: false });
  });

  it.each([
    ["no password", { password: "" }],
    ["a new password", { password: '<input type="password" autocomplete="new-password">' }],
    ["two passwords", { password: '<input type="password"><input type="password">' }],
  ])("is not one on a page that asks for %s", async (_name, options) => {
    show(page(options));
    expect(await h.links()).toEqual([]);
    expect(await h.inspect()).toMatchObject({ ok: false });
  });

  it.each([
    ["the title registers", page(), "新規会員登録"],
    ["the h1 registers", page({ h1: "新規会員登録" }), undefined],
    ["an h2 asks for consent", page({ h2: "利用規約への同意" }), undefined],
    ["the text shares data", page({ more: "<p>メールアドレスを共有します</p>" }), undefined],
  ])("is refused where %s", async (_name, body, title) => {
    show(body, title);
    expect(await h.inspect()).toEqual({ ok: false, reason: "unsafe-page" });
  });

  it.each(["ようこそ", "会員登録・ログイン"])(
    "is refused on a registration page that asks for one password under %s",
    async (h1) => {
      show(page({ h1, h2: "新規会員登録" }), "JRE POINT");
      expect(await h.links()).toEqual([]);
      expect(await h.inspect()).toEqual({ ok: false, reason: "unsafe-page" });
    },
  );

  it("opens in this tab by default", async () => {
    const before = location.href;
    show(page({ link: '<a target="_blank" href="#opened">JRE IDでログイン</a>' }));
    const run = createSsoContent(document, {
      cancelled: () => false,
      authorize: async () => true,
    });
    const { handle } = (await run({ ...common, type: "login.sso.prepare", ...op, target })) as {
      handle: string;
    };
    expect(await run({ ...common, type: "login.sso.commit", ...op, handle })).toEqual({ ok: true });
    expect(location.hash).toBe("#opened");
    history.replaceState(null, "", before);
  });

  it("changes nothing for the page's other entries, an IdP's page or the RP's return", async () => {
    show(page({ more: '<button type="button" id="other">JRE ID</button>' }));
    expect(await h.inspect({ by: "id", value: "other" })).toEqual({
      ok: false,
      reason: "unsafe-page",
    });
    expect(ssoUnsafePage(document)).toBe(true);
    expect(readSsoIdp(document, "taro@example.com")).toMatchObject({ kind: "unsafe" });
    // An IdP's page is prepared with the account it must show, never as an RP's entry.
    show(page({ h2: "" }));
    expect(
      await h.run({
        ...common,
        type: "login.sso.prepare",
        ...op,
        target,
        idp: { username: "taro@example.com", kind: "continue" },
      }),
    ).toEqual({ ok: false, reason: "new-context" });
  });
});
