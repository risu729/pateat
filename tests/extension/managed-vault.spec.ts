import { expect, test, type BrowserContext, type Page, type Worker } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { logs, withStoppedLoginWorker } from "./login-fixture";
import { launch, publish, serveSite, site, startHost } from "./managed-fixture";
import { startSyncService } from "./sync-service";

// What the managed build (ADR 0093) does in Chromium when its vault is refused, interrupted or
// changed. Each test signs in once first, so the extension holds a catalog and a default account.

const first = "account=synthetic+user&password=synthetic+password";
const second = "account=synthetic+user&password=changed+password";
/** The vault after a later sync, with another password. */
const changed = {
  snapshotId: "22222222-2222-4222-8222-222222222223",
  password: "changed password",
};
const newKey = "33333333-3333-4333-8333-333333333334";

type Managed = {
  context: BrowserContext;
  worker: Worker;
  host: Awaited<ReturnType<typeof startHost>>;
  /** The body of every login form sent to the site. */
  submitted: string[];
  /** Ends the browser and starts another one on the same profile. */
  relaunch: () => Promise<Pick<Managed, "context" | "submitted">>;
};

async function withManagedLogin(run: (managed: Managed) => Promise<void>) {
  const service = await startSyncService();
  const host = await startHost(service);
  const profile = await mkdtemp(join(tmpdir(), "pateat-managed-test-"));
  let context: BrowserContext | undefined;
  const start = async () => {
    await context?.close();
    host.state.enrolled = host.state.vault.keyGeneration;
    context = await launch(profile, host.port);
    return { context, submitted: await serveSite(context) };
  };
  try {
    await publish(service);
    const { context: browser, submitted } = await start();
    const page = await browser.newPage();
    await signsIn(page);
    expect(submitted).toEqual([first]);
    const worker = browser.serviceWorkers()[0]!;
    // The login became the site's default. Its synced copy would end a login under way.
    await expect.poll(async () => (await logs(worker, "settings.changed")).length).toBe(2);
    await page.close();
    await run({ context: browser, worker, host, submitted, relaunch: start });
  } finally {
    await context?.close();
    await host.close();
    await service.close();
    await rm(profile, { recursive: true, force: true });
  }
}

async function signsIn(page: Page) {
  await page.goto(`${site}/login`);
  await expect(page.locator("#authenticated")).toBeVisible();
}

/** Opens the login page and waits until the extension has given it up without typing. */
async function isRefused(context: BrowserContext, worker: Worker) {
  const refusals = () => logs(worker, "login.refused");
  const before = (await refusals()).length;
  const page = await context.newPage();
  await page.goto(`${site}/login`);
  await expect.poll(async () => (await refusals()).length).toBe(before + 1);
  expect((await refusals()).some(({ reason }) => reason !== "vault-unavailable")).toBe(false);
  await expect(page.locator("#account")).toHaveValue("");
  await expect(page.locator("#password")).toHaveValue("");
  await page.close();
}

const readsPassword = (body: Record<string, any>) =>
  body["op"] === "exchange" && JSON.parse(body["raw"]).action.slot === "login.password";

test("a vault whose access is revoked gives no login until it answers again", async () => {
  await withManagedLogin(async ({ context, worker, host, submitted }) => {
    host.state.fate = () => "refuse";
    await isRefused(context, worker);
    expect(submitted).toEqual([first]);

    host.state.fate = undefined;
    await signsIn(await context.newPage());
    expect(submitted).toEqual([first, first]);
  });
});

test("access revoked during a login types no password", async () => {
  await withManagedLogin(async ({ context, worker, host, submitted }) => {
    host.state.fate = (body) => (readsPassword(body) ? "refuse" : "answer");
    const page = await context.newPage();
    await page.goto(`${site}/login`);
    await expect
      .poll(async () => (await logs(worker, "login.attempt")).map(({ state }) => state).sort())
      .toEqual(["authenticated", "blocked"]);
    await expect(page.locator("#password")).toHaveValue("");
    expect(submitted).toEqual([first]);

    host.state.fate = undefined;
    await signsIn(page);
    expect(submitted).toEqual([first, first]);
  });
});

for (const step of ["page", "finish"])
  test(`a changed vault lost at its ${step} request uses neither the old nor the new items`, async () => {
    await withManagedLogin(async ({ context, worker, host, submitted }) => {
      host.state.vault = { ...host.state.vault, ...changed };
      host.state.fate = (body) => (body["op"] === step ? "drop" : "answer");
      await isRefused(context, worker);
      expect(submitted).toEqual([first]);

      host.state.fate = undefined;
      await signsIn(await context.newPage());
      expect(submitted).toEqual([first, second]);
    });
  });

test("a new enrollment of the vault gives no login before the next launch", async () => {
  await withManagedLogin(async ({ context, worker, host, submitted, relaunch }) => {
    host.state.vault = { ...changed, keyGeneration: newKey };
    await isRefused(context, worker);
    // It stays closed, also for a new service worker, which asks the host for its account again.
    const page = await context.newPage();
    const refusals = async () => (await logs(worker, "login.refused")).length;
    const before = await refusals();
    await withStoppedLoginWorker(context, worker, page, async (expectRestarted) => {
      await page.goto(`${site}/login`);
      await expectRestarted();
    });
    await expect.poll(refusals).toBe(before + 1);
    await expect(page.locator("#password")).toHaveValue("");
    expect(submitted).toEqual([first]);

    const next = await relaunch();
    await signsIn(await next.context.newPage());
    expect(next.submitted).toEqual([second]);
  });
});

test("a password read for a page that was replaced is not typed into the next one", async () => {
  await withManagedLogin(async ({ context, worker, host, submitted }) => {
    const answer = Promise.withResolvers<void>();
    let reads = 0;
    host.state.fate = async (body) => {
      if (readsPassword(body) && ++reads === 1) await answer.promise;
      return "answer" as const;
    };
    const page = await context.newPage();
    await page.goto(`${site}/login`);
    await expect.poll(() => reads).toBe(1);

    await page.reload();
    // The extension asks one at a time, so the old page's password comes before anything for this one.
    answer.resolve();
    // As with a local vault, nobody knows what the old page sent, so the login does not go on.
    const results = async () =>
      (await logs(worker, "login.attempt")).map((entry) => entry["outcome"]);
    await expect.poll(results, { timeout: 15_000 }).toContain("unknown-submit");
    await expect(page.locator("#account")).toHaveValue("");
    await expect(page.locator("#password")).toHaveValue("");
    expect(submitted).toEqual([first]);

    await page.close();
    await signsIn(await context.newPage());
    expect(submitted).toEqual([first, first]);
  });
});

test("the managed build signs in after Chrome stopped its service worker", async () => {
  await withManagedLogin(async ({ context, worker, submitted }) => {
    const page = await context.newPage();
    await withStoppedLoginWorker(context, worker, page, async (expectRestarted) => {
      await signsIn(page);
      await expectRestarted();
    });
    expect(submitted).toEqual([first, first]);
  });
});
