import { chromium, expect, test, type BrowserContext } from "@playwright/test";
import { createHash, generateKeyPairSync, sign, verify } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  newLayoutKey,
  toLoginLayout,
  type LoginRecipe,
  type LoginRecipeDocument,
} from "../../packages/contracts/src/index";
import { logs } from "./login-fixture";
import { startSyncService, type SyncService } from "./sync-service";

// The managed build (ADR 0093) in Chromium, with synthetic stand-ins for the browser's host
// and Recludat, and the built API Worker behind them. Nothing leaves the machine.
const directory = fileURLToPath(
  new URL("../../apps/extension/.output/chrome-mv3-managed/", import.meta.url),
);
const site = "https://synthetic.example.test";
const userId = "11111111-1111-4111-8111-111111111111";
const keyGeneration = "33333333-3333-4333-8333-333333333333";
const snapshotId = "22222222-2222-4222-8222-222222222222";
const itemId = "44444444-4444-4444-8444-444444444444";
const secret: Record<string, string> = {
  "login.username": "synthetic user",
  "login.password": "synthetic password",
};

const target = (value: string) => ({ by: "id" as const, value });
const route: LoginRecipe = {
  version: 1,
  id: "synthetic-managed",
  revision: 1,
  origin: site,
  pageKind: "sign-in",
  slots: ["account", "password"],
  steps: [
    {
      kind: "fill",
      path: "/login",
      fields: [
        { slot: "account", target: target("account") },
        { slot: "password", target: target("password") },
      ],
      effect: "prepare",
    },
    { kind: "click", path: "/login", target: target("login"), purpose: "submit" },
  ],
  completion: [{ target: target("authenticated") }],
  maxSubmissions: 1,
};
const createdAt = Date.now();
const recipe: LoginRecipeDocument = {
  version: 1,
  id: route.id,
  revision: 1,
  origin: site,
  layouts: [toLoginLayout(route, { key: newLayoutKey(createdAt, []), createdAt })],
};
const account = { provider: "bitwarden", server: "cloud-us", userId };

const base64Url = (value: string | Buffer) => Buffer.from(value).toString("base64url");
const passkey = generateKeyPairSync("ec", { namedCurve: "P-256" });
const credential = "12345678-1234-4234-8234-123456789abc";
const credentialId = base64Url(Buffer.from(credential.replaceAll("-", ""), "hex"));
const userHandle = base64Url("synthetic-user");
const signedOver = (authenticatorData: Buffer, clientData: string | Buffer) =>
  Buffer.concat([authenticatorData, createHash("sha256").update(clientData).digest()]);

/** Recludat builds the signed data itself, from the request of the page. */
function assertion(raw: string) {
  const { origin, request } = JSON.parse(raw);
  const clientData = JSON.stringify({
    type: "webauthn.get",
    challenge: request.challenge,
    origin,
    crossOrigin: false,
  });
  // User present and verified, and a passkey that is backed up; the counter is zero.
  const authenticatorData = Buffer.concat([
    createHash("sha256").update(request.rpId).digest(),
    Buffer.from([0x1d, 0, 0, 0, 0]),
  ]);
  return {
    kind: "assertion",
    credentialId,
    clientDataJSON: base64Url(clientData),
    authenticatorData: base64Url(authenticatorData),
    signature: base64Url(
      sign("sha256", signedOver(authenticatorData, clientData), passkey.privateKey),
    ),
    userHandle,
  };
}

/** What Recludat answers after the browser's host has checked the launch. */
function vault(body: Record<string, any>): unknown {
  const revision = { snapshotId, keyGeneration, content: "a".repeat(64) };
  const answer = (raw: string) => {
    const { v, id, action } = JSON.parse(raw);
    const item = {
      id: itemId,
      name: "Synthetic",
      type: 1,
      folder: null,
      collections: [],
      inactive: false,
      reprompt: true,
      username: true,
      password: true,
      totp: false,
      // Chromium evaluates it in the offscreen document's Worker.
      uris: [{ uri: "^https://synthetic\\.example\\.test/", match: 4 }],
      fields: [],
      credentials: [
        {
          credentialId: credential,
          keyType: "public-key",
          keyAlgorithm: "ECDSA",
          keyCurve: "P-256",
          rpId: new URL(site).hostname,
          userHandle,
          userName: "synthetic user",
          counter: "0",
          discoverable: "true",
        },
      ],
    };
    const result =
      action.op === "catalog"
        ? {
            kind: "page",
            total: 1,
            offset: 0,
            items: [item],
            uriContext: { defaultMatch: 0, equivalentDomains: [] },
          }
        : action.op === "assertion"
          ? assertion(body["assertion"])
          : { kind: "text", value: secret[action.slot] };
    const stamp = { snapshotId, keyGeneration };
    return JSON.stringify({ v, id, connectionId: "primary", userId, stamp, result });
  };
  switch (body["op"]) {
    case "session":
      return { connectionId: "primary", userId, keyGeneration, region: "us" };
    case "scan":
      return body["previous"] ? { kind: "unchanged", revision } : { kind: "scan", scan: "one" };
    case "page":
    case "exchange":
      return { reply: answer(body["raw"]) };
    case "usernames":
      return { replies: body["raws"].map(answer) };
    default:
      return { revision };
  }
}

type Seen = { path: string; origin: string | undefined; authorization: string | undefined };

/** Stands for Lustret: it passes the extension's requests to the vault and the service. */
async function startHost(service: SyncService) {
  const seen: Seen[] = [];
  const state: { down: boolean; settings?: Promise<void> } = { down: false };
  async function respond(request: IncomingMessage, response: ServerResponse) {
    const { headers, method, url = "" } = request;
    let body = "";
    for await (const chunk of request) body += chunk;
    seen.push({ path: url, origin: headers.origin, authorization: headers.authorization });
    if (method !== "POST" || headers.host !== "pateat.invalid") {
      response.writeHead(403).end();
      return;
    }
    response.setHeader("Content-Type", "application/json");
    if (url === "/vault") {
      response.end(JSON.stringify(vault(JSON.parse(body))));
      return;
    }
    if (state.down) {
      response.writeHead(503).end();
      return;
    }
    if (url === "/v1/settings") await state.settings;
    const answer = await service.request(url, {
      method: String(headers["pateat-method"]),
      ...(body ? { body: JSON.parse(body) } : {}),
    });
    response.writeHead(answer.status).end(await answer.text());
  }
  const server = createServer((request, response) => {
    respond(request, response).catch(() => response.writeHead(500).end());
  });
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });
  return {
    seen,
    state,
    port: (server.address() as AddressInfo).port,
    close: () => server[Symbol.asyncDispose](),
  };
}

async function serveSite(context: BrowserContext) {
  const submitted: string[] = [];
  const html = (body: string) => ({
    contentType: "text/html",
    body: `<!doctype html><title>Synthetic</title>${body}`,
  });
  await context.route(`${site}/**`, async (page) => {
    const request = page.request();
    if (request.method() === "POST") {
      submitted.push(request.postData() ?? "");
      return page.fulfill(html('<p id="authenticated">Signed in</p>'));
    }
    if (new URL(request.url()).pathname === "/passkey")
      return page.fulfill(
        html(`<button id="passkey">Sign in with a passkey</button><output id="answer"></output>
          <script>
            document.querySelector("#passkey").onclick = async () => {
              const publicKey = {
                challenge: new Uint8Array(32).fill(7),
                rpId: location.hostname,
                userVerification: "required",
              };
              const answer = await navigator.credentials.get({ publicKey }).then(
                (found) => JSON.stringify(found.toJSON()),
                (error) => error.name,
              );
              document.querySelector("#answer").textContent = answer;
            };
          </script>`),
      );
    return page.fulfill(
      html(`<form method="post" action="/home">
        <input id="account" name="account" autocomplete="username">
        <input id="password" name="password" type="password">
        <button id="login">Sign in</button>
      </form>`),
    );
  });
  return submitted;
}

const launch = (profile: string, port: number) =>
  chromium.launchPersistentContext(profile, {
    channel: "chromium",
    headless: true,
    args: [
      `--disable-extensions-except=${directory}`,
      `--load-extension=${directory}`,
      `--host-resolver-rules=MAP pateat.invalid:80 127.0.0.1:${port}`,
    ],
  });

test("the managed build logs in with the browser host's vault and service", async () => {
  const service = await startSyncService();
  const host = await startHost(service);
  const profile = await mkdtemp(join(tmpdir(), "pateat-managed-test-"));
  let context: BrowserContext | undefined;
  try {
    const published = await service.request(`/v1/recipes/${recipe.id}`, {
      method: "PUT",
      body: { version: 1, expectedRevision: 0, state: "active", recipe },
    });
    expect(published.status).toBe(200);
    const stored = await service.request("/v1/settings", {
      method: "PUT",
      body: {
        version: 1,
        expectedRevision: 0,
        settings: {
          connections: [],
          accountPolicies: [
            { ...account, accountName: "Vault", enabled: true, selection: { mode: "all" } },
          ],
          itemPolicies: [],
          customFieldReviews: [],
          excludedSites: [],
          passkeyBrowserSites: [],
          siteDefaults: [],
          bindings: [
            {
              recipeId: recipe.id,
              origin: site,
              ...account,
              itemId,
              itemName: "Synthetic",
              slots: [
                { slot: "account", field: "username" },
                { slot: "password", field: "password" },
              ],
            },
          ],
        },
      },
    });
    expect(stored.status).toBe(200);

    context = await launch(profile, host.port);
    const submitted = await serveSite(context);
    // At once, so the page waits for the first settings and recipes.
    const page = await context.newPage();
    await page.goto(`${site}/login`);
    await expect(page.locator("#authenticated")).toBeVisible();
    expect(submitted).toEqual(["account=synthetic+user&password=synthetic+password"]);

    const [worker] = context.serviceWorkers();
    const id = new URL(worker!.url()).hostname;
    // What Lustret checks. No request names a credential.
    expect(host.seen.filter(({ origin }) => origin !== `chrome-extension://${id}`)).toEqual([]);
    expect(host.seen.filter(({ authorization }) => authorization !== undefined)).toEqual([]);
    expect(new Set(host.seen.map(({ path }) => path.split("?")[0]))).toContain("/v1/settings");
    // The login's result reaches the service as from any other device.
    await expect
      .poll(() => host.seen.map(({ path }) => path))
      .toContain(`/v1/recipes/${recipe.id}/logins`);

    // The login became the site's default. The synced copy of that change ends a passkey
    // request under way, so wait until it is back.
    await expect.poll(async () => (await logs(worker!, "settings.changed")).length).toBe(2);

    // Recludat's passkey answers the page's own request.
    await page.goto(`${site}/passkey`);
    await page.locator("#passkey").click();
    await expect(page.locator("#answer")).toContainText(credentialId);
    const { response } = JSON.parse((await page.locator("#answer").textContent()) ?? "");
    const bytes = (name: string) => Buffer.from(response[name], "base64url");
    expect(JSON.parse(bytes("clientDataJSON").toString())).toMatchObject({
      challenge: base64Url(Buffer.alloc(32, 7)),
      origin: site,
    });
    expect(response.userHandle).toBe(userHandle);
    const data = signedOver(bytes("authenticatorData"), bytes("clientDataJSON"));
    expect(verify("sha256", data, passkey.publicKey, bytes("signature"))).toBe(true);
    await context.close();

    // The saved profile still has the settings and the recipe. A new browser start uses no
    // vault item with them before the service has answered.
    host.state.down = true;
    host.seen.length = 0;
    context = await launch(profile, host.port);
    const again = await serveSite(context);
    const later = await context.newPage();
    const asked = () => host.seen.filter(({ path }) => path.startsWith("/v1/recipes?")).length;
    await later.goto(`${site}/login`);
    await expect.poll(asked).toBeGreaterThan(0);
    // A second page tries again, so the first one has been answered.
    const before = asked();
    await later.reload();
    await expect.poll(asked).toBeGreaterThan(before);
    await expect(later.locator("#account")).toHaveValue("");
    expect(again).toEqual([]);

    // Once the service is back, so is the login, without the five minutes of the ordinary
    // schedule. Chrome itself holds an extension's requests back for a moment after errors.
    host.state.down = false;
    await expect(async () => {
      await later.goto(`${site}/login`);
      await expect(later.locator("#authenticated")).toBeVisible({ timeout: 2_000 });
    }).toPass({ timeout: 20_000 });
    expect(again).toHaveLength(1);
    await context.close();

    // A passkey request waits for the first settings and is then answered.
    const settings = Promise.withResolvers<void>();
    host.state.settings = settings.promise;
    host.seen.length = 0;
    context = await launch(profile, host.port);
    await serveSite(context);
    const waiting = await context.newPage();
    await waiting.goto(`${site}/passkey`);
    await waiting.locator("#passkey").click();
    await expect.poll(() => host.seen.map(({ path }) => path)).toContain("/v1/settings");
    await expect(waiting.locator("#answer")).toHaveText("");
    settings.resolve();
    await expect(waiting.locator("#answer")).toContainText(credentialId);
  } finally {
    await context?.close();
    await host.close();
    await service.close();
    await rm(profile, { recursive: true, force: true });
  }
});

test("the managed build holds no page, key or local vault of the ordinary one", async () => {
  const manifest = JSON.parse(await readFile(join(directory, "manifest.json"), "utf8"));
  expect(manifest).not.toHaveProperty("key");
  expect(manifest).not.toHaveProperty("options_ui");
  expect(manifest.action).not.toHaveProperty("default_popup");
  expect(manifest.content_security_policy.extension_pages).toBe(
    "script-src 'self' 'wasm-unsafe-eval'; object-src 'self'; connect-src 'self' https: http://pateat.invalid",
  );
  await expect(readFile(join(directory, "crypto-offscreen.html"))).rejects.toThrow(/ENOENT/u);
});

test("the ordinary build cannot reach the managed browser's host", async () => {
  const ordinary = join(directory, "../chrome-mv3");
  expect(await readFile(join(ordinary, "manifest.json"), "utf8")).not.toContain("pateat.invalid");
  expect(await readFile(join(ordinary, "background.js"), "utf8")).not.toContain("pateat.invalid");
  await expect(readFile(join(ordinary, "regex-offscreen.html"))).rejects.toThrow(/ENOENT/u);
});
