import { expect, test, type BrowserContext, type Page, type Worker } from "@playwright/test";
import type { SettingsResponse } from "../../packages/contracts/src/index";
import { sendToBackground as send } from "./background-message";
import { logs, withLoginExtension } from "./login-fixture";
import { startSyncService } from "./sync-service";

// The `sent` route and the `link` page against a fake paired service (ADR 0092, delivery
// 8): the probe build's `demo-sent-link` recipe types the demo item's username on an
// email-only page and presses Continue, with its wait registered before; on the page that
// says a link was sent, the login opens the link the fake service seals to the wait's key
// in its own tab, and reads the page it opens as after any move. Synthetic pages, values
// and service only; nothing leaves the machine.
const site = "https://sent-link.example.test";
const token = "synthetic-link-token";
const link = `${site}/magic?token=${token}`;

const page = (body: string, script = "") =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>Synthetic sign-in</title></head><body>${body}<script>${script}</script></body></html>`;
const pages: Record<string, string> = {
  // Records how often Continue was pressed and what was typed.
  "/sent-link": page(
    '<h1>Synthetic sign-in</h1><main><label>Email or username<input id="email" autocomplete="username"></label><button id="continue" type="button">Continue with email</button></main>',
    `document.getElementById('continue').addEventListener('click', () => {
      sessionStorage.setItem('presses', String(Number(sessionStorage.getItem('presses') || 0) + 1));
      sessionStorage.setItem('typed', document.getElementById('email').value);
      location.href = '/sent-link-page';
    });`,
  ),
  "/sent-link-page": page(
    "<h1>Check your email</h1><p>We sent a sign-in link to your email address.</p>",
  ),
  // The link's page signs the session in, and counts its own opens.
  "/magic": page(
    '<h2 id="authenticated">Authenticated synthetic account</h2>',
    "sessionStorage.setItem('opens', String(Number(sessionStorage.getItem('opens') || 0) + 1));",
  ),
};

async function serveSite(context: BrowserContext) {
  await context.route(`${site}/**`, async (route) => {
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
 * link to the fixture's own host, sealed to its key, as mail from the site would bring it.
 */
function fakeLinkWaits() {
  const seen: { method: string; path: string; site?: string; channel?: string; kind?: string }[] =
    [];
  const keys = new Map<string, PublicJwk>();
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
        kind: string;
        publicKey: PublicJwk;
      };
      seen.push({ method, path, site: request.site, channel: request.channel, kind: request.kind });
      const id = crypto.randomUUID();
      keys.set(id, request.publicKey);
      return { status: 201, body: { id, expires: Date.now() + 10 * 60_000 } };
    }
    seen.push({ method, path });
    const [, id] = /^\/v1\/code-waits\/([^/]+)(?:\/ack)?$/u.exec(path) ?? [];
    const key = id ? keys.get(id) : undefined;
    if (!id || !key) return { status: 404, body: { error: "not-found" } };
    if (method === "GET")
      return {
        status: 200,
        body: {
          status: "ready",
          value: await seal(key, id, {
            kind: "link",
            url: link,
            recipient: null,
            sender: "mail.example.test",
            channel: "email",
            via: "site",
          }),
        },
      };
    keys.delete(id);
    if (method === "DELETE") return { status: 200, body: { given: false } };
    return { status: 204 };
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

test("types the username, presses Continue and opens the emailed sign-in link in the tab (ADR 0092)", async () => {
  const waits = fakeLinkWaits();
  const service = await startSyncService({ codeWaits: waits.handle });
  try {
    await withLoginExtension(
      async (context, worker, id) => {
        await serveSite(context);
        const options = await context.newPage();
        await options.goto(`chrome-extension://${id}/options.html`);
        await expect(options.locator("#settings-status")).toContainText("Saved settings loaded");
        await pair(options, worker, service);
        // The demo item's username alone, as an item that holds no password (ADR 0027).
        expect(
          await send(options, {
            version: 1,
            type: "login.probe.configure",
            origin: site,
            account: {
              connectionId: "demo-personal",
              itemId: "primary",
              slots: [{ slot: "username", fieldId: "username" }],
            },
            password: "empty",
          }),
        ).toMatchObject({ ok: true });
        const response = (await send(options, {
          version: 1,
          type: "settings.get",
        })) as SettingsResponse;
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
        expect(
          await send(options, {
            version: 1,
            type: "settings.save",
            expectedRevision: response.snapshot.revision,
            settings,
          }),
        ).toMatchObject({ ok: true });
        const status = async () =>
          JSON.stringify(await send(options, { version: 1, type: "login.probe.status" }));
        const tab = await context.newPage();
        await tab.goto(`${site}/sent-link`);
        // The tab moves to the link's page, which the watched login reads as signed in.
        await expect(tab).toHaveURL(link, { timeout: 15_000 });
        await expect(tab.locator("#authenticated")).toBeVisible();
        await expect.poll(status).toContain('"authenticated"');
        expect(await status()).toContain('"route":"sent"');
        expect(
          await tab.evaluate(() => ({
            presses: sessionStorage.getItem("presses"),
            typed: sessionStorage.getItem("typed"),
            opens: sessionStorage.getItem("opens"),
          })),
        ).toEqual({ presses: "1", typed: "00001234", opens: "1" });
        // One wait for a link by email, registered before the press, held once and
        // acknowledged once the link signed in.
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
        expect(waits.seen[0]).toMatchObject({
          site: "example.test",
          channel: "email",
          kind: "link",
        });
        expect(await logs(worker, "login.code-wait")).toEqual([
          expect.objectContaining({ outcome: "registered", channel: "email" }),
          expect.objectContaining({ outcome: "link" }),
          expect.objectContaining({ outcome: "opened", reason: "via-site" }),
        ]);
        // The log never holds the link's token, its sender or the username.
        const logged = JSON.stringify([
          ...(await logs(worker, "login.code-wait")),
          ...(await logs(worker, "login.handler")),
          await status(),
        ]);
        for (const secret of [token, "mail.example.test", "00001234"])
          expect(logged).not.toContain(secret);
      },
      { args: ["--ignore-certificate-errors"] },
    );
  } finally {
    await service.close();
  }
});
