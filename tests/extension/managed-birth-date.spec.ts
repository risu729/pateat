import { expect, test } from "@playwright/test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { launch, publish, site, startHost, type HeldItem } from "./managed-fixture";
import { startSyncService } from "./sync-service";

// A page after the login that asks for nothing but the birth date, to confirm it (ADR 0035
// amendment of 2026-12-31): the login's own date goes in and is submitted, once per login.

const birthDate = [{ name: "Date of birth", type: 0, linkedId: null, code: false }];
const item = (
  id: string,
  type: number,
  changes: object,
  own: Record<string, string>,
): HeldItem => ({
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
    fields: birthDate,
    credentials: [],
    ...changes,
  },
  values: own,
});
const items = [
  item(
    "444444444444",
    1,
    {},
    {
      "login.username": "synthetic user",
      "login.password": "synthetic password", // betterleaks:allow synthetic test vector
      "custom.0": "1990-04-01",
    },
  ),
  // The person's date everywhere else, which this site does not know.
  item("444444444446", 4, { filled: [] }, { "custom.0": "1991-05-02" }),
];

const loginPage = `<form method="post" action="/account/verify-dob">
    <input id="account" name="account" autocomplete="username">
    <input id="password" name="password" type="password">
    <button id="login">Sign in</button>
  </form>`;
/** Built as a real page is: no heading of its own, and a place for an error beside the inputs. */
const datePage = ({ error = "", heading = "", script = "" } = {}) => `<main>
  <ul id="side-menu"><li><h5 id="authenticated">Synthetic holder</h5></li>
    <li><a href="/results">Results</a></li><li><a href="/messages">Messages</a></li></ul>
  <div><section id="content"><div class="container">${heading}<div class="card-panel">
    <form id="verify-form" role="form" autocomplete="off" method="POST">
      <p class="flow-text">Confirm date of birth</p>
      <label for="DateOfBirth">Please confirm the date of birth</label>
      <input type="tel" name="DobDay" maxlength="2" placeholder="DD">
      <input type="tel" name="DobMonth" maxlength="2" placeholder="MM">
      <input type="tel" name="DobYear" maxlength="4" placeholder="YYYY">
      <input id="DateOfBirth" name="DateOfBirth" type="hidden">
      <span class="field-validation-valid" data-valmsg-for="DateOfBirth">${error}</span>
      <small>For example: if the date of birth is <b>8th March 1984</b>, you will need to enter
        <b>08 03 1984</b>.</small>
      <button id="validate" class="btn">Submit</button>
    </form></div></div></section></div></main>${script}`;
/** A page that sends its form itself once the year is in, by a script that tells of no event. */
const sendsItself = `<script>
  document.querySelector("[name=DobYear]").addEventListener("input", ({ target }) => {
    if (target.value.length === 4) document.getElementById("verify-form").submit();
  });
</script>`;
const signIn = "account=synthetic+user&password=synthetic+password";
const given = "DobDay=01&DobMonth=04&DobYear=1990&DateOfBirth=";

const cases: Record<string, { takes?: true; page?: Parameters<typeof datePage>[0]; sent: number }> =
  {
    "fills and submits the page that asks only for the birth date after the login": {
      takes: true,
      sent: 1,
    },
    "does not press a page that sends its form itself": {
      takes: true,
      page: { script: sendsItself },
      sent: 1,
    },
    "leaves the page alone once the site refused the birth date": { sent: 1 },
    "leaves a page of another task alone": {
      page: { heading: "<h2>Delete your account</h2>" },
      sent: 0,
    },
  };
for (const [name, { takes, page: shape, sent }] of Object.entries(cases))
  test(name, async () => {
    const service = await startSyncService();
    const host = await startHost(service);
    host.state.vault = { ...host.state.vault, items };
    const profile = await mkdtemp(join(tmpdir(), "pateat-managed-test-"));
    const context = await launch(profile, host.port);
    try {
      await publish(service);
      const submitted: string[] = [];
      await context.route(`${site}/**`, async (route) => {
        const request = route.request();
        const data = request.method() === "POST" ? (request.postData() ?? "") : undefined;
        if (data !== undefined) submitted.push(data);
        const { pathname } = new URL(request.url());
        const answered = data?.startsWith("DobDay") === true;
        const body =
          pathname === "/login"
            ? loginPage
            : answered && takes
              ? '<h1 id="home">Welcome back</h1>'
              : datePage({ ...shape, error: answered ? "The date is not right." : "" });
        await route.fulfill({
          contentType: "text/html",
          body: `<!doctype html><title>My Account - Synthetic Portal</title>${body}`,
        });
      });
      const page = await context.newPage();
      await page.goto(`${site}/login`);
      const end = takes ? "#home" : sent ? "text=The date is not right." : "#authenticated";
      await expect(page.locator(end)).toBeVisible({ timeout: 20_000 });
      const all = [signIn, ...Array.from({ length: sent }, () => given)];
      expect(submitted).toEqual(all);
      if (takes) return;
      // Longer than such a page is waited for, also when it is loaded once more.
      await page.waitForTimeout(3000);
      await page.goto(`${site}/account/verify-dob`);
      await page.waitForTimeout(3000);
      expect(submitted).toEqual(all);
      await expect(page.locator("input[type=tel]")).toHaveCount(3);
      await expect(page.locator("[name=DobDay]")).toHaveValue("");
      await expect(page.locator("[name=DobYear]")).toHaveValue("");
    } finally {
      await context.close();
      await host.close();
      await service.close();
      await rm(profile, { recursive: true, force: true });
    }
  });
