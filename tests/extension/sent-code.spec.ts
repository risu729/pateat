import { expect, test, type Page, type Worker } from "@playwright/test";
import {
  newLayoutKey,
  toLoginLayout,
  type LoginRecipe,
  type LoginRecipeDocument,
  type SettingsResponse,
} from "../../packages/contracts/src/index";
import { sendToBackground as send } from "./background-message";
import { fakeCodeWaits } from "./code-waits-fixture";
import {
  beginInput,
  settingsRequest,
  setupProbe,
  setupRequest,
  useOnly,
} from "./connection-fixture";
import { logs, withLoginExtension } from "./login-fixture";
import { startSyncService } from "./sync-service";
import { withVaultProfile } from "./vault-fixture";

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
async function serveSite(tab: Page, served = pages, at = site) {
  await tab.route(`${at}/**`, async (route) => {
    const body = served[new URL(route.request().url()).pathname];
    await route.fulfill(
      body
        ? { status: 200, contentType: "text/html; charset=utf-8", body }
        : { status: 404, body: "" },
    );
  });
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
async function configure(options: Page, { totp = false } = {}) {
  expect(
    await send(options, {
      version: 1,
      type: "login.probe.configure",
      origin: site,
      ...(totp ? { totp } : {}),
    }),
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
  const waits = fakeCodeWaits({ code });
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
        // One wait for the site's code, held once and acknowledged once the code was used.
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
        expect(waits.seen[0]).toMatchObject({ site: "example.test", channel: "any" });
        // The log says what happened to the wait, never the code, its sender or recipient.
        const logged = JSON.stringify([
          ...(await logs(worker, "login.code-wait")),
          ...(await logs(worker, "login.handler")),
          await status(),
        ]);
        expect(await logs(worker, "login.code-wait")).toEqual([
          expect.objectContaining({ outcome: "registered", channel: "any" }),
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

/** The mailed code's page, which shows the authenticator app's in place once it took the code. */
const appCodePages: Record<string, string> = {
  ...pages,
  "/sent-code-page": page(
    "<main></main>",
    `const main = document.querySelector('main');
    const show = (heading, text, next) => {
      main.innerHTML = '<h1>' + heading + '</h1><form><p>' + text + '</p><label>Code<input id="code" name="code" autocomplete="one-time-code" inputmode="numeric" maxlength="6"></label><button id="verify" type="button">Continue</button></form>';
      const typed = document.getElementById('code');
      document.getElementById('verify').addEventListener('click', () => {
        sessionStorage.setItem('typed', JSON.stringify([...JSON.parse(sessionStorage.getItem('typed') || '[]'), typed.value]));
        next();
      });
    };
    show('Check your inbox', 'We sent a code to your email address. Enter it below.', () => {
      history.pushState(null, '', '/sent-code-app');
      show('Check your authenticator app', 'Enter the current code from your authenticator app', () => {
        location.href = '/authenticated';
      });
    });`,
  ),
};

test("types an app's code on the next page a site shows in place with the same button (ADR 0027)", async () => {
  const waits = fakeCodeWaits({ code });
  const service = await startSyncService({ codeWaits: waits.handle });
  try {
    await withLoginExtension(
      async (context, worker, id) => {
        const options = await context.newPage();
        await options.goto(`chrome-extension://${id}/options.html`);
        await expect(options.locator("#settings-status")).toContainText("Saved settings loaded");
        await pair(options, worker, service);
        await configure(options, { totp: true });
        const tab = await context.newPage();
        await serveSite(tab, appCodePages);
        await tab.goto(`${site}/sent-code`);
        // Held as the mailed code's page, it would be left to the person after two minutes.
        await expect(tab.locator("#authenticated")).toBeVisible({ timeout: 20_000 });
        expect(await tab.evaluate(() => sessionStorage.getItem("typed"))).toBe(
          JSON.stringify([code, "012345"]),
        );
        await expect
          .poll(async () =>
            JSON.stringify(await send(options, { version: 1, type: "login.probe.status" })),
          )
          .toContain('"authenticated"');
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
  const waits = fakeCodeWaits({ code, hold: true });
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
          /^Pateat: waiting for the code sent by email or SMS, until \d\d:\d\d\. Click to stop waiting\.$/u,
        );
        // The popup, opened beside the site's tab, which stays the active one.
        const opened = context.waitForEvent("page", (entry) => entry.url().endsWith("/popup.html"));
        await options.evaluate(async (url) => {
          const { chrome } = globalThis as unknown as { chrome: BadgeChrome };
          await chrome.tabs.create({ url, active: false });
        }, `chrome-extension://${id}/popup.html`);
        const popup = await opened;
        await expect(popup.locator("#popup-page-code-wait")).toHaveText(
          /^Waiting for the code sent by email or SMS — (10|9) minutes left$/u,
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
          expect.objectContaining({ outcome: "registered", channel: "any" }),
          expect.objectContaining({ outcome: "ended", reason: "stopped" }),
        ]);
      },
      { args: ["--ignore-certificate-errors"] },
    );
  } finally {
    await service.close();
  }
});

/**
 * The site the synthetic Bitwarden item's URI names: a page after the login takes a code only
 * for an item that matches it, which the probe's demo item does not.
 */
const vaultSite = "https://synthetic.example.test";
const target = (value: string) => ({ by: "id" as const, value });
const signIn: LoginRecipe = {
  version: 1,
  id: "synthetic-customer",
  revision: 1,
  origin: vaultSite,
  pageKind: "sign-in",
  slots: ["password"],
  steps: [
    {
      kind: "fill",
      path: "/signin",
      fields: [{ slot: "password", target: target("password") }],
      effect: "prepare",
    },
    { kind: "click", path: "/signin", target: target("login"), purpose: "submit" },
  ],
  completion: [{ target: target("authenticated") }],
  maxSubmissions: 1,
};

/**
 * Connects the synthetic Bitwarden account alone, publishes the site's sign-in recipe to
 * `service` and pairs the device, which then holds the recipe.
 */
async function prepareVault(
  options: Page,
  worker: Worker,
  service: Awaited<ReturnType<typeof startSyncService>>,
) {
  const accepted = await setupRequest(options, { type: "connection.begin", input: beginInput() });
  if (!accepted.ok || accepted.kind !== "ready") throw new Error("Synthetic setup failed");
  const initial = await settingsRequest(options);
  await settingsRequest(options, {
    version: 1,
    type: "settings.save",
    expectedRevision: initial.snapshot.revision,
    settings: useOnly(initial.snapshot.settings, initial.catalog, accepted.connectionId),
  });
  const createdAt = Date.now();
  const recipe: LoginRecipeDocument = {
    version: 1,
    id: signIn.id,
    revision: 1,
    origin: vaultSite,
    layouts: [toLoginLayout(signIn, { key: newLayoutKey(createdAt, []), createdAt })],
  };
  const published = await service.request(`/v1/recipes/${signIn.id}`, {
    method: "PUT",
    body: { version: 1, expectedRevision: 0, state: "active", recipe },
  });
  expect(published.status).toBe(200);
  await pair(options, worker, service);
  await expect
    .poll(() =>
      worker.evaluate(async () => {
        const { chrome } = globalThis as unknown as {
          chrome: { storage: { local: { get(key: string): Promise<unknown> } } };
        };
        return JSON.stringify(await chrome.storage.local.get("pateat.sync-recipes.v1"));
      }),
    )
    .toContain(signIn.id);
}

/** Every submit of the site's code form, and each click of its button, also after a reload. */
const countPresses = `for (const [type, target] of [['submit', 'code-form'], ['click', 'verify']])
  document.getElementById(target).addEventListener(type, () => {
    sessionStorage.setItem('pressed', String(Number(sessionStorage.getItem('pressed') || 0) + 1));
  });`;
/** A sign-in without a code, then a page whose button has the site send one for a device. */
const customerPages: Record<string, string> = {
  "/signin": page(
    '<h1>Synthetic sign-in</h1><main><label>Password<input id="password" type="password"></label><button id="login" type="button">Log in</button></main>',
    "document.getElementById('login').addEventListener('click', () => { location.href = '/home'; });",
  ),
  "/home": page(
    '<h2 id="authenticated">Authenticated synthetic account</h2><a id="device" href="/device">Register this device</a>',
  ),
  "/device": page(
    '<h1>Register this device</h1><main><p>We email you a verification code to confirm that it is you.</p><button id="send" type="button">Send verification code</button></main>',
    "document.getElementById('send').addEventListener('click', async () => { await fetch('/device/send', { method: 'POST' }); location.href = '/device-code'; });",
  ),
  "/device-code": page(
    '<h1>Register this device</h1><form id="code-form" action="/device-done"><p>We sent a verification code to your email address. Enter it below.</p><label>Verification code<input id="code" name="code" autocomplete="one-time-code" inputmode="numeric" maxlength="6"></label><label><input id="trust" type="checkbox"> Trust this browser</label><button id="verify">Verify</button></form>',
    countPresses,
  ),
  "/device-done": page("<h1>This device is registered</h1>"),
};

test("fills the code a page asks for after the login and leaves its button to the person (ADR 0035)", async () => {
  const waits = fakeCodeWaits({ code });
  const service = await startSyncService({ codeWaits: waits.handle });
  try {
    await withVaultProfile(
      async (open) => {
        const { context, background: worker, page: probe, extensionId } = await open();
        await setupProbe(probe, { action: "configure", variant: "uri" });
        const options = await context.newPage();
        await options.goto(`chrome-extension://${extensionId}/options.html`);
        await prepareVault(options, worker, service);
        const tab = await context.newPage();
        await serveSite(tab, customerPages, vaultSite);
        await tab.goto(`${vaultSite}/signin`);
        await expect(tab.locator("#authenticated")).toBeVisible({ timeout: 15_000 });
        await expect
          .poll(async () =>
            JSON.stringify(await send(options, { version: 1, type: "login.probe.status" })),
          )
          .toContain('"authenticated"');
        await tab.locator("#device").click();
        await expect(tab.locator("#send")).toBeVisible();
        // What the login itself asked the service for, before it knew that no code page came:
        // a wait it registered is given up first.
        const asked = (method: string) =>
          waits.seen.filter((request) => request.method === method).length;
        await expect.poll(() => asked("POST") - asked("DELETE")).toBe(0);
        const before = waits.seen.length;
        const registered = () =>
          waits.seen.slice(before).some((request) => request.method === "POST");
        // The site answers the press once Pateat waits for the code: a page that left before
        // the worker read the press would start the wait at the code's field instead.
        await tab.route(`${vaultSite}/device/send`, async (route) => {
          await expect.poll(registered).toBe(true);
          await route.fulfill({ status: 200, body: "" });
        });
        // A press before the page's announcement was answered is not read, so it is made again.
        await expect(async () => {
          if (!registered()) await tab.locator("#send").click({ timeout: 2_000 });
          await expect.poll(registered, { timeout: 5_000 }).toBe(true);
        }).toPass({ timeout: 20_000 });
        await expect(tab).toHaveURL(`${vaultSite}/device-code`);
        await expect(tab.locator("#code")).toHaveValue(code, { timeout: 15_000 });
        await expect
          .poll(async () => (await logs(worker, "login.code-wait")).at(-1))
          .toMatchObject({ outcome: "ended", reason: "filled" });
        // The code is in; sending it, and whether to trust the browser, stay the person's.
        await expect(tab).toHaveURL(`${vaultSite}/device-code`);
        expect(await tab.evaluate(() => sessionStorage.getItem("pressed"))).toBeNull();
        await expect(tab.locator("#trust")).not.toBeChecked();
        await expect
          .poll(() =>
            waits.seen
              .slice(before)
              .map(
                (request) => `${request.method} ${request.path.replace(/[0-9a-f-]{36}/u, ":id")}`,
              ),
          )
          .toEqual([
            "POST /v1/code-waits",
            "GET /v1/code-waits/:id",
            "POST /v1/code-waits/:id/ack",
          ]);
        expect(waits.seen[before]).toMatchObject({ site: "example.test", channel: "any" });
        const logged = await logs(worker, "login.code-wait");
        expect(logged.slice(-3)).toEqual([
          expect.objectContaining({ outcome: "registered", reason: "confirm-press" }),
          expect.objectContaining({ outcome: "arrived", reason: "confirm-press" }),
          expect.objectContaining({ outcome: "ended", reason: "filled" }),
        ]);
        for (const secret of [code, "person@example.com", "mail.example.test"])
          expect(JSON.stringify(logged)).not.toContain(secret);
        // The person's own press sends the code Pateat typed.
        await tab.locator("#verify").click();
        await expect(tab).toHaveURL(`${vaultSite}/device-done?code=${code}`);
      },
      { args: ["--ignore-certificate-errors"] },
    );
  } finally {
    await service.close();
  }
});
