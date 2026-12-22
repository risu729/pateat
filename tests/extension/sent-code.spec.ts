import { expect, test, type Page, type Worker } from "@playwright/test";
import type { SettingsResponse } from "../../packages/contracts/src/index";
import { sendToBackground as send } from "./background-message";
import { logs, withLoginExtension } from "./login-fixture";
import { startSyncService } from "./sync-service";

// The `sent-code` handler against a fake paired service (ADR 0092, delivery 6): the probe
// build's `demo-sent-code` recipe signs in with the password, the login registers its wait
// before Log in, and on the page that says a code was emailed it types the code the fake
// service seals to the wait's key. Synthetic pages, values and service only; nothing
// leaves the machine.
const site = "https://sent-code.example.test";
const code = "482913";

const page = (body: string, script = "") =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Synthetic sign-in</title></head><body>${body}<script>${script}</script></body></html>`;
const pages: Record<string, string> = {
  "/sent-code": page(
    '<h1>Synthetic sign-in</h1><main><label>Password<input id="password" type="password"></label><button id="login" type="button">Log in</button></main>',
    "document.getElementById('login').addEventListener('click', () => { location.href = '/sent-code-page'; });",
  ),
  // Records only whether the code was the one sent and how often Verify was clicked.
  "/sent-code-page": page(
    '<h1>Check your email</h1><form id="code-form"><p>We sent a code to your email address. Enter it below.</p><label>Code<input id="code" autocomplete="one-time-code" inputmode="numeric" maxlength="6"></label><button id="verify" type="button">Verify</button></form>',
    `document.getElementById('verify').addEventListener('click', () => {
      sessionStorage.setItem('verifyClicks', String(Number(sessionStorage.getItem('verifyClicks') || 0) + 1));
      const matched = document.getElementById('code').value === ${JSON.stringify(code)};
      sessionStorage.setItem('codeMatched', String(matched));
      location.href = matched ? '/authenticated' : '/sent-code-page';
    });`,
  ),
  "/authenticated": page('<h2 id="authenticated">Authenticated synthetic account</h2>'),
};

/**
 * Serves the site in `tab` alone. A route on the whole context turns on interception for
 * every request of the extension service worker, even those it does not match, and those
 * then go through Chrome's HTTP cache despite their `cache: "no-store"`. Since Chrome 161
 * an aborted service worker `fetch` keeps running, so the wait's held `GET`, stopped in the
 * popup, would hold back the wait's `DELETE` to the same URL.
 */
async function serveSite(tab: Page) {
  await tab.route(`${site}/**`, async (route) => {
    const body = pages[new URL(route.request().url()).pathname];
    await route.fulfill(
      body
        ? { status: 200, contentType: "text/html; charset=utf-8", body }
        : { status: 404, body: "" },
    );
  });
}

const base64url = (bytes: ArrayBuffer | Uint8Array) =>
  Buffer.from(new Uint8Array(bytes)).toString("base64url");
type PublicJwk = { kty: string; crv: string; x: string; y: string };
/** Seals `value` to the wait's public key as the service does (ADR 0092, `sealValue`). */
async function seal(publicKey: PublicJwk, waitId: string, value: unknown) {
  const ecdh = { name: "ECDH", namedCurve: "P-256" } as const;
  const { kty, crv, x, y } = publicKey;
  const recipient = await crypto.subtle.importKey("jwk", { kty, crv, x, y }, ecdh, true, []);
  const ephemeral = (await crypto.subtle.generateKey(ecdh, true, ["deriveBits"])) as CryptoKeyPair;
  const shared = await crypto.subtle.deriveBits(
    { name: "ECDH", public: recipient },
    ephemeral.privateKey,
    256,
  );
  const material = await crypto.subtle.importKey("raw", shared, "HKDF", false, ["deriveKey"]);
  const key = await crypto.subtle.deriveKey(
    {
      name: "HKDF",
      hash: "SHA-256",
      salt: new TextEncoder().encode(waitId),
      info: new TextEncoder().encode("pateat code-wait v1"),
    },
    material,
    { name: "AES-GCM", length: 256 },
    false,
    ["encrypt"],
  );
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = await crypto.subtle.encrypt(
    { name: "AES-GCM", iv },
    key,
    new TextEncoder().encode(JSON.stringify(value)),
  );
  const epk = (await crypto.subtle.exportKey("jwk", ephemeral.publicKey)) as JsonWebKey;
  return {
    epk: { kty: "EC", crv: "P-256", x: epk.x, y: epk.y },
    iv: base64url(iv),
    ciphertext: base64url(ciphertext),
  };
}

/**
 * A fake service's code waits: registers each wait and answers its held request with the
 * synthetic code, sealed to its key, as mail from the site's own domain would bring it.
 * With `hold`, no code comes: each held request is answered only once its wait is removed.
 */
function fakeCodeWaits({ hold = false } = {}) {
  const seen: { method: string; path: string; site?: string; channel?: string }[] = [];
  const keys = new Map<string, PublicJwk>();
  const held = new Map<string, PromiseWithResolvers<void>>();
  const handle = async ({
    method,
    path,
    body,
  }: {
    method: string;
    path: string;
    body: string | null;
  }) => {
    if (method === "POST" && path === "/v1/code-waits") {
      const request = JSON.parse(body ?? "{}") as {
        site: string;
        channel: string;
        publicKey: PublicJwk;
      };
      seen.push({ method, path, site: request.site, channel: request.channel });
      const id = crypto.randomUUID();
      keys.set(id, request.publicKey);
      return { status: 201, body: { id, expires: Date.now() + 10 * 60_000 } };
    }
    seen.push({ method, path });
    const [, id, action] = /^\/v1\/code-waits\/([^/]+)(?:\/(ack))?$/u.exec(path) ?? [];
    const key = id ? keys.get(id) : undefined;
    if (!id || !key) return { status: 404, body: { error: "not-found" } };
    if (method === "GET" && hold) {
      const removed = held.get(id) ?? Promise.withResolvers<void>();
      held.set(id, removed);
      await removed.promise;
      return { status: 404, body: { error: "not-found" } };
    }
    if (method === "GET")
      return {
        status: 200,
        body: {
          status: "ready",
          value: await seal(key, id, {
            kind: "code",
            value: code,
            recipient: "person@example.com",
            sender: "mail.example.test",
            channel: "email",
            via: "site",
          }),
        },
      };
    keys.delete(id);
    held.get(id)?.resolve();
    if (method === "DELETE") return { status: 200, body: { given: false } };
    return { status: action === "ack" ? 204 : 405 };
  };
  return { seen, handle };
}

/** Pairs the device with `service` and waits for its first settings sync (ADR 0023). */
async function pair(
  options: Page,
  worker: Worker,
  service: { origin: string; deviceId: string; credential: string },
) {
  await worker.evaluate(
    async (record) =>
      (
        globalThis as unknown as {
          chrome: { storage: { local: { set(value: unknown): Promise<void> } } };
        }
      ).chrome.storage.local.set({ "pateat.sync-service.v1": record }),
    {
      version: 1,
      kind: "connected",
      origin: service.origin,
      label: "Synthetic test device",
      deviceId: service.deviceId,
      credential: service.credential,
    },
  );
  const settings = async () =>
    (await send(options, { version: 1, type: "settings.get" })) as SettingsResponse;
  const pending = await settings();
  if (!pending.ok) throw new Error("Synthetic settings unavailable");
  await send(options, {
    version: 1,
    type: "settings.save",
    expectedRevision: pending.snapshot.revision,
    settings: pending.snapshot.settings,
  });
  await expect
    .poll(async () => {
      const response = await settings();
      return response.ok && response.catalog.settingsSyncPending;
    })
    .toBeUndefined();
}

/** The probe signs in to the site with the demo item, as other login tests configure it. */
async function configure(options: Page) {
  expect(
    await send(options, { version: 1, type: "login.probe.configure", origin: site }),
  ).toMatchObject({ ok: true });
  const response = (await send(options, { version: 1, type: "settings.get" })) as SettingsResponse;
  if (!response.ok) throw new Error("Synthetic settings unavailable");
  const settings = response.snapshot.settings;
  settings.siteDefaults = [
    {
      origin: site,
      provider: "dummy",
      server: "cloud-us",
      userId: "demo-personal-account",
      itemId: "primary",
    },
  ];
  const saved = (await send(options, {
    version: 1,
    type: "settings.save",
    expectedRevision: response.snapshot.revision,
    settings,
  })) as SettingsResponse;
  expect(saved.ok).toBe(true);
}

test("types the code a fake paired service brings on a page that says it was emailed (ADR 0092)", async () => {
  const waits = fakeCodeWaits();
  const service = await startSyncService({ codeWaits: waits.handle });
  try {
    await withLoginExtension(
      async (context, worker, id) => {
        const options = await context.newPage();
        await options.goto(`chrome-extension://${id}/options.html`);
        await expect(options.locator("#settings-status")).toContainText("Saved settings loaded");
        await pair(options, worker, service);
        await configure(options);
        const status = async () =>
          JSON.stringify(await send(options, { version: 1, type: "login.probe.status" }));
        const tab = await context.newPage();
        await serveSite(tab);
        await tab.goto(`${site}/sent-code`);
        await expect(tab.locator("#authenticated")).toBeVisible({ timeout: 15_000 });
        await expect.poll(status).toContain('"authenticated"');
        expect(
          await tab.evaluate(() => ({
            verifyClicks: sessionStorage.getItem("verifyClicks"),
            codeMatched: sessionStorage.getItem("codeMatched"),
          })),
        ).toEqual({ verifyClicks: "1", codeMatched: "true" });
        // One wait for the site's email, held once and acknowledged once the code was used.
        await expect
          .poll(() =>
            waits.seen.map(
              (request) => `${request.method} ${request.path.replace(/[0-9a-f-]{36}/u, ":id")}`,
            ),
          )
          .toEqual([
            "POST /v1/code-waits",
            "GET /v1/code-waits/:id",
            "POST /v1/code-waits/:id/ack",
          ]);
        expect(waits.seen[0]).toMatchObject({ site: "example.test", channel: "email" });
        // The log says what happened to the wait, never the code, its sender or recipient.
        const logged = JSON.stringify([
          ...(await logs(worker, "login.code-wait")),
          ...(await logs(worker, "login.handler")),
          await status(),
        ]);
        expect(await logs(worker, "login.code-wait")).toEqual([
          expect.objectContaining({ outcome: "registered", channel: "email" }),
          expect.objectContaining({ outcome: "arrived", via: "site" }),
        ]);
        for (const secret of [code, "person@example.com", "mail.example.test"])
          expect(logged).not.toContain(secret);
      },
      { args: ["--ignore-certificate-errors"] },
    );
  } finally {
    await service.close();
  }
});

type BadgeChrome = {
  tabs: {
    query: (query: { url: string }) => Promise<{ id?: number }[]>;
    create: (value: { url: string; active: boolean }) => Promise<unknown>;
  };
  action: {
    getBadgeText: (details: { tabId: number }) => Promise<string>;
    getTitle: (details: { tabId: number }) => Promise<string>;
  };
};

/** The toolbar badge of the tab showing the site's code page, as Chrome draws it. */
function badge(worker: Worker) {
  return worker.evaluate(async (pattern) => {
    const { chrome } = globalThis as unknown as { chrome: BadgeChrome };
    const [tab] = await chrome.tabs.query({ url: pattern });
    if (tab?.id === undefined) return undefined;
    const [text, title] = await Promise.all([
      chrome.action.getBadgeText({ tabId: tab.id }),
      chrome.action.getTitle({ tabId: tab.id }),
    ]);
    return { text, title };
  }, `${site}/*`);
}

test("shows the wait in the badge and popup while the service holds it, and the popup stops it (ADR 0092)", async () => {
  const waits = fakeCodeWaits({ hold: true });
  const service = await startSyncService({ codeWaits: waits.handle });
  try {
    await withLoginExtension(
      async (context, worker, id) => {
        const options = await context.newPage();
        await options.goto(`chrome-extension://${id}/options.html`);
        await expect(options.locator("#settings-status")).toContainText("Saved settings loaded");
        await pair(options, worker, service);
        await configure(options);
        const tab = await context.newPage();
        await serveSite(tab);
        await tab.goto(`${site}/sent-code`);
        await expect(tab).toHaveURL(`${site}/sent-code-page`, { timeout: 15_000 });
        // The login holds the wait's request, which the fake service never answers.
        await expect.poll(() => waits.seen.some((request) => request.method === "GET")).toBe(true);
        await expect.poll(async () => (await badge(worker))?.text).toBe("✉");
        expect((await badge(worker))?.title).toMatch(
          /^Pateat: waiting for the code sent by email, until \d\d:\d\d\. Click to stop waiting\.$/u,
        );
        // The popup, opened beside the site's tab, which stays the active one.
        const opened = context.waitForEvent("page", (entry) => entry.url().endsWith("/popup.html"));
        await options.evaluate(async (url) => {
          const { chrome } = globalThis as unknown as { chrome: BadgeChrome };
          await chrome.tabs.create({ url, active: false });
        }, `chrome-extension://${id}/popup.html`);
        const popup = await opened;
        await expect(popup.locator("#popup-page-code-wait")).toHaveText(
          /^Waiting for the code sent by email — (10|9) minutes left$/u,
        );
        await popup.getByRole("button", { name: "Stop waiting", exact: true }).click();
        // The wait is removed on the service, and the page is left to the person.
        await expect.poll(() => waits.seen.map((request) => request.method)).toContain("DELETE");
        await expect(popup.locator("#popup-page-login")).toHaveText(
          "Waiting for you to finish the site's other step, such as a code.",
        );
        await expect(popup.locator("#popup-page-code-wait")).toHaveCount(0);
        await expect.poll(async () => (await badge(worker))?.text).not.toBe("✉");
        await expect(tab.locator("#code")).toHaveValue("");
        expect(await tab.evaluate(() => sessionStorage.getItem("verifyClicks"))).toBeNull();
        expect(await logs(worker, "login.code-wait")).toEqual([
          expect.objectContaining({ outcome: "registered", channel: "email" }),
          expect.objectContaining({ outcome: "ended", reason: "stopped" }),
        ]);
      },
      { args: ["--ignore-certificate-errors"] },
    );
  } finally {
    await service.close();
  }
});
