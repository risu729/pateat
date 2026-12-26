import * as v from "valibot";
import {
  START_HANDLER_KINDS,
  fillsNoIdentifier,
  isDetailSlot,
  loginTargetSchema,
  signInWordsSchema,
  startRoutes,
  type HandlerStart,
  type LoginRecipe,
  type LoginStep,
  type LoginTarget,
} from "@pateat/contracts";
import { path } from "./primitives";

/**
 * Elements a step needs before it can run: each target matches exactly one element that
 * is a writable input (`fill`; a writable input or a select for a `detail` handler's fill,
 * ADR 0061, or a secret's chosen characters, ADR 0091), an enabled visible button (`click`;
 * for a `code-destination` handler's, the button of a page that offers one address or number,
 * ADR 0092), the empty input of a code the login had sent (`chosen-code`) or simply present. No targets means the path alone is enough.
 */
export const loginReadinessSchema = v.strictObject({
  path,
  require: v.picklist([
    "writable",
    "settable",
    "clickable",
    "present",
    "code-destination",
    "own-code-destination",
    "chosen-code",
  ]),
  targets: v.pipe(v.array(loginTargetSchema), v.maxLength(20)),
  /**
   * Those of a `fill` step's `targets` that are entered on the page's software keyboard
   * (ADR 0067): ready when shown and enabled, read-only or not.
   */
  keypad: v.optional(v.pipe(v.array(loginTargetSchema), v.minLength(1), v.maxLength(20))),
  /**
   * A chooser recipe's start (ADR 0028): ready on its path, without a sign-in input, once
   * one of `targets` shows or the page lists an account by its email, masked or not.
   */
  accounts: v.optional(v.literal(true)),
  /**
   * A later `fill` step a new login may start at (ADR 0049): ready only while the page
   * shows no other identifier input, as an email form beside its password input would.
   */
  later: v.optional(v.literal(true)),
  /**
   * The kind of a recipe's handler a new login may start at (ADR 0049). A `passkey` one
   * (amendment of 2026-12-19) is ready only while the page shows no visible writable text
   * input, so a code page with its own Verify button never starts one. A `totp` or
   * `sent-code` one (amendment of 2026-12-24) is ready only while its field, every input of
   * a split one, is empty, the page's words name that code's source, `button` shows, no
   * other text input shows and the page shows no amount.
   */
  handler: v.optional(v.picklist(START_HANDLER_KINDS)),
  /**
   * A `passkey` handler's button that a step of its recipe clicks on the same path too: ready
   * only on a page whose heading names the passkey sign-in (`passkey-heading-button`, ADR 0049
   * amendment of 2026-12-26).
   */
  stepButton: v.optional(v.literal(true)),
  /** A code handler's button, shown but maybe disabled until the code is in. */
  button: v.optional(loginTargetSchema),
  /**
   * With `chosen-code`, the route's fields on this path: ready only while none of them shows
   * as a sign-in's (`shown-input`), so a sign-in form is never taken for the code's page (ADR
   * 0092 amendment of 2026-12-25).
   */
  noSignIn: v.optional(v.pipe(v.array(loginTargetSchema), v.minLength(1), v.maxLength(20))),
  /**
   * The targets a later step started with its password alone drops (ADR 0049): ready only
   * while none of them shows writable, no other text input shares the password's form and
   * neither the password input nor its form is marked `new-password`.
   */
  absent: v.optional(v.pipe(v.array(loginTargetSchema), v.minLength(1), v.maxLength(20))),
  /**
   * A password or one-time-code step a login would start at that types no account
   * identifier there or later (`fillsNoIdentifier`, ADR 0049 amendment of 2026-12-25): ready
   * only while its form asks for none before it (`identifierAsked`).
   */
  alone: v.optional(v.literal(true)),
  /**
   * An `alone` step whose login may press a passkey button before it types anything (ADR 0036
   * amendment of 2026-12-25): ready also while its form asks for the identifier, once one of
   * the `known` buttons, those of the recipe's `passkey` handlers, can be pressed, or with
   * `learn` a button that names a passkey shows. No login types there then.
   */
  orPasskey: v.optional(
    v.strictObject({
      known: v.pipe(v.array(loginTargetSchema), v.maxLength(20)),
      learn: v.optional(v.literal(true)),
    }),
  ),
  /**
   * A first step the page's account cannot take, as a passkey button's for an item without a
   * passkey, where the login it can take was refused as `alone`: never ready, and counted as
   * missing (`startMiss`).
   */
  barred: v.optional(v.literal(true)),
  /**
   * A recipe's final `advance` click whose page may be sent to replace it (ADR 0018
   * amendment of 2026-11-03): the wait also ends, as `revealed`, once its one target shows
   * but takes no click while a visible writable password input, no new password or
   * one-time code, shares its form.
   */
  revealed: v.optional(v.literal(true)),
  /**
   * Those of a `fill` step's `targets` that fill the `username` or `password` slot: ready
   * only while none matches an input marked `one-time-code` (`code-input`), so a new login
   * on a page that swapped its sign-in form for a code form in place never types the
   * account into the code input its identifier's locator now finds alone, as JetBrains
   * Account's shares the email input's `data-test` (issue #1413).
   */
  signIn: v.optional(v.pipe(v.array(loginTargetSchema), v.minLength(1), v.maxLength(20))),
  /**
   * A step marked `signInPage` (ADR 0018 amendment of 2026-12-25): ready only while its
   * element is the password input marked `new-password`, or the button, of a page that reads
   * as a sign-in page (`not-sign-in`) and says these words (`other-words`).
   */
  signInPage: v.optional(signInWordsSchema),
});
export type LoginReadiness = v.InferOutput<typeof loginReadinessSchema>;
/** What a later step a new login may start at waits for (ADR 0049). */
export function laterReadiness(entry: {
  step: LoginStep;
  absent?: LoginTarget[] | undefined;
  alone?: true | undefined;
}): LoginReadiness {
  return {
    ...loginReadiness(entry.step),
    later: true,
    ...(entry.absent?.length ? { absent: entry.absent } : {}),
    ...(entry.alone ? { alone: true as const } : {}),
  };
}
/** What a handler a new login may start at waits for (ADR 0049 amendments of 2026-12-19 and 2026-12-24). */
export function handlerReadiness({
  kind,
  step,
  button,
  stepButton,
}: Pick<HandlerStart, "kind" | "step" | "button" | "stepButton">): LoginReadiness {
  return {
    ...loginReadiness(step),
    handler: kind,
    ...(button ? { button } : {}),
    ...(stepButton ? { stepButton } : {}),
  };
}
/**
 * Whether a fill of `slot` types the account's sign-in itself, its username or password,
 * which never goes into an input marked `one-time-code` (issue #1413).
 */
export const signInSlot = (slot: string) => slot === "username" || slot === "password";
/** What a step waits for; a `wait` or `assert`-absent step does its own waiting. */
export function loginReadiness(step: LoginStep): LoginReadiness {
  const targets: LoginTarget[] =
    step.kind === "fill"
      ? step.fields.map((field) => field.target)
      : step.kind === "click" || (step.kind === "assert" && step.present)
        ? [step.target]
        : [];
  const keypad =
    step.kind === "fill"
      ? step.fields.flatMap((field) => (field.keypad ? [field.target] : []))
      : [];
  const signIn =
    step.kind === "fill"
      ? step.fields.flatMap((field) => (signInSlot(field.slot) ? [field.target] : []))
      : [];
  return {
    path: step.path,
    // A split date's part may be a select (ADR 0061), and so may a secret's chosen
    // character (ADR 0091); Enter goes into a field (ADR 0064).
    require:
      step.kind === "fill"
        ? step.fields.some((field) => isDetailSlot(field.slot) || field.characters !== undefined)
          ? "settable"
          : "writable"
        : step.kind === "click" && step.press === "enter"
          ? "writable"
          : step.kind === "click"
            ? step.sendsCode
              ? step.codeField
                ? "own-code-destination"
                : "code-destination"
              : "clickable"
            : "present",
    targets,
    ...(keypad.length ? { keypad } : {}),
    ...(signIn.length ? { signIn } : {}),
    ...("signInPage" in step && step.signInPage ? { signInPage: step.signInPage } : {}),
  };
}
/** What a login that runs `steps` waits for at the first of them, where it starts. */
export const firstReadiness = (steps: readonly LoginStep[]): LoginReadiness => ({
  ...loginReadiness(steps[0]!),
  ...(fillsNoIdentifier(steps) ? { alone: true as const } : {}),
});
/**
 * The passkey buttons a login of one of `layouts` may press on `at` instead of typing there
 * (`orPasskey`): those of their `passkey` handlers, and one it may learn for a layout without
 * any. Undefined when each has its own `passkey` route there, which presses its button itself.
 */
export function passkeyInstead(
  layouts: readonly LoginRecipe[],
  at: string,
): LoginReadiness["orPasskey"] {
  const known = layouts
    .filter((recipe) => recipe.passkey?.path !== at)
    .map((recipe) =>
      (recipe.handlers ?? []).flatMap((handler) =>
        handler.kind === "passkey" && handler.path === at ? [handler.target] : [],
      ),
    );
  if (!known.length) return undefined;
  return {
    known: known.flat().slice(0, 20),
    ...(known.some((targets) => !targets.length) ? { learn: true as const } : {}),
  };
}
/** What each first step of a recipe waits for: every route's and variant's (`startRoutes`). */
export const startReadiness = (recipe: LoginRecipe): LoginReadiness[] =>
  startRoutes(recipe).map(firstReadiness);

/**
 * Why a later step a login may start at did not (ADR 0049), in the order checked:
 * `target`, a target matches no unique usable element; `code-input`, a username or
 * password target matches an input marked `one-time-code` (issue #1413); `identifier`, the page shows
 * another identifier input, or the form of a step whose login types no identifier asks for
 * one (`alone`), also for a first step; for a step started with its password alone, `absent`, a target
 * it drops shows writable, `form-input`, another text input shares the password's form,
 * or `new-password`, the form is marked for a new password; for a handler a login may start
 * at, `text-input`, the page shows a writable text input other than the handler's own (ADR
 * 0049 amendment of 2026-12-19); `not-sign-in`, the page of a step marked `signInPage` no
 * longer reads as a sign-in page, or `other-words`, it does but not in the words the step was
 * learned with (ADR 0018 amendment of 2026-12-25); for a code handler, `code`, its field is not empty or the
 * page's words do not name the code's source, `approval`, they say the code approves
 * something other than a sign-in, and `amount`, the page shows an amount (its amendment of
 * 2026-12-24).
 */
export const LATER_MISSES = [
  "target",
  "code-input",
  "identifier",
  "absent",
  "form-input",
  "new-password",
  "text-input",
  "code",
  "approval",
  "amount",
  "not-sign-in",
  "other-words",
] as const;
export type LaterMiss = (typeof LATER_MISSES)[number];
export const shownLaterSchema = v.strictObject({
  steps: v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(32)),
  partial: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(32)),
  miss: v.picklist(LATER_MISSES),
});
export type ShownLater = v.InferOutput<typeof shownLaterSchema>;
/**
 * What the first steps watched on a path missed after the step wait (ADR 0041): the
 * targets that match no element, several, one that is not rendered or, for a fill, one of
 * a kind it never fills (#1847), not those that match one shown element that is not usable
 * yet, and the HTTP status of the document's
 * own load when the browser reports one.
 */
export const startMissSchema = v.strictObject({
  missing: v.pipe(v.array(loginTargetSchema), v.maxLength(20)),
  /**
   * More targets missed than `missing` lists. `found` then says whether a watched first
   * step had every target match one element.
   */
  more: v.optional(v.literal(true)),
  found: v.optional(v.literal(true)),
  /**
   * A watched first step that types a password or code and no identifier did not start,
   * though its elements show, since its form asks for an identifier too (`alone`): such a
   * step counts as missing.
   */
  identifier: v.optional(v.literal(true)),
  status: v.optional(v.pipe(v.number(), v.integer(), v.minValue(100), v.maxValue(599))),
});
export type StartMiss = v.InferOutput<typeof startMissSchema>;
