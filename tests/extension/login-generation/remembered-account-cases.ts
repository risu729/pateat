import { test, expect, type BrowserContext, type Page } from "@playwright/test";
import { logs } from "../login-fixture";
import { startSyncService } from "../sync-service";
import { withVaultProfile } from "../vault-fixture";
import { sendToBackground as send } from "../background-message";
import type { RecipeChanges, RememberedAccountContext } from "./context";

/** The display name the site remembers after a sign-out, which names no vault item. */
const remembered = "Taro Yamada";
const start = "/start";

/**
 * A site whose `/start` shows its sign-in form until someone signed in, then, after a
 * sign-out, the remembered account's display name with "Log in" and "Use another account"
 * in place of the form, as muse.ai's does (#2048): inside one element that takes the focus,
 * beside other buttons and a text that holds an address. "Log in" does nothing but count.
 * "Use another account" shows the form in the same document (`in place`) or loads a page of
 * the same path that shows it (`new page`), or it only shows the card again, in the same
 * document (`card in place`) or on a new page (`card page`). Every press is recorded in the
 * site's own storage, in order.
 */
async function serveRememberedSite(
  context: BrowserContext,
  site: string,
  other: "in place" | "new page" | "card in place" | "card page",
  account: { username: string; password: string },
) {
  const form = `<main><h1>Synthetic studio</h1><form id="sign-in">
    <label>Email or username <input id="account" autocomplete="username"></label>
    <label>Password <input id="password" type="password" autocomplete="current-password"></label>
    <button id="login" type="button">Continue</button></form></main>`;
  const card = `<div tabindex="0"><div><p>Download apps</p>
      <button type="button">Download</button><button type="button">Close</button></div>
    <main><h1>Synthetic studio does it for you</h1>
      <p>Write to your-agent@example.com and it answers every mail you send there.</p>
      <section id="card"><h2>Log into Synthetic studio</h2><span>${remembered}</span>
        <button type="button" data-press="log-in">Log in</button>
        <button type="button" data-press="other">Use another account</button>
      </section></main></div>`;
  const page = `<!doctype html><html lang="en"><head><meta charset="utf-8">
    <title>Synthetic studio</title></head><body><div id="app"></div><script>
    const app = document.getElementById("app");
    const record = (press) => localStorage.setItem("presses",
      JSON.stringify([...JSON.parse(localStorage.getItem("presses") || "[]"), press]));
    const showForm = () => {
      app.innerHTML = ${JSON.stringify(form)};
      document.getElementById("login").addEventListener("click", () => {
        const matched = document.getElementById("account").value === ${JSON.stringify(account.username)}
          && document.getElementById("password").value === ${JSON.stringify(account.password)};
        record(matched ? "submit" : "submit-mismatched");
        if (!matched) return;
        localStorage.setItem("remembered", "yes");
        location.href = "/home";
      });
    };
    const showCard = () => {
      app.innerHTML = ${JSON.stringify(card)};
      app.querySelector("[data-press=log-in]").addEventListener("click", () => record("log-in"));
      app.querySelector("[data-press=other]").addEventListener("click", () => {
        record("other");
        ${
          {
            "in place": "showForm();",
            "new page": `location.href = "${start}?other";`,
            "card in place": 'app.innerHTML = ""; setTimeout(showCard, 300);',
            "card page": `location.href = "${start}?again";`,
          }[other]
        }
      });
    };
    const showHome = () => {
      app.innerHTML = '<h1 id="signed-in">Your studio</h1><button id="sign-out" type="button">Sign out</button>';
      document.getElementById("sign-out").addEventListener("click", () => {
        location.href = "${start}";
      });
    };
    if (location.pathname === "/home") showHome();
    else if (location.pathname !== "${start}") app.textContent = "Nothing here";
    else if (!localStorage.getItem("remembered") || new URLSearchParams(location.search).has("other"))
      showForm();
    else showCard();</script></body></html>`;
  await context.route(`${site}/**`, (route) =>
    route.fulfill({ contentType: "text/html", body: page }),
  );
}

const presses = (page: Page) =>
  page.evaluate(() => JSON.parse(localStorage.getItem("presses") ?? "[]") as string[]);

export function registerRememberedAccounts({
  site,
  password,
  SETTLE_MS,
  syntheticClaude,
  connect,
  username,
}: RememberedAccountContext): void {
  for (const { other, tab } of [
    { other: "in place", tab: "a new tab" },
    { other: "new page", tab: "the tab that signed out" },
  ] as const)
    test(`a remembered account's card in place of a stored form in ${tab} is sent once, and its Use another account leads to the login, on the next visit without a model call (${other}, ADR 0028)`, async () => {
      // The card is reported after the ten-second step wait.
      test.setTimeout(180_000);
      const claude = syntheticClaude();
      const service = await startSyncService({ claude: claude.answer });
      try {
        await withVaultProfile(
          async (open, externalRequests) => {
            const browser = await open();
            await serveRememberedSite(browser.context, site, other, { username, password });
            const options = await connect(browser, service);
            const signedIn = async (page: Page) => {
              await expect(page.locator("#signed-in")).toBeVisible({ timeout: 60_000 });
              await expect
                .poll(() => send(options, { version: 1, type: "login.probe.status" }), {
                  timeout: SETTLE_MS,
                })
                .toMatchObject({
                  attempts: [{ state: "authenticated", outcome: "authenticated" }],
                });
            };
            const signOut = async (page: Page) => {
              // Pressed by a script: after a username and a password went in, Chrome's own
              // prompt to save them keeps every mouse press from the tab.
              await page
                .locator("#sign-out")
                .evaluate((button) => (button as unknown as { click(): void }).click());
              await expect(page.locator("#card")).toBeVisible();
            };
            /**
             * Signs out, and shows the card in a new tab where asked: with the site's last tab
             * its record and the count of its automatic logins go, of which the site gets two
             * in ten minutes (ADR 0062).
             */
            const signOutToCard = async (newTab: boolean) => {
              await signOut(page);
              if (!newTab) return;
              await page.close();
              page = await browser.context.newPage();
              await page.goto(`${site}${start}`);
            };
            const prompts = () =>
              claude.prompts.map((prompt) => [
                prompt.task,
                prompt.observation.path,
                prompt.observation.accounts !== undefined,
              ]);

            // The first visit shows the form: its recipe is generated and logs in.
            let page = await browser.context.newPage();
            await page.goto(`${site}${start}`);
            await signedIn(page);
            expect(await presses(page)).toEqual(["submit"]);
            expect(prompts()).toEqual([
              ["generate", start, false],
              ["judge-sign-in", "/home", false],
            ]);

            // After the sign-out the same path shows the remembered account's card.
            await signOutToCard(tab === "a new tab");
            await signedIn(page);
            // "Use another account" was pressed once and "Log in" never; the form that
            // showed took the account and the password.
            expect(await presses(page)).toEqual(["submit", "other", "submit"]);
            // The card went out once, as a list, then the form it led to as its branch.
            expect(prompts().slice(2, 4)).toEqual([
              ["generate", start, true],
              ["generate", start, false],
            ]);
            expect(prompts().filter(([, , list]) => list)).toHaveLength(1);
            const list = claude.prompts[2]!.observation;
            expect(new Set(list.accounts)).toEqual(new Set(["[account]"]));
            const sent = JSON.stringify(claude.prompts);
            for (const value of [remembered, username, password]) expect(sent).not.toContain(value);
            // The list stands beside the form's own layout, with the branch after its button.
            const recipes = (await (await service.request("/v1/recipes")).json()) as RecipeChanges;
            expect(recipes.changes.map((change) => change.recipe)).toMatchObject([
              {
                layouts: [
                  {
                    steps: [
                      { kind: "fill", path: start },
                      { kind: "click", path: start },
                    ],
                  },
                ],
                chooser: {
                  path: start,
                  layouts: [
                    {
                      other: { by: "text", value: "Use another account" },
                      afterOther: { steps: [{ kind: "fill" }, { kind: "click" }] },
                    },
                  ],
                },
              },
            ]);
            const calls = claude.prompts.length;

            // The next such visit runs the stored list and its branch with no model call.
            await signOutToCard(tab !== "a new tab");
            await signedIn(page);
            expect(await presses(page)).toEqual(["submit", "other", "submit", "other", "submit"]);
            expect(claude.prompts).toHaveLength(calls);
            expect([...new Set(externalRequests)].sort()).toEqual(["https://127.0.0.1", site]);
          },
          { args: ["--ignore-certificate-errors"] },
        );
      } finally {
        await service.close();
      }
    });

  for (const other of ["card in place", "card page"] as const)
    test(`a remembered account's card that Use another account only shows again is pressed once (${other}, ADR 0028)`, async () => {
      // The card is reported after the ten-second step wait, and the login waits as long for
      // a form that never shows.
      test.setTimeout(180_000);
      const claude = syntheticClaude();
      const service = await startSyncService({ claude: claude.answer });
      try {
        await withVaultProfile(
          async (open) => {
            const browser = await open();
            await serveRememberedSite(browser.context, site, other, { username, password });
            const options = await connect(browser, service);
            const first = await browser.context.newPage();
            await first.goto(`${site}${start}`);
            await expect(first.locator("#signed-in")).toBeVisible({ timeout: 60_000 });
            await expect
              .poll(() => send(options, { version: 1, type: "login.probe.status" }), {
                timeout: SETTLE_MS,
              })
              .toMatchObject({ attempts: [{ state: "authenticated" }] });
            await first.close();

            const page = await browser.context.newPage();
            await page.goto(`${site}${start}`);
            await expect
              // A read that meets the page's own navigation is taken again.
              .poll(() => presses(page).catch(() => undefined), { timeout: 60_000 })
              .toEqual(["submit", "other"]);
            await expect(page.locator("#card")).toBeVisible();
            // The login ends on the card that came back, and well past another step wait
            // nothing was pressed or sent again.
            await expect
              .poll(() => logs(browser.background, "login.attempt"), { timeout: 60_000 })
              .toContainEqual(
                expect.objectContaining({ outcome: "unknown-submit", settled: true }),
              );
            await page.waitForTimeout(15_000);
            expect(await presses(page)).toEqual(["submit", "other"]);
            expect(
              claude.prompts.filter((prompt) => prompt.observation.accounts !== undefined),
            ).toHaveLength(1);
          },
          { args: ["--ignore-certificate-errors"] },
        );
      } finally {
        await service.close();
      }
    });
}
