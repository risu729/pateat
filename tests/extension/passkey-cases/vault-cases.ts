import { chromium, type BrowserContext } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash, createPrivateKey, createPublicKey, verify } from "node:crypto";
import { fidoPrivateKey } from "../../../apps/extension/test/bitwarden/crypto";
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
import { withVaultProfile } from "../vault-fixture";
import type { PasskeyCaseContext } from "./context";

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
   * holds a password and a discoverable passkey, and a recipe with the page's passkey button.
   */
  const openIdentifierPage = async (
    open: Parameters<Parameters<typeof withVaultProfile>[0]>[0],
    query = "",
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
      slots: ["username"],
      steps: [
        {
          kind: "fill",
          effect: "prepare",
          path: "/login",
          fields: [{ slot: "username", target: { by: "name", value: "id" } }],
        },
        {
          kind: "click",
          path: "/login",
          target: { by: "text", value: "Sign in with a password" },
          purpose: "advance",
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
        slots: [{ slot: "username", field: "username" }],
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

  test("the production build installs the bridge on HTTPS pages and leaves unclaimed requests to the browser", async () => {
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
    } finally {
      await context?.close();
      await rm(profile, { recursive: true, force: true });
    }
  });
}
