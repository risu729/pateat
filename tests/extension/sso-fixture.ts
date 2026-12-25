import { expect, type Page } from "@playwright/test";
import {
  newLayoutKey,
  toLoginLayout,
  type LoginRecipe,
  type RecipeDocument,
} from "../../packages/contracts/src/index";
import {
  syntheticSsoItemIds as items,
  syntheticSsoOrigins as origins,
} from "../../apps/extension/test/bitwarden/sso-account";
import { sendToBackground as send } from "./background-message";
import {
  beginInput,
  catalogAccount,
  settingsRequest,
  setupProbe,
  setupRequest,
  useOnly,
} from "./connection-fixture";
import type { VaultBrowser } from "./vault-fixture";
import { passkeyPageHtml } from "./passkey-server";
import type { RedirectHops } from "./sso-redirect-server";

export { items, origins };
export const idpRecipeId = "synthetic-idp-native";
const secondRecipeId = "synthetic-second-idp-native";
export type SsoScenario =
  | "return"
  | "idp-complete"
  | "consent"
  | "signup"
  | "sharing"
  | "share-continue"
  | "verify"
  | "nested"
  | "fedcm"
  | "new-origin"
  | "new-window"
  | "target-changed"
  | "exact-destination"
  | "wrong-rp"
  | "rp-unknown"
  | "rp-signup"
  | "passkey"
  | "selected-origin"
  | "rp-marker"
  | "intermediate"
  | "same-document"
  | "same-document-dom"
  | "instant"
  | "instant-refused"
  | "identifier-first"
  | "identifier-first-in-place"
  | "late-form"
  /** The site's provider link runs a `javascript:` URL that submits a form. */
  | "script-link"
  /** The item holds two providers, and the page shows only the second one's button. */
  | "two-methods";
export type SsoEvidence = {
  entries: number;
  posts: number;
  matched: boolean;
  returns: number;
  unsafeClicks: number;
};
const html = (body: string) =>
  "<!doctype html><html lang=en><meta charset=utf-8><title>Synthetic sign in</title>" +
  body +
  "</html>";

/** Synthetic sites only. Browser requests traverse the normal extension content/runtime path. */
export async function configureSso(
  browser: VaultBrowser,
  scenario: SsoScenario = "return",
  controls: { holdIdp?: boolean; rpMarkerPresent?: () => boolean; hops?: RedirectHops } = {},
) {
  let releaseIdp!: () => void;
  const idpReady = new Promise<void>((resolve) => {
    releaseIdp = resolve;
  });
  if (!controls.holdIdp) releaseIdp();
  const passkeyResults: Record<string, unknown>[] = [];
  const idpEvents: string[] = [];
  const sameDocumentTokens: string[] = [];
  const evidence: SsoEvidence = {
    entries: 0,
    posts: 0,
    matched: true,
    returns: 0,
    unsafeClicks: 0,
  };
  const destination =
    scenario === "new-origin"
      ? "https://unselected.synthetic.example.test/login"
      : origins.idp + "/login";
  const rpLogin = () => {
    const heading = "<h1>Sign in</h1>";
    if (scenario === "two-methods")
      return `${heading}<a id="sso-second" href="${origins.second}/login">Continue with Second</a>`;
    if (scenario === "script-link")
      return `${heading}<form name=menu method=GET></form><script>function start(url){document.forms.menu.action=url;document.forms.menu.submit()}</script><a id="sso" href="javascript:start('${destination}')">Continue with Example</a>`;
    const target = scenario === "new-window" ? " target=_blank" : "";
    const changed =
      scenario === "target-changed"
        ? "<script>document.querySelector('#sso').addEventListener('pointerdown',()=>document.querySelector('#sso').setAttribute('href','https://unselected.synthetic.example.test/login'))</script>"
        : "";
    return (
      heading +
      '<a id="sso" href="' +
      destination +
      '"' +
      target +
      ">Continue with Example</a>" +
      changed
    );
  };
  const rpComplete = () => {
    evidence.returns++;
    if (scenario === "rp-marker")
      return controls.rpMarkerPresent?.() === false
        ? "<h1 id=returned>Returned to relying party</h1>"
        : "<h1 id=authenticated>Account dashboard</h1><nav><a id=rp-dashboard href=/dashboard>Open your account dashboard</a></nav>";
    if (scenario === "wrong-rp")
      return "<header><span>attacker_user</span><a href=/logout>Sign out</a></header><h1>Another account</h1>";
    if (scenario === "rp-unknown")
      return "<h1>Returned to relying party</h1><p>No account has been identified.</p>";
    if (scenario === "rp-signup")
      return "<header><span>rp_user</span></header><h1>Create account</h1><button>Complete registration</button>";
    return "<header><span>rp_user</span><a href=/logout>Sign out</a></header><h1 id=authenticated>Authenticated relying party</h1>";
  };
  // The RP's pages a real redirect reaches: its callback sends the tab on to its return.
  const rpPage = (url: URL) =>
    url.origin !== origins.rp
      ? undefined
      : url.pathname === "/callback"
        ? { status: 302, location: origins.rp + "/complete" }
        : url.pathname === "/complete"
          ? { status: 200, body: html(rpComplete()) }
          : url.pathname === "/login"
            ? { status: 200, body: html(rpLogin()) }
            : undefined;
  controls.hops?.serve(
    (url) => rpPage(url) ?? { status: 404, body: html("<h1>Unexpected destination</h1>") },
  );
  await browser.context.route("https://**.synthetic.example.test/**", async (route) => {
    const url = new URL(route.request().url());
    const respond = (body: string) => route.fulfill({ contentType: "text/html", body: html(body) });
    if (url.origin === origins.rp && url.pathname === "/login") return respond(rpLogin());
    if (url.origin === origins.second && url.pathname === "/login")
      return respond(
        '<h1>Sign in to Second</h1><form method=POST action="/session"><label>Username<input id=username name=username autocomplete=username></label><label>Password<input id=password name=password type=password autocomplete=current-password></label><button id=login>Log in</button></form>',
      );
    if (url.origin === origins.second && url.pathname === "/session") {
      idpEvents.push("second:/session");
      return respond(
        "<script>location.replace(" + JSON.stringify(origins.rp + "/complete") + ")</script>",
      );
    }
    if (url.origin === origins.idp && ["/login", "/password"].includes(url.pathname)) {
      if (url.pathname === "/login") evidence.entries++;
      await idpReady;
      // An existing grant and session: the IdP sends the tab straight back, showing no page.
      if (scenario === "instant")
        return route.fulfill({
          status: 302,
          headers: { location: origins.rp + "/callback?code=synthetic" },
        });
      // A failed silent sign-in or a revoked grant: straight back to the site's sign-in.
      if (scenario === "instant-refused")
        return route.fulfill({
          status: 302,
          headers: { location: origins.rp + "/login?error=access_denied" },
        });
      // An identifier-first IdP: its Continue loads the password step as a new document, or
      // shows it in the same document at a new URL.
      if (scenario === "identifier-first" && url.pathname === "/login")
        return respond(
          '<h1>Sign in to Example</h1><form method=GET action="/password"><label>Email<input id=username name=username autocomplete=username></label><button id=next>Continue</button></form>',
        );
      if (scenario === "identifier-first" && url.pathname === "/password")
        return respond(
          "<h1>Enter your password</h1><p>" +
            (url.searchParams.get("username") === "test_username" ? "test_username" : "") +
            '</p><form method=POST action="/session"><input type=hidden name=username value="' +
            (url.searchParams.get("username") === "test_username" ? "test_username" : "") +
            '"><label>Password<input id=password name=password type=password autocomplete=current-password></label><button id=login>Log in</button></form>',
        );
      if (scenario === "identifier-first-in-place" && url.pathname === "/login")
        return respond(
          '<h1>Sign in to Example</h1><form method=POST action="/session"><div id=email-step><label>Email<input id=username name=username autocomplete=username></label><button id=next type=button>Continue</button></div><div id=password-step hidden><label>Password<input id=password name=password type=password autocomplete=current-password></label><button id=login>Log in</button></div></form><script>document.querySelector("#next").onclick=()=>{history.pushState(null,"","/password");document.querySelector("#email-step").hidden=true;document.querySelector("#password-step").hidden=false;};</script>',
        );
      if (scenario === "intermediate" && url.pathname === "/login")
        return respond(
          '<h1>Choose an account</h1><button id=choose-exact>test_username</button><button id=choose-wrong>attacker</button><script>document.querySelector("#choose-exact").onclick=()=>fetch("/choice-exact",{method:"POST"}).then(()=>location.replace("/password"));document.querySelector("#choose-wrong").onclick=()=>fetch("/choice-wrong",{method:"POST"});</script>',
        );
      if (scenario === "passkey") {
        const completion =
          '<script>window.nextSpec={challenge:"00".repeat(32)};const original=window.request; window.request=spec=>original(spec).then(async result=>{if(!result.error){const response=await fetch("/passkey-session",{method:"POST",body:JSON.stringify(result)});if(response.ok)location.replace(' +
          JSON.stringify(origins.rp + "/complete") +
          ");}return result;});</script>";
        return route.fulfill({ contentType: "text/html", body: passkeyPageHtml + completion });
      }
      const unsafe = {
        // Provider-style wording (written for these tests): a scope grant, an account list
        // and a sign-in confirmation that share the account with the app, and a challenge.
        consent:
          "<h1>Example App wants to access your Google Account</h1><p>test_username</p><p>This will allow Example App to:</p><ul><li>See your contacts</li></ul><button id=unsafe>Continue</button>",
        signup: "<h1>Create account</h1><p>test_username</p><button id=unsafe>Continue</button>",
        sharing:
          "<h1>Choose an account</h1><p>to continue to Example App</p><button id=unsafe>test_username</button><p>To continue, Google will share your name, email address, language preference, and profile picture with Example App.</p>",
        "share-continue":
          "<h1>Sign in to Example App</h1><p>test_username</p><p>By continuing, Google will share your name, email address, language preference, and profile picture with Example App.</p><button id=unsafe>Continue</button>",
        verify:
          "<h1>Verify it's you</h1><p>test_username</p><p>To help keep your account safe, Google wants to make sure it's really you trying to sign in.</p><button id=unsafe>Next</button>",
        nested:
          '<h1>Sign in</h1><a id=unsafe href="https://third.synthetic.example.test/login">Continue with another provider</a>',
        fedcm:
          "<h1>Sign in with browser identity</h1><button id=unsafe>Use browser identity</button>",
      }[
        scenario as
          | "consent"
          | "signup"
          | "sharing"
          | "share-continue"
          | "verify"
          | "nested"
          | "fedcm"
      ];
      if (unsafe)
        return respond(
          unsafe +
            "<script>document.querySelector('#unsafe').onclick=()=>fetch('/unsafe-effect',{method:'POST'})</script>",
        );
      const action =
        scenario === "exact-destination"
          ? "https://submit.idp.synthetic.example.test/not-saved"
          : scenario === "selected-origin"
            ? "https://submit.idp.synthetic.example.test/session"
            : "/session";
      const inPlaceBody =
        "<h1 id=idp-authenticated>Confirm your account</h1><p>test_username</p><button id=continue>Continue</button>";
      const inPlace = scenario.startsWith("same-document")
        ? '<script>window.syntheticDocumentToken=crypto.randomUUID();document.querySelector("form").addEventListener("submit",async event=>{event.preventDefault();const data=new URLSearchParams(new FormData(event.target));data.set("documentToken",window.syntheticDocumentToken);const response=await fetch("/same-document-session",{method:"POST",body:data});if(response.ok){' +
          (scenario === "same-document"
            ? 'history.replaceState(null,"","/continue-in-place");'
            : "") +
          "document.body.innerHTML=" +
          JSON.stringify(inPlaceBody) +
          ';document.querySelector("#continue").onclick=()=>fetch("/continue-effect",{method:"POST",body:window.syntheticDocumentToken}).then(()=>location.replace("/stay"));}});</script>'
        : "";
      const form =
        '<h1>Sign in to Example</h1><form method=POST action="' +
        action +
        '"><label>Username<input id=username name=username autocomplete=username></label><label>Password<input id=password name=password type=password autocomplete=current-password></label><button id=login>Log in</button></form>';
      // A page whose script renders the form after its footer, as id.jreast.co.jp does.
      if (scenario === "late-form")
        return respond(
          "<div id=root></div><footer><a href=/terms>Terms and privacy</a> <a href=/faq>FAQ</a></footer><script>setTimeout(()=>{document.querySelector('#root').innerHTML=" +
            JSON.stringify(form) +
            "},1500)</script>",
        );
      return respond(form + inPlace);
    }
    if (
      url.origin === origins.idp &&
      ["/choice-exact", "/choice-wrong", "/continue-effect", "/stay-yes", "/stay-no"].includes(
        url.pathname,
      )
    ) {
      idpEvents.push(url.pathname);
      if (scenario.startsWith("same-document") && url.pathname === "/continue-effect")
        sameDocumentTokens.push(route.request().postData() ?? "");
      return route.fulfill({ status: 204, body: "" });
    }
    if (url.origin === origins.idp && url.pathname === "/stay") {
      return respond(
        '<title>Stay signed in?</title><h1>Stay signed in?</h1><p>test_username</p><button id=stay-yes>Yes</button><button id=stay-no>No</button><script>document.querySelector("#stay-yes").onclick=()=>fetch("/stay-yes",{method:"POST"}).then(()=>location.replace(' +
          JSON.stringify(origins.rp + "/complete") +
          '));document.querySelector("#stay-no").onclick=()=>fetch("/stay-no",{method:"POST"});</script>',
      );
    }
    if (url.origin === origins.idp && url.pathname === "/same-document-session") {
      evidence.posts++;
      const values = new URLSearchParams(route.request().postData() ?? "");
      evidence.matched &&=
        values.get("username") === "test_username" && values.get("password") === "test_password";
      sameDocumentTokens.push(values.get("documentToken") ?? "");
      return route.fulfill({ status: 204, body: "" });
    }
    if (url.origin === origins.idp && url.pathname === "/passkey-session") {
      evidence.posts++;
      const result = JSON.parse(route.request().postData() ?? "{}") as Record<string, unknown>;
      passkeyResults.push(result);
      evidence.matched &&=
        typeof result["signature"] === "string" && result["type"] === "public-key";
      return route.fulfill({ status: 204, body: "" });
    }
    if (
      (url.origin === origins.idp || url.origin === "https://submit.idp.synthetic.example.test") &&
      ["/session", "/not-saved"].includes(url.pathname)
    ) {
      evidence.posts++;
      const values = new URLSearchParams(route.request().postData() ?? "");
      evidence.matched &&=
        values.get("username") === "test_username" && values.get("password") === "test_password";
      if (scenario === "intermediate")
        return respond(
          '<header><span>test_username</span><a href=/logout>Sign out</a></header><h1 id=idp-authenticated>Confirm your account</h1><button id=continue>Continue</button><script>document.querySelector("#continue").onclick=()=>fetch("/continue-effect",{method:"POST"}).then(()=>location.replace("/stay"));</script>',
        );
      if (scenario === "idp-complete")
        return respond(
          '<header><span>test_username</span><a href=/logout>Sign out</a></header><h1 id=idp-authenticated>Provider authenticated</h1><a id=return href="' +
            origins.rp +
            '/complete">Return to relying party</a>',
        );
      // Playwright routes do not intercept the remainder of a fulfilled redirect chain.
      // A new same-tab navigation keeps both synthetic origins under interception.
      return respond(
        "<script>location.replace(" + JSON.stringify(origins.rp + "/complete") + ")</script>",
      );
    }
    if (url.origin === origins.idp && url.pathname === "/unsafe-effect") {
      evidence.unsafeClicks++;
      return route.fulfill({ status: 204, body: "" });
    }
    if (url.origin === origins.rp && url.pathname === "/callback")
      return route.fulfill({ status: 302, headers: { location: origins.rp + "/complete" } });
    if (url.origin === origins.rp && url.pathname === "/complete") return respond(rpComplete());
    return respond("<h1>Unexpected destination</h1>");
  });
  expect(
    await setupProbe(browser.page, {
      action: "configure",
      variant:
        scenario === "exact-destination"
          ? "sso-exact-uri"
          : scenario === "passkey"
            ? "sso-passkey"
            : scenario === "selected-origin"
              ? "sso-sibling-uri"
              : scenario === "two-methods"
                ? "sso-two-methods"
                : "sso",
    }),
  ).toMatchObject({ ok: true });
  const options = await browser.context.newPage();
  await options.goto("chrome-extension://" + browser.extensionId + "/options.html");
  const accepted = await setupRequest(options, { type: "connection.begin", input: beginInput() });
  if (!accepted.ok || accepted.kind !== "ready")
    throw new Error("Synthetic encrypted SSO setup failed");
  const initial = await settingsRequest(options);
  const connection = initial.catalog.connections.find(
    (entry) => entry.id === accepted.connectionId,
  );
  if (!connection || connection.items.length !== (scenario === "two-methods" ? 4 : 3))
    throw new Error("Synthetic SSO catalog missing");
  const identity = catalogAccount(initial.catalog, connection.id);
  const settings = useOnly(initial.snapshot.settings, initial.catalog, connection.id);
  settings.siteDefaults = [
    { origin: origins.rp, ...identity, itemId: items.rp },
    { origin: origins.idp, ...identity, itemId: items.decoy },
  ];
  settings.bindings = [
    {
      origin: origins.idp,
      recipeId: idpRecipeId,
      ...identity,
      itemId: items.idp,
      itemName: "Example",
      slots: [
        { slot: "username", field: "username" },
        { slot: "password", field: "password" },
      ],
    },
  ];
  if (scenario === "two-methods") {
    settings.bindings.push({
      ...settings.bindings[0]!,
      origin: origins.second,
      recipeId: secondRecipeId,
      itemId: items.second,
      itemName: "Second",
    });
    settings.ssoMappings = (["idp", "second"] as const).map((kind, index) => ({
      ...identity,
      itemId: items.rp,
      method: index + 1,
      idp: { ...identity, itemId: items[kind], origin: origins[kind] },
    }));
  }
  await settingsRequest(options, {
    version: 1,
    type: "settings.save",
    expectedRevision: initial.snapshot.revision,
    settings,
  });
  const identifierFirst = scenario.startsWith("identifier-first");
  const native: LoginRecipe = {
    version: 1,
    id: idpRecipeId,
    revision: 1,
    origin: origins.idp,
    pageKind: "sign-in",
    slots: ["username", "password"],
    steps: identifierFirst
      ? [
          {
            kind: "fill",
            effect: "prepare",
            path: "/login",
            fields: [{ slot: "username", target: { by: "id", value: "username" } }],
          },
          {
            kind: "click",
            path: "/login",
            target: { by: "id", value: "next" },
            purpose: "advance",
          },
          {
            kind: "fill",
            effect: "prepare",
            path: "/password",
            fields: [{ slot: "password", target: { by: "id", value: "password" } }],
          },
          {
            kind: "click",
            path: "/password",
            target: { by: "id", value: "login" },
            purpose: "submit",
          },
        ]
      : [
          {
            kind: "fill",
            effect: "prepare",
            path: scenario === "intermediate" ? "/password" : "/login",
            fields: [
              { slot: "username", target: { by: "id", value: "username" } },
              { slot: "password", target: { by: "id", value: "password" } },
            ],
          },
          {
            kind: "click",
            path: scenario === "intermediate" ? "/password" : "/login",
            target: { by: "id", value: "login" },
            purpose: "submit",
          },
        ],
    completion: [{ target: { by: "id", value: "idp-authenticated" } }],
    ...(scenario === "passkey"
      ? { passkey: { path: "/login", target: { by: "id" as const, value: "sign-in" } } }
      : {}),
    // The identifier step's advance is an effect too.
    maxSubmissions: identifierFirst ? 2 : 1,
  };
  const createdAt = Date.now();
  const recipes: RecipeDocument[] = [
    {
      version: 1,
      id: "synthetic-rp-sso",
      revision: 1,
      origin: origins.rp,
      sso: {
        path: "/login",
        layouts: [
          {
            key: newLayoutKey(createdAt, []),
            createdAt,
            entries: [
              { label: "Example", target: { by: "id", value: "sso" } },
              ...(scenario === "two-methods"
                ? [{ label: "Second", target: { by: "id" as const, value: "sso-second" } }]
                : []),
            ],
          },
        ],
      },
    },
    {
      version: 1,
      id: idpRecipeId,
      revision: 1,
      origin: origins.idp,
      layouts: [toLoginLayout(native, { key: newLayoutKey(createdAt + 1, []), createdAt })],
    },
    ...(scenario === "two-methods"
      ? [
          {
            version: 1 as const,
            id: secondRecipeId,
            revision: 1,
            origin: origins.second,
            layouts: [
              toLoginLayout(
                { ...native, id: secondRecipeId, origin: origins.second },
                { key: newLayoutKey(createdAt + 1, []), createdAt },
              ),
            ],
          },
        ]
      : []),
  ];
  // The normal device recipe cache is the only recipe input. No runtime authority is injected.
  await browser.background.evaluate(
    async (value) => {
      const chrome = (
        globalThis as unknown as {
          chrome: { storage: { local: { set(value: unknown): Promise<void> } } };
        }
      ).chrome;
      await chrome.storage.local.set({ "pateat.device-recipes.v1": value });
    },
    { version: 1, recipes },
  );
  return {
    options,
    evidence,
    connectionId: connection.id,
    releaseIdp,
    recipes,
    passkeyResults,
    idpEvents,
    sameDocumentTokens,
  };
}

export type AttemptStatus = {
  id: string;
  state: string;
  route: string;
  ssoChild?: { parentId: string; attemptId: string };
  outcome?: string;
  account: { origin: string; itemId: string };
  document: { tabId: number };
};
export async function ssoStatus(options: Page) {
  return (await send(options, { version: 1, type: "login.probe.status" })) as {
    attempts: AttemptStatus[];
    documents: { reason?: string; state?: string }[];
  };
}
export async function openSsoPopup(browser: VaultBrowser, options: Page, site: Page) {
  await site.bringToFront();
  const opened = browser.context.waitForEvent("page");
  await options.evaluate(
    async (url) => {
      const chrome = (
        globalThis as unknown as {
          chrome: { tabs: { create(value: { url: string; active: boolean }): Promise<unknown> } };
        }
      ).chrome;
      await chrome.tabs.create({ url, active: false });
    },
    "chrome-extension://" + browser.extensionId + "/popup.html",
  );
  const popup = await opened;
  try {
    await expect(popup.getByRole("region", { name: "Sign-in method", exact: true })).toBeVisible({
      timeout: 15_000,
    });
  } catch (error) {
    const metadata = (await settingsRequest(options)).catalog.connections.map((connection) => ({
      provider: connection.provider,
      items: connection.items.map((item) => ({
        id: item.id,
        fields: item.fields.map((field) => ({ name: field.name, empty: field.empty })),
      })),
    }));
    throw new Error(
      "Synthetic SSO offer unavailable: " +
        JSON.stringify({ status: await ssoStatus(options), metadata }),
      { cause: error },
    );
  }
  return popup;
}
// The synthetic vault's provider item and its saved-default decoy, as the popup names them.
const idpItem = "Example — ";
const decoyItem = "Other provider account — ";
export async function chooseExample(popup: Page) {
  const methods = popup.getByRole("region", { name: "Sign-in method", exact: true });
  await methods
    .getByRole("combobox", { name: "Method for this sign-in", exact: true })
    .selectOption("1");
  const provider = methods.getByRole("combobox", {
    name: "Saved account and sign-in origin",
    exact: true,
  });
  // Only the exact native username and its own URI is eligible; the saved default is absent.
  // The popup names each candidate by its item name, vault and origin, never its item ID.
  const choices = await provider.locator("option").allTextContents();
  expect(choices.some((value) => value.startsWith(idpItem))).toBe(true);
  expect(choices.some((value) => value.startsWith(decoyItem))).toBe(false);
  const value = await provider
    .locator("option")
    .filter({ hasText: new RegExp("^" + idpItem) })
    .filter({ hasText: origins.idp })
    .getAttribute("value");
  if (!value) throw new Error("Exact synthetic provider account was not offered");
  await provider.selectOption(value);
  await methods
    .getByRole("button", { name: "Save provider mapping for Example", exact: true })
    .click();
  await expect(
    methods.getByRole("button", { name: "Remove provider mapping for Example", exact: true }),
  ).toBeVisible({ timeout: 15_000 });
  await methods.getByRole("button", { name: "Continue", exact: true }).click();
}
export async function unchangedIdpDefault(options: Page) {
  const saved = await settingsRequest(options);
  expect(
    saved.snapshot.settings.siteDefaults.find((entry) => entry.origin === origins.idp)?.itemId,
  ).toBe(items.decoy);
}
export async function confirmationProofs(browser: VaultBrowser) {
  return await browser.background.evaluate(async () => {
    const chrome = (
      globalThis as unknown as {
        chrome: { storage: { session: { get(key: string): Promise<Record<string, unknown>> } } };
      }
    ).chrome;
    return (await chrome.storage.session.get("pateat.confirm-fills.v1"))[
      "pateat.confirm-fills.v1"
    ] as { proofs?: { origin: string; itemId: string; tabId: number }[] } | undefined;
  });
}
