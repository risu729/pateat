import { chromium, expect, type BrowserContext } from "@playwright/test";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";
import {
  newLayoutKey,
  toLoginLayout,
  type LoginRecipe,
  type LoginRecipeDocument,
} from "../../packages/contracts/src/index";
import type { SyncService } from "./sync-service";

// What the tests of the managed build (ADR 0093) in Chromium share: synthetic stand-ins for the
// browser's host and Recludat, in front of the built API Worker. Nothing leaves the machine.
export const directory = fileURLToPath(
  new URL("../../apps/extension/.output/chrome-mv3-managed/", import.meta.url),
);
export const site = "https://synthetic.example.test";
const userId = "11111111-1111-4111-8111-111111111111";
const itemId = "44444444-4444-4444-8444-444444444444";

/** An item as Recludat's metadata names it, with the values it gives by slot. */
export type HeldItem = { metadata: Record<string, unknown>; values: Record<string, string> };
/** What Recludat holds: the connection's key and data generations and the item's password. */
const firstVault = {
  keyGeneration: "33333333-3333-4333-8333-333333333333",
  snapshotId: "22222222-2222-4222-8222-222222222222",
  password: "synthetic password",
};
/** With `items`, it holds these instead of the one item. */
type Vault = typeof firstVault & { items?: HeldItem[] };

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
const documentOf = (layout: LoginRecipe): LoginRecipeDocument => ({
  version: 1,
  id: layout.id,
  revision: 1,
  origin: site,
  layouts: [toLoginLayout(layout, { key: newLayoutKey(createdAt, []), createdAt })],
});
export const recipe = documentOf(route);
/** The same recipe for a site whose page after the password asks for more. */
export const recipeWith = (
  handlers: NonNullable<LoginRecipe["handlers"]>,
  completion = route.completion,
) => documentOf({ ...route, handlers, completion });
export const account = { provider: "bitwarden", server: "cloud-us", userId };

export const base64Url = (value: string | Buffer) => Buffer.from(value).toString("base64url");
export const passkey = generateKeyPairSync("ec", { namedCurve: "P-256" });
const credential = "12345678-1234-4234-8234-123456789abc";
export const credentialId = base64Url(Buffer.from(credential.replaceAll("-", ""), "hex"));
export const userHandle = base64Url("synthetic-user");
export const signedOver = (authenticatorData: Buffer, clientData: string | Buffer) =>
  Buffer.concat([authenticatorData, createHash("sha256").update(clientData).digest()]);

/** Recludat builds the signed data itself, from the request of the page. */
function assertion(raw: string) {
  const { origin, request, relatedRpId } = JSON.parse(raw);
  // Recludat takes another site's RP ID only where the extension names it as related.
  if (!new URL(origin).hostname.endsWith(request.rpId) && relatedRpId !== request.rpId)
    return { kind: "unavailable" };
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
function vault(body: Record<string, any>, held: Vault, enrolled: string): unknown {
  const { keyGeneration, snapshotId } = held;
  const revision = { snapshotId, keyGeneration, content: "a".repeat(64) };
  const values = { "login.username": "synthetic user", "login.password": held.password };
  const answer = (raw: string) => {
    const { v, id, action } = JSON.parse(raw);
    const metadata = {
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
    const items: HeldItem[] = held.items ?? [{ metadata, values }];
    const result =
      action.op === "catalog"
        ? {
            kind: "page",
            total: items.length,
            offset: 0,
            items: items.map((item) => item.metadata),
            uriContext: { defaultMatch: 0, equivalentDomains: [] },
          }
        : action.op === "assertion"
          ? assertion(body["assertion"])
          : {
              ...(action.slot === "login.totp-code"
                ? {
                    kind: "otp",
                    period: 30,
                    validUntilMs: (Math.floor(Date.now() / 30_000) + 1) * 30_000,
                  }
                : { kind: "text" }),
              value: items.find((item) => item.metadata["id"] === action.item)?.values[action.slot],
            };
    const stamp = { snapshotId, keyGeneration };
    return JSON.stringify({ v, id, connectionId: "primary", userId, stamp, result });
  };
  switch (body["op"]) {
    case "session":
      return { connectionId: "primary", userId, keyGeneration: enrolled, region: "us" };
    case "scan":
      return body["previous"]?.snapshotId === snapshotId
        ? { kind: "unchanged", revision }
        : { kind: "scan", scan: "one" };
    case "page":
    case "exchange":
      return { reply: answer(body["raw"]) };
    case "usernames":
      return { replies: body["raws"].map(answer) };
    default:
      return { revision };
  }
}

/** What becomes of one request to the vault: an answer, a refusal or a lost connection. */
export type VaultFate = "answer" | "refuse" | "drop";

type Seen = { path: string; origin: string | undefined; authorization: string | undefined };

/** Stands for Lustret: it passes the extension's requests to the vault and the service. */
export async function startHost(service: SyncService) {
  const seen: Seen[] = [];
  const state: {
    down: boolean;
    /** The service no longer accepts the browser's host. */
    revoked?: boolean;
    settings?: Promise<void>;
    vault: Vault;
    /** The key generation the host recorded when it launched the browser. */
    enrolled: string;
    /** Decides each request to the vault by its body. Unset, every one is answered. */
    fate?: ((body: Record<string, any>) => VaultFate | Promise<VaultFate>) | undefined;
    /** The items an agent named, and why each tab waits, which Recludat never sees. */
    accounts: string[];
    notices: Map<number, unknown>;
  } = {
    down: false,
    vault: { ...firstVault },
    enrolled: firstVault.keyGeneration,
    accounts: [],
    notices: new Map(),
  };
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
      const asked = JSON.parse(body);
      // A held request keeps the vault it was sent to.
      const held = state.vault;
      const fate = (await state.fate?.(asked)) ?? "answer";
      if (fate === "drop") request.socket.destroy();
      else if (fate === "refuse") response.writeHead(403).end();
      else if (asked.op === "accounts") response.end(JSON.stringify({ accounts: state.accounts }));
      else if (asked.op === "notice") {
        if (asked.notice) state.notices.set(asked.tab, asked.notice);
        else state.notices.delete(asked.tab);
        response.end("{}");
      } else response.end(JSON.stringify(vault(asked, held, state.enrolled)));
      return;
    }
    if (state.down) {
      response.writeHead(503).end();
      return;
    }
    if (state.revoked) {
      response.writeHead(401).end(JSON.stringify({ error: "device_revoked" }));
      return;
    }
    if (url === "/v1/settings") await state.settings;
    const answer = await service.request(url, {
      method: String(headers["pateat-method"]),
      ...(body ? { body: JSON.parse(body) } : {}),
    });
    const text = await answer.text();
    response.writeHead(answer.status).end(text);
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

export async function serveSite(context: BrowserContext) {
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

export const launch = (profile: string, port: number) =>
  chromium.launchPersistentContext(profile, {
    channel: "chromium",
    headless: true,
    args: [
      `--disable-extensions-except=${directory}`,
      `--load-extension=${directory}`,
      `--host-resolver-rules=MAP pateat.invalid:80 127.0.0.1:${port}`,
    ],
  });

/** Stores the recipe and the settings that let the synthetic item log in. */
export async function publish(service: SyncService, chosen = recipe) {
  const published = await service.request(`/v1/recipes/${recipe.id}`, {
    method: "PUT",
    body: { version: 1, expectedRevision: 0, state: "active", recipe: chosen },
  });
  expect(published.status).toBe(200);
  await publishSettings(service, [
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
  ]);
}

/** Stores the settings that let Pateat use the synthetic account. */
export async function publishSettings(
  service: SyncService,
  bindings: unknown[] = [],
  sites: {
    excludedSites?: { hostname: string; includeSubdomains: boolean }[];
    passkeyBrowserSites?: { hostname: string }[];
  } = {},
) {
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
        bindings,
        ...sites,
      },
    },
  });
  expect(stored.status).toBe(200);
}
