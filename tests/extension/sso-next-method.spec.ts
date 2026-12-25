import { expect, test } from "@playwright/test";
import { configureSso, items, origins, ssoStatus } from "./sso-fixture";
import { withVaultProfile } from "./vault-fixture";

// `SSO` = `[Example] …` and `SSO 2` = `[Second] …` on one item, both mapped (ADR 0085,
// amended 2026-12-25). The site's page shows only the second provider's button.
test("an SSO method the page has no button for is followed by the item's next one, by itself", async () => {
  await withVaultProfile(async (open) => {
    const browser = await open();
    const { options, evidence, idpEvents } = await configureSso(browser, "two-methods");
    const page = await browser.context.newPage();
    await page.goto(origins.rp + "/login");
    try {
      await expect(page.locator("#authenticated")).toBeVisible({ timeout: 20_000 });
    } catch (error) {
      throw new Error(
        "The second SSO method did not sign in: " +
          JSON.stringify({ evidence, idpEvents, status: await ssoStatus(options) }),
        { cause: error },
      );
    }
    // The first provider was never entered, and the second one once, with its own item.
    expect(evidence.entries).toBe(0);
    expect(idpEvents).toEqual(["second:/session"]);
    await expect
      .poll(async () =>
        (await ssoStatus(options)).attempts.find((attempt) => attempt.route === "sso"),
      )
      .toMatchObject({
        state: "authenticated",
        account: { origin: origins.rp, itemId: items.rp },
      });
  });
});
