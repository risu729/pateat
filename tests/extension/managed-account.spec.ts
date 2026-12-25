import { expect, test } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launch, publish, serveSite, site, startHost, type HeldItem } from "./managed-fixture";
import { startSyncService } from "./sync-service";

// An agent names the account of a managed browser (ADR 0093, amendment of 2026-12-24): the
// browser's host learns which accounts match, and the extension uses the one named there.

const item = (id: string, name: string): HeldItem => ({
  metadata: {
    id,
    name,
    type: 1,
    folder: null,
    collections: [],
    inactive: false,
    reprompt: false,
    username: true,
    password: true,
    totp: false,
    uris: [{ uri: site, match: null }],
    fields: [],
    credentials: [],
  },
  values: { "login.username": `${name} user`, "login.password": `${name} password` },
});
const work = "44444444-4444-4444-8444-444444444441";
const home = "44444444-4444-4444-8444-444444444442";

test("tells the host which accounts match and signs in with the one named", async () => {
  const service = await startSyncService();
  const host = await startHost(service);
  host.state.vault = { ...host.state.vault, items: [item(work, "work"), item(home, "home")] };
  const profile = await mkdtemp(join(tmpdir(), "pateat-managed-test-"));
  const context = await launch(profile, host.port);
  try {
    await publish(service);
    const submitted = await serveSite(context);
    // A page of the same site that shows no sign-in form waits for nothing.
    await (await context.newPage()).goto(`${site}/passkey`);
    const page = await context.newPage();
    await page.goto(`${site}/login`);
    const waiting = {
      site: new URL(site).hostname,
      state: "choose_account",
      accounts: [
        { id: work, name: "work", username: "work user" },
        { id: home, name: "home", username: "home user" },
      ],
    };
    const notices = () => [...host.state.notices.values()];
    await expect.poll(notices).toEqual([waiting]);
    await expect(page.locator("#password")).toHaveValue("");

    // An ID that the vault does not hold signs in with none of them.
    host.state.accounts = ["44444444-4444-4444-8444-444444444449"];
    await page.reload();
    await expect.poll(notices).toEqual([{ ...waiting, state: "unknown_account" }]);
    expect(submitted).toEqual([]);

    host.state.accounts = [home];
    await page.reload();
    await expect(page.locator("#authenticated")).toBeVisible();
    expect(submitted).toEqual(["account=home+user&password=home+password"]);
    await expect.poll(notices).toEqual([]);

    // Nothing was saved, so the next tab asks again once no account is named.
    host.state.accounts = [];
    const next = await context.newPage();
    await next.goto(`${site}/login`);
    await expect.poll(notices).toEqual([waiting]);
    await next.close();
    await expect.poll(notices).toEqual([]);
  } finally {
    await context.close();
    await host.close();
    await service.close();
    await rm(profile, { recursive: true, force: true });
  }
});
