import {
  codeDestinationRefusal,
  ownCodeDestinationRefusal,
  emailCodeRefusal,
  codeInputByName,
  detailFieldInputs,
  detailInputRefusal,
  extendsRecipe,
  fillRoles,
  handlerTargets,
  isCodeField,
  isTotpCode,
  loginEntryRecipeSchema,
  loginRecipeSchema,
  loginStepEffect,
  MAX_COMPLETION_MARKERS,
  movedCodeAt,
  namesAuthenticatorChoice,
  namesPasswordChoice,
  passwordVariants,
  pressesStepButton,
  identifierOnlyButton,
  recipeHasRoute,
  refillsLoginSlot,
  replacesClick,
  routeFillTargets,
  sameLoginTarget as sameTarget,
  splitCodeInputs,
  type DetailField,
  type LoginFieldTarget,
  type LoginEntryRecipe,
  type LoginObservation,
  type LoginRecipe,
  type LoginStep,
  type LoginMarkerTarget,
  type LoginTarget,
  type MovedCode,
  type PageKind,
} from "@pateat/contracts";
import { loginMoveFits } from "@pateat/contracts/site";
import * as v from "valibot";
import { registersPasskey, type EntryTarget } from "./plan";

// Generated recipes are built one page at a time (ADR 0018): each validated page plan is
// appended as steps, and a signed-in marker is added once the first sign-in is judged.

export type AssemblyRejection =
  /** The recipe already has a signed-in marker, so it is no longer being generated. */
  | "already-complete"
  /** The recipe's last step submits, so no later page belongs to it. */
  | "not-advancing"
  /**
   * The later page fills a slot the recipe already fills, as an identifier form shown
   * again where it posted: it is not the next page of this sign-in.
   */
  | "slot-refilled"
  | "origin-mismatch"
  /** The result breaks the recipe contract, such as its step, slot or submission bounds. */
  | "invalid-recipe";

export type CompletionRejection =
  /** The marker is one of the recipe's markers of the page's origin already. */
  | "already-learned"
  /** The recipe has four markers already (ADR 0029). */
  | "marker-limit"
  | "origin-mismatch"
  /**
   * The marker is an element one of the recipe's own steps, its passkey route or handlers
   * use, or its account switch or rejection, on any path: a marker proves a sign-in
   * wherever it shows.
   */
  | "step-target"
  /** The marker is not an element of the judged page. */
  | "not-on-page"
  /**
   * The marker is a button whose text names the authenticator app's code
   * (`namesAuthenticatorChoice`, ADR 0081): a sign-in step's button, which the extension
   * may name by its text even when it is a `role="button"` widget that a marker's lookup
   * never finds; or a button named by its text on a page that shows a code input, where
   * the extension names such widgets too (ADR 0027 amendment of 2026-11-04). The page is
   * then a challenge, as with `login-page`.
   */
  | "sign-in-choice"
  /**
   * The page still shows an element a step or handler uses on that path, a field any step
   * fills, or the rejection: it is a login page again.
   */
  | "login-page"
  /** The marker would break the recipe contract, such as its observation bound. */
  | "invalid-recipe";

const effects = (steps: readonly LoginStep[]) =>
  steps.filter((step) => {
    const effect = loginStepEffect(step);
    return effect === "advance" || effect === "submit";
  }).length;
const stepTargets = (step: LoginStep) =>
  step.kind === "fill" ? step.fields.map((field) => field.target) : [step.target];
/** Every element a handler of the recipe uses on `path`: buttons, code and detail inputs. */
const handlerElements = (recipe: LoginRecipe, path: string) =>
  (recipe.handlers ?? []).filter((handler) => handler.path === path).flatMap(handlerTargets);
/**
 * Every element a route's step uses on `path`: each password variant's, and the passkey
 * route's button (ADR 0027).
 */
const routeTargets = (recipe: LoginRecipe, path: string) => [
  ...passwordVariants(recipe)
    .flatMap((variant) => variant.steps)
    .filter((step) => step.path === path)
    .flatMap(stepTargets),
  ...(recipe.passkey?.path === path ? [recipe.passkey.target] : []),
];
const filledSlots = (steps: readonly LoginStep[]) =>
  steps.flatMap((step) => (step.kind === "fill" ? step.fields.map((field) => field.slot) : []));

/**
 * The recipe of a page's sign-in entry (ADR 0031): its origin, the page's path and the
 * link's locator, and nothing else. It never gains steps, so it is always built whole;
 * the caller stores it with a conditional write at `revision`.
 */
export function entryRecipe(page: {
  id: string;
  revision: number;
  origin: string;
  path: string;
  target: EntryTarget;
}): { ok: true; recipe: LoginEntryRecipe } | { ok: false; reason: "invalid-recipe" } {
  const recipe = v.safeParse(loginEntryRecipeSchema, {
    version: 1,
    id: page.id,
    revision: page.revision,
    origin: page.origin,
    entry: { path: page.path, target: page.target },
  });
  return recipe.success
    ? { ok: true, recipe: recipe.output }
    : { ok: false, reason: "invalid-recipe" };
}

/**
 * Starts a recipe from the first page's steps, or appends a later page's steps to a
 * recipe whose last step advances. Slots are the ones the steps fill, so a binding
 * never has to cover a slot the recipe does not use. A first page may also bring
 * `alternatives`, the steps of its other identifier sets, which become the password
 * route's other variants, and `passkey`, the start page's passkey sign-in button, which
 * becomes the `passkey` route (ADR 0027); a continuation needs a single-variant recipe and
 * a page with neither. With `replacesLast`, the page's steps take the place of the base's
 * final `advance` click, whose button stayed disabled while a password input opened on
 * its page, instead of following it: they must fill the `password` slot and click the
 * same element only as their last step (`replacesClick`, ADR 0018 amendment of
 * 2026-11-03). The revision is the next one; the caller stores it with a
 * conditional write. The recipe keeps the first account switch a page names that is not
 * also one of its click targets, its passkey button, a handler's element, its rejection or
 * a signed-in marker.
 */
export function appendPageSteps(
  base: LoginRecipe | undefined,
  page: {
    id: string;
    origin: string;
    steps: readonly LoginStep[];
    alternatives?: readonly (readonly LoginStep[])[];
    accountSwitch?: LoginTarget;
    /** The start page's passkey sign-in button, the `passkey` route (ADR 0027). */
    passkey?: LoginTarget;
    passkeyOnly?: true;
    /** The start page's button that sends a code or link, the `sent` route (ADR 0092). */
    sent?: LoginTarget;
    /** The page's kind (ADR 0035); a continuation keeps the recipe's own. */
    pageKind: PageKind;
    /** The page's steps replace the base's final `advance` click (ADR 0018). */
    replacesLast?: true;
  },
): { ok: true; recipe: LoginRecipe } | { ok: false; reason: AssemblyRejection } {
  const alternatives = page.alternatives ?? [];
  // The base's steps the page's follow: all of them, or all but the click it replaces.
  const before = page.replacesLast ? (base?.steps.slice(0, -1) ?? []) : (base?.steps ?? []);
  if (page.replacesLast && !base) return { ok: false, reason: "invalid-recipe" };
  if (base) {
    if (base.origin !== page.origin) return { ok: false, reason: "origin-mismatch" };
    if (base.completion) return { ok: false, reason: "already-complete" };
    const last = base.steps.at(-1);
    if (base.alternatives || !last || loginStepEffect(last) !== "advance")
      return { ok: false, reason: "not-advancing" };
    // Variants and routes all start on the start page, so a later page never brings its own.
    if (alternatives.length || page.passkey || page.sent)
      return { ok: false, reason: "invalid-recipe" };
    if (page.replacesLast && !replacesClick(last, page.steps))
      return { ok: false, reason: "invalid-recipe" };
    if (refillsLoginSlot(before, page.steps)) return { ok: false, reason: "slot-refilled" };
  }
  const steps = [...before, ...page.steps];
  const variants = [steps, ...alternatives];
  const { accountSwitch: kept, ...held } = base ?? {};
  // A page that continues the base after its own click on the `sent` button shows that the
  // button leads on to another page of the route, as an identifier-first Continue before
  // the password page, instead of sending a code or link: the `sent` route and its link
  // pages go (ADR 0092, delivery 8).
  const leadsOn =
    base?.sent !== undefined &&
    base.steps.some(
      (step) =>
        step.kind === "click" &&
        step.path === base.sent!.path &&
        sameTarget(step.target, base.sent!.target),
    );
  const rest = leadsOn ? withoutSentRoute(held) : held;
  const passkey = base?.passkey?.target ?? page.passkey;
  // Elements the switch must not be: the base's handlers, rejection and markers, and the
  // button that sends a code or link.
  const sent = (leadsOn ? undefined : base?.sent?.target) ?? page.sent;
  const taken = [
    ...(sent ? [sent] : []),
    // A `link` page names no element.
    ...(base?.handlers ?? []).flatMap(handlerTargets),
    ...(base?.rejection ? [base.rejection] : []),
    ...(base?.completion ?? []).map((marker) => marker.target),
  ];
  const accountSwitch = [kept, page.accountSwitch].find(
    (target) =>
      target !== undefined &&
      !(passkey && sameTarget(passkey, target)) &&
      !taken.some((element) => sameTarget(element, target)) &&
      !variants.some((variant) =>
        variant.some((step) => step.kind === "click" && sameTarget(step.target, target)),
      ),
  );
  const draft = {
    ...rest,
    ...(accountSwitch ? { accountSwitch } : {}),
    version: 1,
    id: base?.id ?? page.id,
    revision: (base?.revision ?? 0) + 1,
    origin: page.origin,
    slots: [...new Set(filledSlots(steps))],
    steps,
    ...(alternatives.length
      ? {
          alternatives: alternatives.map((variant) => ({
            slots: [...new Set(filledSlots(variant))],
            steps: [...variant],
          })),
        }
      : {}),
    ...(page.passkeyOnly ? { passkeyOnly: true } : {}),
    ...(page.passkey ? { passkey: { path: steps[0]!.path, target: page.passkey } } : {}),
    pageKind: base ? base.pageKind : page.pageKind,
    maxSubmissions: Math.max(1, ...variants.map(effects)),
  };
  // A button that sends a code or link that the recipe cannot hold, as one on a page whose
  // steps type no username before their first effect, is dropped rather than refusing the
  // page (ADR 0092, delivery 8).
  const sentRoute = page.sent ? { sent: { path: steps[0]!.path, target: page.sent } } : undefined;
  let recipe = v.safeParse(loginRecipeSchema, { ...draft, ...sentRoute });
  if (!recipe.success && sentRoute) recipe = v.safeParse(loginRecipeSchema, draft);
  return recipe.success
    ? { ok: true, recipe: recipe.output }
    : { ok: false, reason: "invalid-recipe" };
}

/** The recipe's parts without its `sent` route and the `link` pages that follow its press. */
function withoutSentRoute<Recipe extends Partial<Pick<LoginRecipe, "sent" | "handlers">>>(
  recipe: Recipe,
): Recipe {
  const { sent: _sent, handlers, ...kept } = recipe;
  const others = handlers?.filter((handler) => handler.kind !== "link");
  return { ...kept, ...(others?.length ? { handlers: others } : {}) } as Recipe;
}

/**
 * The elements a recipe's steps, passkey route, handlers, account switch and rejection use
 * on any path, which are never its signed-in marker (`addCompletion`): a sign-in page shows
 * them too. The judge is told which of a page's candidates they are, so it names another
 * marker where a site gives one locator to elements of several pages.
 */
export function recipeElements(base: LoginRecipe): LoginMarkerTarget[] {
  // Every variant's steps count, whichever one the judged login ran, and the passkey
  // route's button (ADR 0027).
  return [
    ...passwordVariants(base).flatMap((variant) => variant.steps.flatMap(stepTargets)),
    ...(base.passkey ? [base.passkey.target] : []),
    ...(base.sent ? [base.sent.target] : []),
    ...(base.handlers ?? []).flatMap(handlerTargets),
    ...(base.movedCodes ?? []).flatMap(movedCodeTargets),
    // A login page that shows the switch or the rejection must not read as signed in.
    ...(base.accountSwitch ? [base.accountSwitch] : []),
    ...(base.rejection ? [base.rejection] : []),
  ];
}

/**
 * Adds the judged signed-in marker to a generated recipe in its next revision (ADR 0029):
 * the first one, or one more after those learned before, up to four. A marker proves a
 * sign-in on any path, so it must be an element of the judged page and none of the
 * elements the recipe's steps, passkey route or handlers use on any path, nor its account
 * switch or rejection. The page must not still show any element a step or handler uses
 * on its own path, a field any step fills on any path, or the rejection: a failed sign-in
 * that shows the login form again, on its own path or where the form posted, is not
 * learned as signed in. On a step's own path the marker also
 * lists that path's fill fields as `absent`, since the executor checks it after every
 * step and counts hidden elements. A page of another HTTPS origin, which a login's tab
 * moved to (ADR 0022), stores that origin with its marker; the recipe's paths
 * are not that origin's, so its own steps' paths are not compared there.
 */
export function addCompletion(
  base: LoginRecipe,
  page: Pick<LoginObservation, "origin" | "path" | "candidates">,
  target: LoginMarkerTarget,
): { ok: true; recipe: LoginRecipe } | { ok: false; reason: CompletionRejection } {
  const markers = base.completion ?? [];
  const moved = base.origin !== page.origin;
  if (
    markers.some(
      (marker) =>
        (marker.origin ?? base.origin) === page.origin && sameTarget(marker.target, target),
    )
  )
    return { ok: false, reason: "already-learned" };
  if (markers.length >= MAX_COMPLETION_MARKERS) return { ok: false, reason: "marker-limit" };
  if (moved && !loginMoveFits(base.origin, page.origin, true))
    return { ok: false, reason: "origin-mismatch" };
  if (!page.candidates.some((candidate) => sameTarget(candidate.target, target)))
    return { ok: false, reason: "not-on-page" };
  const steps = passwordVariants(base).flatMap((variant) => variant.steps);
  // Buttons such as "Next" may recur on signed-in pages elsewhere; fill fields do not. A
  // handler's element on this path shows its page, as a `totp` handler's code field does
  // (ADR 0027), and the rejection a failed sign-in. The account switch is not checked: a
  // signed-in page's account menu may read like it. Checked before the marker itself, so a
  // page that is still the login's never passes as one whose marker only could not be
  // stored.
  const loginElements = [
    ...(moved ? [] : routeTargets(base, page.path)),
    ...routeFillTargets(base, "password"),
    ...(moved
      ? movedCodeTargets(movedCodeAt(base, page.origin, page.path))
      : handlerElements(base, page.path)),
    ...(!moved && base.rejection ? [base.rejection] : []),
  ];
  if (
    page.candidates.some((candidate) =>
      loginElements.some((element) => sameTarget(element, candidate.target)),
    )
  )
    return { ok: false, reason: "login-page" };
  if (recipeElements(base).some((element) => sameTarget(element, target)))
    return { ok: false, reason: "step-target" };
  if (
    target.by === "text" &&
    (namesAuthenticatorChoice(target.value) ||
      (page.candidates.some(isCodeField) &&
        page.candidates.some(
          (candidate) => candidate.role === "button" && sameTarget(candidate.target, target),
        )))
  )
    return { ok: false, reason: "sign-in-choice" };
  const absent = steps
    .filter((step) => !moved && step.path === page.path && step.kind === "fill")
    .flatMap(stepTargets)
    .filter((field, index, all) => all.findIndex((other) => sameTarget(other, field)) === index);
  // A marker lists at most 4 absent elements; with more, nothing is learned rather than a
  // marker that a sign-in page could satisfy.
  if (absent.length > 4) return { ok: false, reason: "invalid-recipe" };
  const recipe = v.safeParse(loginRecipeSchema, {
    ...base,
    revision: base.revision + 1,
    completion: [
      ...markers,
      { target, ...(moved ? { origin: page.origin } : {}), ...(absent.length ? { absent } : {}) },
    ],
  });
  return recipe.success
    ? { ok: true, recipe: recipe.output }
    : { ok: false, reason: "invalid-recipe" };
}

/** A moved code page's code input and button (ADR 0022). */
const movedCodeTargets = (code: MovedCode | undefined): LoginTarget[] =>
  code ? [code.field, ...(code.target ? [code.target] : [])] : [];

/**
 * Adds the code page a login's tab moved to on another origin of the recipe's site to the
 * recipe in its next revision (ADR 0022 amendment of 2026-12-25), with the checks of a
 * `totp` handler's field and button. The page's own origin and path hold it, so the recipe's
 * elements on its own origin are not compared, but its markers of that origin are: a page
 * whose code form a marker names would read as signed in. A page the recipe has already keeps
 * its place, with the new input and button once it no longer shows both of the old ones, or
 * once the judge names a button where none was kept.
 */
export function addMovedCode(
  base: LoginRecipe,
  page: Pick<LoginObservation, "origin" | "path" | "candidates">,
  code: { field: LoginFieldTarget; target?: LoginTarget | undefined },
): { ok: true; recipe: LoginRecipe } | { ok: false; reason: HandlerRejection } {
  if (
    page.origin === base.origin ||
    !page.origin.startsWith("https://") ||
    !loginMoveFits(base.origin, page.origin, false)
  )
    return { ok: false, reason: "origin-mismatch" };
  const { field: named, target } = code;
  const field = page.candidates.find(
    (candidate) =>
      (fillRoles as readonly string[]).includes(candidate.role) &&
      sameTarget(candidate.target, named),
  );
  const button =
    target &&
    page.candidates.find(
      (candidate) =>
        candidate.role === "button" && !candidate.overlaid && sameTarget(candidate.target, target),
    );
  if (!field || (target && !button)) return { ok: false, reason: "not-on-page" };
  const known = movedCodeAt(base, page.origin, page.path);
  if (
    known &&
    // One kept without a button takes the one the page needs by now.
    (known.target || !target) &&
    movedCodeTargets(known).every((element) =>
      page.candidates.some((candidate) => sameTarget(candidate.target, element)),
    )
  )
    return { ok: false, reason: "duplicate" };
  if (!isTotpCode(page, field, button)) return { ok: false, reason: "not-code-field" };
  const markers = (base.completion ?? [])
    .filter((marker) => marker.origin === page.origin)
    .map((marker) => marker.target);
  if (
    markers.some((marker) =>
      [...(splitCodeInputs(page, field) ?? [field]), ...(button ? [button] : [])].some((own) =>
        sameTarget(marker, own.target),
      ),
    )
  )
    return { ok: false, reason: "step-target" };
  const learned: MovedCode = {
    origin: page.origin,
    path: page.path,
    field: named,
    ...(target ? { target } : {}),
  };
  const codes = base.movedCodes ?? [];
  const recipe = v.safeParse(loginRecipeSchema, {
    ...base,
    revision: base.revision + 1,
    movedCodes: known
      ? codes.map((entry) => (entry === known ? learned : entry))
      : [...codes, learned],
  });
  return recipe.success && extendsRecipe(base, recipe.output)
    ? { ok: true, recipe: recipe.output }
    : { ok: false, reason: "invalid-recipe" };
}

export type HandlerRejection =
  | "origin-mismatch"
  /** A `link` page for a recipe without the `sent` route (ADR 0092, delivery 8). */
  | "no-sent-route"
  /** The button is not a button of the judged page. */
  | "not-on-page"
  /**
   * The button registers, adds or sets up a passkey, or helps with or explains one, rather
   * than signing in with one (`registersPasskey`).
   */
  | "registration"
  /**
   * A `password` handler's button whose label or text does not name the password as the
   * way to confirm the sign-in (`namesPasswordChoice`, ADR 0048).
   */
  | "not-password"
  /**
   * A `password` handler for a recipe that already fills the `password` slot: it has
   * passed the page that asks for the password (ADR 0048).
   */
  | "password-filled"
  /**
   * An `authenticator` handler's button whose label or text does not name an
   * authenticator app's code as the way to confirm the sign-in
   * (`namesAuthenticatorChoice`, ADR 0081).
   */
  | "not-authenticator"
  /**
   * A `totp` handler's field is not an input the executor fills a TOTP code into, shorter
   * than 6 characters or one of several code inputs of its form, or its button is in
   * another form.
   */
  | "not-code-field"
  /**
   * The button is one of the recipe's step targets on that path, its account switch,
   * rejection or completion marker, or another handler's element there; or a `totp`
   * handler's field is a field the route fills.
   */
  | "step-target"
  /**
   * A `detail` handler's input is not an input of the page that `detailInputRefusal`
   * accepts with its button (ADR 0061).
   */
  | "not-detail-field"
  /**
   * A `code-destination` handler's page does not ask where to send a code, or its button
   * does not only go on (`codeDestinationRefusal`, ADR 0092 amendment of 2026-12-24).
   */
  | "not-code-destination"
  /**
   * An `email-code` handler's button does not take a mailed code as the way to confirm the
   * sign-in (`emailCodeRefusal`, ADR 0092 amendment of 2026-12-25).
   */
  | "not-email-code"
  /** The recipe already has a handler of this kind on that path. */
  | "duplicate"
  /** The result breaks the recipe contract, such as its handler bound. */
  | "invalid-recipe";

/**
 * Adds a handler for the judged page to a generated recipe in its next revision (ADR
 * 0027): a `passkey` handler for its security-key or passkey button, a `password` handler
 * for its button that goes on to the password (ADR 0048), an `authenticator` handler for
 * its button that goes on to an authenticator app's code (ADR 0081), a `code-destination`
 * handler for the button or link that goes on from the page that asks where to send a code
 * (ADR 0092 amendment of 2026-12-24), an `email-code` handler for the button that takes a
 * mailed code (its amendment of 2026-12-25), or a `totp` handler for its
 * TOTP code field and the button that submits it, or the field alone on a page that
 * shows no button for it (ADR 0027 amendment of 2026-10-23). The route's steps
 * are kept as they are, so a running login can take the result over (`extendsRecipe`).
 * The page may be on a route path: a second-factor form on the sign-in path still gets a
 * handler. A `totp` handler's button may even be the route's own submit button on that
 * path, as on a page that asks for the code in the sign-in form after the password, but
 * its field is never a field the route fills. A page on a path with `[id]` in place of a
 * token-like segment gets one too (ADR 0039): the extension compares a live page through
 * the same redacted path, so the handler matches that page of every tenant.
 */
export function addHandler(
  base: LoginRecipe,
  page: Pick<
    LoginObservation,
    "origin" | "path" | "candidates" | "headings" | "title" | "nearButtons" | "nearCode"
  >,
  handler:
    | { kind: "passkey" | "password" | "authenticator" | "email-code"; target: LoginTarget }
    | {
        kind: "code-destination";
        /** The code's input on a page that takes the code itself. */
        field?: LoginFieldTarget | undefined;
        target: LoginTarget;
        channel: "email" | "sms";
      }
    | { kind: "totp"; field: LoginFieldTarget; target?: LoginTarget | undefined }
    | {
        kind: "sent-code";
        field: LoginFieldTarget;
        target?: LoginTarget | undefined;
        channel: "email" | "sms";
      }
    | { kind: "detail"; fields: DetailField[]; target: LoginTarget }
    | { kind: "link" },
): { ok: true; recipe: LoginRecipe } | { ok: false; reason: HandlerRejection } {
  if (base.origin !== page.origin) return { ok: false, reason: "origin-mismatch" };
  const target = "target" in handler ? handler.target : undefined;
  const button =
    target &&
    page.candidates.find(
      (candidate) =>
        (candidate.role === "button" ||
          (handler.kind === "code-destination" && candidate.role === "link")) &&
        !candidate.overlaid &&
        (!candidate.transparent || handler.kind === "totp" || handler.kind === "sent-code") &&
        sameTarget(candidate.target, target),
    );
  if (target && !button) return { ok: false, reason: "not-on-page" };
  const handlers = base.handlers ?? [];
  if (handlers.some((entry) => entry.kind === handler.kind && entry.path === page.path))
    return { ok: false, reason: "duplicate" };
  // A page that asks for a sent code and one that asks for an authenticator app's may share
  // a path and an input, as Luma's dialog does (ADR 0027 amendment of 2026-11-17): the
  // words around the field tell them apart when they are entered (ADR 0092), so a
  // `totp` and a `sent-code` handler may name the same field and button. So may one and a
  // `passkey` handler with a step's button, entered only on a page without a field (ADR 0049
  // amendment of 2026-12-26).
  const codeKinds = ["totp", "sent-code"];
  const others = [
    ...(base.accountSwitch ? [base.accountSwitch] : []),
    ...(base.rejection ? [base.rejection] : []),
    ...(base.completion ?? []).map((marker) => marker.target),
    ...(codeKinds.includes(handler.kind)
      ? (base.handlers ?? [])
          .filter(
            (entry) =>
              entry.path === page.path &&
              !codeKinds.includes(entry.kind) &&
              !pressesStepButton(base, entry),
          )
          .flatMap(handlerTargets)
      : handlerElements(base, page.path)),
  ];
  if (handler.kind === "link") {
    // A page that says a link was sent follows the `sent` route's press alone (ADR
    // 0092, delivery 8), and names no element.
    if (!recipeHasRoute(base, "sent")) return { ok: false, reason: "no-sent-route" };
  } else if (handler.kind === "detail") {
    // A detail handler always has a button, which must be on the page (ADR 0061).
    if (!button) return { ok: false, reason: "not-on-page" };
    // The judge's checks, again (ADR 0061). The route's sign-in form may still show beside
    // the inputs, so no input or button is a route step's, a route fill field anywhere, or
    // another element the recipe checks. A split value's part may be a select, and a digit
    // group's input must still allow its length (ADR 0061).
    const entries = handler.fields.flatMap(detailFieldInputs);
    const inputs = entries.map((entry) => ({
      entry,
      field: page.candidates.find(
        (candidate) =>
          ((fillRoles as readonly string[]).includes(candidate.role) ||
            candidate.role === "select") &&
          sameTarget(candidate.target, entry.target),
      ),
    }));
    if (inputs.some((input) => !input.field)) return { ok: false, reason: "not-on-page" };
    if (inputs.some((input) => detailInputRefusal(input.entry, input.field!, button)))
      return { ok: false, reason: "not-detail-field" };
    const fills = routeFillTargets(base, "password");
    if (
      [...fills, ...routeTargets(base, page.path), ...others].some((element) =>
        [...entries.map((entry) => entry.target), handler.target].some((own) =>
          sameTarget(element, own),
        ),
      )
    )
      return { ok: false, reason: "step-target" };
  } else if (handler.kind !== "totp" && handler.kind !== "sent-code") {
    if (!button) return { ok: false, reason: "not-on-page" };
    // The label, the text and an id, name or test ID locator all count.
    if (handler.kind === "passkey" && registersPasskey(button))
      return { ok: false, reason: "registration" };
    // The button's label and its text or accessible-name locator, whichever it has, all
    // name the password choice; a recipe that already types the password never learns one
    // (ADR 0048). A button named by its accessible name shows text the page did not send,
    // such as "Select", which the extension checks before it presses it.
    if (handler.kind === "password") {
      const texts = [
        button.label,
        button.target.by === "text" || button.target.by === "accessible-name"
          ? button.target.value
          : undefined,
      ].filter((text) => text !== undefined);
      if (!texts.length || !texts.every(namesPasswordChoice))
        return { ok: false, reason: "not-password" };
      if (
        passwordVariants(base).some((variant) =>
          variant.steps.some(
            (step) =>
              step.kind === "fill" && step.fields.some((field) => field.slot === "password"),
          ),
        )
      )
        return { ok: false, reason: "password-filled" };
    }
    // The button's label and its text locator, whichever it has, both name an
    // authenticator app's code as the way to confirm the sign-in (ADR 0081). Unlike a
    // `password` handler it may follow a recipe that types the password: the choice of a
    // second factor comes after it.
    if (handler.kind === "authenticator") {
      const texts = [
        button.label,
        button.target.by === "text" ? button.target.value : undefined,
      ].filter((text) => text !== undefined);
      if (!texts.length || !texts.every(namesAuthenticatorChoice))
        return { ok: false, reason: "not-authenticator" };
    }
    // The judge's checks, again (ADR 0092 amendment of 2026-12-24).
    if (handler.kind === "code-destination") {
      const { field } = handler;
      const input = field && page.candidates.find((entry) => sameTarget(entry.target, field));
      if (
        field
          ? !input || ownCodeDestinationRefusal(page, button, input)
          : codeDestinationRefusal(page, button)
      )
        return { ok: false, reason: "not-code-destination" };
    }
    if (handler.kind === "email-code") {
      // Only a login without a password chooses it (ADR 0092 amendment of 2026-12-25).
      if (!recipeHasRoute(base, "sent")) return { ok: false, reason: "no-sent-route" };
      if (emailCodeRefusal(page, button)) return { ok: false, reason: "not-email-code" };
    }
    if (
      [...routeTargets(base, page.path), ...others].some((element) =>
        sameTarget(element, handler.target),
      )
    )
      return { ok: false, reason: "step-target" };
  } else {
    const field = page.candidates.find(
      (candidate) =>
        (fillRoles as readonly string[]).includes(candidate.role) &&
        sameTarget(candidate.target, handler.field),
    );
    if (!field) return { ok: false, reason: "not-on-page" };
    // The judge's own checks, again: the executor fills a TOTP code only into such a field
    // (ADR 0013), and one per form with its button, or in a form that shows none.
    if (!isTotpCode(page, field, button, { sent: handler.kind === "sent-code" }))
      return { ok: false, reason: "not-code-field" };
    const fills = routeFillTargets(base, "password");
    // A split code's other inputs are filled too.
    const filled = (splitCodeInputs(page, field) ?? [field]).map((input) => input.target);
    // A site may give its code input the locator of a sign-in field, as Visit Japan Web does
    // on the same path (ADR 0029 amendment of 2026-12-25). It is taken only when it names
    // itself a code's, and with a button that no step of the route presses there: the
    // sign-in form then never shows as the code's page. A field filled on another path alone
    // stays refused, as the extension looks for the route's fields on the handler's own.
    const here = routeTargets(base, page.path);
    const swapped =
      codeInputByName(field) &&
      target !== undefined &&
      !here.some((element) => sameTarget(element, target));
    const taken = swapped
      ? fills.filter((fill) => !here.some((element) => sameTarget(element, fill)))
      : [...fills, ...here];
    if (
      [...taken, ...others].some((element) => filled.some((input) => sameTarget(element, input))) ||
      (target !== undefined &&
        [
          ...fills,
          ...(base.passkey?.path === page.path ? [base.passkey.target] : []),
          ...others,
        ].some((element) => sameTarget(element, target)))
    )
      return { ok: false, reason: "step-target" };
  }
  // A Continue known only to go on, whose next page says that a link was sent, is the button
  // that sends it (ADR 0092 amendment of 2026-12-25).
  const sent = handler.kind === "link" ? identifierOnlyButton(base) : undefined;
  const recipe = v.safeParse(loginRecipeSchema, {
    ...base,
    ...(sent ? { sent } : {}),
    revision: base.revision + 1,
    handlers: [...handlers, { ...handler, path: page.path }],
  });
  return recipe.success && extendsRecipe(base, recipe.output)
    ? { ok: true, recipe: recipe.output }
    : { ok: false, reason: "invalid-recipe" };
}
