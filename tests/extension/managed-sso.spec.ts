import { expect, test, type BrowserContext } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  newLayoutKey,
  toLoginLayout,
  type LoginRecipe,
  type RecipeDocument,
} from "../../packages/contracts/src/index";
import { account, launch, startHost, type HeldItem } from "./managed-fixture";
import { startSyncService, type SyncService } from "./sync-service";

// A sign-in with an identity provider in the managed build (ADR 0093), on synthetic pages.
const rp = "https://rp.synthetic.example.test";
const idp = "https://idp.synthetic.example.test";
const rpItem = "a0000000-0000-4000-8000-000000000001";
const idpItem = "a0000000-0000-4000-8000-000000000002";
const otherItem = "a0000000-0000-4000-8000-000000000003";

const held = (
  id: string,
  uri: string,
  values: Record<string, string>,
  fields: string[] = [],
  match: 0 | 1 = 1,
): HeldItem => ({
  metadata: {
    id,
    name: `Synthetic ${id.at(-1)}`,
    type: 1,
    folder: null,
    collections: [],
    inactive: false,
    reprompt: false,
    username: "login.username" in values,
    password: "login.password" in values,
    totp: false,
    uris: [{ uri, match }],
    fields: fields.map((name) => ({ name, type: 0, linkedId: null, code: false })),
    credentials: [],
  },
  values,
});
/**
 * Two accounts on the IdP's site; the site's item names the first one's username. By host each
 * matches its own site only, by domain (`0`) all three match both.
 */
const items = (sso: string, own: Record<string, string> = {}, match: 0 | 1 = 1) => [
  held(
    rpItem,
    `${rp}/`,
    { "login.username": "test_username", "custom.0": sso, ...own },
    ["SSO"],
    match,
  ),
  held(
    idpItem,
    `${idp}/`,
    { "login.username": "test_username", "login.password": "test_password" },
    [],
    match,
  ),
  held(
    otherItem,
    `${idp}/`,
    { "login.username": "other_username", "login.password": "other_password" },
    [],
    match,
  ),
];

const byId = (value: string) => ({ by: "id" as const, value });
const createdAt = Date.now();
const native: LoginRecipe = {
  version: 1,
  id: "synthetic-idp-native",
  revision: 1,
  origin: idp,
  pageKind: "sign-in",
  slots: ["username", "password"],
  steps: [
    {
      kind: "fill",
      path: "/login",
      fields: [
        { slot: "username", target: byId("username") },
        { slot: "password", target: byId("password") },
      ],
      effect: "prepare",
    },
    { kind: "click", path: "/login", target: byId("login"), purpose: "submit" },
  ],
  completion: [{ target: byId("idp-authenticated") }],
  maxSubmissions: 1,
};
const recipes: RecipeDocument[] = [
  {
    version: 1,
    id: "synthetic-rp-sso",
    revision: 1,
    origin: rp,
    sso: {
      path: "/login",
      layouts: [
        {
          key: newLayoutKey(createdAt, []),
          createdAt,
          // The label form names it by the vault's label, the URL form by the page's own text.
          entries: [
            { label: "Example", target: byId("sso") },
            { label: "Continue with Example", target: byId("sso") },
          ],
        },
      ],
    },
  },
  {
    version: 1,
    id: native.id,
    revision: 1,
    origin: idp,
    layouts: [toLoginLayout(native, { key: newLayoutKey(createdAt + 1, []), createdAt })],
  },
];

async function publish(service: SyncService, ssoMappings: unknown[]) {
  for (const recipe of recipes) {
    // oxlint-disable-next-line no-await-in-loop -- two synthetic recipes
    const published = await service.request(`/v1/recipes/${recipe.id}`, {
      method: "PUT",
      body: { version: 1, expectedRevision: 0, state: "active", recipe },
    });
    expect(published.status).toBe(200);
  }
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
        siteDefaults: [
          { ...account, origin: rp, itemId: rpItem },
          { ...account, origin: idp, itemId: otherItem },
        ],
        bindings: [
          {
            recipeId: native.id,
            origin: idp,
            ...account,
            itemId: idpItem,
            itemName: "Synthetic 2",
            slots: [
              { slot: "username", field: "username" },
              { slot: "password", field: "password" },
            ],
          },
        ],
        ssoMappings,
      },
    },
  });
  expect(stored.status).toBe(200);
}

async function serve(context: BrowserContext) {
  const submitted: string[] = [];
  await context.route("https://*.synthetic.example.test/**", (route) => {
    const request = route.request();
    const { origin, pathname } = new URL(request.url());
    const respond = (body: string) =>
      route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html lang=en><title>Synthetic sign in</title>${body}</html>`,
      });
    if (origin === rp && pathname === "/login")
      return respond(`<h1>Sign in</h1><a id="sso" href="${idp}/login">Continue with Example</a>`);
    if (origin === rp && pathname === "/complete")
      return respond(
        '<header><span>test_username</span><a href="/logout">Sign out</a></header><h1 id="authenticated">Welcome</h1>',
      );
    if (origin === idp && pathname === "/session") {
      submitted.push(request.postData() ?? "");
      return respond(`<script>location.replace("${rp}/complete")</script>`);
    }
    return respond(`<h1>Sign in to Example</h1><form method="post" action="/session">
      <label>Username<input id="username" name="username" autocomplete="username"></label>
      <label>Password<input id="password" name="password" type="password"></label>
      <button id="login">Log in</button></form>`);
  });
  return submitted;
}

const mapping = {
  ...account,
  itemId: rpItem,
  method: 1,
  idp: { ...account, itemId: idpItem, origin: idp },
};
for (const [form, vaultItems, mappings] of [
  ["the URL form", items(`${idp}/`), []],
  [
    "a label and a saved IdP account",
    items("[Example] test_username", { "login.password": "own_password" }),
    [mapping],
  ],
] as const)
  test(`the managed build signs in with an identity provider from ${form}`, async () => {
    const service = await startSyncService();
    const host = await startHost(service);
    host.state.vault.items = vaultItems;
    const read: string[] = [];
    host.state.fate = (body) => {
      for (const raw of body["raws"] ?? (body["raw"] ? [body["raw"]] : [])) {
        const { action } = JSON.parse(raw);
        if (action.op === "field") read.push(`${action.item} ${action.slot}`);
      }
      return "answer";
    };
    const profile = await mkdtemp(join(tmpdir(), "pateat-managed-sso-"));
    let context: BrowserContext | undefined;
    try {
      await publish(service, [...mappings]);
      context = await launch(profile, host.port);
      const submitted = await serve(context);
      const page = await context.newPage();
      await page.goto(`${rp}/login`);
      await expect(page.locator("#authenticated")).toBeVisible();
      expect(submitted).toEqual(["username=test_username&password=test_password"]);
      expect(read).not.toContain(`${rpItem} login.password`);
      expect(read).not.toContain(`${otherItem} login.password`);
    } finally {
      await context?.close();
      await host.close();
      await service.close();
      await rm(profile, { recursive: true, force: true });
    }
  });

test("the managed build asks for the account before it presses an identity provider's button", async () => {
  const service = await startSyncService();
  const host = await startHost(service);
  const own = { "login.password": "own_password" };
  host.state.vault.items = items("[Example] test_username", own, 0);
  const profile = await mkdtemp(join(tmpdir(), "pateat-managed-sso-"));
  let context: BrowserContext | undefined;
  try {
    await publish(service, [mapping]);
    context = await launch(profile, host.port);
    const submitted = await serve(context);
    const page = await context.newPage();
    await page.goto(`${rp}/login`);
    const notices = () => [...host.state.notices.values()];
    await expect.poll(notices).toMatchObject([
      {
        state: "choose_account",
        accounts: [{ id: rpItem, default: true }, { id: idpItem }, { id: otherItem }],
      },
    ]);
    expect(page.url()).toBe(`${rp}/login`);
    expect(submitted).toEqual([]);

    host.state.accounts = [rpItem];
    await page.reload();
    await expect(page.locator("#authenticated")).toBeVisible();
    expect(submitted).toEqual(["username=test_username&password=test_password"]);
    await expect.poll(notices).toEqual([]);
  } finally {
    await context?.close();
    await host.close();
    await service.close();
    await rm(profile, { recursive: true, force: true });
  }
});
