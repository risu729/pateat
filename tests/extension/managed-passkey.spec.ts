import { expect, test, type BrowserContext } from "@playwright/test";
import { verify } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  credentialId,
  launch,
  passkey,
  publish,
  signedOver,
  site,
  startHost,
} from "./managed-fixture";
import { startSyncService } from "./sync-service";

// Passkey requests of a managed browser beyond the one a click makes (ADR 0093, amendment of
// 2026-12-26). The browser's host, Recludat and the sites are synthetic.

/** A sign-in form whose script asks for the site's passkey with `mediation`. */
const page = (mediation: string) => `<!doctype html><title>Synthetic</title>
  <form method="post" action="/home">
    <input id="account" name="account" autocomplete="username webauthn">
    <input id="password" name="password" type="password">
    <button id="login">Sign in</button>
  </form>
  <button id="passkey">Sign in with a passkey</button>
  <script>
    const ask = async () => {
      const publicKey = {
        challenge: new Uint8Array(32).fill(7),
        rpId: ${JSON.stringify(new URL(site).hostname)},
        userVerification: "required",
      };
      const found = await navigator.credentials.get({ publicKey, mediation: "${mediation}" })
        .then((answer) => answer.toJSON(), (error) => ({ error: error.name }));
      document.body.innerHTML = '<p id="authenticated"></p>';
      document.querySelector("#authenticated").textContent = JSON.stringify(found);
    };
    if ("${mediation}" === "conditional") void ask();
    else document.querySelector("#passkey").onclick = ask;
  </script>`;

async function managed(run: (context: BrowserContext) => Promise<void>) {
  const service = await startSyncService();
  const host = await startHost(service);
  const profile = await mkdtemp(join(tmpdir(), "pateat-managed-test-"));
  const context = await launch(profile, host.port);
  try {
    await publish(service);
    await run(context);
  } finally {
    await context.close();
    await host.close();
    await service.close();
    await rm(profile, { recursive: true, force: true });
  }
}

function checkSigned(answer: string | null, origin: string) {
  const { id, response } = JSON.parse(answer ?? "");
  expect(id).toBe(credentialId);
  const bytes = (name: string) => Buffer.from(response[name], "base64url");
  expect(JSON.parse(bytes("clientDataJSON").toString())).toMatchObject({ origin });
  const data = signedOver(bytes("authenticatorData"), bytes("clientDataJSON"));
  expect(verify("sha256", data, passkey.publicKey, bytes("signature"))).toBe(true);
}

test("the login of a managed browser answers its page's autofill request", async () => {
  await managed(async (context) => {
    const submitted: string[] = [];
    await context.route(`${site}/**`, async (route) => {
      const data = route.request().postData();
      if (data !== null) submitted.push(data);
      await route.fulfill({ contentType: "text/html", body: page("conditional") });
    });
    const tab = await context.newPage();
    await tab.goto(`${site}/login`);
    const answer = tab.locator("#authenticated");
    await expect(answer).toContainText(credentialId);
    checkSigned(await answer.textContent(), site);
    expect(submitted).toEqual([]);
  });
});

test("a managed browser signs for a site that the passkey's own site lists", async () => {
  await managed(async (context) => {
    const related = "https://related.example.org";
    const lists: string[] = [];
    await context.route(`${related}/**`, (route) =>
      route.fulfill({ contentType: "text/html", body: page("optional") }),
    );
    await context.route(`${site}/.well-known/webauthn`, async (route) => {
      lists.push(route.request().url());
      await route.fulfill({ json: { origins: [related] } });
    });
    const tab = await context.newPage();
    await tab.goto(`${related}/login`);
    await tab.locator("#passkey").click();
    const answer = tab.locator("#authenticated");
    await expect(answer).toContainText(credentialId);
    checkSigned(await answer.textContent(), related);
    expect(lists).toHaveLength(1);
  });
});
