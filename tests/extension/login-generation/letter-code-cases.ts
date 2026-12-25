import { test, expect, type Page } from "@playwright/test";
import { letterCodePage } from "../../../apps/extension/src/page/__fixtures__/letter-code-page";
import { fakeCodeWaits } from "../code-waits-fixture";
import { logs } from "../login-fixture";
import { startSyncService } from "../sync-service";
import { withVaultProfile } from "../vault-fixture";
import { sendToBackground as send } from "../background-message";
import type { LetterCodeContext, RecipeChanges } from "./context";

// A synthetic site like Steam (#2320, ADR 0027 amendment of 2026-12-25): the password page
// changes in place into five boxes nothing names, for a mailed code with letters, and moves
// on by itself once the last box is filled.
const code = "Q7K2F";

const loginPage = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Sign In</title></head><body>
<h1>Sign in</h1><form id="credentials">
  <label>Account name<input id="account" autocomplete="username"></label>
  <label>Password<input id="password" type="password" autocomplete="current-password"></label>
  <button id="login">Sign in</button></form>
<script>
const post = (path, body) => fetch(path, { method: "POST", body: JSON.stringify(body) });
document.querySelector("#credentials").addEventListener("submit", async (event) => {
  event.preventDefault();
  await post("/login/password", [
    document.querySelector("#account").value,
    document.querySelector("#password").value,
  ]);
  document.body.innerHTML = ${JSON.stringify(letterCodePage())};
  const boxes = [...document.querySelectorAll("#code-form input")];
  for (const [index, box] of boxes.entries())
    box.addEventListener("input", async () => {
      boxes[index + 1]?.focus();
      if (boxes.some(({ value }) => value === "")) return;
      await post("/login/code", boxes.map(({ value }) => value));
      location.href = "/account";
    });
});
</script></body></html>`;
const accountPage = `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Store</title></head><body>
<h1 id="signed-in">Your account</h1><button id="sign-out" type="button">Sign out</button></body></html>`;

const sitePages = (path: string) => ({ "/login/": loginPage, "/account": accountPage })[path];

/**
 * Serves the site's `pages`, each rendered anew by its path, in `tab` alone (`serveSite` of
 * `sent-code.spec.ts` says why), and records with `posted` what they posted, in order.
 */
export async function servePages(
  tab: Page,
  site: string,
  pages: (path: string) => string | undefined,
  posted: (path: string, body: unknown) => void,
) {
  await tab.route(`${site}/**`, async (route) => {
    const request = route.request();
    const { pathname } = new URL(request.url());
    if (request.method() === "POST") {
      posted(pathname, request.postDataJSON());
      return route.fulfill({ status: 204 });
    }
    const body = pages(pathname);
    return route.fulfill(
      body
        ? { status: 200, contentType: "text/html; charset=utf-8", body }
        : { status: 404, body: "" },
    );
  });
}

export function registerLetterCode({
  site,
  password,
  SETTLE_MS,
  syntheticClaude,
  connect,
  username,
}: LetterCodeContext): void {
  test("types a mailed code with letters into boxes nothing names, one per box, and signs in (#2320)", async () => {
    // Two whole logins, one after the other.
    test.setTimeout(60_000);
    const claude = syntheticClaude();
    const waits = fakeCodeWaits({ code });
    const service = await startSyncService({ claude: claude.answer, codeWaits: waits.handle });
    try {
      await withVaultProfile(
        async (open) => {
          const browser = await open();
          const options = await connect(browser, service);
          const registered = () =>
            waits.seen.filter(({ method, path }) => method === "POST" && path === "/v1/code-waits")
              .length;
          // What the site got, each with how many waits were registered by then.
          const posts: unknown[] = [];
          const visit = async () => {
            const page = await browser.context.newPage();
            await servePages(page, site, sitePages, (path, body) =>
              posts.push([path, body, registered()]),
            );
            await page.goto(`${site}/login/`);
            await expect(page.locator("#signed-in")).toBeVisible({ timeout: SETTLE_MS });
            return page;
          };
          const status = () => send(options, { version: 1, type: "login.probe.status" });
          const signedIn = (recipeRevision: number) =>
            expect.poll(status, { timeout: SETTLE_MS }).toMatchObject({
              attempts: [{ state: "authenticated", outcome: "authenticated", recipeRevision }],
            });

          const page = await visit();
          await signedIn(2);
          // Learning the code page made revision 2. The login that learns it registers a wait
          // before the password goes, for a code page nothing names yet (#2327), as one that
          // knows the page does, and answers the page from that wait.
          expect(posts.splice(0)).toEqual([
            ["/login/password", [username, password], 1],
            ["/login/code", [...code], 1],
          ]);
          expect(claude.prompts.map(({ task, observation }) => [task, observation.path])).toEqual([
            ["generate", "/login/"],
            ["judge-sign-in", "/login/"],
            ["judge-sign-in", "/account"],
          ]);
          const recipes = (await (await service.request("/v1/recipes")).json()) as RecipeChanges;
          const [recipe] = recipes.changes.map((change) => change.recipe);
          expect(recipe?.layouts).toMatchObject([
            {
              handlers: [
                {
                  kind: "sent-code",
                  path: "/login/",
                  field: { by: "code-boxes", value: "5" },
                  channel: "email",
                },
              ],
            },
          ]);

          // The next login runs the stored handler with no model call.
          await page.close();
          await visit();
          await signedIn(recipe!.revision);
          expect(posts).toEqual([
            ["/login/password", [username, password], 2],
            ["/login/code", [...code], 2],
          ]);
          expect(claude.prompts).toHaveLength(3);
          // Neither the model nor the log ever holds the code.
          expect(JSON.stringify(claude.prompts)).not.toContain(code);
          expect(
            JSON.stringify([
              ...(await logs(browser.background, "login.code-wait")),
              ...(await logs(browser.background, "login.handler")),
              await status(),
            ]),
          ).not.toContain(code);
        },
        { args: ["--ignore-certificate-errors"] },
      );
    } finally {
      await service.close();
    }
  });

  test("never ends as signed in on boxes the judge cannot tell, and types nothing (#2320)", async () => {
    const claude = syntheticClaude({ judgeUnclear: true });
    const waits = fakeCodeWaits({ code });
    const service = await startSyncService({ claude: claude.answer, codeWaits: waits.handle });
    try {
      await withVaultProfile(
        async (open) => {
          const browser = await open();
          const options = await connect(browser, service);
          const posts: string[] = [];
          const page = await browser.context.newPage();
          await servePages(page, site, sitePages, (path) => posts.push(path));
          await page.goto(`${site}/login/`);
          await expect
            .poll(() => logs(browser.background, "recipe.judge"), { timeout: SETTLE_MS })
            .toContainEqual(expect.objectContaining({ verdict: "unclear" }));
          // The login leaves the page to the person, and says another step is left.
          await expect
            .poll(() => send(options, { version: 1, type: "login.probe.status" }))
            .toMatchObject({ attempts: [{ state: "watching", outcome: "challenge" }] });
          expect(await logs(browser.background, "login.attempt")).toEqual([
            expect.objectContaining({ state: "watching", outcome: "challenge" }),
          ]);
          const boxes = page.locator("#code-form input[maxlength='1']");
          expect(
            await boxes.evaluateAll((all) => all.map((box) => (box as HTMLInputElement).value)),
          ).toEqual(["", "", "", "", ""]);
          expect(posts).toEqual(["/login/password"]);
          // The wait registered before the password went, in case it led to a code page (#2327),
          // is deleted without its code being typed.
          await expect
            .poll(() => waits.seen.map(({ method }) => method), { timeout: SETTLE_MS })
            .toEqual(["POST", "DELETE"]);
        },
        { args: ["--ignore-certificate-errors"] },
      );
    } finally {
      await service.close();
    }
  });
}
