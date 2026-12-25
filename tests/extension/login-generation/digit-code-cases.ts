import { test, expect } from "@playwright/test";
import { digitCodePage } from "../../../apps/extension/src/page/__fixtures__/digit-code-page";
import { bitwardenTotpSecret } from "../../../apps/extension/test/bitwarden/totp";
import { sendToBackground as send } from "../background-message";
import { logs } from "../login-fixture";
import { totpCodes } from "../login-identity-pages";
import { startSyncService } from "../sync-service";
import { withVaultProfile } from "../vault-fixture";
import type { DigitCodeContext, RecipeChanges } from "./context";
import { servePages } from "./letter-code-cases";

// A synthetic site like Tigerair Taiwan (#2335, ADR 0027 amendment of 2026-12-25): the
// password leads to a page with six number inputs for an authenticator app's code, whose IDs
// are new on every render.
const html = (title: string, body: string, script = "") =>
  `<!doctype html><html lang="zh-TW"><head><meta charset="utf-8"><title>${title}</title></head><body>${body}
<script>
const post = (path, body) => fetch(path, { method: "POST", body: JSON.stringify(body) });
${script}
</script></body></html>`;

/** The password page, which goes on to `next`. */
const loginPage = (next: string) =>
  html(
    "登入",
    `<h1>登入</h1><form id="credentials">
  <label>電子郵件<input id="account" autocomplete="username"></label>
  <label>密碼<input id="password" type="password" autocomplete="current-password"></label>
  <button id="login">登入</button></form>`,
    `document.querySelector("#credentials").addEventListener("submit", async (event) => {
  event.preventDefault();
  await post("/login/password", [
    document.querySelector("#account").value,
    document.querySelector("#password").value,
  ]);
  location.href = ${JSON.stringify(next)};
});`,
  );

/** The code page, rendered anew. It posts what its button's press sends, and moves on. */
const codePage = () =>
  html(
    "兩階段驗證",
    digitCodePage(),
    `const form = document.querySelector("form");
const inputs = [...form.querySelectorAll("input[type='number']")];
form.addEventListener("submit", async (event) => {
  event.preventDefault();
  await post("/mfa-verify", {
    ids: inputs.map(({ id }) => id),
    digits: inputs.map(({ value }) => value),
    pressed: event.submitter?.textContent,
    trusted: form.querySelector("input[type='checkbox']").checked,
  });
  location.href = "/account";
});`,
  );

const accountPage = html(
  "會員",
  `<h1 id="signed-in">會員中心</h1><button id="sign-out" type="button">登出</button>`,
);

/** A signed-in page whose cart asks for six quantities, the shape of the code's inputs. */
const cartPage = html(
  "購物車",
  `<h1 id="signed-in">購物車</h1><button id="sign-out" type="button">登出</button>
<form id="cart">${Array.from(
    { length: 6 },
    (_, at) => `<label>商品 ${at + 1}<input type="number" id="quantity-${at}" value="2"></label>`,
  ).join("")}<button>更新</button></form>`,
  `document.querySelector("#cart").addEventListener("submit", async (event) => {
  event.preventDefault();
  await post("/cart", []);
});`,
);

type CodePost = { ids: string[]; digits: string[]; pressed: string; trusted: boolean };

export function registerDigitCode({
  site,
  password,
  SETTLE_MS,
  syntheticClaude,
  connect,
  username,
}: DigitCodeContext): void {
  test("types the item's TOTP code into six number inputs whose IDs change, one digit each, and signs in (#2335)", async () => {
    // Two whole logins, one after the other.
    test.setTimeout(60_000);
    const claude = syntheticClaude();
    const service = await startSyncService({ claude: claude.answer });
    try {
      await withVaultProfile(
        async (open) => {
          const browser = await open();
          const options = await connect(browser, service, "uri-totp");
          const pages = (path: string) =>
            path === "/login/"
              ? loginPage("/mfa-verify")
              : path === "/mfa-verify"
                ? codePage()
                : path === "/account"
                  ? accountPage
                  : undefined;
          const posts: { path: string; body: unknown; codes: string[] }[] = [];
          const status = () => send(options, { version: 1, type: "login.probe.status" });
          /** Logs in on a new tab and returns what the code page posted, checked. */
          const login = async (recipeRevision: number) => {
            const page = await browser.context.newPage();
            await servePages(page, site, pages, (path, body) =>
              posts.push({ path, body, codes: totpCodes(bitwardenTotpSecret) }),
            );
            await page.goto(`${site}/login/`);
            await expect(page.locator("#signed-in")).toBeVisible({ timeout: SETTLE_MS });
            await expect.poll(status, { timeout: SETTLE_MS }).toMatchObject({
              attempts: [{ state: "authenticated", outcome: "authenticated", recipeRevision }],
            });
            await page.close();
            // The password and the code were each sent once.
            const [first, second, ...rest] = posts.splice(0);
            expect(rest).toEqual([]);
            expect(first).toMatchObject({ path: "/login/password", body: [username, password] });
            expect(second?.path).toBe("/mfa-verify");
            const sent = second!.body as CodePost;
            expect(sent).toMatchObject({ pressed: "確認", trusted: false });
            expect(sent.digits).toHaveLength(6);
            for (const digit of sent.digits) expect(digit).toMatch(/^\d$/u);
            expect(second!.codes).toContain(sent.digits.join(""));
            return sent;
          };

          // The login that learns the code page, as revision 2, types the code itself.
          const learning = await login(2);
          expect(claude.prompts.map(({ task, observation }) => [task, observation.path])).toEqual([
            ["generate", "/login/"],
            ["judge-sign-in", "/mfa-verify"],
            ["judge-sign-in", "/account"],
          ]);
          const recipes = (await (await service.request("/v1/recipes")).json()) as RecipeChanges;
          const [recipe] = recipes.changes.map((change) => change.recipe);
          expect(recipe?.layouts).toMatchObject([
            {
              handlers: [
                {
                  kind: "totp",
                  path: "/mfa-verify",
                  field: { by: "code-boxes", value: "6" },
                  target: { by: "text", value: "確認" },
                },
              ],
            },
          ]);

          // The next one runs the stored handler with no model call, though every ID is new.
          const stored = await login(recipe!.revision);
          expect(new Set([...learning.ids, ...stored.ids]).size).toBe(12);
          expect(claude.prompts).toHaveLength(3);
          // Neither the model nor the log ever holds a code.
          const kept = JSON.stringify([
            claude.prompts,
            await logs(browser.background, "login.handler"),
            await logs(browser.background, "login.attempt"),
            await status(),
          ]);
          for (const { digits } of [learning, stored]) expect(kept).not.toContain(digits.join(""));
        },
        { args: ["--ignore-certificate-errors"] },
      );
    } finally {
      await service.close();
    }
  });

  test("completes a login on a signed-in page with six number inputs, and types nothing there (#2335)", async () => {
    const claude = syntheticClaude();
    const service = await startSyncService({ claude: claude.answer });
    try {
      await withVaultProfile(
        async (open) => {
          const browser = await open();
          const options = await connect(browser, service, "uri-totp");
          const posts: string[] = [];
          const page = await browser.context.newPage();
          await servePages(
            page,
            site,
            (path) =>
              path === "/login/" ? loginPage("/cart") : path === "/cart" ? cartPage : undefined,
            (path) => posts.push(path),
          );
          await page.goto(`${site}/login/`);
          await expect(page.locator("#signed-in")).toBeVisible({ timeout: SETTLE_MS });
          await expect
            .poll(() => send(options, { version: 1, type: "login.probe.status" }), {
              timeout: SETTLE_MS,
            })
            .toMatchObject({
              attempts: [{ state: "authenticated", outcome: "authenticated", handlers: [] }],
            });
          // The judge saw the quantities apart, by their own IDs, not as a code's boxes.
          expect(claude.prompts.map(({ task, observation }) => [task, observation.path])).toEqual([
            ["generate", "/login/"],
            ["judge-sign-in", "/cart"],
          ]);
          const { candidates } = claude.prompts[1]!.observation;
          expect(
            candidates.flatMap(({ role, target }) => (role === "number" ? [target.value] : [])),
          ).toEqual([0, 1, 2, 3, 4, 5].map((at) => `quantity-${at}`));
          expect(
            await page
              .locator("#cart input")
              .evaluateAll((all) => all.map((input) => (input as HTMLInputElement).value)),
          ).toEqual(["2", "2", "2", "2", "2", "2"]);
          expect(posts).toEqual(["/login/password"]);
        },
        { args: ["--ignore-certificate-errors"] },
      );
    } finally {
      await service.close();
    }
  });
}
