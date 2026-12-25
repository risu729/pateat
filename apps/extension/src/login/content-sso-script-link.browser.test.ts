import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LoginTarget } from "@pateat/contracts";
import { extractEntryObservation } from "../observation/extract";
import { installMainWorldClicks } from "../page/script-url-click";
import { createSsoContent, readSsoIdp } from "./content-sso";
import { idpNames, labeledEntry } from "./sso-entry-label";

const common = { version: 1 as const, token: "document-token" };
const op = { flowId: "flow", operationId: "operation" };
const label = "ログイン（JRE ID）";
const script = (url: string) => `javascript:StartApplication('${url}')`;
const entryUrl = script("/ka/lg/RequestIdpAuthentication.aspx?pguid=synthetic");
/**
 * Mobile Suica's login page (#2347), as read in Chrome on 2026-12-25: two closed sections,
 * whose links run a `javascript:` URL that submits a form elsewhere on the page.
 */
const page = (href = entryUrl) => `
  <div><input type="checkbox" id="toggle1" style="display:none">
    <label for="toggle1"><span>モバイルSuicaのIDでログイン</span></label>
    <div style="max-height:0;overflow:hidden">
      <p>※以下の方はJRE IDでログインしてください</p>
      <p>・2025年2月27日以降にモバイルSuicaに新規登録された方</p>
      <form method="post" action="/ka/lg/LoginForm.aspx">
        <input type="text" name="MailAddress" placeholder="モバイルSuicaのID（メールアドレス）">
        <input type="password" name="Password" placeholder="モバイルSuicaのパスワード">
        <input type="text" name="captcha" title="表示されている文字の入力">
        <p><a href="${script("/ka/pr/Guidance.aspx")}">モバイルSuicaのパスワードを忘れた方はこちら</a></p>
        <button name="LOGIN" value="ログイン">ログイン</button>
      </form>
    </div></div>
  <div><input type="checkbox" id="toggle2" style="display:none">
    <label for="toggle2"><span>JRE IDでログイン</span></label>
    <div style="max-height:0;overflow:hidden">
      <p>※JRE ID及びパスワードを忘れた方は以下のログイン(JRE ID)ボタンより、操作手順をご確認ください。</p>
      <p><a id="entry" href="${href}">${label}</a></p>
    </div></div>
  <p><a href="${script("/ka/pr/Guidance.aspx")}">どちらでログインすればよいか分からない場合</a></p>`;
const initialTitle = document.title;
const started = vi.fn<(url: string) => void>();
const link = () => document.querySelector<HTMLAnchorElement>("#entry")!;
let remove: () => void;
function harness() {
  const authorize = vi.fn<Parameters<typeof createSsoContent>[1]["authorize"]>(async () => true);
  const run = createSsoContent(document, { cancelled: () => false, authorize });
  return {
    authorize,
    run,
    inspect: async (target: LoginTarget) => run({ ...common, type: "login.sso.inspect", target }),
    prepare: async (target: LoginTarget) =>
      run({ ...common, type: "login.sso.prepare", ...op, target }),
    commit: async (handle: string) => run({ ...common, type: "login.sso.commit", ...op, handle }),
  };
}
const candidates = () => {
  const observation = extractEntryObservation(document, undefined, { pressable: false });
  if (!observation.ok) throw new Error("no observation: " + JSON.stringify(observation));
  return observation.observation.candidates.filter(({ role }) => ["button", "link"].includes(role));
};
const target = () => {
  const found = candidates().find((candidate) => candidate.label === label)?.target;
  if (!found || found.by === "href") throw new Error("the link has no text locator");
  return found;
};

beforeEach(() => {
  document.title = "JR東日本：モバイルSuica＞ログイン";
  document.body.innerHTML = page();
  Reflect.set(window, "StartApplication", started);
  remove = installMainWorldClicks();
});
afterEach(() => {
  remove();
  started.mockReset();
  Reflect.deleteProperty(window, "StartApplication");
  document.title = initialTitle;
  document.body.innerHTML = "";
});

describe("a provider link that runs a script (#2347)", () => {
  it("is the one entry of the page that names the IdP item", () => {
    const idp = idpNames({
      origin: "https://id.jreast.co.jp",
      pageOrigin: "https://www.mobilesuica.com",
      itemName: "JRE ID",
      uris: ["https://id.jreast.co.jp"],
    });
    const entries = candidates().map((candidate) => ({ label: candidate.label ?? "" }));
    expect(labeledEntry(entries, idp)).toEqual({ label });
  });

  it("names no destination, as a button's handler does not", async () => {
    expect(await harness().inspect(target())).toEqual({
      ok: true,
      url: document.URL,
      destinations: [],
    });
  });

  it("runs its script once, after both authorizations", async () => {
    const h = harness();
    const { handle } = (await h.prepare(target())) as { handle: string };
    h.authorize.mockImplementation(async () => {
      expect(started).not.toHaveBeenCalled();
      return true;
    });
    expect(await h.commit(handle)).toEqual({ ok: true });
    await vi.waitFor(() => expect(started).toHaveBeenCalledOnce());
    expect(h.authorize.mock.calls.map(([input]) => input.phase)).toEqual(["pointer", "click"]);
  });

  it("is not pressed once its script changed while it was authorized", async () => {
    const h = harness();
    const { handle } = (await h.prepare(target())) as { handle: string };
    h.authorize.mockImplementation(async ({ phase }) => {
      if (phase === "click") link().href = script("/other");
      return true;
    });
    expect(await h.commit(handle)).toEqual({ ok: false, reason: "not-authorized" });
    expect(started).not.toHaveBeenCalled();
  });

  it.each(["data:text/html,x", "vbscript:x", "ftp://files.example.test/"])(
    "is refused where it is no script but %s",
    async (href) => {
      const at = target();
      link().setAttribute("href", href);
      expect(await harness().inspect(at)).toMatchObject({ ok: false });
    },
  );

  it("is never pressed as a step of an IdP page", async () => {
    document.title = "Stay signed in?";
    document.body.innerHTML =
      "<h1>Stay signed in?</h1><p>person@example.test</p>" +
      `<a href="${entryUrl}">Yes</a><a href="${entryUrl}">No</a>`;
    const username = "person@example.test";
    const step = readSsoIdp(document, username);
    expect(step).toMatchObject({ kind: "stay-signed-in" });
    const { target: yes, kind } = step as Extract<typeof step, { kind: "stay-signed-in" }>;
    const command = { ...common, type: "login.sso.prepare" as const, ...op, target: yes };
    expect(await harness().run({ ...command, idp: { username, kind } })).toMatchObject({
      ok: false,
      reason: "unsafe-destination",
    });
    expect(started).not.toHaveBeenCalled();
  });

  it("is refused for a button inside it, whose click would not run the link", async () => {
    link().outerHTML = `<a href="${entryUrl}"><button>Continue with JRE ID</button></a>`;
    const at: LoginTarget = { by: "text", value: "Continue with JRE ID" };
    expect(await harness().inspect(at)).toEqual({ ok: false, reason: "unsafe-destination" });
  });

  it("is refused where it opens another window", async () => {
    link().target = "_blank";
    expect(await harness().inspect(target())).toMatchObject({ ok: false });
  });
});
