import { chromium, type BrowserContext, type Page } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, createPrivateKey, createPublicKey, verify } from "node:crypto";
import { lockedEntry } from "../../../apps/extension/src/vault/__fixtures__/vault";
import { fidoPrivateKey, v1Email } from "../../../apps/extension/test/bitwarden/crypto";
import { parseLoginRecipe, toLoginLayout } from "../../../packages/contracts/src/index";
import { sendToBackground as send } from "../background-message";
import { logs } from "../login-fixture";
import {
  beginInput,
  catalogAccount,
  settingsRequest,
  setupProbe,
  setupRequest,
  useOnly,
} from "../connection-fixture";
import { identifierPasskeyPageHtml, passkeyPageHtml } from "../passkey-server";
import { answered, native, readPlatform } from "../platform-authenticator";
import { withVaultProfile } from "../vault-fixture";
import type { PasskeyCaseContext } from "./context";

/** Stores a connection whose vault is locked, as its setup and a browser restart leave it. */
async function connectLocked(options: Page) {
  const entry = lockedEntry();
  await options.evaluate(
    async ({ record, email }) => {
      const { chrome } = globalThis as unknown as {
        chrome: { storage: { local: { set(value: unknown): Promise<void> } } };
      };
      const db = await new Promise<IDBDatabase>((done, failed) => {
        const opening = indexedDB.open("pateat.local-vault.v1", 2);
        opening.onupgradeneeded = () => {
          opening.result.createObjectStore("records");
          opening.result.createObjectStore("providerSessions");
        };
        opening.onsuccess = () => done(opening.result);
        opening.onerror = () => failed(opening.error);
      });
      await new Promise<void>((done, failed) => {
        const writing = db.transaction("records", "readwrite");
        writing.objectStore("records").put(record, record.profile.connectionId);
        writing.oncomplete = () => done();
        writing.onabort = () => failed(writing.error);
      });
      db.close();
      await chrome.storage.local.set({
        "pateat.bitwarden-connections.v1": [
          {
            profile: record.profile,
            label: "Synthetic",
            email,
            deviceIdentifier: crypto.randomUUID(),
          },
        ],
      });
    },
    { record: entry, email: v1Email },
  );
  return {
    provider: "bitwarden" as const,
    server: "cloud-us",
    userId: entry.accepted.userId,
  };
}

export function registerPasskeyVaultCases({
  test,
  expect,
  vaultOrigin,
  openRelyingParty,
  challengeHex,
  clickRequest,
  vaultCredentialId,
  expectNativeAssertion,
}: Pick<
  PasskeyCaseContext,
  | "test"
  | "expect"
  | "vaultOrigin"
  | "openRelyingParty"
  | "challengeHex"
  | "clickRequest"
  | "vaultCredentialId"
  | "expectNativeAssertion"
>) {
  test("a passkey stored in the synthetic Bitwarden vault signs inside the crypto Worker", async () => {
    await withVaultProfile(async (open) => {
      const browser = await open();
      await setupProbe(browser.page, { action: "configure", variant: "passkey" });
      const options = await browser.context.newPage();
      await options.goto(`chrome-extension://${browser.extensionId}/options.html`);
      const accepted = await setupRequest(options, {
        type: "connection.begin",
        input: beginInput(),
      });
      if (!accepted.ok || accepted.kind !== "ready") throw new Error("Synthetic setup failed");
      await browser.context.route(`${vaultOrigin}/**`, (route) =>
        route.fulfill({ contentType: "text/html; charset=utf-8", body: passkeyPageHtml }),
      );
      // The probe build's demo connections hold no snapshot, so they would count as unsearched
      // and block a single match. The owner turning them off leaves only the synthetic account.
      const initial = await settingsRequest(options);
      const enabled = useOnly(initial.snapshot.settings, initial.catalog, accepted.connectionId);
      await settingsRequest(options, {
        version: 1,
        type: "settings.save",
        expectedRevision: initial.snapshot.revision,
        settings: enabled,
      });
      const page = await openRelyingParty(browser.context, vaultOrigin);
      const challenge = challengeHex();
      const result = await clickRequest(page, { challenge });
      if ("error" in result) throw new Error(`Expected an assertion, got ${result.error}`);
      expect(result).toMatchObject({
        instance: true,
        id: vaultCredentialId,
        rawId: vaultCredentialId,
        userHandle: Buffer.from("synthetic-user-id").toString("base64url"),
      });
      const clientData = Buffer.from(result.clientDataJSON, "base64url");
      expect(JSON.parse(clientData.toString("utf8"))).toEqual({
        type: "webauthn.get",
        challenge: Buffer.from(challenge, "hex").toString("base64url"),
        origin: vaultOrigin,
        crossOrigin: false,
      });
      const authenticatorData = Buffer.from(result.authenticatorData, "base64url");
      expect(authenticatorData.subarray(0, 32)).toEqual(
        createHash("sha256").update("synthetic.example.test").digest(),
      );
      expect(authenticatorData[32]).toBe(0x1d);
      expect(authenticatorData.readUInt32BE(33)).toBe(0);
      const key = createPublicKey(
        createPrivateKey({
          key: Buffer.from(fidoPrivateKey, "base64"),
          format: "der",
          type: "pkcs8",
        }),
      );
      expect(
        verify(
          "sha256",
          Buffer.concat([authenticatorData, createHash("sha256").update(clientData).digest()]),
          { key, dsaEncoding: "der" },
          Buffer.from(result.signature, "base64url"),
        ),
      ).toBe(true);

      // Excluding the item in Pateat's settings leaves the request to the browser.
      const saved = await settingsRequest(options);
      const settings = saved.snapshot.settings;
      const item = saved.catalog.connections.find((entry) => entry.id === accepted.connectionId)!
        .items[0]!;
      settings.itemPolicies.push({
        ...catalogAccount(saved.catalog, accepted.connectionId),
        itemId: item.id,
        itemName: item.label,
        selected: false,
        excluded: true,
        excludedFields: [],
      });
      await settingsRequest(options, {
        version: 1,
        type: "settings.save",
        expectedRevision: saved.snapshot.revision,
        settings,
      });
      // The browser's virtual authenticator then answers with its own credential.
      const nativeChallenge = challengeHex();
      expectNativeAssertion(
        await clickRequest(page, { challenge: nativeChallenge }),
        vaultOrigin,
        nativeChallenge,
      );
    });
  });

  /**
   * Opens the sign-in page of `identifierPasskeyPageHtml` with `query`, for a vault whose item
   * holds a password and a discoverable passkey, and a recipe with the page's passkey button;
   * with `whole`, one learned from the view that asks for the password beside the identifier.
   */
  const openIdentifierPage = async (
    open: Parameters<Parameters<typeof withVaultProfile>[0]>[0],
    query = "",
    whole = false,
  ) => {
    const browser = await open();
    await browser.context.route(`${vaultOrigin}/**`, (route) =>
      route.fulfill(
        route.request().url().endsWith("/passkey-options")
          ? { status: 400, contentType: "application/json", body: "{}" }
          : {
              contentType: "text/html; charset=utf-8",
              body: identifierPasskeyPageHtml(vaultCredentialId),
            },
      ),
    );
    await setupProbe(browser.page, { action: "configure", variant: "uri-passkey" });
    const options = await browser.context.newPage();
    await options.goto(`chrome-extension://${browser.extensionId}/options.html`);
    const accepted = await setupRequest(options, {
      type: "connection.begin",
      input: beginInput(),
    });
    if (!accepted.ok || accepted.kind !== "ready") throw new Error("Synthetic setup failed");
    const current = await settingsRequest(options);
    const item = current.catalog.connections.find((entry) => entry.id === accepted.connectionId)!
      .items[0]!;
    const account = catalogAccount(current.catalog, accepted.connectionId);
    const settings = useOnly(current.snapshot.settings, current.catalog, accepted.connectionId);
    settings.siteDefaults = [{ origin: vaultOrigin, ...account, itemId: item.id }];
    // The item holds a URI of this origin, a password and a discoverable passkey, so the login
    // takes the `passkey` route; the identifier comes from the `password` route's first fill.
    const recipe = parseLoginRecipe({
      version: 1,
      id: "synthetic-identifier-passkey",
      revision: 1,
      origin: vaultOrigin,
      pageKind: "sign-in",
      slots: whole ? ["username", "password"] : ["username"],
      steps: [
        {
          kind: "fill",
          effect: "prepare",
          path: "/login",
          fields: [
            { slot: "username", target: { by: "name", value: "id" } },
            ...(whole ? [{ slot: "password", target: { by: "name", value: "password" } }] : []),
          ],
        },
        {
          kind: "click",
          path: "/login",
          target: { by: "text", value: whole ? "Sign in" : "Sign in with a password" },
          purpose: whole ? "submit" : "advance",
        },
      ],
      passkey: { path: "/login", target: { by: "text", value: "Sign in with a passkey" } },
      completion: [{ target: { by: "id", value: "authenticated" } }],
      maxSubmissions: 1,
    });
    settings.bindings = [
      {
        recipeId: recipe.id,
        origin: vaultOrigin,
        ...account,
        itemId: item.id,
        itemName: item.label,
        slots: [
          { slot: "username", field: "username" },
          ...(whole ? [{ slot: "password", field: "password" } as const] : []),
        ],
      },
    ];
    await settingsRequest(options, {
      version: 1,
      type: "settings.save",
      expectedRevision: current.snapshot.revision,
      settings,
    });
    await options.evaluate(
      async (document) => {
        const { chrome } = globalThis as unknown as {
          chrome: { storage: { local: { set(value: unknown): Promise<void> } } };
        };
        await chrome.storage.local.set({
          "pateat.device-recipes.v1": { version: 1, recipes: [document] },
        });
      },
      {
        version: 1,
        id: recipe.id,
        revision: 1,
        origin: vaultOrigin,
        layouts: [toLoginLayout(recipe, { key: "1000", createdAt: 1000 })],
      },
    );
    const page = await browser.context.newPage();
    await page.goto(`${vaultOrigin}/login${query}`);
    return { browser, options, page };
  };

  test("a passkey login types the identifier its disabled button waits for, presses it once and answers with the item (ADR 0027 amendment of 2026-12-11)", async () => {
    await withVaultProfile(async (open) => {
      const { browser, options, page } = await openIdentifierPage(open);
      await expect(page.locator("#authenticated")).toBeVisible({ timeout: 15_000 });
      // The page asked for the item's passkey for its own origin and got it.
      const result = await page.evaluate(
        () => (window as unknown as { pending: Promise<Record<string, unknown>> }).pending,
      );
      expect(result).toEqual({
        id: vaultCredentialId,
        userHandle: Buffer.from("synthetic-user-id").toString("base64url"),
        clientData: expect.objectContaining({ type: "webauthn.get", origin: vaultOrigin }),
      });
      // The identifier was in before the one press; the password's button never was pressed.
      expect(
        await page.evaluate(() => (window as unknown as { evidence: unknown }).evidence),
      ).toEqual({ passkeyClicks: 1, passwordClicks: 0, account: "test_username" });
      await expect
        .poll(() => send(options, { version: 1, type: "login.probe.status" }))
        .toMatchObject({
          attempts: [{ route: "passkey", state: "authenticated", submissions: 1 }],
        });
      expect(await logs(browser.background, "login.attempt")).toContainEqual(
        expect.objectContaining({ route: "passkey", routeChange: "identifier-first" }),
      );
      expect(
        JSON.stringify(await send(options, { version: 1, type: "login.probe.status" })),
      ).not.toContain("test_password");
    });
  });

  for (const [view, query, whole] of [
    ["", "?opens", false],
    [", with a recipe that fills it beside the password (of 2027-01-01)", "?opens", true],
    [", when that is the button it pressed (of 2027-01-01)", "?opens&reuses", true],
  ] as const)
    test(`a passkey login whose first press only opens the view asking for the identifier types it there and presses that view's button (ADR 0027 amendment of 2026-12-30)${view}`, async () => {
      await withVaultProfile(async (open) => {
        const { options, page } = await openIdentifierPage(open, query, whole);
        await expect(page.locator("#authenticated")).toBeVisible({ timeout: 15_000 });
        expect(
          await page.evaluate(() => (window as unknown as { evidence: unknown }).evidence),
        ).toEqual({ opened: 1, passkeyClicks: 1, passwordClicks: 0, account: "test_username" });
        await expect
          .poll(() => send(options, { version: 1, type: "login.probe.status" }))
          .toMatchObject({
            attempts: [{ route: "passkey", state: "authenticated", submissions: 2 }],
          });
      });
    });

  for (const [name, query, passwordClicks] of [
    ["goes on to the password when the site never asks", "?refused", 1],
    ["never does once the site asked, even with options the browser refuses", "?refused&asks", 0],
  ] as const)
    test(`a passkey login whose button leads to a refused request ${name} (ADR 0034 amendment of 2026-12-25)`, async () => {
      await withVaultProfile(async (open) => {
        const { options, page } = await openIdentifierPage(open, query);
        const evidence = () =>
          page.evaluate(() => (window as unknown as { evidence: unknown }).evidence);
        await expect.poll(evidence).toMatchObject({ passkeyClicks: 1, optionsStatus: 400 });
        // Without the page's request the password's button is pressed within this time.
        if (!passwordClicks) await page.waitForTimeout(6_000);
        await expect.poll(evidence).toEqual({
          passkeyClicks: 1,
          passwordClicks,
          account: "test_username",
          optionsStatus: 400,
        });
        await expect
          .poll(() => send(options, { version: 1, type: "login.probe.status" }))
          .toMatchObject({ attempts: [{ route: passwordClicks ? "password" : "passkey" }] });
      });
    });

  /** Runs the production build in a new profile. */
  const withProduction = async (run: (context: BrowserContext) => Promise<void>) => {
    const directory = fileURLToPath(
      new URL("../../../apps/extension/.output/chrome-mv3", import.meta.url),
    );
    const profile = await mkdtemp(resolve(tmpdir(), "pateat-passkey-production-"));
    let context: BrowserContext | undefined;
    try {
      context = await chromium.launchPersistentContext(profile, {
        channel: "chromium",
        headless: true,
        args: [`--disable-extensions-except=${directory}`, `--load-extension=${directory}`],
      });
      if (context.serviceWorkers().length === 0) await context.waitForEvent("serviceworker");
      await run(context);
    } finally {
      await context?.close();
      await rm(profile, { recursive: true, force: true });
    }
  };

  test("the production build installs the bridge on HTTPS pages and leaves unclaimed requests to the browser", async () => {
    await withProduction(async (context) => {
      await context.route(`${vaultOrigin}/**`, (route) =>
        route.fulfill({ contentType: "text/html; charset=utf-8", body: passkeyPageHtml }),
      );
      await context.addInitScript(() => {
        const scope = window as unknown as { pageMessages: unknown[] };
        scope.pageMessages = [];
        // Content-script posts to the page carry the page's own origin.
        window.addEventListener("message", (event) => {
          if (event.origin === location.origin) scope.pageMessages.push(event.data);
        });
      });
      // No vault is connected, so the background claims nothing and the browser answers.
      const page = await openRelyingParty(context, vaultOrigin);
      const challenge = challengeHex();
      expectNativeAssertion(await clickRequest(page, { challenge }), vaultOrigin, challenge);
      // No content script announces itself, or the extension ID, to the page.
      const messages = await page.evaluate(
        () => (window as unknown as { pageMessages: unknown[] }).pageMessages,
      );
      expect(JSON.stringify(messages)).not.toMatch(/content-script-started|contentScriptName/u);
      // The page sees that Pateat delegated, never why.
      expect(messages).toContainEqual(
        expect.objectContaining({ type: "result", result: { kind: "delegate" } }),
      );
    });
  });

  test("the production build has a platform authenticator once a vault is connected, also locked, except on a site left to the browser (ADR 0007 amendment of 2026-12-30)", async () => {
    await withProduction(async (context) => {
      await context.route(
        /^https:\/\/(synthetic\.example\.test|(left|paused)\.example\.org)\//,
        (route) => route.fulfill({ contentType: "text/html", body: "<!doctype html>" }),
      );
      expect(await readPlatform(context, vaultOrigin)).toEqual(native);

      const options = await context.newPage();
      const { hostname } = new URL(context.serviceWorkers()[0]!.url());
      await options.goto(`chrome-extension://${hostname}/options.html`);
      const account = await connectLocked(options);
      // Connected, but nothing says that this device uses the account.
      expect(await readPlatform(context, vaultOrigin)).toEqual(native);

      const { snapshot } = await settingsRequest(options);
      await settingsRequest(options, {
        version: 1,
        type: "settings.save",
        expectedRevision: snapshot.revision,
        settings: {
          ...snapshot.settings,
          accountPolicies: [
            { ...account, accountName: "Synthetic", enabled: true, selection: { mode: "all" } },
          ],
          passkeyBrowserSites: [{ hostname: "left.example.org" }],
          excludedSites: [{ hostname: "paused.example.org", includeSubdomains: false }],
        },
      });
      const pages = context.pages().length;
      expect(await readPlatform(context, vaultOrigin)).toEqual(answered);
      expect(await readPlatform(context, "https://left.example.org")).toEqual(native);
      // The person's own request there opens the chooser.
      expect(await readPlatform(context, "https://paused.example.org")).toEqual(answered);
      // Neither a chooser nor an unlock window opened for it.
      expect(context.pages()).toHaveLength(pages);

      // A page that writes itself anew removes the relay's listener, and nothing answers.
      const tab = await context.newPage();
      await tab.goto(vaultOrigin);
      const rewritten = await tab.evaluate(async () => {
        document.open();
        document.write("<!doctype html>");
        document.close();
        const types: unknown[] = [];
        addEventListener("message", ({ data, origin }) => {
          if (origin === location.origin) types.push(data.type);
        });
        return [
          await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable(),
          ...types,
        ];
      });
      expect(rewritten).toEqual([false, "platform"]);
    });
  });
}
