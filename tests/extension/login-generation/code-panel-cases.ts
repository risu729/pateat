import { test, expect } from "@playwright/test";
import { bitwardenTotpSecret } from "../../../apps/extension/test/bitwarden/totp";
import { sendToBackground as send } from "../background-message";
import { totpCodes } from "../login-identity-pages";
import { startSyncService } from "../sync-service";
import { withVaultProfile } from "../vault-fixture";
import type { CodePanelContext } from "./context";
import { servePages } from "./letter-code-cases";

const letters = "abcdefghijklmnopqrstuvwxyz";
/** More header links than a page's description holds. */
const header = `<header>${Array.from(
  { length: 60 },
  (_, at) => `<a href="/p/${at}">製品 ${letters[at % 26]}${letters[Math.floor(at / 26)]}</a>`,
).join(" ")}</header>`;

// A synthetic site like Lenovo ID (#2334, ADR 0029 amendment of 2026-12-31): no form, and once
// the password is right a panel laid over the password field, which stays rendered on the same
// path, asks for the code. Its button takes no press until something is typed.
const loginPage = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>ログイン</title>
<style>
  #sign-in { position: relative; width: 320px; height: 320px; }
  #panel { position: absolute; inset: 0; background: #fff; z-index: 999; }
</style></head><body>${header}
<div id="sign-in"><h1>ログイン</h1>
  <label>メール<input id="account" autocomplete="username"></label>
  <label>パスワード<input id="password" type="password" autocomplete="current-password"></label>
  <button id="login">ログイン</button>
  <div id="panel" style="display: none"><h2>認証コードの入力</h2>
    <input type="text" id="code" name="code"><label for="code">認証コード</label>
    <button data-test="button" class="off" aria-disabled="true">提出する</button></div>
</div>
<script>
const post = (path, body) => fetch(path, { method: "POST", body: JSON.stringify(body) });
const [account, password, code] = ["account", "password", "code"].map((id) => document.getElementById(id));
const submit = document.querySelector("#panel button");
document.querySelector("#login").addEventListener("click", async () => {
  await post("/login/password", [account.value, password.value]);
  document.querySelector("#panel").style.display = "";
});
code.addEventListener("input", () => {
  submit.classList.toggle("off", code.value === "");
  submit.setAttribute("aria-disabled", String(code.value === ""));
});
submit.addEventListener("click", async () => {
  if (submit.classList.contains("off")) return;
  await post("/login/code", code.value);
  location.href = "/account";
});
</script></body></html>`;

const accountPage = `<!doctype html><html lang="ja"><head><meta charset="utf-8"><title>会員</title></head>
<body><h1 id="signed-in">会員ページ</h1><button id="sign-out" type="button">ログアウト</button></body></html>`;

export function registerCodePanel({
  site,
  password,
  SETTLE_MS,
  syntheticClaude,
  connect,
  username,
}: CodePanelContext): void {
  test("types the item's TOTP code into a panel laid over the password form, and signs in (#2334)", async () => {
    // Two whole logins, one after the other.
    test.setTimeout(60_000);
    const claude = syntheticClaude();
    const service = await startSyncService({ claude: claude.answer });
    try {
      await withVaultProfile(
        async (open) => {
          const browser = await open();
          const options = await connect(browser, service, "uri-totp");
          const login = async (recipeRevision: number) => {
            const posts: { path: string; body: unknown; codes: string[] }[] = [];
            const page = await browser.context.newPage();
            await servePages(
              page,
              site,
              (path) =>
                path === "/login/" ? loginPage : path === "/account" ? accountPage : undefined,
              (path, body) => posts.push({ path, body, codes: totpCodes(bitwardenTotpSecret) }),
            );
            await page.goto(`${site}/login/`);
            await expect(page.locator("#signed-in")).toBeVisible({ timeout: SETTLE_MS });
            await expect
              .poll(() => send(options, { version: 1, type: "login.probe.status" }), {
                timeout: SETTLE_MS,
              })
              .toMatchObject({
                attempts: [{ state: "authenticated", outcome: "authenticated", recipeRevision }],
              });
            await page.close();
            // The password and the code were each sent once.
            expect(posts).toMatchObject([
              { path: "/login/password", body: [username, password] },
              { path: "/login/code" },
            ]);
            expect(posts[1]!.codes).toContain(posts[1]!.body);
          };

          // The login that learns the panel, as revision 2, types the code itself.
          await login(2);
          expect(claude.prompts.map(({ task, observation }) => [task, observation.path])).toEqual([
            ["generate", "/login/"],
            ["judge-sign-in", "/login/"],
            ["judge-sign-in", "/account"],
          ]);
          const { candidates } = claude.prompts[1]!.observation;
          expect(candidates.map(({ role }) => role)).not.toContain("password");
          // The next one runs the stored handler with no model call.
          await login(3);
          expect(claude.prompts).toHaveLength(3);
        },
        { args: ["--ignore-certificate-errors"] },
      );
    } finally {
      await service.close();
    }
  });
}
