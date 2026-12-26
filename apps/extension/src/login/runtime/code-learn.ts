import {
  handlerStartSteps,
  recipeSlots,
  runsLogin,
  sameLoginTarget,
  type LoginAccount,
  type LoginRecipe,
  type LoginTarget,
  type StartHandlerKind,
} from "@pateat/contracts";
import { browser } from "wxt/browser";
import { handlerReadiness } from "../wire";
import { report } from "./attempt";
import { askFor } from "./choice";
import { askedByPerson, codeStartsHeld } from "./code-start";
import { confirmCodeMayRun, type ConfirmCodePage } from "./confirm-code-account";
import { probeMode } from "./constants";
import { asksEveryTime } from "./entry-press";
import { judgedReads, routesOf, startsFor } from "./generation-scope";
import { handlerPlanMiss, signedInMiss } from "./handler-start";
import { recordFor } from "./hold";
import { readUsernames, showsNow } from "./markers";
import { askMoveJudge } from "./move-judge";
import { planFor } from "./plan";
import { reloginLimited } from "./relogin";
import type { Runtime } from "./state";
import type { LiveDocument } from "./types";

// A code page that opens without a sign-in step before it, on an origin whose recipe does not
// know the page (ADR 0049 amendment of 2026-12-25): the judge is asked about it as a login
// asks about an unknown code page, the service stores the page's handler, and the document
// announces itself again, so a login starts there by the rules of any code start.

/** The kinds of code handler a login may start at. */
export type CodeStartKind = Exclude<StartHandlerKind, "passkey">;

/** The login that would start on a code page, were its handler known. */
export type CodeStart = {
  recipe: LoginRecipe;
  account: Pick<LoginAccount, "origin" | "connectionId" | "itemId">;
};

/** Each layout of the origin's login recipes whose handler of `kind` is on the path. */
async function handled(
  rt: Runtime,
  origin: string,
  path: string,
  kind: CodeStartKind,
): Promise<{ recipe: LoginRecipe; entry: ReturnType<typeof handlerStartSteps>[number] }[]> {
  const recipes = await Promise.resolve(rt.recipes.handlers?.(origin, path) ?? []).catch(() => []);
  return recipes.flatMap((recipe) =>
    handlerStartSteps(recipe)
      .filter((entry) => entry.kind === kind && entry.step.path === path)
      .map((entry) => ({ recipe, entry })),
  );
}

/** Whether a login may start at the page's own handler of `kind`, whose code this is. */
export const startsLogin = async (
  rt: Runtime,
  { live }: ConfirmCodePage,
  kind: CodeStartKind,
): Promise<boolean> => (await handled(rt, live.document.origin, live.path, kind)).length > 0;

/** Whether the recipe types the account alone, so that what its site asks for next is open. */
const asksAccountAlone = (recipe: LoginRecipe): boolean => {
  const slots = recipeSlots(recipe);
  return slots.length === 1 && slots[0] === "username";
};

/**
 * The login recipe a code page is learned for: the one with a step on the page's path, or else
 * the origin's only one, or of several the only one that types the account alone, as a code is
 * asked for after it (amendment of 2026-12-26); in each of its layouts. A list's branches (ADR
 * 0028) are none, as no login starts in the middle of one. None where several would do, and on a
 * path a `confirm` or `unclear` recipe starts on (ADR 0035).
 */
async function layoutsFor(rt: Runtime, origin: string, path: string): Promise<LoginRecipe[]> {
  const routes = (await routesOf(rt, origin)) ?? [];
  if (routes.some((recipe) => !runsLogin(recipe) && recipe.steps[0]?.path === path)) return [];
  const own = await Promise.all(
    routes
      .filter(runsLogin)
      .map(async (recipe) =>
        Promise.resolve(rt.recipes.recipe(origin, path, recipe.id, recipe.layout)).catch(
          () => undefined,
        ),
      ),
  );
  const layouts = own.filter((recipe) => recipe !== undefined);
  const here = layouts.filter((recipe) => recipe.steps.some((step) => step.path === path));
  const idsOf = (recipes: LoginRecipe[]) => [...new Set(recipes.map((recipe) => recipe.id))];
  const only = (ids: string[]) => (ids.length === 1 ? ids[0] : undefined);
  const ids = idsOf(layouts);
  const id = here.length
    ? only(idsOf(here))
    : (only(ids) ??
      only(
        ids.filter((one) =>
          layouts.filter((recipe) => recipe.id === one).every((recipe) => asksAccountAlone(recipe)),
        ),
      ));
  return layouts.filter((recipe) => recipe.id === id);
}

/**
 * The login that would start at a code handler of `kind` on the page, were it known, or
 * undefined where none would: another login of the origin is on record in the tab, the site is
 * held or asks the person for the account, the page shows a step a login starts at or, for an
 * authenticator app's code, a signed-in marker ({@link signedInMiss}), or no single item is the one a new login would use. The start itself is checked again in full
 * (`admitHandlerStart`, `handlerPlanMiss`).
 */
export async function codeStartOn(
  rt: Runtime,
  { live, snapshot }: ConfirmCodePage,
  kind: CodeStartKind,
  field: LoginTarget,
): Promise<CodeStart | undefined> {
  const { origin, tabId } = live.document;
  const incognito = live.incognito === true;
  if (!rt.generation || (probeMode && origin === rt.vars.origin)) return undefined;
  await rt.vars.sessionLoaded;
  if (recordFor(rt, tabId, origin) || askFor(rt, tabId, origin)) return undefined;
  if (!askedByPerson(rt, tabId, false)) {
    if (codeStartsHeld(rt, origin, incognito) || reloginLimited(rt, origin, incognito))
      return undefined;
    if (await asksEveryTime(rt, origin, incognito, snapshot)) return undefined;
  }
  const layouts = await layoutsFor(rt, origin, live.path);
  if (!layouts.length) return undefined;
  // The start would be refused beside one, so nothing is asked or learned.
  if (await signedInMiss(rt, live, kind)) return undefined;
  // A step on the code's own input is none here, as beside a known handler (`shownStart`).
  const steps = (await startsFor(rt, origin)).filter(
    ({ path, targets }) =>
      path === live.path && !targets.some((target) => sameLoginTarget(target, field)),
  );
  for (const step of steps)
    // oxlint-disable-next-line no-await-in-loop -- few steps, each asked of the page once
    if (await showsNow(rt, live, step)) return undefined;
  for (const recipe of layouts) {
    // oxlint-disable-next-line no-await-in-loop -- the first layout that fits the account
    const plan = await planFor(rt, snapshot, live, recipe, {
      handlerStart: true,
      place: { moved: true },
    });
    if (plan.ok && handlerPlanMiss(plan, kind, { waits: rt.codeWaits !== undefined }) === undefined)
      return { recipe, account: plan.account };
  }
  return undefined;
}

/**
 * The username of the account the login would use, to hide it from the page: `""` for an item
 * without one, undefined when it cannot be read.
 */
async function usernameOf(
  rt: Runtime,
  live: LiveDocument,
  { connectionId, itemId }: CodeStart["account"],
): Promise<string | undefined> {
  const matching = await judgedReads(rt, live);
  if (!matching?.scope) return undefined;
  const usernames = await readUsernames(
    rt,
    live,
    matching.reads.filter((read) => read.connection.id === connectionId && read.itemId === itemId),
  );
  return usernames && (usernames[0] ?? "");
}

/**
 * Asks the judge once about the code page of `live` for the login of `start`, and has the
 * document announce itself again when the recipe then knows the page's handler of `kind` and
 * it shows. Answers, once the document asks for no start any more, why a wait that no login
 * took over by then ends. `stands` says whether the page is still wanted, as while the person
 * typed nothing.
 */
export async function learnCodeStart(
  rt: Runtime,
  { live }: ConfirmCodePage,
  start: CodeStart,
  kind: CodeStartKind,
  stands: () => boolean,
): Promise<string> {
  const { recipe, account } = start;
  const { origin, tabId, frameId, documentId } = live.document;
  const wanted = () => stands() && confirmCodeMayRun(rt, live);
  const username = await usernameOf(rt, live, account);
  if (!wanted()) return "page-left";
  const login = {
    recipeId: recipe.id,
    recipeRevision: recipe.revision,
    route: "password" as const,
    account,
    ...(recipe.layout === undefined ? {} : { layout: recipe.layout }),
  };
  if (username === undefined) {
    report(rt, live.document, {
      type: "judge",
      tabId,
      origin,
      recipeId: recipe.id,
      recipeRevision: recipe.revision,
      route: "password",
      verdict: "not-sent",
      reason: "username-unread",
      codePage: true,
    });
    return "not-learned";
  }
  await askMoveJudge(rt, login, live, recipe, username);
  if (!wanted()) return "page-left";
  // The judge's answer names the handler only when it stored it now. One that another device
  // stored meanwhile, or an answer the service kept, comes with the recipes.
  await rt.generation?.pullRecipes?.().catch(() => undefined);
  const known = await handled(rt, origin, live.path, kind);
  let shows = false;
  for (const { entry } of known)
    // oxlint-disable-next-line no-await-in-loop -- few handlers, each asked of the page once
    shows ||= await showsNow(rt, live, handlerReadiness(entry));
  if (!wanted()) return "page-left";
  if (!shows) return "not-learned";
  return browser.tabs
    .sendMessage(
      tabId,
      { version: 1, type: "login.reconnect", settle: true },
      { frameId, documentId },
    )
    .then(
      () => "not-started",
      () => "page-left",
    );
}
