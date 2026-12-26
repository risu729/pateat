import { expect, test } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launch, publish, recipeWith, site, startHost, type HeldItem } from "./managed-fixture";
import { startSyncService } from "./sync-service";

// A managed vault's cards and identities (ADR 0093, amendment of 2026-12-26): a page after the
// password asks for a detail that only another item than the login holds.

const item = (id: string, type: number, changes: Record<string, unknown>): HeldItem => ({
  metadata: {
    id: `44444444-4444-4444-8444-${id}`,
    name: `Synthetic ${type}`,
    type,
    folder: null,
    collections: [],
    inactive: false,
    reprompt: false,
    username: type === 1,
    password: type === 1,
    totp: false,
    uris: type === 1 ? [{ uri: site, match: null }] : [],
    fields: [],
    credentials: [],
    ...changes,
  },
  values: {
    "login.username": "synthetic user",
    "login.password": "synthetic password", // betterleaks:allow synthetic test vector
    "identity.phone": "+81 90-0000-1234",
    "card.number": "4111 1111 1111 1111",
  },
});
const items = [
  item("444444444444", 1, {}),
  item("444444444445", 3, { filled: ["card.number"] }),
  item("444444444446", 4, { filled: ["identity.phone"] }),
];

test("fills the last digits of the identity's phone number after the password", async () => {
  const service = await startSyncService();
  const host = await startHost(service);
  host.state.vault = { ...host.state.vault, items };
  const profile = await mkdtemp(join(tmpdir(), "pateat-managed-test-"));
  const context = await launch(profile, host.port);
  try {
    const byId = (value: string) => ({ by: "id" as const, value });
    await publish(
      service,
      recipeWith([
        {
          kind: "detail",
          path: "/verify",
          fields: [{ detail: "phone-last-4", target: byId("digits") }],
          target: byId("confirm"),
        },
      ]),
    );
    const submitted: string[] = [];
    const pages: Record<string, string> = {
      "/login": `<form method="post" action="/verify">
        <input id="account" name="account" autocomplete="username">
        <input id="password" name="password" type="password">
        <button id="login">Sign in</button>
      </form>`,
      "/verify": `<form method="post" action="/home">
        <label>Last 4 digits of your phone number <input id="digits" name="digits"></label>
        <button id="confirm">Confirm</button>
      </form>`,
      "/home": '<p id="authenticated">Signed in</p>',
    };
    await context.route(`${site}/**`, async (route) => {
      const request = route.request();
      if (request.method() === "POST") submitted.push(request.postData() ?? "");
      const body = pages[new URL(request.url()).pathname] ?? "";
      await route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><title>Synthetic</title>${body}`,
      });
    });
    const page = await context.newPage();
    await page.goto(`${site}/login`);
    await expect(page.locator("#authenticated")).toBeVisible({ timeout: 20_000 });
    expect(submitted).toEqual([
      "account=synthetic+user&password=synthetic+password",
      "digits=1234",
    ]);
  } finally {
    await context.close();
    await host.close();
    await service.close();
    await rm(profile, { recursive: true, force: true });
  }
});
