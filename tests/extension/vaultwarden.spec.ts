import { chromium, expect, test, type Page } from "@playwright/test";
import {
  createHash,
  generateKeyPairSync,
  randomUUID,
  verify as verifySignature,
} from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
  newLayoutKey,
  PATEAT_EXTENSION_ID,
  toLoginLayout,
  type LoginRecipe,
} from "../../packages/contracts/src/index";
import { readTwoStepCode } from "../vaultwarden/mailpit";
import {
  addImportedPasskeyLogin,
  addLogin,
  authenticatorCode,
  enableAuthenticator,
  enableEmailTwoStep,
  registerAccount,
  replaceLogin,
  type SeededAccount,
} from "../vaultwarden/seed";
import { startVaultwarden, type VaultwardenServer } from "../vaultwarden/server";
import { catalogAccount, settingsRequest } from "./connection-fixture";

// The production build signs in to the latest Vaultwarden release (ADR 0059) in Docker over
// `http://localhost`, through the settings page as a person would, and then to a site with
// one of its items through the popup. Synthetic accounts and items only; this proves bundled
// Chromium and Vaultwarden, not the official server.

const repository = fileURLToPath(new URL("../../", import.meta.url));
const extensionDirectory = resolve(repository, "apps/extension/.output/chrome-mv3");

let server: VaultwardenServer;
test.beforeAll(async () => {
  test.setTimeout(240_000);
  server = await startVaultwarden();
});
test.afterEach(async () => {
  const info = test.info();
  if (info.status === info.expectedStatus || !server) return;
  // A file in the test's output folder reaches CI's failure artifact; a body attachment does not.
  const file = info.outputPath("vaultwarden.log");
  await writeFile(file, await server.logs());
  await info.attach("vaultwarden.log", { path: file, contentType: "text/plain" });
});
test.afterAll(() => server?.stop());
// Each sign-in derives PBKDF2 600000 in the page's worker and in the seeder. The tests share
// one server, so they stay in one shard instead of each starting its own.
test.describe.configure({ mode: "default", timeout: 120_000 });

const password = `synthetic-${randomUUID()}`;
const sitePassword = `synthetic-site-${randomUUID()}`;
const passkeyPassword = `synthetic-passkey-${randomUUID()}`;

/** A V2 account, as the web vault of Vaultwarden 1.38.0 makes them, unless V1 is asked for. */
function seedAccount(accountVersion: "v1" | "v2" = "v2") {
  return registerAccount(server.baseUrl, {
    email: `${randomUUID()}@example.test`,
    password,
    accountVersion,
  });
}

async function withOptions(run: (options: Page) => Promise<void>) {
  const profile = await mkdtemp(resolve(tmpdir(), "pateat-vaultwarden-test-"));
  const context = await chromium.launchPersistentContext(profile, {
    channel: "chromium",
    headless: true,
    args: [
      `--disable-extensions-except=${extensionDirectory}`,
      `--load-extension=${extensionDirectory}`,
    ],
  });
  try {
    const worker = context.serviceWorkers()[0] ?? (await context.waitForEvent("serviceworker"));
    expect(new URL(worker.url()).hostname).toBe(PATEAT_EXTENSION_ID);
    const options = await context.newPage();
    await options.goto(`chrome-extension://${PATEAT_EXTENSION_ID}/options.html`);
    await expect(
      options.getByText("Connections loaded. Add a vault or sign in again below.", { exact: true }),
    ).toBeVisible();
    await run(options);
  } finally {
    await context.close();
    await rm(profile, { recursive: true, force: true });
  }
}

async function connect(options: Page, account: SeededAccount, typed = password) {
  await options.getByLabel("Name", { exact: true }).fill("Synthetic Vaultwarden");
  await options.getByLabel("Email", { exact: true }).fill(account.email);
  await options.getByLabel("Master password", { exact: true }).fill(typed);
  await options.getByRole("combobox", { name: "Server", exact: true }).selectOption("self-hosted");
  await options
    .getByLabel("Server address", { exact: true })
    .fill(`http://localhost:${server.port}`);
  await options.getByRole("button", { name: "Connect Bitwarden", exact: true }).click();
}

async function verify(options: Page, code: string) {
  await options.getByLabel("Verification code", { exact: true }).fill(code);
  await options.getByRole("button", { name: "Verify code", exact: true }).click();
}

const ready = "Vault verified, unlocked and copied to this device.";

/** Maps every item of the connected vault to the recipe's site, for the recipe's slots. */
async function bindItems(options: Page, recipe: LoginRecipe) {
  const { catalog, snapshot } = await settingsRequest(options);
  const connection = catalog.connections[0]!;
  await settingsRequest(options, {
    version: 1,
    type: "settings.save",
    expectedRevision: snapshot.revision,
    settings: {
      ...snapshot.settings,
      bindings: connection.items.map((item) => ({
        origin: recipe.origin,
        recipeId: recipe.id,
        ...catalogAccount(catalog, connection.id),
        itemId: item.id,
        itemName: item.label,
        slots: [
          { slot: "account", field: "username" },
          { slot: "password", field: "password" },
        ],
      })),
    },
  });
}

async function saveRecipe(options: Page, recipe: LoginRecipe) {
  const { id, origin } = recipe;
  const createdAt = Date.now();
  const layouts = [toLoginLayout(recipe, { key: newLayoutKey(createdAt, []), createdAt })];
  await options.evaluate(
    async (record) => {
      const { chrome } = globalThis as unknown as {
        chrome: { storage: { local: { set(value: unknown): Promise<void> } } };
      };
      await chrome.storage.local.set({ "pateat.device-recipes.v1": record });
    },
    { version: 1, recipes: [{ version: 1, id, revision: 1, origin, layouts }] },
  );
}

/** A synthetic site: a password form, then an authenticator code, and a passkey button. */
const siteHtml = {
  "/login":
    '<form method="post" action="/code"><input id="account" name="account" autocomplete="username"><input id="password" name="password" type="password"><button id="login">Log in</button></form>',
  "/code":
    '<h1>Two-factor authentication</h1><p>Enter the code from your authenticator app.</p><form method="post" action="/home"><label>Authentication code<input id="code" name="code" autocomplete="one-time-code" inputmode="numeric" maxlength="6"></label><button id="verify">Verify</button></form>',
  "/home": '<h1 id="authenticated">Signed in</h1>',
  "/passkey": `<button id="passkey">Sign in with a passkey</button><output id="answer"></output><script>
document.querySelector("#passkey").onclick = async () => {
  const publicKey = { challenge: new Uint8Array(32).fill(7), rpId: location.hostname };
  document.querySelector("#answer").textContent = await navigator.credentials
    .get({ publicKey })
    .then((found) => JSON.stringify(found.toJSON()), (error) => error.name);
};
</script>`,
} as const;

test("signs in over http://localhost and lists every item, an imported passkey's included", async () => {
  const account = await seedAccount();
  await addLogin(account, {
    name: "Synthetic loopback site",
    username: "synthetic-user",
    password: sitePassword,
    uris: [{ uri: "http://localhost:3847/login" }],
  });
  // Stored as the official CLI's `bw import` writes it, with `"response": null` in the passkey.
  await addImportedPasskeyLogin(account, {
    name: "Synthetic imported passkey",
    username: "synthetic-passkey-user",
    password: passkeyPassword,
    uri: "https://passkey.example.test/",
    rpId: "passkey.example.test",
  });
  await withOptions(async (options) => {
    await connect(options, account);
    await expect(options.getByText(ready, { exact: true })).toBeVisible({ timeout: 60_000 });
    const saved = await settingsRequest(options);
    expect(saved.catalog.connections).toHaveLength(1);
    expect(saved.catalog.connections[0]!.items.map((item) => item.label).toSorted()).toEqual([
      "Synthetic imported passkey",
      "Synthetic loopback site",
    ]);
  });
});

test("shows a wrong master password as a rejected sign-in", async () => {
  const account = await seedAccount();
  await withOptions(async (options) => {
    await connect(options, account, `wrong-${randomUUID()}`);
    await expect(
      options.getByText(
        "Bitwarden did not accept this sign-in. Check the email and master password, then try again.",
        { exact: true },
      ),
    ).toBeVisible({ timeout: 60_000 });
  });
});

test("signs in with an authenticator code", async () => {
  const account = await seedAccount();
  const { secret } = await enableAuthenticator(account);
  await withOptions(async (options) => {
    await connect(options, account);
    await expect(options.getByLabel("Verification code", { exact: true })).toBeVisible({
      timeout: 60_000,
    });
    // Enabling used the current step; Vaultwarden takes the next one as clock drift.
    await verify(options, authenticatorCode(secret, Date.now() + 30_000));
    await expect(options.getByText(ready, { exact: true })).toBeVisible({ timeout: 60_000 });
  });
});

test("emails a two-step code on its own and signs in with it, then resends", async () => {
  const account = await seedAccount();
  await enableEmailTwoStep(account, server.mailpitUrl);
  await withOptions(async (options) => {
    await connect(options, account);
    await expect(
      options.getByText("The server sent a verification code to the account's two-step email.", {
        exact: true,
      }),
    ).toBeVisible({ timeout: 60_000 });
    // Reading a code deletes its email, so the next read waits for the resent one.
    await readTwoStepCode(server.mailpitUrl, account.email);
    await options.getByRole("button", { name: "Resend code", exact: true }).click();
    // Vaultwarden keeps only the latest code, so signing in proves the resend reached it.
    const resent = await readTwoStepCode(server.mailpitUrl, account.email);
    expect(resent).toMatch(/^\d{6}$/);
    await verify(options, resent);
    await expect(options.getByText(ready, { exact: true })).toBeVisible({ timeout: 60_000 });
  });
});

test("keeps the code screen after a wrong email code and signs in with the right one", async () => {
  const account = await seedAccount();
  await enableEmailTwoStep(account, server.mailpitUrl);
  await withOptions(async (options) => {
    await connect(options, account);
    await expect(
      options.getByText("The server sent a verification code to the account's two-step email.", {
        exact: true,
      }),
    ).toBeVisible({ timeout: 60_000 });
    const code = await readTwoStepCode(server.mailpitUrl, account.email);
    // Six digits that are not the code.
    await verify(options, code === "000000" ? "111111" : "000000");
    await expect(
      options.getByText(
        "The code was not accepted: it is wrong or no longer valid. Enter the code from the latest email, or Resend code.",
        { exact: true },
      ),
    ).toBeVisible({ timeout: 60_000 });
    await expect(options.getByLabel("Master password", { exact: true })).toHaveCount(0);
    await verify(options, code);
    await expect(options.getByText(ready, { exact: true })).toBeVisible({ timeout: 60_000 });
  });
});

test("says by the master password that a sign-in waiting for its code ended", async () => {
  const account = await seedAccount();
  await enableEmailTwoStep(account, server.mailpitUrl);
  await withOptions(async (options) => {
    await connect(options, account);
    await expect(
      options.getByText("The server sent a verification code to the account's two-step email.", {
        exact: true,
      }),
    ).toBeVisible({ timeout: 60_000 });
    await expect(
      options.getByText(
        /^Enter the code by .+\. After that the sign-in ends and needs the master password again\.$/u,
      ),
    ).toBeVisible();
    // The waiting sign-in lives only in the worker; Chrome stopping it drops the sign-in, as
    // its idle stop did in the owner's Chrome on 2026-10-23.
    const cdp = await options.context().newCDPSession(options);
    await cdp.send("ServiceWorker.enable");
    await cdp.send("ServiceWorker.stopAllWorkers");
    // As when the person comes back to the tab. A heartbeat sent while the worker still
    // stops can be lost, so the next interval's, at most 20 seconds later, may be the one
    // that answers; the options tests prove the visibility heartbeat itself.
    await options.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await expect(
      options.getByText("The sign-in ended before the code was entered.", { exact: true }),
    ).toBeVisible({ timeout: 30_000 });
    await expect(
      options.getByText(
        /^The sign-in ended early, by .+, before its 5 minutes\. This usually means Chrome stopped Pateat's background\. Enter the master password to start again\.$/u,
      ),
    ).toBeVisible();
    await expect(options.getByLabel("Verification code", { exact: true })).toHaveCount(0);
    await expect(options.getByLabel("Master password", { exact: true })).toBeVisible();
  });
});

test("the popup signs in with the account chosen among two that match the site", async () => {
  const site = "https://two-accounts.example.test";
  const people = ["first", "second"].map((name) => ({
    name: `Synthetic ${name}`,
    username: `${name}-user`,
    password: `${name}-${randomUUID()}`,
  }));
  const account = await seedAccount();
  await Promise.all(
    people.map((person) => addLogin(account, { ...person, uris: [{ uri: `${site}/login` }] })),
  );
  const recipe: LoginRecipe = {
    version: 1,
    id: "synthetic-two-accounts",
    revision: 1,
    origin: site,
    pageKind: "sign-in",
    slots: ["account", "password"],
    steps: [
      {
        kind: "fill",
        path: "/login",
        effect: "prepare",
        fields: [
          { slot: "account", target: { by: "id", value: "account" } },
          { slot: "password", target: { by: "id", value: "password" } },
        ],
      },
      { kind: "click", path: "/login", target: { by: "id", value: "login" }, purpose: "submit" },
    ],
    completion: [{ target: { by: "id", value: "authenticated" } }],
    rejection: { by: "id", value: "rejected" },
    maxSubmissions: 1,
  };
  await withOptions(async (options) => {
    await connect(options, account);
    await expect(options.getByText(ready, { exact: true })).toBeVisible({ timeout: 60_000 });
    const context = options.context();
    const sent: (string | null)[][] = [];
    await context.route(`${site}/**`, async (route) => {
      let body =
        '<form method="post"><input id="account" name="account" autocomplete="username"><input id="password" name="password" type="password"><button id="login">Log in</button></form>';
      if (route.request().method() === "POST") {
        const form = new URLSearchParams(route.request().postData() ?? "");
        sent.push([form.get("account"), form.get("password")]);
        body = '<h1 id="authenticated">Signed in</h1>';
      }
      await route.fulfill({ contentType: "text/html", body: `<!doctype html>${body}` });
    });
    await bindItems(options, recipe);
    await saveRecipe(options, recipe);

    const page = await context.newPage();
    await page.goto(`${site}/login`);
    const opened = context.waitForEvent("page");
    await options.evaluate(async (url) => {
      const { chrome } = globalThis as unknown as {
        chrome: { tabs: { create(options: { url: string; active: boolean }): Promise<unknown> } };
      };
      await chrome.tabs.create({ url, active: false });
    }, `chrome-extension://${PATEAT_EXTENSION_ID}/popup.html`);
    const popup = await opened;
    const choice = popup.getByRole("group", { name: "Account to log in with", exact: true });
    await expect(choice.getByRole("radio")).toHaveCount(2);
    // Nothing is sent before the choice. Take the account that is not preselected.
    expect(sent).toEqual([]);
    await expect(choice.getByRole("radio", { checked: true })).toHaveCount(1);
    const other =
      people[(await choice.getByRole("radio", { name: /^first-/u }).isChecked()) ? 1 : 0]!;
    await choice.getByRole("radio", { name: new RegExp(`^${other.username}`, "u") }).check();
    await popup.getByRole("button", { name: "Log in", exact: true }).click();
    await expect(page.locator("#authenticated")).toBeVisible({ timeout: 20_000 });
    expect(sent).toEqual([[other.username, other.password]]);
  });
});

for (const accountVersion of ["v1", "v2"] as const)
  test(`a ${accountVersion} account's synced edit, authenticator code and passkey sign in to a site`, async () => {
    const site = "https://synced.example.test";
    const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
    const item = {
      name: "Synthetic synced site",
      username: "synced-user",
      password: `before-${randomUUID()}`,
      uris: [{ uri: `${site}/login` }],
      totp: "JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP",
      passkey: { rpId: "synced.example.test", userName: "synced-user", privateKey },
    };
    const account = await seedAccount(accountVersion);
    const itemId = await addLogin(account, item);
    const recipe: LoginRecipe = {
      version: 1,
      id: "synthetic-synced",
      revision: 1,
      origin: site,
      pageKind: "sign-in",
      slots: ["account", "password"],
      steps: [
        {
          kind: "fill",
          path: "/login",
          effect: "prepare",
          fields: [
            { slot: "account", target: { by: "id", value: "account" } },
            { slot: "password", target: { by: "id", value: "password" } },
          ],
        },
        { kind: "click", path: "/login", target: { by: "id", value: "login" }, purpose: "submit" },
      ],
      handlers: [
        {
          kind: "totp",
          path: "/code",
          field: { by: "id", value: "code" },
          target: { by: "id", value: "verify" },
        },
      ],
      completion: [{ target: { by: "id", value: "authenticated" } }],
      maxSubmissions: 1,
    };
    await withOptions(async (options) => {
      await connect(options, account);
      await expect(options.getByText(ready, { exact: true })).toBeVisible({ timeout: 60_000 });

      // Another device changes the password and the name; Sync brings both here.
      const changed = {
        ...item,
        name: "Synthetic renamed site",
        password: `after-${randomUUID()}`,
      };
      await replaceLogin(account, itemId, changed);
      await options
        .getByRole("button", { name: "Synthetic Vaultwarden: Sync", exact: true })
        .click();
      await expect
        .poll(async () => (await settingsRequest(options)).catalog.connections[0]!.items, {
          timeout: 30_000,
        })
        .toMatchObject([{ id: itemId, label: changed.name }]);

      await bindItems(options, recipe);
      await saveRecipe(options, recipe);
      const context = options.context();
      const sent: Record<string, string>[] = [];
      await context.route(`${site}/**`, async (route) => {
        const request = route.request();
        if (request.method() === "POST")
          sent.push(Object.fromEntries(new URLSearchParams(request.postData() ?? "")));
        const body = siteHtml[new URL(request.url()).pathname as keyof typeof siteHtml] ?? "";
        await route.fulfill({ contentType: "text/html", body: `<!doctype html>${body}` });
      });
      const page = await context.newPage();
      const startedAt = Date.now();
      await page.goto(`${site}/login`);
      await expect(page.locator("#authenticated")).toBeVisible({ timeout: 20_000 });
      const codes = [startedAt, Date.now()].map((at) => authenticatorCode(item.totp, at));
      expect(sent).toEqual([
        { account: changed.username, password: changed.password },
        { code: expect.stringMatching(new RegExp(`^(?:${codes.join("|")})$`, "u")) },
      ]);

      await page.goto(`${site}/passkey`);
      await page.locator("#passkey").click();
      await expect(page.locator("#answer")).toContainText("authenticatorData");
      const { response } = JSON.parse((await page.locator("#answer").textContent()) ?? "");
      const bytes = (name: string) => Buffer.from(response[name], "base64url");
      expect(JSON.parse(bytes("clientDataJSON").toString())).toMatchObject({
        type: "webauthn.get",
        challenge: Buffer.alloc(32, 7).toString("base64url"),
        origin: site,
      });
      const signed = Buffer.concat([
        bytes("authenticatorData"),
        createHash("sha256").update(bytes("clientDataJSON")).digest(),
      ]);
      expect(verifySignature("sha256", signed, publicKey, bytes("signature"))).toBe(true);
    });
  });
