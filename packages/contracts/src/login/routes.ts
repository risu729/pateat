import * as v from "valibot";
import { canonicalJson } from "../canonical-json";
import type { VaultItemMetadata } from "../settings";
import {
  fillsLonePassword,
  isLonePassword,
  type LoginStep,
  type LoginTarget,
  sameLoginTarget,
  loginStepEffect,
  onSignInPage,
} from "./targets";
import {
  type LoginRecipe,
  variantsOf,
  passkeyStep,
  sentRouteSteps,
  type LoginRoute,
  TOTP_HANDLER_SLOT,
  SENT_CODE_HANDLER_SLOT,
  type LoginHandler,
  detailSlot,
  ownCodeHandler,
} from "./route-schema";
import { detailFieldInputs } from "./details";
import { extendsMovedCodes } from "./moved-codes";

/**
 * One way through a route, as the executor records it when a login starts (ADR 0027).
 * `variant` indexes the password route's variants: 0 is the recipe's own `slots` and
 * `steps`, 1 to 3 its `alternatives`. The `passkey` route has no variants.
 */
export type LoginRouteChoice =
  | { route: "password"; variant: number }
  | { route: "passkey" }
  | { route: "sent" };
/** One identifier set of the password route: the slots it fills and its steps. */
export type PasswordVariant = { slots: string[]; steps: LoginStep[] };
/** The password route's variants in order: the recipe's own, then its alternatives. */
export function passwordVariants(recipe: LoginRecipe): PasswordVariant[] {
  return recipe.passkeyOnly ? [] : variantsOf(recipe);
}
/**
 * Whether the recipe's `passkey` route answers the start page's own conditional passkey
 * request (ADR 0034): a recipe without a passkey button has no button to click.
 */
export function passkeyAnswersRequest(recipe: LoginRecipe): boolean {
  return recipe.passkey === undefined;
}
/**
 * The one step of a `passkey` route that answers the start page's own request (ADR 0034):
 * it stands for that answer as a submit on the password route's first element, on the
 * start path, and is never sent to the page. A login that started at a later step answers
 * on that step's page, so `from` is that step (ADR 0049).
 */
function requestStep(recipe: LoginRecipe, from?: LoginStep): LoginStep {
  const first = from ?? recipe.steps[0]!;
  return {
    kind: "click",
    path: first.path,
    target: first.kind === "fill" ? first.fields[0]!.target : first.target,
    purpose: "submit",
  };
}
/**
 * The chosen route's steps. The `passkey` route clicks its button, or without one answers
 * the start page's own request (ADR 0034), on the page of `from` when the login started at
 * that later step (ADR 0049).
 */
export function routeSteps(
  recipe: LoginRecipe,
  choice: LoginRouteChoice,
  from?: LoginStep,
): LoginStep[] {
  if (choice.route === "passkey")
    return [recipe.passkey ? passkeyStep(recipe.passkey) : requestStep(recipe, from)];
  if (choice.route === "sent") return sentSteps(recipe);
  return passwordVariants(recipe)[choice.variant]?.steps ?? [];
}
/**
 * The slots the chosen route fills; a binding for a login on it covers exactly these. The
 * `passkey` route fills none, and the `sent` route the `username` alone (ADR 0092), also
 * on a recipe that lacks it yet: an item's first login there, with no saved binding, gets
 * one built for the username, so the repair that learns its button can start (ADR 0092
 * amendment of 2026-12-11).
 */
export function routeSlots(recipe: LoginRecipe, choice: LoginRouteChoice): string[] {
  if (choice.route === "sent") return ["username"];
  return choice.route === "password" ? (passwordVariants(recipe)[choice.variant]?.slots ?? []) : [];
}
/** Every slot of every route and variant, each once, in order. */
export function recipeSlots(recipe: LoginRecipe): string[] {
  return [...new Set(passwordVariants(recipe).flatMap((variant) => variant.slots))];
}
/**
 * Every fill target of a route, over all its variants, each once. A page that still shows
 * one is a sign-in page of the route, whichever variant ran, so it is not judged.
 */
export function routeFillTargets(recipe: LoginRecipe, route: LoginRoute): LoginTarget[] {
  if (route === "sent")
    return sentSteps(recipe).flatMap((step) =>
      step.kind === "fill" ? step.fields.map((field) => field.target) : [],
    );
  if (route !== "password") return [];
  const targets = passwordVariants(recipe).flatMap((variant) =>
    variant.steps.flatMap((step) =>
      step.kind === "fill" ? step.fields.map((field) => field.target) : [],
    ),
  );
  return targets.filter(
    (target, index) => targets.findIndex((other) => sameLoginTarget(other, target)) === index,
  );
}
/**
 * Every path a route's steps use, over all its variants, each once. A `passkey` route
 * that answers the start page's request uses the start path (ADR 0034).
 */
export function routePaths(recipe: LoginRecipe, route: LoginRoute): string[] {
  if (route === "passkey") return [recipe.passkey?.path ?? recipe.steps[0]!.path];
  if (route === "sent") return [...new Set(sentSteps(recipe).map((step) => step.path))];
  return [
    ...new Set(
      passwordVariants(recipe).flatMap((variant) => variant.steps.map((step) => step.path)),
    ),
  ];
}
/**
 * Elements whose presence on one of {@link routeSignInPaths} shows the page is still a
 * sign-in page, so it is not judged (ADR 0027): every fill target of the `password` route,
 * and on the `passkey` route also its button, which stays while its passkey exchange
 * runs. The `passkey` route counts the password form too: a start page that shows it
 * again after the click is still the sign-in page, not a page to learn from. A `passkey`
 * route without a button counts the password form only (ADR 0034).
 */
export function routeSignInTargets(recipe: LoginRecipe, route: LoginRoute): LoginTarget[] {
  const fills = routeFillTargets(recipe, "password");
  // The `sent` route's start page still shows the username it typed (ADR 0092).
  if (route === "sent") return routeFillTargets(recipe, "sent");
  if (route !== "passkey" || !recipe.passkey) return fills;
  const button = recipe.passkey.target;
  return [button, ...fills.filter((target) => !sameLoginTarget(target, button))];
}
/**
 * The paths on which {@link routeSignInTargets} show a sign-in page and the judge is told
 * are the login's (ADR 0027): the route's own paths, and on the `passkey` route also every
 * path of the `password` route, whose form it starts beside.
 */
export function routeSignInPaths(recipe: LoginRecipe, route: LoginRoute): string[] {
  if (route !== "passkey") return routePaths(recipe, route);
  return [...new Set([...routePaths(recipe, "passkey"), ...routePaths(recipe, "password")])];
}
/**
 * The first step of every route and variant: a new login starts once any of them is
 * ready on the page. All of them are on the recipe's start path; the `passkey` route's
 * click comes first.
 */
export function recipeStartSteps(recipe: LoginRecipe): LoginStep[] {
  return [
    ...(recipe.passkey ? [passkeyStep(recipe.passkey)] : []),
    ...passwordVariants(recipe).map((variant) => variant.steps[0]!),
  ];
}
/**
 * Whether a login that runs `steps` from the first types only a password or a one-time code
 * there and no account identifier in any of them, as on a page that remembers the account
 * and asks for the password alone. Such a step is no start while the page also asks for an
 * identifier (ADR 0049 amendment of 2026-12-25).
 */
export function fillsNoIdentifier(steps: readonly LoginStep[]): boolean {
  return (
    steps[0]?.kind === "fill" &&
    steps.every(
      (step) =>
        step.kind !== "fill" ||
        step.fields.every((field) => field.slot === "password" || field.slot === TOTP_HANDLER_SLOT),
    )
  );
}
/**
 * The later steps a new login may start at when none of the recipe's first steps shows
 * (ADR 0049): each `password` variant's `fill` steps after its first, other than one that
 * fills only a TOTP code, which a running login's handler or route step answers. `index`
 * is the step's position in its variant. A `fill` step that fills the password together
 * with an account identifier, first or later, may also start with its password alone
 * (`partial`), as a site that remembers the account shows its sign-in form with the
 * password input alone (Duolingo, 2026-10-24); `absent` lists the targets it drops, which
 * must not show then. A password input located by its form (ADR 0037 amendment of
 * 2026-12-25) never starts one alone, whole or not: a re-check page may show the same. Nor
 * does the marked fill of a `new-password` field (`signInPage`, ADR 0018 amendment of
 * 2026-12-25), which only the page after the account's identifier may take.
 * `alone` marks a step from which on the variant types no account identifier
 * ({@link fillsNoIdentifier}).
 */
export function laterStartSteps(recipe: LoginRecipe): {
  variant: number;
  index: number;
  step: Extract<LoginStep, { kind: "fill" }>;
  partial?: true;
  absent?: LoginTarget[];
  alone?: true;
}[] {
  return passwordVariants(recipe).flatMap((variant, variantIndex) =>
    variant.steps.flatMap((step, index) => {
      if (step.kind !== "fill") return [];
      const rest = variant.steps.slice(index + 1);
      const alone = (from: LoginStep) =>
        fillsNoIdentifier([from, ...rest]) ? { alone: true as const } : {};
      const whole =
        index > 0 &&
        step.fields.some((field) => field.slot !== TOTP_HANDLER_SLOT) &&
        !fillsLonePassword(step) &&
        !onSignInPage(step)
          ? [{ variant: variantIndex, index, step, ...alone(step) }]
          : [];
      const partial = passwordOnly(step);
      if (!partial) return whole;
      const absent = step.fields
        .filter((field) => field.slot !== "password")
        .map((field) => field.target);
      return [
        ...whole,
        {
          variant: variantIndex,
          index,
          step: partial,
          partial: true as const,
          absent,
          ...alone(partial),
        },
      ];
    }),
  );
}
/** The handler kinds a login may start at (`handlerStartSteps`). */
export const START_HANDLER_KINDS = ["passkey", "totp", "sent-code"] as const;
export type StartHandlerKind = (typeof START_HANDLER_KINDS)[number];
/** Whether a login may start at a handler of this kind. */
export const startsLogin = (kind: LoginHandler["kind"]): kind is StartHandlerKind =>
  (START_HANDLER_KINDS as readonly string[]).includes(kind);
/** A handler a login may start at: its index in the recipe's handlers and its elements. */
export type HandlerStart = {
  handler: number;
  kind: StartHandlerKind;
  /** Its first step: a `passkey` handler's click, or the fill of a code. */
  step: LoginStep;
  /** A code handler's button, clicked after the fill. */
  button?: LoginTarget;
  /** The `passkey` handler's button is a step's too ({@link pressesStepButton}). */
  stepButton?: true;
};
/**
 * Whether a `passkey` handler presses a button that a step of the `password` route clicks on
 * the same path, as 「ログイン」 on JAL's passkey page and on its page for the member number
 * (ADR 0049 amendment of 2026-12-26). The button alone does not tell the two pages apart, so
 * such a handler is entered and pressed only on a page that reads as the one it was learned on.
 */
export const pressesStepButton = (recipe: LoginRecipe, handler: LoginHandler): boolean =>
  handler.kind === "passkey" &&
  passwordVariants(recipe).some((variant) =>
    variant.steps.some(
      (step) =>
        step.kind === "click" &&
        step.path === handler.path &&
        sameLoginTarget(step.target, handler.target),
    ),
  );
/**
 * The handlers a new login may start at when the page shows one of them and none of the
 * origin's recipes' first or later steps: `passkey` handlers (ADR 0049 amendment of
 * 2026-12-19) and the code handlers `totp` and `sent-code` (its amendment of 2026-12-24),
 * only on a recipe with a `password` route, whose plan the login records. An
 * `authenticator`, `password`, `detail` or `link` handler never starts one.
 */
export function handlerStartSteps(recipe: LoginRecipe): HandlerStart[] {
  if (!passwordVariants(recipe).length) return [];
  return (recipe.handlers ?? []).flatMap((handler, index): HandlerStart[] => {
    const [step] = handlerSteps(handler);
    if (!step || !startsLogin(handler.kind)) return [];
    // The page's own button sends the code, which only a login that signed in there presses
    // (ADR 0092 amendment of 2026-12-25): one that starts there has none to type.
    if (
      handler.kind === "sent-code" &&
      ownCodeHandler(recipe.handlers, handler, "code-destination")
    )
      return [];
    const button =
      handler.kind === "totp" || handler.kind === "sent-code" ? handler.target : undefined;
    return [
      {
        handler: index,
        kind: handler.kind,
        step,
        ...(button ? { button } : {}),
        ...(pressesStepButton(recipe, handler) ? { stepButton: true as const } : {}),
      },
    ];
  });
}
/**
 * A `fill` step with only its password fields (ADR 0049), when it also fills an account
 * identifier, such as the username or a branch and account number; otherwise undefined.
 * A TOTP field it fills is dropped too. Undefined for a password input located by its form
 * (ADR 0037 amendment of 2026-12-25).
 */
export function passwordOnly(
  step: Extract<LoginStep, { kind: "fill" }>,
): Extract<LoginStep, { kind: "fill" }> | undefined {
  const kept = step.fields.filter((field) => field.slot === "password");
  return kept.length > 0 &&
    !kept.some((field) => isLonePassword(field.target)) &&
    step.fields.some((field) => field.slot !== "password" && field.slot !== TOTP_HANDLER_SLOT)
    ? { ...step, fields: kept }
    : undefined;
}
/**
 * The button a `sent` login presses on a recipe that knows no button which sends a code or
 * link, only a first page that asks for the username alone and goes on, as V Point's number
 * and 「次へ」 (ADR 0092 amendment of 2026-12-25): its steps prepare nothing but `username`
 * fields on the start path and end with an `advance` click there, which no recipe with
 * alternatives does. Where that click leads is unknown to the recipe. Undefined for any
 * other recipe.
 */
export function identifierOnlyButton(
  recipe: Pick<LoginRecipe, "steps" | "sent" | "passkeyOnly">,
): { path: string; target: LoginTarget } | undefined {
  const { steps } = recipe;
  const path = steps[0]?.path;
  const last = steps.at(-1);
  if (
    recipe.sent ||
    recipe.passkeyOnly ||
    path === undefined ||
    last?.kind !== "click" ||
    last.path !== path ||
    loginStepEffect(last) !== "advance"
  )
    return undefined;
  const fills = steps.slice(0, -1);
  return fills.length > 0 &&
    fills.every(
      (step) =>
        step.kind === "fill" &&
        step.path === path &&
        loginStepEffect(step) === "prepare" &&
        step.fields.every(
          (field) =>
            field.slot === "username" &&
            field.keypad === undefined &&
            field.characters === undefined,
        ),
    )
    ? { path, target: last.target }
    : undefined;
}
/**
 * Whether the `password` route types the username and nothing else, and ends with the press
 * that sends it: no alternative and no known button leads to a password. A page after it that
 * says a sign-in link was sent is then the site's own next step, also for an item with a
 * password (ADR 0092 amendment of 2026-12-25).
 */
export function typesUsernameAlone(
  recipe: Pick<LoginRecipe, "steps" | "alternatives" | "handlers" | "passkeyOnly">,
): boolean {
  const last = recipe.steps.at(-1);
  const fills = recipe.steps.slice(0, -1);
  return (
    !recipe.passkeyOnly &&
    !recipe.alternatives?.length &&
    !(recipe.handlers ?? []).some((handler) => handler.kind === "password") &&
    last?.kind === "click" &&
    loginStepEffect(last) !== "prepare" &&
    fills.length > 0 &&
    fills.every(
      (step) => step.kind === "fill" && step.fields.every((field) => field.slot === "username"),
    )
  );
}
/** The `sent` route's steps, with its learned button or {@link identifierOnlyButton}. */
function sentSteps(recipe: LoginRecipe): LoginStep[] {
  const sent = recipe.sent ?? identifierOnlyButton(recipe);
  return sent ? sentRouteSteps({ ...recipe, sent }) : [];
}
/**
 * Whether the recipe offers the route. A passkey-only recipe has no password route
 * (ADR 0053); every other recipe has it.
 */
export function recipeHasRoute(recipe: LoginRecipe, route: LoginRoute): boolean {
  if (route === "sent") return sentSteps(recipe).length > 0 && !sentButtonLeadsOn(recipe);
  return route === "passkey"
    ? recipe.passkey !== undefined
    : route === "password" && passwordVariants(recipe).length > 0;
}
/**
 * Whether the recipe shows that its `sent` button leads on to another page of a route
 * instead of sending a code or link (ADR 0092, delivery 8): a password variant clicks it on
 * its path and has another step after that click, as an identifier-first page's Continue
 * before its password page. Such a recipe offers no `sent` route.
 */
export function sentButtonLeadsOn(
  recipe: Pick<LoginRecipe, "steps" | "alternatives" | "sent">,
): boolean {
  const { sent } = recipe;
  if (!sent) return false;
  return [recipe.steps, ...(recipe.alternatives ?? []).map((variant) => variant.steps)].some(
    (steps) =>
      steps.some(
        (step, index) =>
          index < steps.length - 1 &&
          step.kind === "click" &&
          step.path === sent.path &&
          sameLoginTarget(step.target, sent.target),
      ),
  );
}
/**
 * Whether a `sent` button could be learned on the recipe's start page (ADR 0092, delivery
 * 8): the recipe has no `sent` route, its first password variant types a `username` on its
 * start path before its first effect, as the route would, and that first effect is no
 * `advance` with more steps after it, as an identifier-first page's Continue, which a
 * repair would only name again as the button.
 */
function sentRouteLearnable(recipe: LoginRecipe): boolean {
  const { steps } = recipe;
  const path = steps[0]?.path;
  const first = steps.findIndex((step) => loginStepEffect(step) !== "prepare");
  return (
    path !== undefined &&
    !recipe.passkeyOnly &&
    !recipeHasRoute(recipe, "sent") &&
    !(first !== -1 && first < steps.length - 1 && loginStepEffect(steps[first]!) === "advance") &&
    sentRouteSteps({ ...recipe, sent: { path, target: { by: "id", value: "" } } }).length > 0
  );
}
/**
 * Whether `layout` is the page a click on `button`'s passkey button leads to, where the
 * site asks for the account before its passkey request (ADR 0060 amendment of
 * 2026-11-18): another layout of the same recipe, of its revision or a newer one, without
 * a passkey button, alternatives or a passkey-only start, whose route starts on the
 * button's path, fills at least one slot, none of them the `password` or a TOTP code, and
 * ends with an `advance`. Handlers it learned do not matter: a page after the sign-in adds
 * one (amendment of 2027-01-01). A login on the button's route goes on there with that
 * layout's steps (`IDENTIFIER_LAYOUT`); the click, a recipe's budget of at most eight
 * submissions and one kept for the answer always fit the attempt's cap.
 */
export function identifierLayoutAfter(button: LoginRecipe, layout: LoginRecipe): boolean {
  const steps = layout.steps;
  const last = steps.at(-1);
  const slots = steps.flatMap((step) =>
    step.kind === "fill" ? step.fields.map((field) => field.slot) : [],
  );
  return (
    button.passkey !== undefined &&
    layout.id === button.id &&
    layout.origin === button.origin &&
    layout.layout !== undefined &&
    layout.layout !== button.layout &&
    layout.revision >= button.revision &&
    layout.passkey === undefined &&
    layout.passkeyOnly !== true &&
    layout.alternatives === undefined &&
    steps[0]?.path === button.passkey.path &&
    slots.length > 0 &&
    slots.every((slot) => slot !== "password" && slot !== TOTP_HANDLER_SLOT) &&
    last !== undefined &&
    loginStepEffect(last) === "advance"
  );
}
/**
 * The steps of the recipe's `password` route (variant 0) a `passkey` login runs before its
 * click on the passkey button when the button shows but cannot be pressed yet, as one a site
 * keeps disabled until the account identifier is typed (`IDENTIFIER_FIRST`, ADR 0027
 * amendment of 2026-12-11): the variant's leading `fill` steps on the button's path that
 * prepare only (no effect, software keyboard or chosen characters) and fill neither the
 * `password` nor a TOTP code. When the first step fills those beside the identifier, it is
 * the only one, without those fields (amendment of 2027-01-01). None on a recipe without a
 * button, with alternatives or passkey-only. Whether the account's binding reads a secret
 * into them is the runtime's to check.
 */
export function identifierFirstFills(recipe: LoginRecipe): LoginStep[] {
  const button = recipe.passkey;
  if (!button || recipe.alternatives !== undefined || recipe.passkeyOnly === true) return [];
  const fills: LoginStep[] = [];
  for (const step of passwordVariants(recipe)[0]?.steps ?? []) {
    if (step.kind !== "fill" || step.path !== button.path || loginStepEffect(step) !== "prepare")
      break;
    const fields = step.fields.filter(
      (field) => field.slot !== "password" && field.slot !== TOTP_HANDLER_SLOT,
    );
    if (
      fields.length === 0 ||
      fields.some((field) => field.keypad !== undefined || field.characters !== undefined)
    )
      break;
    if (fields.length < step.fields.length) return fills.length ? fills : [{ ...step, fields }];
    fills.push(step);
  }
  return fills;
}
/** How many steps those are (`identifierFirstFills`), which an attempt records. */
export const identifierFirstSteps = (recipe: LoginRecipe): number =>
  identifierFirstFills(recipe).length;
/**
 * The route a new login takes (ADR 0027), in the owner's order: `passkey` when the item
 * holds a discoverable passkey and the recipe has the route's button, or the start page
 * asked for a passkey by itself (`pageRequest`, ADR 0034); otherwise, from whether the
 * item's binding fills each password variant in order (`fits[variant]`), the first
 * fitting variant, when the item has a password. Undefined means `no-route`, unless an
 * item without a password may take the `password` route up to its password, or to the end
 * of a route that fills none (`passwordStopOrMiss`, ADR 0036).
 */
// SSO (ADR 0026) comes between the passkey and password routes once it exists.
export function chooseLoginRoute(
  recipe: LoginRecipe,
  facts: Pick<LoginItemFacts, "password" | "discoverablePasskey">,
  fits: readonly boolean[],
  pageRequest = false,
): LoginRouteChoice | undefined {
  if ((recipe.passkey || pageRequest) && facts.discoverablePasskey) return { route: "passkey" };
  if (!facts.password) return undefined;
  const variant = passwordVariants(recipe).findIndex((_, index) => fits[index] === true);
  return variant === -1 ? undefined : { route: "password", variant };
}
/**
 * Whether a new login takes the `sent` route (ADR 0092, delivery 8), tried last, after
 * the passkey, SSO and password routes: the recipe has it, and the item holds a username
 * (`username`) but neither a password nor a passkey, discoverable or not. Where the page
 * may start it is the runtime's to check: each press may make the site send a mail.
 */
export function sentRouteFits(
  recipe: LoginRecipe,
  facts: Pick<LoginItemFacts, "password" | "passkey">,
  username: boolean,
): boolean {
  return (
    username &&
    !facts.password &&
    !facts.passkey &&
    recipeHasRoute(recipe, "sent") &&
    !identifierLeadsToPassword(recipe)
  );
}
/**
 * Whether the recipe or another of its `layouts` knows that the site takes a password,
 * while its {@link identifierOnlyButton} only goes on: an item without one, whose password
 * the person may have forgotten to save, then never sends its username there (ADR 0092
 * amendment of 2026-12-25).
 */
export const identifierLeadsToPassword = (
  recipe: LoginRecipe,
  layouts: readonly LoginRecipe[] = [],
): boolean =>
  identifierOnlyButton(recipe) !== undefined &&
  [recipe, ...layouts].some(
    (layout) =>
      (layout.handlers ?? []).some((handler) => handler.kind === "password") ||
      variantsOf(layout).some(({ slots }) => slots.includes("password")),
  );
/**
 * The route the item would take that the recipe lacks (ADR 0058 A), for a new login whose
 * plan found no route from the item's facts: `passkey` when the item holds a discoverable
 * passkey, the page is one the passkey scripts run on (`passkeyPage`, ADR 0050) and the
 * recipe has no passkey button; else `password` when the item holds a password and no
 * `password` variant of the recipe fills a `password` slot: a passkey-only recipe, or a
 * layout learned on a one-time-code page that shares the sign-in form's path and asks
 * for the code alone, which an item without its TOTP secret cannot run (an agent's
 * choice, 2026-11-17, #1676); else `sent` when the item holds a username on a page that may
 * take that route (`username`), neither a password nor any passkey (`passkey` false, as a
 * vault search found, never merely unknown), and the recipe lacks the route but types the
 * username on its start page (ADR 0092, delivery 8). A recipe generated again for the page
 * may have that route. A passkey that is not discoverable never counts for `passkey`.
 */
export function heldRouteMissing(
  recipe: LoginRecipe,
  facts: Pick<LoginItemFacts, "password" | "discoverablePasskey"> &
    Partial<Pick<LoginItemFacts, "passkey">>,
  passkeyPage: boolean,
  username = false,
): LoginRoute | undefined {
  if (facts.discoverablePasskey && passkeyPage && !recipeHasRoute(recipe, "passkey"))
    return "passkey";
  const fillsPassword = (variant: PasswordVariant) =>
    variant.steps.some(
      (step) => step.kind === "fill" && step.fields.some((field) => field.slot === "password"),
    );
  if (facts.password && !passwordVariants(recipe).some(fillsPassword)) return "password";
  if (username && !facts.password && facts.passkey === false && sentRouteLearnable(recipe))
    return "sent";
  return undefined;
}
/**
 * Why a `password` login of an item without a password does not go on to a passkey (ADR
 * 0036), for the log: the item holds a password or no usable passkey (`no-passkey`), the
 * recipe has alternatives (`alternatives`), the route is not `password`, or it fills none
 * of `passwordSlots` and its last step does not advance (`no-password-step`), no `advance`
 * step comes before the first step that fills one (`no-advance`), or a step before the
 * stop fills one of `lacking` (`fills-lacking`).
 */
export type PasswordStopMiss =
  | "no-passkey"
  | "alternatives"
  | "no-password-step"
  | "no-advance"
  | "fills-lacking";
/**
 * Why a hand-off login (`handoff`, ADR 0036 amendment of 2026-11-28) takes no route: as for
 * a stop, the recipe has alternatives, the route is not `password` (`no-password-step`), no
 * `advance` step comes in it (`no-advance`) or a step before the stop fills one of
 * `lacking`; or a step before it fills a slot other than `username` (`fills-other`), or
 * none fills `username` (`no-identifier`), as on a chooser's route whose click on the list
 * is its first advance.
 */
export type HandoffStopMiss =
  | Exclude<PasswordStopMiss, "no-passkey">
  | "fills-other"
  | "no-identifier";
/**
 * Where a `password` login of an item without a password stops (ADR 0036), or why it takes
 * no route ({@link PasswordStopMiss}). The stop is the index of the route's first step that
 * fills one of `passwordSlots`, the slots its binding reads from the item's empty password.
 * A route that fills none of them and whose last step is an `advance`, as an
 * identifier-first recipe whose page after the identifier is not generated yet, stops
 * just past its last step: the stop is the route's step count. The login runs the steps
 * before the stop and never that step or a later one. It stops only when the item holds a
 * usable passkey, the recipe has no alternatives, an `advance` step comes before the stop,
 * and no step before it fills one of `lacking`, the slots whose values the item lacks. On
 * a chooser's route (`chooserRoute`, ADR 0028) its click on the list is that `advance`, and
 * the stop lies in or just past the branch the click leads to. The login's own scope, the
 * tab's top document, is the caller's to check.
 *
 * A hand-off (`handoff`, for an SSO item whose sign-in types its account identifier on the
 * site's own page and presses Continue to reach its identity provider, ADR 0036 amendment
 * of 2026-11-28, #1847) stops at the step after the route's first `advance`, or just past
 * it when that advance is the route's last step, whatever the item holds: it needs no
 * passkey, and fills no password even when the item holds one. Every step before its stop
 * fills the `username` slot alone, and at least one does ({@link HandoffStopMiss}).
 */
export function passwordStopOrMiss(
  recipe: LoginRecipe,
  choice: LoginRouteChoice,
  facts: Pick<LoginItemFacts, "password" | "passkey">,
  passwordSlots: readonly string[],
  lacking: readonly string[],
): { stop: number } | { miss: PasswordStopMiss };
export function passwordStopOrMiss(
  recipe: LoginRecipe,
  choice: LoginRouteChoice,
  facts: Pick<LoginItemFacts, "password" | "passkey">,
  passwordSlots: readonly string[],
  lacking: readonly string[],
  handoff: true,
): { stop: number } | { miss: HandoffStopMiss };
export function passwordStopOrMiss(
  recipe: LoginRecipe,
  choice: LoginRouteChoice,
  facts: Pick<LoginItemFacts, "password" | "passkey">,
  passwordSlots: readonly string[],
  lacking: readonly string[],
  handoff?: true,
): { stop: number } | { miss: PasswordStopMiss | HandoffStopMiss } {
  if (!handoff && (facts.password || !facts.passkey)) return { miss: "no-passkey" };
  if (recipe.alternatives) return { miss: "alternatives" };
  if (choice.route !== "password") return { miss: "no-password-step" };
  const steps = routeSteps(recipe, choice);
  const fills = (step: LoginStep, slots: readonly string[]) =>
    step.kind === "fill" && step.fields.some((field) => slots.includes(field.slot));
  if (handoff) {
    const advance = steps.findIndex((step) => loginStepEffect(step) === "advance");
    if (advance === -1) return { miss: "no-advance" };
    const before = steps.slice(0, advance + 1);
    const filled = before.flatMap((step) =>
      step.kind === "fill" ? step.fields.map((field) => field.slot) : [],
    );
    if (filled.some((slot) => slot !== "username")) return { miss: "fills-other" };
    if (filled.length === 0) return { miss: "no-identifier" };
    return before.some((step) => fills(step, lacking))
      ? { miss: "fills-lacking" }
      : { stop: advance + 1 };
  }
  const filling = steps.findIndex((step) => fills(step, passwordSlots));
  const last = steps.at(-1);
  const stop =
    filling === -1 && last !== undefined && loginStepEffect(last) === "advance"
      ? steps.length
      : filling;
  if (stop === -1) return { miss: "no-password-step" };
  const before = steps.slice(0, stop);
  if (!before.some((step) => loginStepEffect(step) === "advance")) return { miss: "no-advance" };
  return before.some((step) => fills(step, lacking)) ? { miss: "fills-lacking" } : { stop };
}
/**
 * Whether the route's steps before `stop` type nothing but the account identifier (#1847):
 * every slot a fill among them names is one its binding `slots` read from the item's
 * built-in username, itself or through a Linked field. A slot read from any other field,
 * such as a hidden custom field holding a PIN, or a slot left unbound, is more.
 */
export function identifierOnlyBefore(
  recipe: LoginRecipe,
  choice: LoginRouteChoice,
  stop: number,
  slots: readonly { slot: string; fieldId: string }[],
  item: Pick<VaultItemMetadata, "fields"> | undefined,
): boolean {
  const identifier = new Set(
    slots
      .filter(
        ({ fieldId }) => (item ? loginFieldSource(item, fieldId) : fieldId) === "login.username",
      )
      .map(({ slot }) => slot),
  );
  return routeSteps(recipe, choice)
    .slice(0, stop)
    .every((step) => step.kind !== "fill" || step.fields.every(({ slot }) => identifier.has(slot)));
}
/**
 * Where a hand-off stops (`passwordStopOrMiss` with `handoff`, ADR 0036, #1847), its steps
 * before the stop typing only the identifier (`identifierStop`), or why it takes no route: also `username-field` when a step before the stop fills a slot its
 * binding `slots` do not read from the item's built-in Username (`identifierOnlyBefore`).
 * `lacking` are the binding's slots whose values the item lacks.
 */
export function handoffStopOrMiss(
  recipe: LoginRecipe,
  choice: LoginRouteChoice,
  lacking: readonly { slot: string }[],
  slots: readonly { slot: string; fieldId: string }[],
  item: Pick<VaultItemMetadata, "fields"> | undefined,
): { stopAt: number; identifierStop: true } | { miss: HandoffStopMiss | "username-field" } {
  const found = passwordStopOrMiss(
    recipe,
    choice,
    { password: false, passkey: false },
    [],
    lacking.map(({ slot }) => slot),
    true,
  );
  if (!("stop" in found)) return found;
  return identifierOnlyBefore(recipe, choice, found.stop, slots, item)
    ? { stopAt: found.stop, identifierStop: true }
    : { miss: "username-field" };
}
/**
 * The steps a handler runs: a `passkey` handler's click, a `password` handler's click that
 * advances to the password page (ADR 0048), an `authenticator` handler's click that
 * advances to the code page (ADR 0081), as an `email-code` handler's does, and a `code-destination` handler's does once the
 * code's one destination is chosen (ADR 0092), a `totp` or `sent-code` handler's fill of the code
 * into its field (ADR 0092), or a `detail` handler's fill of its field at `field`, every
 * input of a split value at once (ADR 0061), followed by the click on its submit button.
 * A code handler without a button runs one fill that submits through the code's own input
 * (ADR 0027 amendment of 2026-10-23): nothing is clicked.
 */
export function handlerSteps(handler: LoginHandler, field = 0): LoginStep[] {
  // A `link` page has no step: the login opens the link in its tab (ADR 0092).
  if (handler.kind === "link") return [];
  if (handler.kind === "totp" || handler.kind === "sent-code") {
    const code = [
      {
        slot: handler.kind === "totp" ? TOTP_HANDLER_SLOT : SENT_CODE_HANDLER_SLOT,
        target: handler.field,
      },
    ];
    if (!handler.target)
      return [{ kind: "fill", path: handler.path, fields: code, effect: "submit", event: "input" }];
    return [
      { kind: "fill", path: handler.path, fields: code, effect: "prepare" },
      { kind: "click", path: handler.path, target: handler.target, purpose: "submit" },
    ];
  }
  const click: LoginStep = {
    kind: "click",
    path: handler.path,
    target: handler.target,
    purpose:
      handler.kind === "password" ||
      handler.kind === "authenticator" ||
      handler.kind === "email-code" ||
      handler.kind === "code-destination"
        ? "advance"
        : "submit",
    ...(handler.kind === "code-destination"
      ? { sendsCode: true as const, ...(handler.field ? { codeField: handler.field } : {}) }
      : {}),
  };
  if (handler.kind !== "detail") return [click];
  // A value split over several inputs fills them all in one step (ADR 0061).
  const fills = detailFieldInputs(handler.fields[field] ?? handler.fields[0]!).map(
    (input, index) => ({ slot: detailSlot(index), target: input.target }),
  );
  return [{ kind: "fill", path: handler.path, fields: fills, effect: "prepare" }, click];
}

/**
 * What the login's vault item holds (ADR 0027), read locally once when a login starts and
 * kept in its attempt. Facts are never sent to the service or a model.
 */
export const loginItemFactsSchema = v.strictObject({
  /** A non-empty password the account may fill. */
  password: v.boolean(),
  /** A TOTP secret the account may fill. */
  totp: v.boolean(),
  /** Any usable passkey for an RP ID the origin may use. */
  passkey: v.boolean(),
  /** A discoverable passkey among them; a key registered only as a second factor is not. */
  discoverablePasskey: v.boolean(),
});
export type LoginItemFacts = v.InferOutput<typeof loginItemFactsSchema>;
/**
 * The fact each handler kind requires. A `detail` handler requires none of the item's
 * own: it needs a linked value for one of its inputs, checked when it is entered (ADR
 * 0061). Nor does a `sent-code` handler, whose code comes from the login's wait (ADR 0092),
 * or an `email-code` or `code-destination` handler, which leads to one.
 */
export const handlerFact = {
  passkey: "passkey",
  password: "password",
  totp: "totp",
  // It goes on to the code page: only a login that can type the item's TOTP presses it.
  authenticator: "totp",
  // The code comes from the login's wait (ADR 0092), not from the item.
  "sent-code": undefined,
  "email-code": undefined,
  "code-destination": undefined,
  // The link comes from the login's wait too, and no step opens it (ADR 0092).
  link: undefined,
  detail: undefined,
} as const satisfies Record<LoginHandler["kind"], keyof LoginItemFacts | undefined>;
/** The field a fill of `fieldId` reads: a Linked field's built-in source, or the field itself. */
export function loginFieldSource(item: Pick<VaultItemMetadata, "fields">, fieldId: string): string {
  const field = item.fields.find((entry) => entry.id === fieldId);
  return (field?.kind === "linked" ? field.linkedFieldId : undefined) ?? fieldId;
}

/**
 * The password and TOTP facts from the catalog's value-free `empty` flags and the
 * account's allowed (not excluded) field IDs. An allowed Linked field that reads the
 * built-in field counts like the built-in field.
 */
export function loginFieldFacts(
  item: Pick<VaultItemMetadata, "fields">,
  allowedFieldIds: readonly string[],
): Pick<LoginItemFacts, "password" | "totp"> {
  const has = (fieldId: string) =>
    allowedFieldIds.some((allowed) => loginFieldSource(item, allowed) === fieldId) &&
    item.fields.some((field) => field.id === fieldId && field.empty !== true);
  return { password: has("login.password"), totp: has("login.totp-code") };
}

/**
 * Whether `next` only adds to `previous` (ADR 0027): a newer revision of the same recipe and
 * layout (ADR 0060) whose routes and route steps are unchanged, and whose handlers,
 * signed-in markers and moved code pages (ADR 0022) extend the old ones in order. A moved code
 * page may name another input or button, as no recorded step refers to it. A revision that only
 * changed another layout of the recipe is one. A running login takes over only such a
 * revision, so its recorded steps and entered handlers keep their meaning.
 */
export function extendsRecipe(previous: LoginRecipe, next: LoginRecipe): boolean {
  if (
    next.id !== previous.id ||
    next.origin !== previous.origin ||
    next.layout !== previous.layout ||
    next.revision <= previous.revision
  )
    return false;
  // JSON drops the undefined members, so only the fixed parts are compared.
  const fixed = (recipe: LoginRecipe) => ({
    ...recipe,
    revision: undefined,
    handlers: undefined,
    completion: undefined,
    movedCodes: undefined,
    // Learning that its Continue sends a link changes no step (`identifierOnlyButton`).
    sent: recipe.sent ?? identifierOnlyButton(recipe),
  });
  return (
    canonicalJson(fixed(previous)) === canonicalJson(fixed(next)) &&
    extendsList(previous.handlers, next.handlers) &&
    extendsList(previous.completion, next.completion) &&
    extendsMovedCodes(previous, next)
  );
}
/** Whether `after` is `before`, unchanged and in order, with maybe more after it. */
const extendsList = (before: readonly unknown[] = [], after: readonly unknown[] = []) =>
  after.length >= before.length &&
  before.every((entry, index) => canonicalJson(entry) === canonicalJson(after[index]));
/**
 * Whether `added` steps fill a slot that `steps` already fill. A later page appended to a
 * recipe never fills such a slot again (ADR 0018): a page that asks for the same account
 * again, such as the identifier form shown again with an error, is not a next page.
 */
export function refillsLoginSlot(
  steps: readonly LoginStep[],
  added: readonly LoginStep[],
): boolean {
  const filled = new Set(
    steps.flatMap((step) => (step.kind === "fill" ? step.fields.map((field) => field.slot) : [])),
  );
  return added.some(
    (step) => step.kind === "fill" && step.fields.some((field) => filled.has(field.slot)),
  );
}
/**
 * Whether `next` continues `previous` on the page after its final `advance` step (ADR
 * 0018): a newer revision of the same recipe and layout (ADR 0060) whose steps are
 * `previous`'s steps followed by at least one more, none of which fills a slot
 * `previous`'s steps already fill. `previous` has no completion and no alternatives and
 * ends in an advance; `next` has no alternatives. The page kind (ADR 0035), the `passkey`
 * route and the rejection are unchanged, the handlers and moved code pages extend the old ones in
 * order, the account switch is unchanged or newly added, and signed-in markers may be new. A
 * running login at its final advance takes over only such a revision, so the steps it ran keep
 * their meaning. With `replacesLast`, `next`'s steps are `previous`'s without its final `advance`
 * click, then a page's steps that replace it (`replacesClick`, ADR 0018 amendment of 2026-11-03),
 * since that click never ran.
 */
export function continuesRecipe(
  previous: LoginRecipe,
  next: LoginRecipe,
  { replacesLast = false }: { replacesLast?: boolean } = {},
): boolean {
  const last = previous.steps.at(-1);
  // With `replacesLast`, the page's steps take the place of `previous`'s last step.
  const kept = replacesLast ? previous.steps.slice(0, -1) : previous.steps;
  if (
    next.id !== previous.id ||
    next.origin !== previous.origin ||
    next.layout !== previous.layout ||
    next.revision <= previous.revision ||
    previous.completion !== undefined ||
    previous.alternatives !== undefined ||
    next.alternatives !== undefined ||
    !last ||
    loginStepEffect(last) !== "advance" ||
    next.steps.length <= kept.length ||
    (replacesLast && !replacesClick(last, next.steps.slice(kept.length)))
  )
    return false;
  const same = (left: unknown, right: unknown) => canonicalJson(left) === canonicalJson(right);
  return (
    kept.every((step, index) => same(step, next.steps[index])) &&
    !refillsLoginSlot(kept, next.steps.slice(kept.length)) &&
    previous.slots.every((slot) => next.slots.includes(slot)) &&
    next.maxSubmissions >= previous.maxSubmissions &&
    previous.pageKind === next.pageKind &&
    previous.passkeyOnly === next.passkeyOnly &&
    same(previous.passkey ?? null, next.passkey ?? null) &&
    same(previous.rejection ?? null, next.rejection ?? null) &&
    (previous.accountSwitch === undefined || same(previous.accountSwitch, next.accountSwitch)) &&
    extendsList(previous.handlers, next.handlers) &&
    extendsMovedCodes(previous, next)
  );
}
/**
 * Whether `steps`, a continued page's, may replace the recipe's final `advance` click
 * `last` whose button stayed disabled while a password input opened (ADR 0018 amendment
 * of 2026-11-03): they fill the built-in `password` slot and click the same element as
 * `last` only as their last step, since a disabled button would stall them again.
 */
export function replacesClick(last: LoginStep, steps: readonly LoginStep[]): boolean {
  const end = steps.at(-1);
  return (
    last.kind === "click" &&
    end?.kind === "click" &&
    sameLoginTarget(end.target, last.target) &&
    steps
      .slice(0, -1)
      .every((step) => step.kind !== "click" || !sameLoginTarget(step.target, last.target)) &&
    steps.some(
      (step) => step.kind === "fill" && step.fields.some((field) => field.slot === "password"),
    )
  );
}
