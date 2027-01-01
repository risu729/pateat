// The shared setup of the tests of an authenticator app's code, and of a field whose typing may
// send the page, on a verification page after the login (ADR 0035 amendment of 2026-12-31).
import { parseLoginRecipe, type LoginOperation } from "@pateat/contracts";
import { noMoneySigns } from "../../page/money-signs";
import { sessionValue } from "../../storage";
import { createPageMoney, PAGE_MONEY_KEY } from "../page-money";
import type { createBrowserFake } from "./browser-fake";
import type { confirmationFixture } from "./confirmation-fixture";

export function appCodeFixture(
  fake: ReturnType<typeof createBrowserFake>,
  base: ReturnType<typeof confirmationFixture>,
) {
  const { origin, sender, target, popup, confirmations, cached, authenticated } = base;
  const { configure, announce, settled, sessionKey } = base;
  type H = Awaited<ReturnType<typeof authenticated>>["h"];

  const step = (slot: string, extra: Record<string, unknown> = {}) => ({
    kind: "fill" as const,
    path: "/confirm",
    fields: [{ slot, target: target(slot === "totp" ? "code" : slot) }],
    ...extra,
  });
  const recipeOf = (slots: string[], steps: Record<string, unknown>[]) =>
    parseLoginRecipe({
      ...cached(),
      slots,
      // A field whose own event sends the page has no button beside it.
      steps: steps.some((entry) => "event" in entry) ? steps : [...steps, cached().steps[1]!],
    });
  /** A page that asks for the code alone. */
  const codeOnly = (path = "/confirm") => {
    const recipe = recipeOf(["totp"], [step("totp")]);
    return { ...recipe, steps: recipe.steps.map((entry) => ({ ...entry, path })) };
  };
  /** One that asks for the password and the code in one form. */
  const both = () =>
    recipeOf(
      ["password", "totp"],
      [step("password", { fields: [...step("password").fields, ...step("totp").fields] })],
    );
  /** What went into the page, by operation. */
  const typed = () =>
    confirmations().map(({ values }) => values.map(({ slot, value }) => `${slot} ${value}`));

  /** The documents of the login's site report the person's presses. */
  const moneyPages = () => ({ pageMoney: createPageMoney(sessionValue(PAGE_MONEY_KEY)) });

  type Live = Parameters<typeof authenticated>[0];
  /** The item makes a code, unless `totp` is false; each read makes another. */
  function vault(h: H, totp = true) {
    const handle = h.store.handle.getMockImplementation()!;
    h.store.handle.mockImplementation(async () => {
      const response = await handle();
      if (totp && response.ok)
        response.catalog.connections[0]!.items[0]!.fields.push({
          id: "login.totp-code",
          label: "TOTP",
          name: null,
          kind: "hidden",
        });
      return response;
    });
    let made = 0;
    h.fields.mockImplementation(async ({ fieldId }) =>
      fieldId === "login.totp-code"
        ? `10000${++made}`
        : fieldId === "login.username"
          ? "holder@mail.example"
          : "synthetic-secret",
    );
    return h;
  }
  /** A confirmed login of that item. */
  async function signedIn({ totp = true, ...live }: Live & { totp?: boolean } = {}) {
    const setup = await authenticated({
      username: true,
      ...moneyPages(),
      ...live,
    });
    vault(setup.h, totp);
    return setup;
  }
  const show = (h: H, ...recipes: ReturnType<typeof recipeOf>[]) => {
    configure(h, recipes[0]);
    h.recipes.routes.mockResolvedValue(recipes);
    h.recipes.recipe.mockImplementation(async (_origin, path) =>
      recipes.find((recipe) => recipe.steps[0]!.path === path),
    );
    fake.state.present = new Set(["password", "code", "login"]);
  };
  /** How the fill of the tab's page ended, as the popup shows it. */
  const ended = async (h: H) => {
    const status = (await h.login.handle(
      { version: 1, type: "login.status.get", tabId: 1, pageOrigin: origin },
      popup,
    )) as { page?: { reason?: string } };
    return status.page?.reason;
  };
  /** Has the worker allow the operation as the page does just before it types. */
  const authorize = (h: H, { attemptId, operationId }: LoginOperation, documentId: string) =>
    h.login.handle(
      {
        version: 1,
        type: "login.operation.authorize",
        token: "synthetic-token",
        attemptId,
        operationId,
      },
      sender({ url: fake.state.pageUrl, documentId }),
    );

  const sending = () =>
    recipeOf(["password"], [step("password", { effect: "submit", event: "input" })]);
  /** The tab shows `path` in a new document, as after each load. */
  let loads = 0;
  async function load(h: H, path = "/confirm", tabId = 1) {
    fake.state.pageUrl = `${origin}${path}`;
    fake.state.tabUrls[tabId] = fake.state.pageUrl;
    fake.state.observedPath = path;
    const documentId = `load-${++loads}`;
    await announce(h, {
      documentId,
      url: fake.state.pageUrl,
      tab: { id: tabId, incognito: false },
    });
    await settled(h);
    return documentId;
  }
  /** The person presses something on the page `documentId` shows at `path`. */
  const press = (h: H, documentId: string, path: string, tabId = 1) =>
    h.login.handle(
      {
        version: 1,
        type: "login.document.page-money",
        path,
        signs: noMoneySigns,
        pressed: true,
      },
      sender({ url: `${origin}${path}`, documentId, tab: { id: tabId, incognito: false } }),
    );
  const kept = () => (fake.state.session[sessionKey] as { typed: unknown[] }).typed;

  return {
    moneyPages,
    step,
    recipeOf,
    codeOnly,
    both,
    typed,
    vault,
    signedIn,
    show,
    ended,
    authorize,
    sending,
    load,
    press,
    kept,
  };
}
