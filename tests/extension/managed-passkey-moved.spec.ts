import { expect, test, type BrowserContext } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { credentialId, launch, publish, site, startHost } from "./managed-fixture";
import { startSyncService } from "./sync-service";

// A site whose sign-in and whose pages have hosts of their own, as Qantas's (#2635): the login
// ends on the other host, and a link there leads back to the sign-in's host, which asks who the
// person is by their passkey (ADR 0035 amendment of 2026-12-31 on passkey pages).

const pages = "https://www.example.test";

const html = (title: string, body: string) =>
  `<!doctype html><html lang="en"><meta charset="utf-8"><title>${title}</title>${body}</html>`;
const login = html(
  "Synthetic",
  `<form method="post" action="/done">
    <input id="account" name="account" autocomplete="username">
    <input id="password" name="password" type="password">
    <button id="login">Sign in</button>
  </form>`,
);
const home = html(
  "My account",
  `<p id="authenticated">Good evening</p><main><h1>Profile</h1>
  <button type="button" id="menu">Menu</button>
  <a id="open" href="/profile">Personal information</a></main>
  <img src="/slow.png" alt="">`,
);
/** Finds that the person has to be confirmed first, and goes to the page that does it. */
const profile = html(
  "My account",
  `<p>Loading</p><script>
    fetch("/me").then(() => location.assign("${site}/confirm"));
  </script>`,
);
const confirm = html(
  "Verify your identity",
  `<main><h3>Verify it's you with your Passkey</h3>
  <p>Your browser will prompt you to verify with a passkey.</p>
  <p>You have <span id="left">300</span> seconds remaining.</p>
  <button type="button" id="verify">VERIFY</button>
  <p>Try another way? <span role="button" tabindex="0">See options</span></p></main>
  <output id="answer"></output><script>
    const id = new Uint8Array(${JSON.stringify([...Buffer.from(credentialId, "base64url")])});
    const left = document.querySelector("#left");
    setInterval(() => { left.textContent = Number(left.textContent) - 1; }, 200);
    document.querySelector("#verify").onclick = async () => {
      document.body.dataset.presses = Number(document.body.dataset.presses ?? 0) + 1;
      const publicKey = {
        challenge: new Uint8Array(32).fill(7),
        rpId: location.hostname,
        userVerification: "required",
        allowCredentials: [{ type: "public-key", id }],
      };
      document.querySelector("#answer").textContent = await navigator.credentials
        .get({ publicKey })
        .then((found) => JSON.stringify(found.toJSON()), (error) => error.name);
    };
  </script>`,
);

/** What the worker keeps in session storage under `key`. */
const kept = (context: BrowserContext, key: string) =>
  context.serviceWorkers()[0]!.evaluate(async (name) => {
    const { chrome } = globalThis as unknown as {
      chrome: { storage: { session: { get(key: string): Promise<Record<string, any>> } } };
    };
    return (await chrome.storage.session.get(name))[name];
  }, key);

test("a page that a link opens confirms the person after a login that ended on another host", async () => {
  const service = await startSyncService();
  const host = await startHost(service);
  const profileDir = await mkdtemp(join(tmpdir(), "pateat-managed-test-"));
  let context: BrowserContext | undefined;
  try {
    await publish(service);
    context = await launch(profileDir, host.port);
    await context.route(`${site}/**`, (route) => {
      const { pathname } = new URL(route.request().url());
      const body =
        pathname === "/confirm"
          ? confirm
          : pathname === "/done"
            ? html("Synthetic", `<script>location.replace("${pages}/home")</script>`)
            : login;
      return route.fulfill({ contentType: "text/html", body });
    });
    let loaded = false;
    await context.route(`${pages}/**`, async (route) => {
      const { pathname } = new URL(route.request().url());
      // The page shows long before it has loaded.
      if (pathname === "/slow.png") {
        await new Promise((resolve) => setTimeout(resolve, 8_000));
        loaded = true;
        return route.fulfill({ status: 404 });
      }
      if (pathname === "/me") {
        await new Promise((resolve) => setTimeout(resolve, 400));
        return route.fulfill({ json: {} });
      }
      return route.fulfill({
        contentType: "text/html",
        body: pathname === "/profile" ? profile : home,
      });
    });
    const tab = await context.newPage();
    await tab.goto(`${site}/login`);
    await expect(tab.locator("#authenticated")).toBeVisible();
    await expect
      .poll(async () => (await kept(context!, "pateat.confirm-fills.v1"))?.proofs.length, {
        timeout: 20_000,
      })
      .toBe(1);
    expect(loaded).toBe(true);
    await tab.locator("#menu").click();
    await tab.locator("#open").click();
    await tab.waitForURL(`${site}/confirm`);
    await expect(tab.locator("#answer")).toContainText(credentialId, { timeout: 20_000 });
    await expect(tab.locator("body")).toHaveAttribute("data-presses", "1");
  } finally {
    await context?.close();
    await host.close();
    await service.close();
    await rm(profileDir, { recursive: true, force: true });
  }
});
