import * as v from "valibot";
import {
  layoutRecipe,
  loginLayoutSchema,
  recipeStartSteps,
  loginStepEffect,
  sentButtonLeadsOn,
  MAX_RECIPE_LAYOUTS,
  newLayoutKey,
  storedLayouts,
  routeBodyOf,
  sameLoginTarget,
  toLoginLayout,
  type LoginChooserDocument,
  type LoginChooserLayout,
  type LoginLayout,
  type LoginMarkerTarget,
  type LoginRecipe,
  type LoginRecipeDocument,
  type LoginRouteBody,
  type LoginStep,
  type LoginTarget,
  type RecipeLanguage,
} from "@pateat/contracts";

// What a repair writes into a recipe's layouts (ADR 0041): a layout for a page the
// recipe's layouts no longer match is added beside them, never written over one.

/** Whether a step takes the login on to its next page. */
const endsPage = (step: LoginStep) => {
  const effect = loginStepEffect(step);
  return effect === "advance" || effect === "submit";
};

/** A variant's steps up to and including its first advance or submit: its start page. */
const firstPage = (steps: readonly LoginStep[]) => {
  const end = steps.findIndex(endsPage);
  return steps.slice(0, end < 0 ? undefined : end + 1);
};

/** A start-page button a repair's answer may add to a layout that lacks it. */
type StartButton = "passkey" | "sent";

/**
 * What a route does on its start page, locators and their values included: each variant's
 * steps there, its account switch, and its passkey button and the button that sends a code
 * or link (ADR 0092, delivery 8) unless `without` names them.
 */
function startPage(route: LoginRouteBody, without: readonly StartButton[] = []): string {
  return JSON.stringify([
    firstPage(route.steps),
    (route.alternatives ?? []).map((variant) => firstPage(variant.steps)),
    route.accountSwitch ?? null,
    without.includes("passkey") ? null : (route.passkey ?? null),
    without.includes("sent") ? null : (route.sent ?? null),
  ]);
}

/**
 * Whether the layout can hold the answer's button that sends a code or link (ADR 0092,
 * delivery 8): it is still a valid layout with it, and none of its variants clicks the
 * button with another step after it, as an identifier-first Continue before the password
 * page, which leads on instead of sending a mail.
 */
function holdsSent(layout: LoginLayout, sent: NonNullable<LoginRouteBody["sent"]>): boolean {
  return !sentButtonLeadsOn({ ...layout, sent }) && v.is(loginLayoutSchema, { ...layout, sent });
}

/** Whether two optional buttons are the same, or one of them is absent. */
const agrees = (held: unknown, answered: unknown) =>
  held === undefined || answered === undefined || JSON.stringify(held) === JSON.stringify(answered);

/** A start-page step without its locators: what it does, not which element it does it on. */
const stepShape = (step: LoginStep) =>
  step.kind === "fill"
    ? { ...step, fields: step.fields.map((field) => field.slot) }
    : { ...step, target: null };

/**
 * What a route does on its start page without its passkey button, its account switch or any
 * locator: each variant's steps there by kind, path, slots and purpose.
 */
const startShape = (route: LoginRouteBody) =>
  JSON.stringify([
    firstPage(route.steps).map(stepShape),
    (route.alternatives ?? []).map((variant) => firstPage(variant.steps).map(stepShape)),
  ]);

/** Every element a route's start page acts on, in each variant. */
const startTargets = (route: LoginRouteBody): LoginMarkerTarget[] =>
  [route.steps, ...(route.alternatives ?? []).map((variant) => variant.steps)].flatMap((steps) =>
    firstPage(steps).flatMap((step) =>
      step.kind === "fill" ? step.fields.map((field) => field.target) : [step.target],
    ),
  );

/**
 * What a repair's answer changes in the recipe: `same` when a layout already does what it
 * does, so nothing is written; otherwise the next revision with the layout it `merged` the
 * answer into, `added`, or put in place of the least recently used one (`replaced`).
 */
export type RepairWrite<Document = LoginRecipeDocument> =
  | { kind: "same"; layout: string }
  | {
      kind: "merged" | "added" | "replaced";
      recipe: Document;
      layout: string;
      /** For `replaced`: the layout it took the place of. */
      removed?: string;
    };

/**
 * Writes a repair's answer into the recipe (ADR 0041). For a start page (`later` unset), an
 * answer whose start page a layout already has writes nothing, and one that only adds a
 * passkey button, or a button that sends a code or link (the `sent` route, ADR 0092,
 * delivery 8) the layout can hold, to a layout's start page is merged into that layout,
 * which keeps what it learned: the same steps there, locators included, or the same steps
 * by another locator while the page still shows every element the layout's start page
 * names (`shown`). An answer that differs from a layout only by a send button the layout
 * already has, or cannot hold, writes nothing. For a later step's page, the answer is the
 * stale layout cut before that step and continued, and only a layout with the same steps
 * makes it `same`. Anything else is a new
 * layout with the page's language; with `MAX_RECIPE_LAYOUTS` already, it takes the place of
 * the one least recently used: the later of its creation and its last use (`lastUsed`).
 */
export function repairWrite(
  recipe: LoginRecipeDocument,
  answer: LoginRecipe,
  options: {
    createdAt: number;
    language?: RecipeLanguage | undefined;
    lastUsed?: (key: string) => number | undefined;
    later?: boolean;
    /** The elements the repaired page showed, which a layout merged into must all name. */
    shown?: readonly LoginMarkerTarget[];
  },
): RepairWrite {
  const route = routeBodyOf(answer);
  const next = (layouts: LoginLayout[]) => ({
    ...recipe,
    revision: recipe.revision + 1,
    layouts,
  });
  if (options.later) {
    const steps = JSON.stringify(route.steps);
    const same = recipe.layouts.find((layout) => JSON.stringify(layout.steps) === steps);
    if (same) return { kind: "same", layout: same.key };
  } else {
    const page = startPage(route);
    const same = recipe.layouts.find((layout) => startPage(layout) === page);
    if (same) return { kind: "same", layout: same.key };
    // The model may name a start page's elements by other locators than the layout's, so
    // a layout doing the same on the page, whose every element the page still shows, takes
    // a button it lacks too, as its own locators found them: a passkey button, or a button
    // that sends a code or link that the layout can hold.
    const bare = startPage(route, ["passkey", "sent"]);
    const shape = startShape(route);
    const onPage = (layout: LoginLayout) =>
      startTargets(layout).every((target) =>
        options.shown?.some((shown) => sameLoginTarget(shown, target)),
      );
    const addsPasskey = (layout: LoginLayout) => route.passkey !== undefined && !layout.passkey;
    const addsSent = (layout: LoginLayout) =>
      route.sent !== undefined && !layout.sent && holdsSent(layout, route.sent);
    const merged = recipe.layouts.find(
      (layout) =>
        (addsPasskey(layout) || addsSent(layout)) &&
        agrees(layout.passkey, route.passkey) &&
        agrees(layout.sent, route.sent) &&
        (startPage(layout, ["passkey", "sent"]) === bare ||
          (startShape(layout) === shape && onPage(layout))),
    );
    if (merged)
      return {
        kind: "merged",
        layout: merged.key,
        recipe: next(
          recipe.layouts.map((layout) =>
            layout === merged
              ? {
                  ...layout,
                  ...(addsPasskey(layout) ? { passkey: route.passkey! } : {}),
                  ...(addsSent(layout) ? { sent: route.sent! } : {}),
                }
              : layout,
          ),
        ),
      };
    // A layout doing the same that already has the answer's send button's place filled, or
    // cannot hold it, gains nothing from the answer: one whose own button the model did not
    // name again, or one whose Continue the model named as the button though it leads on.
    const unsent = startPage(route, ["sent"]);
    const kept = recipe.layouts.find(
      (layout) =>
        startPage(layout, ["sent"]) === unsent &&
        (route.sent === undefined ? layout.sent !== undefined : !addsSent(layout)) &&
        agrees(layout.sent, route.sent),
    );
    if (kept) return { kind: "same", layout: kept.key };
  }
  // Keys are unique over the recipe's sign-in layouts and its list's (ADR 0060).
  const key = newLayoutKey(
    options.createdAt,
    storedLayouts(recipe).map((layout) => layout.key),
  );
  const added = toLoginLayout(answer, {
    key,
    ...(options.language ? { language: options.language } : {}),
    createdAt: options.createdAt,
  });
  if (recipe.layouts.length < MAX_RECIPE_LAYOUTS)
    return { kind: "added", layout: key, recipe: next([...recipe.layouts, added]) };
  const removed = leastUsed(recipe.layouts, options.lastUsed);
  return {
    kind: "replaced",
    layout: key,
    removed: removed.key,
    recipe: next([...recipe.layouts.filter((layout) => layout !== removed), added]),
  };
}

/** The layout used least recently: the later of its creation and its last use. */
function leastUsed<Layout extends { key: string; createdAt: number }>(
  layouts: readonly Layout[],
  lastUsed: ((key: string) => number | undefined) | undefined,
): Layout {
  const used = (layout: Layout) => Math.max(layout.createdAt, lastUsed?.(layout.key) ?? 0);
  return layouts.reduce((least, layout) => (used(layout) < used(least) ? layout : least));
}

/**
 * The passkey route beside a list on `path` (ADR 0079), pressing `target`: the passkey-only
 * layout of `carried` (ADR 0053) for the same button, with the handlers and markers it
 * learned, as `from`; otherwise a new one, as a passkey-only start page is generated.
 */
export function listPasskeyRoute(
  path: string,
  target: LoginTarget,
  carried?: LoginRecipeDocument,
): { route: LoginRouteBody; from?: string } {
  const kept = carried?.layouts.find(
    (layout) =>
      layout.passkeyOnly &&
      layout.passkey?.path === path &&
      sameLoginTarget(layout.passkey.target, target),
  );
  if (kept) {
    const { key, language: _language, createdAt: _createdAt, ...route } = kept;
    return { route: { ...route, pageKind: "sign-in" }, from: key };
  }
  return {
    route: {
      pageKind: "sign-in",
      slots: [],
      passkeyOnly: true,
      passkey: { path, target },
      steps: [{ kind: "click", path, target, purpose: "submit" }],
      maxSubmissions: 1,
    },
  };
}

/**
 * What a repair's list of accounts writes into a chooser recipe (ADR 0041 section 6): `same`
 * when a layout already has its buttons, so nothing is written; otherwise the next revision
 * with it as a new layout, without branches, which the next login generates (ADR 0028), in
 * place of the least recently used one when `MAX_RECIPE_LAYOUTS` are held. A passkey button
 * the answer names beside a list a layout already has is `merged` into that layout as its
 * `passkey`, added or in place of one on another button, and its branches stay (ADR 0079);
 * an answer without one leaves a layout's `passkey` as it is.
 */
export function chooserRepairWrite(
  recipe: LoginChooserDocument,
  answer: LoginChooserLayout,
  lastUsed?: (key: string) => number | undefined,
): RepairWrite<LoginChooserDocument> {
  const buttons = (layout: LoginChooserLayout) =>
    JSON.stringify([layout.other ?? null, layout.continue ?? null]);
  const next = (layouts: LoginChooserLayout[]) => ({
    ...recipe,
    revision: recipe.revision + 1,
    chooser: { ...recipe.chooser, layouts },
  });
  const { layouts } = recipe.chooser;
  const same = layouts.find((layout) => buttons(layout) === buttons(answer));
  if (same) {
    const button = answer.passkey?.passkey;
    const held = same.passkey?.passkey;
    if (!button || (held && sameLoginTarget(held.target, button.target)))
      return { kind: "same", layout: same.key };
    return {
      kind: "merged",
      layout: same.key,
      recipe: next(
        layouts.map((layout) =>
          layout === same ? { ...layout, passkey: answer.passkey! } : layout,
        ),
      ),
    };
  }
  if (layouts.length < MAX_RECIPE_LAYOUTS)
    return { kind: "added", layout: answer.key, recipe: next([...layouts, answer]) };
  const removed = leastUsed(layouts, lastUsed);
  return {
    kind: "replaced",
    layout: answer.key,
    removed: removed.key,
    recipe: next([...layouts.filter((layout) => layout !== removed), answer]),
  };
}

/**
 * A layout cut before the first step of the page that no longer matches, as the base that
 * page continues (ADR 0041 section 4): its steps before that one, without its signed-in markers, so the page after
 * its last `advance` is generated as a continuation (ADR 0018). `undefined` when the step
 * does not follow an `advance`, or the layout has other variants, which a continuation
 * never extends.
 */
export function repairBase(layout: LoginRecipe, step: number): LoginRecipe | undefined {
  const before = layout.steps[step - 1];
  const failed = layout.steps[step];
  if (
    !before ||
    !failed ||
    layout.alternatives ||
    layout.passkeyOnly ||
    loginStepEffect(before) !== "advance"
  )
    return undefined;
  const { completion: _completion, ...rest } = layout;
  return { ...rest, steps: layout.steps.slice(0, step) };
}

/** What a passkey handler repair writes (ADR 0049 amendment of 2026-12-20). */
export type PasskeyHandlerWrite =
  | { kind: "same" }
  | { kind: "added"; recipe: LoginRecipeDocument; units: { layout: string; handler: number }[] };

/** The most handlers a route holds (`loginRouteBodySchema`). */
const MAX_HANDLERS = 16;

/** Every element target a layout names anywhere: steps, buttons, handlers and markers. */
function layoutTargets(value: unknown, found: LoginTarget[] = []): LoginTarget[] {
  if (Array.isArray(value)) for (const entry of value) layoutTargets(entry, found);
  else if (typeof value === "object" && value !== null) {
    if ("by" in value && "value" in value) found.push(value as LoginTarget);
    else for (const entry of Object.values(value)) layoutTargets(entry, found);
  }
  return found;
}

/**
 * The layout without the clicks on `target` that send the fields typed on their page just
 * before: such a page shows a field to type in, so it never reads as a passkey page with the
 * same button (ADR 0049 amendment of 2026-12-26). A field entered on a software keyboard may be
 * read-only, as the account a passkey page shows is, and is none.
 */
function withoutFormClicks(layout: LoginLayout, target: LoginTarget): LoginLayout {
  const without = (steps: LoginStep[]) =>
    steps.filter((step, at) => {
      if (step.kind !== "click" || !sameLoginTarget(step.target, target)) return true;
      const ended = steps.findLastIndex((other, index) => index < at && endsPage(other));
      return !steps
        .slice(ended + 1, at)
        .some(
          (other) =>
            other.kind === "fill" &&
            other.path === step.path &&
            other.fields.some((field) => !field.keypad),
        );
    });
  return {
    ...layout,
    steps: without(layout.steps),
    ...(layout.alternatives
      ? {
          alternatives: layout.alternatives.map((variant) => ({
            ...variant,
            steps: without(variant.steps),
          })),
        }
      : {}),
  };
}

/**
 * Writes the button a start page's passkey repair answered as a `passkey` handler on
 * `path` into each sign-in layout of `recipe` that starts on that path (ADR 0049 amendment
 * of 2026-12-20): a page whose heading names a passkey sign-in, shown on the recipe's start
 * path in place of its form, as Rakuten's `Continue with "Passkey"` beside a remembered
 * account. A layout that already has a `passkey` handler on the path keeps it, so what a
 * judgement learned there stays; one whose steps, buttons, handlers or markers already
 * name the button, or that holds the most handlers, takes none, as the judge adds none
 * there; and a passkey-only layout (ADR 0053) takes none, as its button is its route. With
 * `headed`, the button is a step button under the page's heading that names the passkey
 * (`headingPasskeyButton`), and a layout that names it only as the click that sends a form's
 * fields takes the handler too, as JAL's 「ログイン」 below the member number (amendment of
 * 2026-12-26): the extension enters it only on a page with that heading and no field.
 * Nothing else of the recipe changes, so a login starts at the handler as at any learned
 * one. `same` when no layout gains one.
 */
export function passkeyHandlerWrite(
  recipe: LoginRecipeDocument,
  path: string,
  target: LoginTarget,
  { headed }: { headed: boolean },
): PasskeyHandlerWrite {
  const units: { layout: string; handler: number }[] = [];
  const layouts = recipe.layouts.map((layout) => {
    if (layout.passkeyOnly) return layout;
    const starts = recipeStartSteps(layoutRecipe(recipe, layout)).some(
      (step) => step.path === path,
    );
    const handlers = layout.handlers ?? [];
    if (
      !starts ||
      handlers.length >= MAX_HANDLERS ||
      handlers.some((handler) => handler.kind === "passkey" && handler.path === path) ||
      layoutTargets(headed ? withoutFormClicks(layout, target) : layout).some((named) =>
        sameLoginTarget(named, target),
      )
    )
      return layout;
    units.push({ layout: layout.key, handler: handlers.length });
    return { ...layout, handlers: [...handlers, { kind: "passkey" as const, path, target }] };
  });
  if (!units.length) return { kind: "same" };
  return {
    kind: "added",
    recipe: { ...recipe, revision: recipe.revision + 1, layouts },
    units,
  };
}
