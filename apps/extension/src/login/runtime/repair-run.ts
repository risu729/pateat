import * as v from "valibot";
import {
  attemptPlan,
  handlerStartSteps,
  handlerTargets,
  pressesStepButton,
  loginStepEffect,
  recipeHasRoute,
  sameLoginTarget,
  type LoginChooserRecipe,
  type LoginRecipe,
  type LoginRoute,
  type LoginEntryRecipe,
  loginObservationSchema,
  namesPasskey,
} from "@pateat/contracts";
import { browser } from "wxt/browser";
import {
  entryCheckResultSchema,
  extractResultSchema,
  handlerReadiness,
  loginReadiness,
  startReadiness,
  observationSchema,
  type AwaitMiss,
  type StartMiss,
} from "../wire";
import { classifyStartMiss } from "../repair";
import { type LiveDocument, type Execution, type GenerationMiss } from "./types";
import { frameKey, rawPath } from "./steps";
import { current, report, send, spend, publish } from "./attempt";
import {
  type RecipeRepairClaim,
  type GenerationOutcome,
  type EntryGenerationOutcome,
} from "./report";
import { note, generateFor } from "./generation";
import { requestCame, restartForRequest } from "./passkey";
import { endManual, manualPending } from "./manual-scope";
import { listReadiness, listedNames, showsAnyMarker, shownTargets, showsNow } from "./markers";
import { generationSlotsFor, pageGenerationScope, sendingPaused } from "./generation-scope";
import { vaultMatches, generateEntryFor } from "./entry-press";
import { signedInElsewhere, tabAttempt } from "./hold";
import { terminal } from "./attempt-state";
import { ssoWithoutButton } from "./sso/passkey-refused";
import { probeMode } from "./constants";
import { captchaUnsolved, personPressed } from "./sign-in";
import type { Runtime } from "./state";

/**
 * Whether the document shows a visible writable password input that is not marked
 * `new-password` or `one-time-code` and is in no form with such an input (the `signIn`
 * answer of `login.observe`, `credentialInputs`); a page that cannot be asked shows none.
 */
async function showsPassword(rt: Runtime, live: LiveDocument): Promise<boolean> {
  const observed = v.safeParse(
    observationSchema,
    await send(rt, live, {
      type: "login.observe",
      path: live.path,
      targets: [],
      signIn: true,
    }).catch(() => undefined),
  );
  return observed.success && observed.output.signIn?.password === true;
}

/**
 * Sends the start page of a new login's recipe the chosen item cannot run for repair (ADR
 * 0058 A, amended by ADR 0041), at most once per recipe and missing route in 3 days on
 * this device. The
 * service's recipes are pulled first: a newer revision, as after another device's repair,
 * is tried before any model call, and the page announces again for it. A repair that adds
 * the route the item needs answers a recipe, and the page announces again and starts it;
 * anything else refuses the page with the plan's own reason.
 */
export async function repairUnfit(
  rt: Runtime,
  live: LiveDocument,
  recipe: LoginRecipe,
  refusal: { reason: string; detail?: string; route: LoginRoute },
): Promise<void> {
  const key = frameKey(live.document);
  if (rt.generation?.pullRecipes) {
    await rt.generation.pullRecipes().catch(() => undefined);
    if (rt.documents.get(key) !== live) return;
    const latest = await Promise.resolve(
      rt.recipes.recipe(live.document.origin, live.path, recipe.id),
    ).catch(() => undefined);
    if (rt.documents.get(key) !== live) return;
    if (latest && latest.revision > recipe.revision) {
      report(rt, live.document, {
        type: "unfit",
        tabId: live.document.tabId,
        origin: live.document.origin,
        recipeId: recipe.id,
        recipeRevision: recipe.revision,
        route: refusal.route,
        outcome: "newer",
        detail: refusal.detail ?? refusal.reason,
      });
      await browser.tabs
        .sendMessage(
          live.document.tabId,
          { version: 1, type: "login.reconnect" },
          { frameId: live.document.frameId, documentId: live.document.documentId },
        )
        .catch(() => undefined);
      return;
    }
  }
  // A passkey-only recipe's page (ADR 0053) is sent only as a sign-in form it shows by
  // now, or as the list of accounts beside its button, which the chooser keeps the button
  // beside (ADR 0079): with the button alone or beside an entry it gives the missing route
  // nothing to send, so it is refused at once, after one read, with no claim (owner,
  // 2026-10-25).
  const formShows =
    recipe.passkeyOnly &&
    v.safeParse(
      entryCheckResultSchema,
      await send(rt, live, { type: "login.entry.check", starts: [], timeoutMs: 0 }).catch(
        () => undefined,
      ),
    );
  if (rt.documents.get(key) !== live) return;
  const shown = formShows && formShows.success ? formShows.output : undefined;
  const list = shown && !shown.signIn ? shown.list : undefined;
  // A recipe that has a `password` route but fills no password with it, as a layout
  // learned on a one-time-code page that shares the sign-in form's path (ADR 0058
  // amendment of 2026-11-17), is sent only while the page shows a writable password input
  // outside a code or new-password form: a code page, or one with an email and a code
  // field, has no password to learn, and would spend the recipe's repair for nothing.
  const noPassword =
    refusal.route === "password" &&
    recipeHasRoute(recipe, "password") &&
    !(await showsPassword(rt, live));
  if (rt.documents.get(key) !== live) return;
  const claim: RecipeRepairClaim =
    (formShows && !shown?.signIn && !list) || noPassword
      ? { outcome: "not-due", reason: "no-form" }
      : await Promise.resolve()
          .then(() => rt.generation!.claimRepair!(recipe.id, refusal.route))
          .catch((): RecipeRepairClaim => ({ outcome: "not-sent", reason: "error" }));
  report(rt, live.document, {
    type: "unfit",
    tabId: live.document.tabId,
    origin: live.document.origin,
    recipeId: recipe.id,
    recipeRevision: recipe.revision,
    route: refusal.route,
    outcome: claim.outcome,
    ...("reason" in claim && claim.reason ? { reason: claim.reason } : {}),
    detail: refusal.detail ?? refusal.reason,
  });
  let answer: GenerationOutcome | EntryGenerationOutcome | undefined;
  if (claim.outcome === "claimed") {
    answer =
      rt.documents.get(key) === live
        ? await sendRepair(
            rt,
            live,
            recipe,
            list
              ? { kind: "list", names: list.names ?? [], ...(list.other ? { other: true } : {}) }
              : {},
          )
        : undefined;
    // Only a request that reached the model keeps its claim. A recipe more than one
    // revision on was answered without a call, as the cache was behind: it is tried as it
    // is, and repaired in turn if it still lacks the route.
    if (
      !answer ||
      answer.outcome === "skipped" ||
      ("retry" in answer && answer.retry) ||
      (answer.outcome === "recipe" && answer.recipe.revision > recipe.revision + 1)
    )
      await claim.release().catch(() => undefined);
  }
  // A recipe answered has asked the page to announce again (`generateFor`).
  if (rt.documents.get(key) !== live || answer?.outcome === "recipe") return;
  // A `sent` route whose repair was not sent, or got no recipe back, says so in place of
  // the password route's refusal (ADR 0092 amendment of 2026-12-11): `repair-not-due`
  // within 3 days of the last, `repair-not-sent`, or the answer's outcome.
  const detail =
    refusal.route === "sent" && refusal.detail === "password-empty:no-passkey"
      ? `sent-not-taken:repair-${claim.outcome === "claimed" ? (answer?.outcome ?? "ended") : claim.outcome}`
      : refusal.detail;
  note(rt, live.document, live.url, refusal.reason, detail);
  live.state = "denied";
  live.reason = refusal.reason;
  await publish(rt, live);
  // A request of the page that came meanwhile starts the login now, also the one the person
  // asked for with Log in now, whose request stays until then.
  if (!requestCame(rt, live)) {
    const request = manualPending(rt, live);
    if (request) endManual(rt, live.document.tabId, refusal.reason, request);
    // The item's other methods follow a passkey the page gave no button for (ADR 0085).
    if (refusal.route === "passkey" && ssoWithoutButton(rt, live)) return;
  }
  restartForRequest(rt, live);
}

/**
 * Sends a generated recipe's start page to be repaired once it showed a sign-in input for
 * the step wait without a ready first step and the miss counts as stale (ADR 0041,
 * proposed): only a page on the recipe's start path, in the tab or a frame of it (ADR
 * 0086), with a vault item that
 * matches it as for a first page, once per document and recipe revision. The service adds
 * a layout for the page beside the recipe's others, and the page announces again and
 * starts it, as after a first page.
 */
export async function repairStale(
  rt: Runtime,
  live: LiveDocument,
  recipe: LoginRecipe,
  miss: StartMiss | undefined,
  /**
   * The page lists accounts instead of asking for a sign-in (ADR 0041 section 6): by email,
   * or by `names` beside a control for another account (ADR 0028 amendment of 2026-12-24),
   * which a signed-in page shows more easily, so it is held back as a first page is. Or it
   * shows only a passkey sign-in (ADR 0049 amendment of 2026-12-25), held back the same
   * way, and goes for its button or not at all.
   */
  instead?: {
    accounts?: true | undefined;
    names?: readonly string[] | undefined;
    passkey?: true | undefined;
    asking: boolean;
    paused: boolean;
  },
  /** The login that ended on the page, which sends it: its status stays (`sendRepair`). */
  login?: Execution,
): Promise<void> {
  if (!rt.repairs || !rt.generation) return;
  if (!recipe.id.startsWith("gen-")) return;
  const key = frameKey(live.document);
  // Every layout's first steps on the path (ADR 0060): a page that shows one layout's
  // elements, only not usable yet, is no stale page.
  const layouts = await Promise.resolve(
    rt.recipes.layouts?.(live.document.origin, live.path),
  ).catch(() => undefined);
  if (rt.documents.get(key) !== live) return;
  const all = layouts?.length ? layouts.map((entry) => entry.recipe) : [recipe];
  const firstSteps = all
    .flatMap((layout) => startReadiness(layout))
    .filter((step) => step.path === live.path);
  if (!firstSteps.length) return;
  const log = repairLog(rt, live, recipe);
  const verdict = classifyStartMiss(firstSteps, miss);
  if (verdict !== "stale") {
    log("skipped", verdict);
    return;
  }
  if (instead?.names || instead?.passkey) {
    const held = instead.paused
      ? "paused"
      : !instead.asking && signedInElsewhere(rt, live.document.tabId, live.document.origin)
        ? "signed-in-elsewhere"
        : undefined;
    if (held) {
      log("skipped", held);
      return;
    }
  }
  // A page that shows the account is signed in is no stale start page, though it may hold
  // an email input, as a profile form: the tab's next page after a sign-in (a submitted
  // password or `one-time-code` form, or a passkey Pateat answered), or one where a signed-in marker one of the recipe's layouts learned shows.
  if (rt.afterSignIn.get(live.document.tabId) === live.document.documentId) {
    log("skipped", "after-sign-in");
    return;
  }
  if (await showsAnyMarker(rt, live, recipe)) {
    if (rt.documents.get(key) === live) log("skipped", "signed-in");
    return;
  }
  if (rt.documents.get(key) !== live) return;
  if (instead?.passkey) {
    const missed = await passkeyRepairMiss(rt, live, recipe);
    if (rt.documents.get(key) !== live) return;
    if (missed) log("skipped", missed);
    else await sendRepair(rt, live, recipe, { kind: "passkey" });
    return;
  }
  if (login) {
    if (await captchaUnsolved(rt, login)) {
      if (rt.documents.get(key) === live) log("skipped", "captcha");
      return;
    }
    if (rt.documents.get(key) !== live) return;
    // The site may be about to take the page away: read last. The document's time starts with
    // the login, or with the document one goes on in.
    if (personPressed(rt, login, { since: live.timing.since, pressed: false })) {
      log("skipped", "person-step");
      return;
    }
    await sendRepair(rt, live, recipe, {
      during: true,
      account: login.metadata.account,
      identifier: miss?.identifier,
    });
    return;
  }
  const accounts = instead?.accounts;
  // A page that already shows one of the recipe's handlers on this path is the recipe's own
  // later page, or a handler start that did not start (ADR 0049): nothing to learn there.
  const ownHandler = await showsOwnHandler(rt, live, all);
  if (rt.documents.get(key) !== live) return;
  // A page with no input whose passkey button shows, by its own words or as the step button
  // under a heading that names a passkey sign-in, as Rakuten's `Continue with "Passkey"`
  // beside a remembered account in place of its password form, is sent for that button:
  // the service adds it to the recipe as a `passkey` handler, at which the next visit starts
  // a login (ADR 0049 amendment of 2026-12-20). Beside a list it may also show, only by its
  // heading, as the one account shown there is the one the passkey signs in to: a button
  // that names a passkey beside a list is the list's own passkey route (ADR 0079). Only
  // while a matching item holds a discoverable passkey for the page, as only such an item
  // starts at the handler; otherwise the page goes as before. A passkey-only recipe's
  // button is its route, so its page is not sent so.
  if (
    !ownHandler &&
    !recipe.passkeyOnly &&
    (await passkeyRepairDue(rt, live, accounts !== undefined))
  ) {
    if (rt.documents.get(key) === live) await sendRepair(rt, live, recipe, { kind: "passkey" });
    return;
  }
  if (rt.documents.get(key) !== live) return;
  // A list that shows every element of one of the recipe's handlers on this path is a
  // later page of the recipe's own login, as a second-factor page that shows the account's
  // email above its "Verify" button on the sign-in form's own URL: it is never sent as a
  // list to store beside the recipe's form (#1248). A form beside such a button is still sent,
  // as a redesigned form that kept its "Use passkey" button: a form adds a layout.
  if (accounts && ownHandler) {
    log("skipped", "handler");
    return;
  }
  await sendRepair(
    rt,
    live,
    recipe,
    accounts ? listPage(instead?.names) : { identifier: miss?.identifier },
  );
}

/**
 * Sends the start page of a login that ended because its form asks for an identifier the login
 * does not type (ADR 0049 amendment of 2026-12-25), as a page whose first steps never showed:
 * what each layout's first step misses there is read once now. A `passkey` route's button
 * counts as missing though it shows: the login took another route or pressed it in vain. Not
 * for a login on a list of accounts, whose recipe takes no form's layout, nor under a CAPTCHA
 * the person has not solved or after a step of their own (`repairStale`).
 */
export function repairAsking(rt: Runtime, run: Execution): void {
  const { live, recipe } = run;
  if (probeMode && live.document.origin === rt.vars.origin) return;
  if (run.chooser) {
    if (rt.repairs && rt.generation && recipe.id.startsWith("gen-"))
      repairLog(rt, live, recipe)("skipped", "chooser");
    return;
  }
  const repair = async () => {
    const layouts = await rt.recipes.layouts?.(live.document.origin, live.path);
    const all = layouts?.length ? layouts.map((entry) => entry.recipe) : [recipe];
    const buttons = all.flatMap((layout) => (layout.passkey ? [layout.passkey.target] : []));
    const targets = all
      .flatMap((layout) => startReadiness(layout))
      .filter((step) => step.path === live.path)
      .flatMap((step) => step.targets);
    const shown = await shownTargets(rt, live, targets);
    const missing = targets.filter(
      (target) =>
        shown(target) === false || buttons.some((button) => sameLoginTarget(target, button)),
    );
    if (rt.documents.get(frameKey(live.document)) === live)
      await repairStale(rt, live, recipe, { missing, identifier: true }, undefined, run);
  };
  void repair().catch(() => undefined);
}

/** The page of a repair as a list, by email or by `names` beside a control for another account. */
export const listPage = (names: readonly string[] | undefined) => ({
  kind: "list" as const,
  ...(names ? { names, other: true as const } : {}),
});

/**
 * Why a page that shows only a passkey sign-in is not sent for its button (ADR 0049
 * amendment of 2026-12-25), or `undefined` when it is: a login starts at a handler only in
 * the tab's own page (`frame`); a passkey-only recipe has the button as its route; the page
 * shows a handler of the recipe already; or no matching item holds a passkey for it.
 */
export async function passkeyRepairMiss(
  rt: Runtime,
  live: LiveDocument,
  recipe: LoginRecipe,
): Promise<"frame" | "passkey-only" | "handler" | "no-passkey" | undefined> {
  if (live.document.frameId !== 0 || live.topUrl) return "frame";
  if (recipe.passkeyOnly) return "passkey-only";
  const layouts = await Promise.resolve(
    rt.recipes.layouts?.(live.document.origin, live.path),
  ).catch(() => undefined);
  const all = layouts?.length ? layouts.map((entry) => entry.recipe) : [recipe];
  if (await showsOwnHandler(rt, live, all)) return "handler";
  return (await passkeyRepairDue(rt, live, false)) ? undefined : "no-passkey";
}

/**
 * Whether the page goes for repair for its passkey button: it describes as such a page
 * (`showsPasskeyPage`), and a matching item holds a discoverable passkey for it.
 */
async function passkeyRepairDue(rt: Runtime, live: LiveDocument, list: boolean): Promise<boolean> {
  return (
    (await showsPasskeyPage(rt, live, list)) &&
    rt.documents.get(frameKey(live.document)) === live &&
    (await generationSlotsFor(rt, live, undefined, "some").catch(() => undefined)) !== undefined
  );
}

/**
 * Whether the page describes as a passkey page for a start page's repair, read once as it
 * stands: no fillable field, and a button that names a passkey or a step button under a
 * heading that names a passkey sign-in (`passkey-heading`, ADR 0049 amendment of
 * 2026-12-20); with `list`, only the latter.
 */
async function showsPasskeyPage(rt: Runtime, live: LiveDocument, list: boolean): Promise<boolean> {
  const extracted = v.safeParse(
    extractResultSchema,
    await send(rt, live, { type: "login.extract", page: "passkey-heading", shown: true }).catch(
      () => undefined,
    ),
  );
  if (!extracted.success || !extracted.output.ok) return false;
  const observation = v.safeParse(loginObservationSchema, extracted.output.observation);
  return (
    observation.success &&
    !(list && observation.output.candidates.some((button) => namesPasskey(button)))
  );
}

/**
 * Whether the page shows every element of one handler of `layouts` on its own path. A `passkey`
 * one whose button a step of its layout clicks there too shows only where a login could start
 * at it, never on that step's page (ADR 0049 amendment of 2026-12-26).
 */
async function showsOwnHandler(
  rt: Runtime,
  live: LiveDocument,
  layouts: readonly LoginRecipe[],
): Promise<boolean> {
  const handlers = layouts
    .flatMap((layout) =>
      (layout.handlers ?? []).filter((handler) => !pressesStepButton(layout, handler)),
    )
    .filter((handler) => handler.path === live.path)
    .map(handlerTargets);
  const shared = layouts
    .flatMap(handlerStartSteps)
    .filter((entry) => entry.stepButton && entry.step.path === live.path);
  for (const entry of shared)
    // oxlint-disable-next-line no-await-in-loop -- a path has one `passkey` handler a layout
    if (await showsNow(rt, live, handlerReadiness(entry))) return true;
  if (!handlers.length) return false;
  const shown = await shownTargets(rt, live, handlers.flat());
  return handlers.some((targets) => targets.every((target) => shown(target) === true));
}

/**
 * Sends a generated chooser's start page for repair as a form (ADR 0041 section 6,
 * amended for #1248 and #2665) when it shows a sign-in form instead of its list and the form
 * cannot be an `other` branch's page still to learn, as no layout of the chooser has a button
 * for another account without that branch: as after a page that only showed the signed-in
 * account above a button was taken for a list, or where the list's path asks a signed-in
 * session for a code again. The service adds the form's layout beside the list, once per document and
 * chooser revision, under a start page's limits.
 */
export async function repairChooserForm(
  rt: Runtime,
  live: LiveDocument,
  chooser: LoginChooserRecipe,
  miss: StartMiss | undefined,
): Promise<void> {
  if (!rt.repairs || !rt.generation) return;
  if (!chooser.id.startsWith("gen-")) return;
  const key = frameKey(live.document);
  // Every layout is checked; a lookup that fails sends nothing, as one may have the button.
  let layouts: { recipe: LoginChooserRecipe }[] | undefined;
  try {
    layouts = await rt.recipes.choosers?.(live.document.origin, live.path);
  } catch {
    return;
  }
  if (rt.documents.get(key) !== live) return;
  const all = layouts?.length ? layouts.map((entry) => entry.recipe) : [chooser];
  // A chooser with that button takes the form as its `other` branch until it has one (ADR 0028).
  if (all.some(({ chooser: { other, afterOther } }) => other && !afterOther)) return;
  const log = repairLog(rt, live, chooser);
  // The page after one of the list's own clicks may be a form on the same path, as after the
  // person pressed "Continue" themselves: that branch's page shows.
  const branches = all.flatMap(({ chooser: { afterAccount, afterOther } }) =>
    [afterAccount, afterOther].filter((branch) => branch !== undefined),
  );
  const branchSteps = branches
    .map((branch) => branch.steps[0])
    // A first step that names no element, as a wait for something to go, shows anywhere.
    .filter((step) => step?.path === live.path && loginReadiness(step).targets.length > 0);
  for (const step of branchSteps)
    // oxlint-disable-next-line no-await-in-loop -- stops at the first branch step that shows
    if (await showsNow(rt, live, loginReadiness(step!))) {
      if (rt.documents.get(key) === live) log("skipped", "branch");
      return;
    }
  if (!miss) {
    log("skipped", "no-detail");
    return;
  }
  if (miss.status !== undefined && (miss.status < 200 || miss.status > 299)) {
    log("skipped", "status");
    return;
  }
  if (rt.afterSignIn.get(live.document.tabId) === live.document.documentId) {
    log("skipped", "after-sign-in");
    return;
  }
  // As for a login recipe's page (`repairStale`), one that shows a marker is signed in.
  for (const branch of branches)
    // oxlint-disable-next-line no-await-in-loop -- at most two branches a layout, often one
    if (await showsAnyMarker(rt, live, branch)) {
      if (rt.documents.get(key) === live) log("skipped", "signed-in");
      return;
    }
  // A list that shows by now is the chooser's own page: its login clicks there.
  if (await showsNow(rt, live, listReadiness(rt, chooser))) {
    if (rt.documents.get(key) === live) log("skipped", "list-shown");
    return;
  }
  if (rt.documents.get(key) !== live) return;
  await sendRepair(rt, live, chooser, { kind: "form" });
}

/**
 * Sends the page where a generated recipe's later step did not show for repair (ADR 0041
 * section 4, proposed): a `password` login of the layout's own steps, also in a frame (ADR
 * 0086), with no
 * other variant or handler, whose `advance` reached the step's path, where the step's
 * elements never showed.
 */
export async function repairLaterStep(rt: Runtime, run: Execution, step: number): Promise<void> {
  const { live, recipe, metadata } = run;
  const before = recipe.steps[step - 1];
  if (
    !rt.repairs ||
    !rt.generation ||
    !recipe.id.startsWith("gen-") ||
    recipe.layout === undefined ||
    run.chooser ||
    metadata.route !== "password" ||
    (metadata.variant ?? 0) !== 0 ||
    metadata.handlers.length ||
    recipe.alternatives ||
    recipe.passkeyOnly ||
    !before ||
    !recipe.steps[step] ||
    loginStepEffect(before) !== "advance" ||
    rt.documents.get(frameKey(live.document)) !== live
  )
    return;
  await sendRepair(rt, live, recipe, {
    later: { layout: recipe.layout, step },
    account: metadata.account,
  });
}

/**
 * Whether a step's wait ended because its element is not on the page, as a button in
 * another language: none or several match, or the one is not rendered. One that shows and
 * cannot be used yet, as a disabled button, is not missing.
 */
const elementMissing = (miss: AwaitMiss | undefined) =>
  miss === "missing" || miss === "not-rendered" || miss?.startsWith("matches-") === true;

/**
 * Sends the page a `password` login is on for repair while it runs, when a step after the
 * page's first one misses its element, as the button of a start page in another language
 * whose input has the same ID (ADR 0041 amendment of 2026-12-25): the start page as
 * `repairStale` sends it, or a page after an `advance` as `repairLaterStep` does, from its
 * first step. Only while the inputs the login filled on the page still show, no CAPTCHA
 * waits for the person and they made no step of their own since the first wait for the
 * element began (`noteStepWait`), on this try or an earlier one. So does the page of a marked
 * fill (`signInPage`) that says other words than when it was learned. Returns whether the
 * service answered a recipe, which the recipe cache holds by then, so the login may go on
 * with its new layout, if the page is still as the login left it (`leftAsFilled`).
 */
export async function repairMissingStep(
  rt: Runtime,
  run: Execution,
  miss: AwaitMiss | undefined,
): Promise<boolean> {
  const { live, recipe, metadata, stepWait: wait } = run;
  const at = metadata.stepIndex;
  const steps = recipe.steps;
  // A sign-in page whose field is marked `new-password` and that says other words than its
  // steps were learned with is learned again before anything is typed there (ADR 0018
  // amendment of 2026-12-25).
  const otherWords = miss === "other-words" && steps[at]?.kind === "fill";
  if (
    !rt.repairs ||
    !rt.generation ||
    !(elementMissing(miss) || otherWords) ||
    wait?.documentId !== live.document.documentId ||
    wait.stepIndex !== at ||
    !recipe.id.startsWith("gen-") ||
    recipe.layout === undefined ||
    run.chooser ||
    metadata.route !== "password" ||
    (metadata.variant ?? 0) !== 0 ||
    metadata.handlers.length ||
    metadata.stopAt !== undefined ||
    metadata.fillOnly ||
    metadata.signInFill ||
    // A page's description is taken on the path the document announced.
    steps[at]?.path !== live.path ||
    !current(rt, run)
  )
    return false;
  /** Whether the step before `step` ends its page. A submit never goes on on its own path. */
  const advanced = (step: number) => loginStepEffect(steps[step - 1]!) === "advance";
  let first = at;
  while (steps[first - 1]?.path === live.path && !advanced(first)) first -= 1;
  // A page's own first step is `repairStale`'s or `repairLaterStep`'s, and the service
  // continues a layout only from the step after an `advance`, without other variants.
  if ((first === at && !otherWords) || (first > 0 && (!advanced(first) || recipe.alternatives)))
    return false;
  const log = repairLog(rt, live, recipe);
  // A later try of a step whose page was sent keeps what was read of it then, whichever
  // layout the login runs by now.
  if (wait.repair) {
    log("skipped", "repeat");
    return false;
  }
  // A page that took the login's input and shows something else by now, as after the
  // person's own press, is not the page these steps were learned on.
  const filled = (attemptPlan(recipe, metadata) ?? [])
    .slice(first, at)
    .flatMap(({ step }) => (step.kind === "fill" ? step.fields.map((field) => field.target) : []));
  const shown = await shownTargets(rt, live, filled);
  if (!current(rt, run)) return false;
  if (!filled.every((target) => shown(target) === true)) {
    log("skipped", "fields-gone");
    return false;
  }
  if (await captchaUnsolved(rt, run)) {
    if (current(rt, run)) log("skipped", "captcha");
    return false;
  }
  if (!current(rt, run)) return false;
  // The layouts the login could take before the repair. One of a newer revision may be the
  // repair's own, as when a restarted worker finds the page sent already.
  const layouts = await Promise.resolve(
    rt.recipes.layoutsOf?.(recipe.origin, recipe.id, metadata.start),
  ).catch(() => undefined);
  if (!current(rt, run)) return false;
  const known = (layouts ?? []).flatMap((other) =>
    other.layout !== undefined && other.revision <= recipe.revision ? [other.layout] : [],
  );
  const repair = { layout: recipe.layout, known: [recipe.layout, ...known], filled };
  // The site may be about to take the page away.
  if (personPressed(rt, run, wait)) {
    log("skipped", "person-step");
    return false;
  }
  const { serviceMs, networkMs } = live.timing;
  const answer = await sendRepair(rt, live, recipe, {
    during: true,
    account: metadata.account,
    // Kept for the later tries too, which may find the layout in the cache.
    claimed: () => {
      wait.repair = repair;
    },
    ...(first > 0 ? { later: { layout: recipe.layout, step: first } } : {}),
  });
  // The login waited for the service, which its times tell (ADR 0019).
  const waited = live.timing.serviceMs - serviceMs;
  if (waited > 0) spend(rt, metadata.id, waited, { networkMs: live.timing.networkMs - networkMs });
  return answer?.outcome === "recipe";
}

/**
 * Sends a generated chooser's list for repair (ADR 0041 section 6, owner 2026-10-23 13:03
 * UTC) when the list of accounts shows but a button the chooser names does not: only the
 * page, in the tab or a frame of it, once per document and chooser revision, as a start
 * page's.
 */
export async function repairChooser(
  rt: Runtime,
  live: LiveDocument,
  chooser: LoginChooserRecipe,
): Promise<void> {
  if (!rt.repairs || !rt.generation) return;
  if (!chooser.id.startsWith("gen-") || rt.documents.get(frameKey(live.document)) !== live) return;
  await sendRepair(rt, live, chooser, { kind: "list", during: true });
}

/**
 * Sends a generated entry recipe's page for repair (ADR 0041 section 6) when its link no
 * longer shows on a page the site sent the visitor to before signing in (`returnTarget`,
 * which the press checked first), as an entry page. A load answered outside 2xx is not sent.
 */
export async function repairEntry(
  rt: Runtime,
  live: LiveDocument,
  recipe: LoginEntryRecipe,
  inspected: { status?: number | undefined },
): Promise<void> {
  if (!rt.repairs || !rt.generation || live.document.frameId !== 0 || live.topUrl) return;
  if (!recipe.id.startsWith("gen-") || rt.documents.get(frameKey(live.document)) !== live) return;
  const { status } = inspected;
  if (status !== undefined && (status < 200 || status > 299)) {
    repairLog(rt, live, recipe)("skipped", "status");
    return;
  }
  await sendRepair(rt, live, recipe, { kind: "entry" });
}

/** Logs whether a page of the recipe was sent for repair (`recipe.repair`, ADR 0041). */
export function repairLog(
  rt: Runtime,
  live: LiveDocument,
  recipe: { id: string; revision: number },
) {
  return (outcome: "due" | "skipped", reason?: string) =>
    report(rt, live.document, {
      type: "repair",
      tabId: live.document.tabId,
      origin: live.document.origin,
      recipeId: recipe.id,
      recipeRevision: recipe.revision,
      outcome,
      ...(reason ? { reason } : {}),
    });
}

/**
 * Sends a stale page of a generated recipe for repair (ADR 0041), once per
 * document, unless the service already answered a repair of the recipe today: the start
 * page, or with `later` the page after an `advance`, from its first step. Resolves to the
 * service's answer, or `undefined` when nothing was sent.
 */
export async function sendRepair(
  rt: Runtime,
  live: LiveDocument,
  recipe: { id: string; revision: number },
  page: {
    later?: { layout: string; step: number };
    /**
     * What the page is now (ADR 0041 section 6): a form (the default), a list of accounts
     * by email (ADR 0028), a page with neither, sent as a sign-in entry (ADR 0031), or a
     * passkey page whose button becomes a `passkey` handler (ADR 0049 amendment of
     * 2026-12-20).
     */
    kind?: "form" | "list" | "entry" | "passkey";
    /**
     * Sent from a login that keeps running, as on a chooser's list or at a step whose
     * element is missing: its status stays.
     */
    during?: boolean;
    /**
     * The account of the login whose page it is: its item must match the page, so that its
     * username, which the page may show, is hidden (as `askContinuation`).
     */
    account?: { connectionId: string; itemId: string };
    /**
     * Called once the document is claimed for its repair, now or earlier (`repeat`), as
     * before the worker restarted.
     */
    claimed?: () => void;
    /**
     * For a list: the shown texts that may name an account without an email listed, sent
     * hidden when they name a matching item's username, and whether the list shows a control
     * for another account, which lets it go without one (ADR 0028).
     */
    names?: readonly string[];
    other?: true;
    /** The form asks for an identifier that the recipe's layout there does not type. */
    identifier?: boolean | undefined;
  } = {},
): Promise<GenerationOutcome | EntryGenerationOutcome | undefined> {
  if (!rt.repairs) return undefined;
  const { later, kind = "form", during = false, account } = page;
  const key = frameKey(live.document);
  const log = repairLog(rt, live, recipe);
  // A login the person started by picking its account also runs while its site is paused.
  // Only a login's own page is checked here: a start page's admission did (ADR 0062).
  const ofLogin = during || later !== undefined;
  if (ofLogin && (await sendingPaused(rt, live))) {
    if (rt.documents.get(key) === live) log("skipped", "paused");
    return undefined;
  }
  if (rt.documents.get(key) !== live) return undefined;
  const claim = await rt.repairs.due({
    recipeId: recipe.id,
    revision: recipe.revision,
    documentId: live.document.documentId,
  });
  if (rt.documents.get(key) !== live) return undefined;
  if (claim === "due" || claim === "repeat") page.claimed?.();
  if (claim !== "due") {
    log("skipped", claim);
    return undefined;
  }
  // An entry page offers no slots, so only the matching items are read for it, for the
  // usernames it hides.
  let missed: GenerationMiss = "vault-unavailable";
  const scope =
    kind === "entry"
      ? undefined
      : await pageGenerationScope(rt, live, (reason) => {
          missed = reason;
        }).catch(() => undefined);
  const matched = kind === "entry" ? await vaultMatches(rt, live).catch(() => undefined) : scope;
  if (rt.documents.get(key) !== live) return undefined;
  if (!matched) {
    log("skipped", missed);
    return undefined;
  }
  if (
    account &&
    !matched.items.some(
      ({ connection, item }) =>
        connection.id === account.connectionId && item.id === account.itemId,
    )
  ) {
    log("skipped", scope?.complete ? "no-vault-match" : "scope-incomplete");
    return undefined;
  }
  // A list by names goes only as the first page's would: hiding the texts that name a
  // matching item's username, or all of them beside a control for another account.
  let hidden: string[] = [];
  if (kind === "list" && page.names?.length) {
    const listed = await listedNames(rt, live, scope!, page.names, rawPath(live));
    if (rt.documents.get(key) !== live) return undefined;
    if (listed.inPath || (!listed.names.length && !page.other)) {
      log("skipped", "no-listed-account");
      return undefined;
    }
    hidden = listed.names.length ? listed.names : [...page.names];
  }
  // A start page whose form showed late may have started the recipe's login meanwhile: no
  // stale page.
  const running = tabAttempt(rt, live.document.tabId);
  if (!ofLogin && running?.recipeId === recipe.id && !terminal(running)) {
    log("skipped", "running");
    return undefined;
  }
  log("due");
  // A later step's page keeps its login's status, and a running login its own.
  if (!ofLogin) {
    live.state = "generating";
    delete live.reason;
    await publish(rt, live);
  }
  let answer: GenerationOutcome | EntryGenerationOutcome | undefined;
  const repair = {
    recipeId: recipe.id,
    revision: recipe.revision,
    ...(later ? { later } : {}),
    ofLogin,
    ...(page.identifier ? { identifier: true } : {}),
    // An answer without a new revision holds the recipe until the next UTC day: the
    // service spent this device's repair of the day on it, or refused for that limit. That
    // includes the current recipe answered back, as when the answer equals a layout the
    // page still misses. Another request in flight (`busy`), a page not sent, or one left
    // free to send again does not.
    done: (outcome: GenerationOutcome | EntryGenerationOutcome) => {
      const held =
        outcome.outcome === "unavailable"
          ? outcome.reason !== "busy"
          : outcome.outcome === "recipe"
            ? outcome.recipe.revision <= recipe.revision
            : outcome.outcome !== "skipped" && !("retry" in outcome && outcome.retry);
      if (held) void rt.repairs!.hold(recipe.id);
      answer = outcome;
    },
  };
  if (kind === "entry") await generateEntryFor(rt, live, matched, repair);
  else
    await generateFor(
      rt,
      live,
      scope!,
      kind === "list" ? { names: hidden } : undefined,
      undefined,
      kind === "passkey" ? "heading" : false,
      repair,
    );
  return answer;
}
