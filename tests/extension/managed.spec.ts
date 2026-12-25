import { expect, test, type BrowserContext } from "@playwright/test";
import { verify } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { logs } from "./login-fixture";
import {
  base64Url,
  credentialId,
  directory,
  launch,
  passkey,
  publish,
  recipe,
  serveSite,
  signedOver,
  site,
  startHost,
  userHandle,
} from "./managed-fixture";
import { startSyncService } from "./sync-service";

// The managed build (ADR 0093) in Chromium, with synthetic stand-ins for the browser's host
// and Recludat, and the built API Worker behind them. Nothing leaves the machine.

test("the managed build logs in with the browser host's vault and service", async () => {
  const service = await startSyncService();
  const host = await startHost(service);
  const profile = await mkdtemp(join(tmpdir(), "pateat-managed-test-"));
  let context: BrowserContext | undefined;
  try {
    await publish(service);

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
    // A visit whose login has begun to fill the form is waited for: one more would end that
    // login, or start another one right after it.
    const begun = () =>
      later
        .evaluate(() => document.querySelector<HTMLInputElement>("#account")?.value !== "")
        .catch(() => true);
    await expect(async () => {
      if (!(await begun())) await later.goto(`${site}/login`);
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
