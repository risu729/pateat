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
  publishSettings,
  serveSite,
  signedOver,
  site,
  startHost,
  userHandle,
} from "./managed-fixture";
import { newLayoutKey, toLoginLayout } from "../../packages/contracts/src/index";
import { answered, native, readPlatform } from "./platform-authenticator";
import { startSyncService, type SyncService } from "./sync-service";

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

type Host = Awaited<ReturnType<typeof startHost>>;

async function managed(
  run: (context: BrowserContext, host: Host) => Promise<void>,
  store: (service: SyncService, host: Host) => Promise<void> = (service) => publish(service),
) {
  const service = await startSyncService();
  const host = await startHost(service);
  const profile = await mkdtemp(join(tmpdir(), "pateat-managed-test-"));
  let context: BrowserContext | undefined;
  try {
    // Before the browser starts, whose first sync may otherwise find no settings.
    await store(service, host);
    context = await launch(profile, host.port);
    await run(context, host);
  } finally {
    await context?.close();
    await host.close();
    await service.close();
    await rm(profile, { recursive: true, force: true });
  }
}

/** What the worker keeps in session storage under `key`. */
const keptInSession = (context: BrowserContext, key: string) =>
  context.serviceWorkers()[0]!.evaluate(async (name) => {
    const { chrome } = globalThis as unknown as {
      chrome: { storage: { session: { get(key: string): Promise<Record<string, any>> } } };
    };
    return (await chrome.storage.session.get(name))[name];
  }, key);

/** Waits until the worker has confirmed the result of the tab's login. */
const loginConfirmed = (context: BrowserContext) =>
  expect
    .poll(async () => (await keptInSession(context, "pateat.confirm-fills.v1"))?.proofs.length, {
      timeout: 15_000,
    })
    .toBe(1);

/** Waits until the worker knows what the page the tab shows says of money. */
const moneyKnown = (context: BrowserContext, path: string) =>
  expect
    .poll(async () => {
      const last = (await keptInSession(context, "pateat.page-money.v1"))?.[0]?.pages.at(-1);
      return last?.signs === undefined ? undefined : last.path;
    })
    .toBe(path);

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

for (const [holding, items] of [
  ["a passkey", undefined],
  ["no item", []],
] as const)
  test(`a managed browser whose vault holds ${holding} has a platform authenticator, except on a site it leaves alone`, async () => {
    await managed(
      async (context) => {
        await context.route(
          /^https:\/\/(synthetic\.example\.test|(left|excluded)\.example\.org)\//,
          (route) =>
            route.fulfill({
              contentType: "text/html",
              body: "<!doctype html><title>Synthetic</title>",
            }),
        );
        expect(await readPlatform(context, site)).toEqual(answered);
        expect(await readPlatform(context, "https://left.example.org")).toEqual(native);
        expect(await readPlatform(context, "https://excluded.example.org")).toEqual(native);
      },
      async (service, { state }) => {
        if (items) state.vault = { ...state.vault, items: [...items] };
        await publishSettings(service, [], {
          passkeyBrowserSites: [{ hostname: "left.example.org" }],
          excludedSites: [{ hostname: "excluded.example.org", includeSubdomains: false }],
        });
      },
    );
  });

test("a managed browser has no platform authenticator before the first settings sync or once revoked", async () => {
  await managed(
    async (context, { state }) => {
      await serveSite(context);
      const read = () => readPlatform(context, `${site}/passkey`);
      expect(await read()).toEqual(native);

      // Each page tries the sync again. Chrome holds requests back for a moment after errors.
      state.down = false;
      await expect.poll(read).toEqual(answered);

      // The login becomes the site's default, whose upload the service then refuses.
      state.revoked = true;
      const tab = await context.newPage();
      await tab.goto(`${site}/login`);
      await expect(tab.locator("#authenticated")).toBeVisible();
      await expect.poll(read).toEqual(native);
    },
    async (service, { state }) => {
      state.down = true;
      await publish(service);
    },
  );
});

/** Judges the page that asks for the authenticator app's code, and the signed-in one after it. */
function judge(asked: string[]) {
  return (path: string, payload: string): unknown => {
    if (path === "/v1/oauth/token")
      return { access_token: "synthetic-access-token", token_type: "Bearer", expires_in: 600 };
    const { messages } = JSON.parse(payload) as {
      messages: { content: string | { text?: string }[] }[];
    };
    const prompt = messages
      .flatMap(({ content }) =>
        typeof content === "string" ? [content] : content.map(({ text = "" }) => text),
      )
      .filter((text) => text.startsWith("{"))
      .map(
        (text) =>
          JSON.parse(text) as {
            task?: string;
            observation: { path: string; candidates: { id: string; target: { value: string } }[] };
          },
      )
      .find(({ task }) => task !== undefined);
    if (!prompt) throw new Error("No synthetic prompt found");
    const { observation } = prompt;
    asked.push(observation.path);
    const named = (value: string) =>
      observation.candidates.find(({ target }) => target.value === value)!.id;
    const result =
      observation.path === "/mfa"
        ? {
            decision: "challenge",
            code: { field: named("otp"), submit: named("confirm"), source: "authenticator-app" },
          }
        : { decision: "signed-in", marker: named("sign-out") };
    return {
      id: "msg_synthetic",
      type: "message",
      role: "assistant",
      model: "claude-opus-5-5",
      content: [{ type: "text", text: JSON.stringify({ result }) }],
      stop_reason: "end_turn",
      stop_sequence: null,
      usage: { input_tokens: 1, output_tokens: 1 },
    };
  };
}

// As Amazon's pages (ADR 0034 and ADR 0027, amendments of 2026-12-26): the page after the user
// name asks for the passkey while it loads and disables its button, and the next one takes the
// authenticator app's code in a tel input longer than a code.
test("a login goes on where its page asked for the passkey before the button was pressed", async () => {
  const asked: string[] = [];
  const service = await startSyncService({ claude: judge(asked) });
  const host = await startHost(service);
  host.state.vault = {
    ...host.state.vault,
    items: [
      {
        metadata: {
          id: "44444444-4444-4444-8444-444444444444",
          name: "Synthetic",
          type: 1,
          folder: null,
          collections: [],
          inactive: false,
          reprompt: false,
          username: true,
          password: true,
          totp: true,
          uris: [{ uri: site, match: null }],
          fields: [],
          credentials: [
            {
              credentialId: "12345678-1234-4234-8234-123456789abc",
              keyType: "public-key",
              keyAlgorithm: "ECDSA",
              keyCurve: "P-256",
              rpId: new URL(site).hostname,
              userHandle,
              userName: "synthetic user",
              counter: "0",
              discoverable: "true",
            },
          ],
        },
        values: {
          "login.username": "synthetic user",
          "login.password": "synthetic password", // betterleaks:allow synthetic test vector
          "login.totp-code": "012345",
        },
      },
    ],
  };
  const profile = await mkdtemp(join(tmpdir(), "pateat-managed-test-"));
  const context = await launch(profile, host.port);
  try {
    const target = (value: string) => ({ by: "id" as const, value });
    const createdAt = Date.now();
    const layout = {
      version: 1 as const,
      id: "synthetic-managed",
      revision: 1,
      origin: site,
      pageKind: "sign-in" as const,
      slots: ["username"],
      steps: [
        {
          kind: "fill" as const,
          path: "/login",
          fields: [{ slot: "username", target: target("account") }],
          effect: "prepare" as const,
        },
        {
          kind: "click" as const,
          path: "/login",
          target: target("next"),
          purpose: "advance" as const,
        },
      ],
      handlers: [{ kind: "passkey" as const, path: "/claim", target: target("passkey") }],
      maxSubmissions: 1,
    };
    const published = await service.request(`/v1/recipes/${layout.id}`, {
      method: "PUT",
      body: {
        version: 1,
        expectedRevision: 0,
        state: "active",
        recipe: {
          version: 1,
          id: layout.id,
          revision: 1,
          origin: site,
          layouts: [toLoginLayout(layout, { key: newLayoutKey(createdAt, []), createdAt })],
        },
      },
    });
    expect(published.status).toBe(200);
    await publishSettings(service);
    const submitted: string[] = [];
    const pages: Record<string, string> = {
      "/login": `<h1>Sign in</h1><form method="post" action="/claim">
        <label>Email or phone <input id="account" name="account" autocomplete="username"></label>
        <button id="next">Continue</button>
      </form>`,
      "/claim": `<h1>Sign in</h1>
        <form method="post" action="/password">
          <label>Password <input id="password" name="password" type="password"></label>
          <button id="login">Sign in</button>
        </form>
        <form id="signed" method="post" action="/mfa"><input type="hidden" name="passkey" value="1"></form>
        <button id="passkey">Sign in with a passkey</button>
        <script>
          document.querySelector("#passkey").disabled = true;
          const publicKey = {
            challenge: new Uint8Array(32).fill(7),
            rpId: location.hostname,
            userVerification: "required",
          };
          navigator.credentials.get({ publicKey }).then(() => document.querySelector("#signed").submit());
        </script>`,
      "/mfa": `<h1>Two-Step Verification</h1><form method="post" action="/home">
        <p>Please enter the One Time Password (OTP) generated by your Authenticator App</p>
        <label for="otp">Enter code:</label>
        <input id="otp" name="otp" type="tel" maxlength="20" autocomplete="off">
        <button id="confirm">Sign in</button>
      </form>`,
      "/home": '<h1>Welcome</h1><button id="sign-out">Sign out</button>',
    };
    await context.route(`${site}/**`, async (route) => {
      const request = route.request();
      if (request.method() === "POST") submitted.push(request.postData() ?? "");
      await route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html lang="en"><title>Synthetic</title>${pages[new URL(request.url()).pathname] ?? ""}</html>`,
      });
    });
    const tab = await context.newPage();
    await tab.goto(`${site}/login`);
    await expect(tab.locator("#sign-out")).toBeVisible({ timeout: 30_000 });
    expect(submitted).toEqual(["account=synthetic+user", "passkey=1", "otp=012345"]);
    await expect.poll(() => asked, { timeout: 15_000 }).toEqual(["/mfa", "/home"]);
  } finally {
    await context.close();
    await host.close();
    await service.close();
    await rm(profile, { recursive: true, force: true });
  }
});

// The login's own second factor is a page of its own that asks as it loads, and speaks of trades
// and fees as banks and brokers do (ADR 0035 amendment of 2026-12-30).
test("a managed browser answers the second factor of a login on a page that speaks of trades", async () => {
  await managed(async (context) => {
    const fee = "<p>国内株式手数料0円</p>";
    const pages: Record<string, string> = {
      "/login": `${fee}<form method="post" action="/two-factor">
        <input id="account" name="account" autocomplete="username">
        <input id="password" name="password" type="password">
        <button id="login">Sign in</button>
      </form>`,
      "/two-factor": `<h2>不正取引防止のため、パスキーで認証してください</h2>
        <form>${fee}<button type="button">お取引を中止する</button></form>
        <output id="answer"></output><script>
        const id = new Uint8Array(${JSON.stringify([...Buffer.from(credentialId, "base64url")])});
        navigator.credentials.get({ publicKey: {
          challenge: new Uint8Array(32).fill(7),
          rpId: location.hostname,
          userVerification: "required",
          allowCredentials: [{ type: "public-key", id }],
        } }).then((found) => JSON.stringify(found.toJSON()), (error) => error.name)
          .then((said) => { document.querySelector("#answer").textContent = said; });
      </script>`,
    };
    await context.route(`${site}/**`, (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html lang="ja"><meta charset="utf-8"><title>Synthetic</title>${pages[new URL(route.request().url()).pathname] ?? ""}</html>`,
      }),
    );
    const tab = await context.newPage();
    await tab.goto(`${site}/login`);
    const answer = tab.locator("#answer");
    await expect(answer).not.toBeEmpty({ timeout: 15_000 });
    await expect(answer).toContainText(credentialId);
    checkSigned(await answer.textContent(), site);
  });
});

// A page after the login that asks for the passkey again (#2561, ADR 0035 amendment of
// 2026-12-30): opened from a menu page, with one button.
test("a managed browser answers a passkey asked again after the login, but not after a transfer page", async () => {
  await managed(async (context) => {
    // As on the site of #2561: every page has the same title and a side menu in plain elements,
    // which names withdrawals and has a script link that opens a part of it.
    const side = `<div id="side"><ul>
      <li><a href="/menu">ホーム</a></li>
      <li><a href="" onclick="return false">出金・振替</a><ul>
        <li><a href="/withdraw">出金</a></li><li><a href="/move">振替</a></li></ul></li>
      <li><a href="/details">お客様情報</a></li></ul></div>`;
    const asks = `<form method="post"><input type="button" id="verify" value="認証"></form>
      <output id="answer"></output><script>
      const id = new Uint8Array(${JSON.stringify([...Buffer.from(credentialId, "base64url")])});
      const ask = async () => {
        const publicKey = {
          challenge: new Uint8Array(32).fill(7),
          rpId: location.hostname,
          userVerification: "required",
          allowCredentials: [{ type: "public-key", id }],
        };
        document.querySelector("#answer").textContent = await navigator.credentials
          .get({ publicKey })
          .then((found) => JSON.stringify(found.toJSON()), (error) => error.name);
      };
      document.querySelector("#verify").onclick = ask;
      if (location.search === "?load") void ask();
    </script>`;
    const pages: Record<string, string> = {
      "/login": `<form method="post" action="/home">
        <input id="account" name="account" autocomplete="username">
        <input id="password" name="password" type="password">
        <button id="login">Sign in</button>
      </form>`,
      "/home": '<p id="authenticated">ようこそ</p>',
      // As there, a heading names a service, and nothing is shown to send or press but links.
      "/menu": `${side}<h2>登録情報・変更</h2><h2>らくらくFX積立</h2><p>少額からはじめられます</p>
        <a href="/service">詳しく見る</a> <a href="javascript:void(0);">お知らせ</a>
        <div style="display:none"><input type="button" value="閉じる"></div>`,
      "/details": `${side}<h2>お客様情報</h2><p>パスキー認証</p>${asks}`,
      // Goes on by itself once the test says so, as a page that forwards does.
      "/working": `<p>処理中です</p><script>
        addEventListener("message", () => location.assign("/details"));
      </script>`,
      "/transfer": `<h1>振込内容の確認</h1><p>1,000円</p>${asks}`,
    };
    await context.route(`${site}/**`, (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html lang="ja"><meta charset="utf-8"><title>マイページ</title>${pages[new URL(route.request().url()).pathname] ?? ""}</html>`,
      }),
    );
    const tab = await context.newPage();
    await tab.goto(`${site}/login`);
    await expect(tab.locator("#authenticated")).toBeVisible();
    // Until its result is confirmed, the login itself answers the tab's requests.
    await loginConfirmed(context);
    const known = (path: string) => moneyKnown(context, path);
    const open = async (path: string) => {
      await tab.goto(`${site}${path}`);
      await known(path.split("?")[0]!);
    };
    const answer = tab.locator("#answer");
    await open("/menu");
    await open("/details");
    await tab.locator("#verify").click();
    await expect(answer).toContainText(credentialId, { timeout: 15_000 });
    checkSigned(await answer.textContent(), site);
    // Without a press the page is told at once, as no dialog of this browser would be answered.
    await open("/details?load");
    await expect(answer).toHaveText("NotAllowedError");
    await open("/transfer");
    await tab.locator("#verify").click();
    await expect(answer).toHaveText("NotAllowedError");
    await open("/details");
    await tab.locator("#verify").click();
    await expect(answer).toHaveText("NotAllowedError");
    // Nor after one that a page without a press forwards from.
    await open("/transfer");
    await open("/working");
    await tab.evaluate(() => postMessage("go", location.origin));
    await tab.waitForURL(`${site}/details`);
    await known("/details");
    await tab.locator("#verify").click();
    await expect(answer).toHaveText("NotAllowedError");
    const viaMenu = async () => {
      await open("/menu");
      await tab.locator("#side a", { hasText: "お客様情報" }).click();
      await tab.waitForURL(`${site}/details`);
      await known("/details");
      await tab.locator("#verify").click();
    };
    // Nor where the menu page, which may be a step of the transfer, stands in between.
    await open("/transfer");
    await viaMenu();
    await expect(answer).toHaveText("NotAllowedError");
    await viaMenu();
    await expect(answer).toContainText(credentialId, { timeout: 15_000 });
  });
});

// A page after the login that asks for the passkey once its button is pressed (#2635, ADR 0035
// amendment of 2026-12-31 on passkey pages): Pateat presses it itself when a link led there.
test("a managed browser confirms the person by their passkey on a page that a link opens", async () => {
  await managed(async (context) => {
    const pages: Record<string, string> = {
      "/login": `<form method="post" action="/home">
        <input id="account" name="account" autocomplete="username">
        <input id="password" name="password" type="password">
        <button id="login">Sign in</button>
      </form>`,
      "/home": `<p id="authenticated">Welcome</p><main><h1>Profile</h1>
        <a id="open" href="/confirm">Personal information</a></main>`,
      // It asks its server first, and its time counts down without a stop.
      "/confirm": `<main><a href="/home">Back to Your Profile</a>
        <h3>Verify it's you with your Passkey</h3>
        <p>Your browser will prompt you to verify with a passkey.</p>
        <p>You have <span id="left">300</span> seconds remaining.</p>
        <button type="button" id="verify">VERIFY</button>
        <p>Try another way? <span role="button" tabindex="0">See options</span></p></main>
        <output id="answer"></output><script>
        const id = new Uint8Array(${JSON.stringify([...Buffer.from(credentialId, "base64url")])});
        const left = document.querySelector("#left");
        setInterval(() => { left.textContent = Number(left.textContent) - 1; }, 200);
        document.querySelector("#verify").onclick = async () => {
          document.body.dataset.presses = Number(document.body.dataset.presses ?? 0) + 1;
          await fetch("/options");
          const publicKey = {
            challenge: new Uint8Array(32).fill(7),
            rpId: location.hostname,
            userVerification: "required",
            allowCredentials: [{ type: "public-key", id }],
          };
          document.querySelector("#answer").textContent = await navigator.credentials
            .get({ publicKey })
            .then((found) => JSON.stringify(found.toJSON()), (error) => error.name);
        };
      </script>`,
    };
    await context.route(`${site}/**`, (route) => {
      const { pathname } = new URL(route.request().url());
      const title = pathname === "/confirm" ? "Verify your identity" : "Synthetic";
      return route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><html lang="en"><meta charset="utf-8"><title>${title}</title>${pages[pathname] ?? ""}</html>`,
      });
    });
    const tab = await context.newPage();
    await tab.goto(`${site}/login`);
    await expect(tab.locator("#authenticated")).toBeVisible();
    const answer = tab.locator("#answer");
    // A link followed before the login is confirmed, or before the worker knows what the page that
    // holds it says and how it was reached, leads to a page that is left to the person.
    await loginConfirmed(context);
    await moneyKnown(context, "/home");
    await expect
      .poll(async () => {
        const last = (await keptInSession(context, "pateat.page-reach.v1"))?.[0]?.page;
        return last?.read === true ? last.path : undefined;
      })
      .toBe("/home");
    await tab.locator("#open").click();
    await expect(answer).toContainText(credentialId, { timeout: 20_000 });
    checkSigned(await answer.textContent(), site);
    await expect(tab.locator("body")).toHaveAttribute("data-presses", "1");
  });
});
