import {
  DUMMY_VAULT_CATALOG,
  parseLoginRecipe,
  recipeStartSteps,
  type LoginAccountBinding,
  type LoginKeypadTarget,
  type LoginRecipe,
  type VaultCatalog,
} from "@pateat/contracts";
import type { LoginRecipeStart } from "./runtime/deps";

export const DEFAULT_PROBE_ORIGIN = "http://127.0.0.1:3847";
/** Bundled synthetic adapter. This is not a Bitwarden connection or a production grant. */
export function createProbeCatalog(): VaultCatalog {
  return structuredClone(DUMMY_VAULT_CATALOG);
}

const target = (value: string) => ({ by: "id" as const, value });
const PROBE_PATHS = [
  "/identity",
  "/single",
  "/delayed-result",
  "/rejection",
  "/unknown",
  "/credential-failure",
  "/identifier-failure",
  "/ambiguous",
  "/delayed",
  "/input-submit",
  "/change-submit",
  "/input-advance",
  "/spa-login",
  "/dialog",
  "/slow-button",
  "/text-submit",
  "/enter-submit",
  "/variants",
  "/passkey",
  "/totp",
  "/totp-typed",
  "/sent-code",
  "/sent-link",
  "/identifier-first",
  "/identifier-swap",
  "/method-choice",
  "/method-choice-named",
  "/shared-input",
  "/keypad",
  "/keypad-position",
  "/characters",
];
/**
 * Where every synthetic recipe starts, which a fixture document watches for. The
 * `/sent-link` start is listed only for a probe item without a password, the one item that
 * takes its `sent` route (ADR 0092, delivery 8), so a probe of any other item keeps every
 * other start within the wire's bound of 32.
 */
export function probeStarts(origin: string, noPassword = false): LoginRecipeStart[] {
  const paths = noPassword ? PROBE_PATHS : PROBE_PATHS.filter((path) => path !== "/sent-link");
  return paths.map((path) => {
    const recipe = probeRecipe(origin, path)!;
    return { path: recipe.steps[0]!.path, steps: recipeStartSteps(recipe) };
  });
}
/**
 * Two identifier sets on one page (ADR 0027): a contract number, which the demo account
 * has no mapping for, or a branch and account number. Only the second variant fits it.
 */
function variantsRecipe(origin: string, path: string): LoginRecipe {
  const set = (slots: string[]) => ({
    slots,
    steps: [
      {
        kind: "fill" as const,
        path,
        fields: slots.map((slot) => ({ slot, target: target(slot) })),
      },
      { kind: "click" as const, path, target: target("login"), purpose: "submit" as const },
    ],
  });
  const contract = set(["contract", "password"]);
  return parseLoginRecipe({
    version: 1,
    id: "demo-variants",
    revision: 1,
    origin,
    pageKind: "sign-in",
    ...contract,
    alternatives: [set(["branch", "account", "password"])],
    completion: [{ target: target("authenticated") }],
    rejection: target("rejected"),
    maxSubmissions: 1,
  });
}
/**
 * A password page followed by an authenticator app code page (ADR 0027): the `totp`
 * handler fills the code into `#code` and clicks `#verify`. With `typed`, the code page
 * shows no button and submits the code on its last digit, and the handler has no button
 * (ADR 0027 amendment of 2026-10-23).
 */
function totpRecipe(origin: string, path: string, typed = false): LoginRecipe {
  return parseLoginRecipe({
    version: 1,
    id: typed ? "demo-totp-typed" : "demo-totp",
    revision: 1,
    origin,
    pageKind: "sign-in",
    slots: ["password"],
    steps: [
      { kind: "fill", path, fields: [{ slot: "password", target: target("password") }] },
      { kind: "click", path, target: target("login"), purpose: "submit" },
    ],
    handlers: [
      {
        kind: "totp",
        path: "/totp-code",
        field: target("code"),
        ...(typed ? {} : { target: target("verify") }),
      },
    ],
    completion: [{ target: target("authenticated") }],
    rejection: target("rejected"),
    maxSubmissions: 1,
  });
}
/**
 * A password page followed by a page that asks for a code sent by email (ADR 0092): the
 * `sent-code` handler types the code the login's wait on the paired service brings into
 * `#code` and clicks `#verify`.
 */
function sentCodeRecipe(origin: string, path: string): LoginRecipe {
  return parseLoginRecipe({
    version: 1,
    id: "demo-sent-code",
    revision: 1,
    origin,
    pageKind: "sign-in",
    slots: ["password"],
    steps: [
      { kind: "fill", path, fields: [{ slot: "password", target: target("password") }] },
      { kind: "click", path, target: target("login"), purpose: "submit" },
    ],
    handlers: [
      {
        kind: "sent-code",
        path: "/sent-code-page",
        field: target("code"),
        target: target("verify"),
        channel: "email",
      },
      // The app's code page a site may show next, in the same document and with the same button.
      {
        kind: "totp",
        path: "/sent-code-app",
        field: target("code"),
        target: target("verify"),
      },
    ],
    completion: [{ target: target("authenticated") }],
    rejection: target("rejected"),
    maxSubmissions: 1,
  });
}
/**
 * An email-only page whose Continue makes the site email a sign-in link (ADR 0092, delivery
 * 8): the `sent` route types the `username` into `#email` and presses `#continue`, and the
 * page after it only says a link was sent (a `link` handler), where the login opens the link
 * its wait brings.
 */
function sentLinkRecipe(origin: string, path: string): LoginRecipe {
  return parseLoginRecipe({
    version: 1,
    id: "demo-sent-link",
    revision: 1,
    origin,
    pageKind: "sign-in",
    slots: ["username"],
    steps: [
      { kind: "fill", path, fields: [{ slot: "username", target: target("email") }] },
      { kind: "click", path, target: target("continue"), purpose: "submit" },
    ],
    sent: { path, target: target("continue") },
    handlers: [{ kind: "link", path: "/sent-link-page" }],
    completion: [{ target: target("authenticated") }],
    maxSubmissions: 1,
  });
}
/**
 * An identifier-first form (ADR 0013): Next hides the account form and shows the password
 * form in the same document and on the same path, so only the password form's elements
 * confirm the advance. With `swap`, one button is both Next and Sign in, and the account
 * view keeps the password input hidden for the browser to fill (`/identifier-swap`).
 */
function identifierFirstRecipe(origin: string, path: string, swap = false): LoginRecipe {
  return parseLoginRecipe({
    version: 1,
    id: swap ? "demo-identifier-swap" : "demo-identifier-first",
    revision: 1,
    origin,
    pageKind: "sign-in",
    slots: ["account", "password"],
    steps: [
      { kind: "fill", path, fields: [{ slot: "account", target: target("account") }] },
      { kind: "click", path, target: target("next"), purpose: "advance" },
      { kind: "fill", path, fields: [{ slot: "password", target: target("password") }] },
      { kind: "click", path, target: target(swap ? "next" : "login"), purpose: "submit" },
    ],
    completion: [{ target: target("authenticated") }],
    rejection: target("rejected"),
    maxSubmissions: 2,
  });
}
/**
 * An identifier-first form whose Next asks, in the same document and on the same path, how
 * to confirm the sign-in (ADR 0048): the `password` handler presses "Password", which shows
 * the password form that the route's next steps fill and submit.
 */
function methodChoiceRecipe(origin: string, path: string): LoginRecipe {
  return parseLoginRecipe({
    ...identifierFirstRecipe(origin, path),
    id: "demo-method-choice",
    handlers: [{ kind: "password", path, target: target("choose-password") }],
  });
}
/**
 * The same choice where both buttons are links to `#` that read "Select", told apart only
 * by their accessible names (ADR 0048 amendment of 2026-10-19): the handler names the
 * password one by its name.
 */
function namedMethodChoiceRecipe(origin: string, path: string): LoginRecipe {
  return parseLoginRecipe({
    ...identifierFirstRecipe(origin, path),
    id: "demo-method-choice-named",
    handlers: [
      { kind: "password", path, target: { by: "accessible-name", value: "Select Password." } },
    ],
  });
}
/**
 * Two fields of one step whose different locators name the same input: the step must
 * fail before it fills anything, since the second value would replace the first.
 */
function sharedInputRecipe(origin: string, path: string): LoginRecipe {
  return parseLoginRecipe({
    version: 1,
    id: "demo-shared-input",
    revision: 1,
    origin,
    pageKind: "sign-in",
    slots: ["account", "password"],
    steps: [
      {
        kind: "fill",
        path,
        fields: [
          { slot: "account", target: target("account") },
          { slot: "password", target: { by: "name", value: "password" } },
        ],
      },
      { kind: "click", path, target: target("login"), purpose: "submit" },
    ],
    completion: [{ target: target("authenticated") }],
    rejection: target("rejected"),
    maxSubmissions: 1,
  });
}
/**
 * A read-only password input that takes its characters only from the page's shuffled
 * software keyboard, which `keypad` names (ADR 0067).
 */
function keypadRecipe(origin: string, path: string, keypad: LoginKeypadTarget): LoginRecipe {
  return parseLoginRecipe({
    version: 1,
    id: `demo-${path.slice(1)}`,
    revision: 1,
    origin,
    pageKind: "sign-in",
    slots: ["password"],
    steps: [
      {
        kind: "fill",
        path,
        fields: [{ slot: "password", target: target("password"), keypad }],
      },
      { kind: "click", path, target: target("login"), purpose: "submit" },
    ],
    completion: [{ target: target("authenticated") }],
    rejection: target("rejected"),
    maxSubmissions: 1,
  });
}
/**
 * A page that asks for three chosen characters of the password and three of a Hidden field,
 * each in its own input or select under the position it names (ADR 0091).
 */
function charactersRecipe(origin: string, path: string): LoginRecipe {
  return parseLoginRecipe({
    version: 1,
    id: "demo-characters",
    revision: 1,
    origin,
    pageKind: "sign-in",
    slots: ["password", "security-code"],
    steps: [
      {
        kind: "fill",
        path,
        fields: [
          { slot: "password", target: target("pw1"), characters: 3 },
          { slot: "security-code", target: target("code1"), characters: 3 },
        ],
      },
      { kind: "click", path, target: target("login"), purpose: "submit" },
    ],
    completion: [{ target: target("authenticated") }],
    rejection: target("rejected"),
    maxSubmissions: 1,
  });
}
export function probeRecipe(origin: string, path: string): LoginRecipe | undefined {
  if (!PROBE_PATHS.includes(path)) return undefined;
  if (path === "/characters") return charactersRecipe(origin, path);
  if (path === "/keypad") return keypadRecipe(origin, path, target("keypad"));
  // From the input up through its label to the form, then the form's second child.
  if (path === "/keypad-position")
    return keypadRecipe(origin, path, { by: "position", value: "2:1" });
  if (path === "/method-choice") return methodChoiceRecipe(origin, path);
  if (path === "/method-choice-named") return namedMethodChoiceRecipe(origin, path);
  if (path === "/shared-input") return sharedInputRecipe(origin, path);
  if (path === "/variants") return variantsRecipe(origin, path);
  if (path === "/totp" || path === "/totp-typed")
    return totpRecipe(origin, path, path === "/totp-typed");
  if (path === "/sent-code") return sentCodeRecipe(origin, path);
  if (path === "/sent-link") return sentLinkRecipe(origin, path);
  if (path === "/identifier-first") return identifierFirstRecipe(origin, path);
  if (path === "/identifier-swap") return identifierFirstRecipe(origin, path, true);
  if (path === "/credential-failure" || path === "/identifier-failure") {
    const identifier = path === "/identifier-failure";
    return parseLoginRecipe({
      version: 1,
      id: `demo-${path.slice(1)}`,
      revision: 1,
      origin,
      pageKind: "sign-in",
      slots: identifier ? ["account", "password"] : ["password"],
      steps: identifier
        ? [
            { kind: "fill", path, fields: [{ slot: "account", target: target("account") }] },
            { kind: "click", path, target: target("next"), purpose: "advance" },
            { kind: "fill", path, fields: [{ slot: "password", target: target("password") }] },
            { kind: "click", path, target: target("login"), purpose: "submit" },
          ]
        : [
            { kind: "fill", path, fields: [{ slot: "password", target: target("password") }] },
            { kind: "click", path, target: target("login"), purpose: "submit" },
          ],
      completion: [{ target: target("authenticated") }],
      // Deliberately no rejection marker: these pages exercise the local failure signs.
      maxSubmissions: identifier ? 2 : 1,
    });
  }
  const multi = path === "/identity";
  const inputAdvance = path === "/input-advance";
  const inputSubmit = path === "/input-submit" || path === "/change-submit";
  return parseLoginRecipe({
    version: 1,
    id: `demo-${path.slice(1)}`,
    revision: 1,
    origin,
    pageKind: "sign-in",
    slots: multi
      ? ["branch", "account", "password"]
      : inputAdvance
        ? ["account", "password"]
        : ["password"],
    steps: inputAdvance
      ? [
          {
            kind: "fill",
            path,
            fields: [{ slot: "account", target: target("account") }],
            effect: "advance",
            event: "input",
          },
          {
            kind: "wait",
            path: "/password",
            target: target("password"),
            present: true,
            timeoutMs: 3000,
          },
          {
            kind: "fill",
            path: "/password",
            fields: [{ slot: "password", target: target("password") }],
          },
          { kind: "click", path: "/password", target: target("login"), purpose: "submit" },
        ]
      : inputSubmit
        ? [
            {
              kind: "fill",
              path,
              fields: [{ slot: "password", target: target("password") }],
              effect: "submit",
              event: path === "/change-submit" ? "change" : "input",
            },
          ]
        : multi
          ? [
              {
                kind: "fill",
                path,
                fields: [
                  { slot: "branch", target: target("branch") },
                  { slot: "account", target: target("account") },
                ],
              },
              { kind: "assert", path, target: target("next"), present: true },
              { kind: "click", path, target: target("next"), purpose: "advance" },
              {
                kind: "wait",
                path: "/password",
                target: target("password"),
                present: true,
                timeoutMs: 3000,
              },
              {
                kind: "fill",
                path: "/password",
                fields: [{ slot: "password", target: target("password") }],
              },
              { kind: "click", path: "/password", target: target("login"), purpose: "submit" },
            ]
          : [
              ...(path === "/delayed"
                ? [
                    {
                      kind: "wait",
                      path,
                      target: target("password"),
                      present: true,
                      timeoutMs: 5000,
                    },
                  ]
                : []),
              {
                kind: "fill",
                path,
                fields: [
                  {
                    slot: "password",
                    target:
                      path === "/ambiguous"
                        ? { by: "name", value: "password" }
                        : target("password"),
                  },
                ],
              },
              // A form without a button is submitted by Enter in its field (ADR 0064).
              path === "/enter-submit"
                ? {
                    kind: "click",
                    path,
                    target: target("password"),
                    purpose: "submit",
                    press: "enter",
                  }
                : {
                    kind: "click",
                    path,
                    target:
                      path === "/text-submit" ? { by: "text", value: "Log in" } : target("login"),
                    purpose: "submit",
                  },
            ],
    completion: [{ target: target("authenticated") }],
    rejection: target("rejected"),
    ...(path === "/single" ? { accountSwitch: { by: "text", value: "Use another account" } } : {}),
    // The start page's passkey sign-in button (ADR 0027).
    ...(path === "/passkey" ? { passkey: { path, target: target("passkey") } } : {}),
    maxSubmissions: multi || inputAdvance ? 2 : 1,
  });
}
export type ProbeAccount = {
  connectionId: string;
  itemId: string;
  slots: { slot: string; fieldId: string }[];
};
/** The bundled demo item. A configured probe account replaces it as one explicit binding. */
export const DEMO_PROBE_ACCOUNT: ProbeAccount = {
  connectionId: "demo-personal",
  itemId: "primary",
  slots: [
    { slot: "branch", fieldId: "branch" },
    { slot: "account", fieldId: "username" },
    { slot: "password", fieldId: "password" },
    { slot: "security-code", fieldId: "security-code" },
  ],
};
/** The account's mappings for `slots`, the slots of the route a login tries. */
export function probeBinding(
  recipe: LoginRecipe,
  account: ProbeAccount,
  slots: readonly string[],
): LoginAccountBinding {
  return {
    origin: recipe.origin,
    connectionId: account.connectionId,
    itemId: account.itemId,
    // A route slot without an explicit mapping fails plan resolution; nothing is guessed.
    slots: account.slots.filter((entry) => slots.includes(entry.slot)),
  };
}
/**
 * Synthetic origin grant for the loopback fixture only. Live provider URI matching
 * supplies production origins; this never derives an origin from vault data. A bundled
 * demo item also gets a synthetic TOTP field in the copy, which a `totp` handler fills
 * (ADR 0027), and a synthetic Hidden field, whose chosen characters a page asks for (ADR
 * 0091).
 */
export function grantProbeOrigin(
  catalog: VaultCatalog,
  origin: string,
  account: Pick<ProbeAccount, "connectionId" | "itemId">,
): VaultCatalog {
  const granted = structuredClone(catalog);
  const connection = granted.connections.find((entry) => entry.id === account.connectionId);
  const item = connection?.items.find((entry) => entry.id === account.itemId);
  if (item && !item.allowedOrigins.includes(origin)) item.allowedOrigins.push(origin);
  if (connection?.provider === "dummy" && item && !item.fields.some((field) => field.id === "totp"))
    item.fields.push({ id: "totp", label: "TOTP", name: null, kind: "otp" });
  if (
    connection?.provider === "dummy" &&
    item &&
    !item.fields.some((field) => field.id === "security-code")
  )
    item.fields.push({
      id: "security-code",
      label: "Security Code",
      name: "Security Code",
      kind: "hidden",
    });
  return granted;
}

/** Resolve one allowed field at a time; no values enter recipes, metadata or status. */
export function resolveDummyField(
  fieldId: string,
  options: { code?: true } = {},
): string | undefined {
  // Only the synthetic TOTP field answers a code request.
  if (options.code && fieldId !== "totp") return undefined;
  if (fieldId === "branch") return "007";
  if (fieldId === "username") return "00001234";
  if (fieldId === "password") return "Pateat-synthetic-only!";
  if (fieldId === "security-code") return "86420";
  // A fixed synthetic code; the probe vault holds no TOTP secret.
  if (fieldId === "totp") return "012345";
  return undefined;
}
