import * as v from "valibot";
import { ssoCompletionRequestSchema, ssoGenerationRequestSchema } from "./sso-generation";
import { isSsoDocument } from "./sso";
import { deviceModelCallSchema, deviceModelSchema } from "./device-model";
import {
  customSlotIdSchema,
  fillRoles,
  loginObservationSchema,
  semanticSlotsSchema,
  type LoginObservation,
} from "./observation";
import {
  loginEntryRecipeSchema,
  loginLogoutRecipeSchema,
  recipeDocumentSchema,
  logoutTargetSchema,
  MAX_LOGOUT_TARGETS,
} from "./login/document-schema";
import { loginFieldTargetSchema, loginPathSchema, loginRouteSchema } from "./login/targets";
import { parseRecipeBranch, storedRecipeSlots } from "./login/layouts";
import { recipeBranchSchema } from "./login/branch-schema";
import { recipeLayoutKeySchema } from "./login/route-schema";
import { shownQuestionSchema } from "./settings";
import { syncRecipeIdSchema } from "./sync";

// Contracts for the service's recipe generation routes (ADR 0018). Requests carry the
// value-free observation and slot meanings only: never values, bindings or item IDs.

const slotReference = v.pipe(
  v.string(),
  v.minLength(1),
  v.maxLength(64),
  v.regex(/^[a-zA-Z0-9_.:-]+$/u),
);
const unique = (values: string[]) => new Set(values).size === values.length;

const writtenRevision = v.pipe(
  v.number(),
  v.integer(),
  v.minValue(1),
  v.maxValue(Number.MAX_SAFE_INTEGER - 1),
);
const sameIdentity = (change: {
  recipeId: string;
  revision: number;
  recipe: { id: string; revision: number };
}) => change.recipe.id === change.recipeId && change.recipe.revision === change.revision;
/**
 * The active variant of `syncRecipeChangeSchema`, with the same identity check: a login
 * recipe with its layouts (ADR 0060), or a chooser recipe (ADR 0028) for an account list or
 * one of its branches.
 */
const activeChange = v.pipe(
  v.strictObject({
    recipeId: syncRecipeIdSchema,
    revision: writtenRevision,
    state: v.literal("active"),
    // An entry recipe (ADR 0031) answers only an entry request (`activeEntryChange`).
    recipe: recipeDocumentSchema,
  }),
  v.check((change) => sameIdentity(change), "Recipe identity does not match its sync revision"),
);
/** The same for an entry recipe (ADR 0031), which only an entry request is answered with. */
const activeEntryChange = v.pipe(
  v.strictObject({
    recipeId: syncRecipeIdSchema,
    revision: writtenRevision,
    state: v.literal("active"),
    recipe: loginEntryRecipeSchema,
  }),
  v.check((change) => sameIdentity(change), "Recipe identity does not match its sync revision"),
);

/** The same for a logout recipe (ADR 0063), which only a logout request is answered with. */
const activeLogoutChange = v.pipe(
  v.strictObject({
    recipeId: syncRecipeIdSchema,
    revision: writtenRevision,
    state: v.literal("active"),
    recipe: loginLogoutRecipeSchema,
  }),
  v.check((change) => sameIdentity(change), "Recipe identity does not match its sync revision"),
);

/** Reasons the service did not call the model at all. */
export const generationUnavailableReasonSchema = v.picklist([
  "credentials-not-configured",
  "credentials-rejected",
  "issuer-unavailable",
  /** The token exchange did not complete: network, timeout or an Anthropic error. */
  "token-exchange-failed",
  "monthly-limit",
  "daily-limit",
  /** The owner already has five requests making model calls (ADR 0018). */
  "busy",
  "recently-tried",
  /**
   * This recipe revision's page on this origin and path was already judged once with the
   * current judge prompt (ADR 0027), and the model could not decide it.
   */
  "already-judged",
  /**
   * As `already-judged`, and that judgement was `signed-in`, so a page of another origin
   * that a login moved to completes it again (ADR 0022).
   */
  "judged-signed-in",
  /**
   * As `already-judged`, and that judgement was `challenge`: the page asks for a step the
   * person takes, so it never completes a login (ADR 0029).
   */
  "judged-challenge",
  /** As `judged-challenge`, for a judgement of `rejected` (ADR 0029). */
  "judged-rejected",
  /**
   * As `already-judged`, and that request has no verdict: it failed, or it is still being
   * judged (ADR 0029).
   */
  "judgement-unanswered",
  /** The recipe's judge requests of this UTC day are spent (ADR 0027). */
  "judgement-limit",
  /**
   * The page still shows the route's fill fields, its passkey button on its path, or a
   * signed-in marker (ADR 0027, ADR 0029).
   */
  "not-judgeable",
  "recipe-revoked",
  "recipe-conflict",
  /** The owner's recipe count or bytes would exceed the service limit. */
  "recipe-limit",
  /**
   * This device already asked to repair the recipe this UTC day (ADR 0041).
   */
  "repair-limit",
  /**
   * The owner's payment pages were judged `CARD_FORM_JUDGEMENTS_PER_DAY` times this UTC
   * day (ADR 0035 amendment of 2026-12-11).
   */
  "card-form-limit",
]);
export const generationFailureSchema = v.picklist([
  "incomplete-observation",
  "invalid-request",
  "input-too-large",
  "invalid-output",
  "refused",
  "truncated",
  "timeout",
  "rate-limited",
  "provider-error",
  "recipe-invalid",
]);

const rejectionCode = v.pipe(v.string(), v.regex(/^[a-z][a-z0-9-]{0,47}$/u));
/**
 * Why the service refused the model's output as `invalid-output`, as codes only: `json`
 * when the output was not JSON; `schema` with the type of the first Valibot issue of the
 * output format, such as `max-length`, and where it was, as the output's keys in kebab
 * case and array indexes joined by dots (empty at the top, and ending before a key the
 * format does not define at that place, the issue then being `unknown-key`); or `plan`
 * with the code of the plan check that refused it, such as `incompatible-role`. Never
 * the output's text.
 */
export const generationOutputRejectionSchema = v.variant("check", [
  v.strictObject({ check: v.literal("json") }),
  v.strictObject({
    check: v.literal("schema"),
    issue: rejectionCode,
    path: v.pipe(
      v.string(),
      v.regex(/^(?:(?:[a-z][a-z-]{0,31}|\d{1,3})(?:\.(?:[a-z][a-z-]{0,31}|\d{1,3})){0,7})?$/u),
    ),
  }),
  v.strictObject({ check: v.literal("plan"), reason: rejectionCode }),
]);

/**
 * `POST /v1/recipes/generate`: one page; `base` continues a recipe after an advance, or
 * with `replacesLast` in place of its final advance click (ADR 0018), and
 * `branch` names the layout it continues (ADR 0060). With a chooser branch in `branch`,
 * `base` is a chooser recipe (ADR 0028) and the page is the next one of that branch: its
 * first page, after the click on the list, or a later one. With `repair`, the page is a
 * page of that recipe revision whose elements no longer match it, sent to add a layout for
 * it (ADR 0041): its start page, a form or a list of accounts whatever the recipe's kind,
 * or with `layout` and `step` a page after an `advance`, `step` being that page's first one
 * in the layout, where it or a later step of the page did not show. A start page's repair
 * with `passkeyOnly` is a page whose heading names a passkey sign-in, whose button the
 * answer adds to the recipe as a `passkey` handler (ADR 0049 amendment of 2026-12-20).
 */
export const recipeGenerationRequestSchema = v.pipe(
  v.strictObject({
    version: v.literal(1),
    observation: loginObservationSchema,
    slots: v.union([semanticSlotsSchema, v.strictTuple([])]),
    passkeyOnly: v.optional(v.literal(true)),
    base: v.optional(
      v.strictObject({
        recipeId: syncRecipeIdSchema,
        revision: writtenRevision,
        /**
         * The page is the one the recipe's final `advance` click stands on, whose button
         * stayed disabled while a password input opened: its steps replace that click
         * instead of following it (ADR 0018 amendment of 2026-11-03).
         */
        replacesLast: v.optional(v.literal(true)),
      }),
    ),
    branch: v.optional(recipeBranchSchema),
    /**
     * A hint for the page's kind (ADR 0035): whether a signed-in marker of the origin's
     * recipes or the username of a matching vault item shows in the page's header or
     * navigation (ADR 0029's E1 and E2). Only the flag leaves the device, never the page
     * text or username. Sent with a recipe's first page that is no list of accounts, the
     * only pages whose kind the model answers for the recipe: a continuation, or a later
     * step's repair, keeps its first page's kind, and a list of accounts is always
     * `sign-in`.
     */
    signedIn: v.optional(v.boolean()),
    /**
     * The page's item signs in only through another site's account and holds no password
     * (ADR 0035 amendment of 2026-12-25): an answer that fills nothing but the item's custom
     * fields is stored as a verification, never as a sign-in that would press the button.
     */
    signsInElsewhere: v.optional(v.literal(true)),
    /** An explicit popup request may retry its first page without the automatic 10-minute cooldown. */
    manual: v.optional(v.literal(true)),
    repair: v.optional(
      v.pipe(
        v.strictObject({
          recipeId: syncRecipeIdSchema,
          revision: writtenRevision,
          layout: v.optional(recipeLayoutKeySchema),
          step: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(31))),
        }),
        v.check(
          (repair) => (repair.layout === undefined) === (repair.step === undefined),
          "A later step's repair names its layout and step",
        ),
      ),
    ),
    /** The device makes the model calls with its own key (ADR 0040). */
    deviceModel: v.optional(deviceModelSchema),
  }),
  v.check(
    (request) => !request.manual || (!request.base && !request.repair),
    "Only an explicit first page may bypass the automatic retry cooldown",
  ),
  v.check(
    (request) =>
      (request.signedIn !== undefined) ===
      (request.base === undefined &&
        request.observation.accounts === undefined &&
        request.repair?.layout === undefined),
    "A recipe's first page that lists no accounts, and only it, carries signedIn",
  ),
  v.check(
    (request) =>
      !request.signsInElsewhere ||
      (request.signedIn !== undefined &&
        !request.passkeyOnly &&
        !request.repair &&
        !request.slots.some((slot) => slot.id === "password")),
    "Only a recipe's first page of an item without a password carries signsInElsewhere",
  ),
  // A list of accounts (ADR 0028) is sent without slots or value shapes, since nothing of
  // the vault helps answer it (owner 2026-10-23 11:48 UTC); a passkey-only page fills
  // nothing (ADR 0053). Every other page offers at least one slot.
  v.check(
    (request) =>
      request.observation.accounts !== undefined ||
      request.passkeyOnly === true ||
      request.slots.length > 0,
    "A request has at least one slot",
  ),
  v.check(
    (request) => request.observation.accounts === undefined || request.slots.length === 0,
    "A list of accounts has no slots",
  ),
  v.check(
    (request) =>
      !request.passkeyOnly ||
      (request.slots.length === 0 &&
        !request.base &&
        !request.branch &&
        request.repair?.layout === undefined &&
        isEntryObservation(request.observation)),
    "A passkey-only request is a start page with no slots, fields or accounts",
  ),
  v.check(
    (request) => (request.branch === undefined) === (request.base === undefined),
    "A base names the layout it continues, and a layout needs a base",
  ),
  v.check(
    (request) =>
      !request.repair ||
      (request.base === undefined &&
        (request.observation.accounts === undefined || request.repair.layout === undefined)),
    "A repair is a form's page, or a start page's list of accounts or passkey button, without a base",
  ),
);
/**
 * Whether an observation can be sent without slots, as a page's sign-in entry (ADR 0031):
 * it shows no field to fill and lists no accounts (ADR 0028).
 */
export const isEntryObservation = (observation: LoginObservation) =>
  observation.accounts === undefined &&
  !observation.candidates.some((candidate) =>
    (fillRoles as readonly string[]).includes(candidate.role),
  );

/**
 * `POST /v1/recipes/generate` without `slots`: an entry request (ADR 0031), a page without
 * a login form whose answer names the link that opens the site's login page. No slot is
 * offered, so the page shows no field to fill, and it never continues a recipe (`base`,
 * `branch`). With `repair`, the page is the entry page of that recipe revision whose link
 * no longer shows (ADR 0041). Every other request has `slots`, empty only for a
 * passkey-only page or a list of accounts.
 */
export const entryGenerationRequestSchema = v.pipe(
  v.strictObject({
    version: v.literal(1),
    observation: loginObservationSchema,
    repair: v.optional(v.strictObject({ recipeId: syncRecipeIdSchema, revision: writtenRevision })),
    /** The device makes the model call with its own key (ADR 0040). */
    deviceModel: v.optional(deviceModelSchema),
  }),
  v.check(
    (request) => isEntryObservation(request.observation),
    "An entry request's page shows no field and lists no accounts",
  ),
);

/**
 * Every body `POST /v1/recipes/generate` takes: a page with slots, or an entry request.
 * Strict objects keep them apart: omitted slots name an entry request; an empty slots
 * array is a list of accounts (ADR 0028), or carries passkeyOnly and never continues a
 * recipe (ADR 0053).
 */
export const generationRequestSchema = v.union([
  recipeGenerationRequestSchema,
  entryGenerationRequestSchema,
  ssoGenerationRequestSchema,
]);

/** Answers that are not a recipe, shared by page and entry requests. */
const generationAnswers = [
  v.strictObject({
    version: v.literal(1),
    status: v.literal("abstained"),
    reason: v.picklist([
      "no-login-form",
      "ambiguous",
      "insufficient-evidence",
      "unsafe-instructions",
    ]),
  }),
  v.strictObject({
    version: v.literal(1),
    status: v.literal("failed"),
    error: generationFailureSchema,
    /** For `invalid-output`: which check refused the model's output, and why. */
    rejection: v.optional(generationOutputRejectionSchema),
  }),
  v.strictObject({
    version: v.literal(1),
    status: v.literal("unavailable"),
    reason: generationUnavailableReasonSchema,
  }),
  /** Only for a request with `deviceModel`: the model call the device makes next. */
  deviceModelCallSchema,
] as const;
const rejectsOnlyInvalidOutput = (result: {
  status: string;
  error?: string;
  rejection?: unknown;
}) =>
  result.status !== "failed" || result.rejection === undefined || result.error === "invalid-output";

/**
 * The answer to a request with slots: a recipe with a login route or a chooser recipe,
 * never an entry recipe (ADR 0031).
 */
export const recipeGenerationResultSchema = v.pipe(
  v.variant("status", [
    v.strictObject({
      version: v.literal(1),
      status: v.literal("recipe"),
      change: activeChange,
      /**
       * Each recipe slot this call named from the page's text for a custom-field offer, and
       * the request slot it fills (ADR 0027). The extension turns it into a binding; the
       * recipe itself never carries field names. Absent when the answer is a recipe another
       * request produced.
       */
      customSlots: v.optional(
        v.pipe(
          v.array(v.strictObject({ slot: customSlotIdSchema, offered: slotReference })),
          v.minLength(1),
          // One page plan fills at most 8 fields in each of up to 4 variants, and a request
          // offers at most 16 custom fields (ADR 0027).
          v.maxLength(16),
          v.check((entries) => unique(entries.map((entry) => entry.slot)), "Duplicate slots"),
          v.check(
            (entries) => unique(entries.map((entry) => entry.offered)),
            "Duplicate offered slots",
          ),
        ),
      ),
    }),
    ...generationAnswers,
  ]),
  v.check((result) => rejectsOnlyInvalidOutput(result), "Only invalid output has a rejection"),
  v.check(
    (result) =>
      result.status !== "recipe" ||
      (result.customSlots ?? []).every((entry) =>
        storedRecipeSlots(result.change.recipe).includes(entry.slot),
      ),
    "Custom slots must be recipe slots",
  ),
);

/** A separate SSO request always answers with its declarative SSO sibling. */
export const ssoGenerationResultSchema = v.pipe(
  recipeGenerationResultSchema,
  v.check(
    (result) => result.status !== "recipe" || isSsoDocument(result.change.recipe),
    "SSO result has SSO entries",
  ),
);
export type SsoGenerationResult = v.InferOutput<typeof ssoGenerationResultSchema>;

/**
 * The answer to an entry request (ADR 0031): the entry recipe of the page's origin and
 * path, which fills nothing and so maps no custom slot, never another kind of recipe.
 */
export const entryGenerationResultSchema = v.pipe(
  v.variant("status", [
    v.strictObject({
      version: v.literal(1),
      status: v.literal("recipe"),
      change: activeEntryChange,
    }),
    ...generationAnswers,
  ]),
  v.check((result) => rejectsOnlyInvalidOutput(result), "Only invalid output has a rejection"),
);

/**
 * `POST /v1/recipes/logout` (ADR 0063): a signed-in page of the tab an account switch runs
 * in, described as a page without a login form is (its shown buttons and links, redacted),
 * with its title and the labels of its controls only: no headings, nearby texts or control
 * descriptions, as the page shows the person's own content. The service names the control that signs out, or the one that opens the menu holding
 * it, or the one that confirms a sign-out the page asks about. Without `base` the page
 * starts the origin and path's logout recipe; with `base` it is the page after that
 * revision's last click, whose answer appends the next click. Nothing of the vault is sent.
 * With `deviceModel` the device makes the model calls with its own key, as for generation
 * (ADR 0040).
 */
export const logoutGenerationRequestSchema = v.pipe(
  v.strictObject({
    version: v.literal(1),
    observation: loginObservationSchema,
    /**
     * The logout recipe whose clicks led to this page. `keep`, when it holds fewer clicks
     * than the recipe, says the recipe's next click is gone from the page: the clicks past
     * `keep` are replaced by the one the page is asked for (ADR 0063).
     */
    base: v.optional(
      v.strictObject({
        recipeId: syncRecipeIdSchema,
        revision: writtenRevision,
        keep: v.optional(
          v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(MAX_LOGOUT_TARGETS - 1)),
        ),
      }),
    ),
    /**
     * A logout control the extension found by its words on `path` and clicked, after which
     * the page changed but still shows the account, as a confirmation dialog: the recipe
     * starts with it, or continues `base`'s clicks with it, and the page's click follows
     * (ADR 0063).
     */
    local: v.optional(v.strictObject({ path: loginPathSchema, target: logoutTargetSchema })),
    /** The device makes the model calls with its own key (ADR 0040). */
    deviceModel: v.optional(deviceModelSchema),
  }),
  v.check(
    (request) => isEntryObservation(request.observation),
    "A logout request's page shows no field and lists no accounts",
  ),
  v.check(
    ({ observation }) =>
      observation.headings === undefined &&
      observation.headerText === undefined &&
      observation.nearCode === undefined &&
      observation.nearButtons === undefined &&
      observation.candidates.every(
        (candidate) => candidate.description === undefined && candidate.placeholder === undefined,
      ),
    "A logout request's page carries its title and control labels only",
  ),
);

/** Why the model named no logout control (ADR 0063). */
export const logoutAbstentionSchema = v.picklist([
  "no-logout-control",
  "ambiguous",
  "insufficient-evidence",
  "unsafe-instructions",
]);

/**
 * The answer to a logout request (ADR 0063): the origin's logout recipe with the page's
 * click, `signed-out` when the page shows no signed-in account (nothing is stored), an
 * abstention, a failure or why the model was not called.
 */
export const logoutGenerationResultSchema = v.pipe(
  v.variant("status", [
    v.strictObject({
      version: v.literal(1),
      status: v.literal("recipe"),
      change: activeLogoutChange,
    }),
    v.strictObject({ version: v.literal(1), status: v.literal("signed-out") }),
    v.strictObject({
      version: v.literal(1),
      status: v.literal("abstained"),
      reason: logoutAbstentionSchema,
    }),
    generationAnswers[1],
    generationAnswers[2],
    /** Only for a request with `deviceModel`: the model call the device makes next. */
    deviceModelCallSchema,
  ]),
  v.check((result) => rejectsOnlyInvalidOutput(result), "Only invalid output has a rejection"),
);

/**
 * `POST /v1/recipes/:recipeId/completion`: a page shown after an effect step of the given
 * revision that no recipe check explained, judged at most once per revision, origin, path
 * and judge prompt version so the service can learn a signed-in marker or a handler (ADR
 * 0018, ADR 0027, ADR 0029). The page is on the recipe's origin, or on another HTTPS origin
 * that a login's tab moved to right after one of its steps, on any route: of its site, or
 * of another site right after a credential step (ADR 0022).
 */
export const recipeCompletionRequestSchema = v.pipe(
  v.strictObject({
    version: v.literal(1),
    revision: writtenRevision,
    /** The login's route; the service checks the stored recipe has it. */
    route: loginRouteSchema,
    /**
     * The layout the login ran (ADR 0060), and for a chooser recipe (ADR 0028) the branch
     * it took, whose route is judged.
     */
    branch: recipeBranchSchema,
    observation: loginObservationSchema,
    /**
     * The login account's slots, built as a generation request's are: its built-in fields,
     * one per custom field it allows by name, and shapes as ADR 0010 allows; `totp` only on
     * a page with a code field (owner 2026-10-23: the same information goes to every model
     * call unless there is a sound reason). Never values, item names or bindings. The judge
     * compares their names with the page, and may pair a secret question's answer input
     * with one, which the service answers with and never stores (ADR 0061).
     */
    slots: v.union([semanticSlotsSchema, v.strictTuple([])]),
    /**
     * The description left out a disabled field that may not be a sign-in field (ADR 0029):
     * a page the model cannot decide is judged again when the path is next described in
     * full.
     */
    partial: v.optional(v.literal(true)),
    /**
     * The page is a `password` login's stop before its item's missing password, with no
     * passkey request in time, still showing the stop step's password field (ADR 0036, owner
     * 2026-10-13 05:39 UTC). The service judges such a page though it shows the route's
     * password field, and keeps only a `passkey` handler from it. Like the `passkey` route's
     * name, it tells the service that the login's item has no password but a passkey. Since
     * the amendment of 2026-12-25 it is also a page where a login whose item holds a passkey
     * would type the account, its password or a code, or go on to a code, that shows a button
     * naming a passkey its recipe has no handler for. A chooser login's page is one too, on
     * the branch its click led to.
     */
    stop: v.optional(v.literal(true)),
    /**
     * The page still shows one of the route's fill fields, on a route path, beside another
     * form with a text-like input and its own button (`showsBesideForm`, ADR 0061). The
     * service judges such a page though it shows the route's fill field, and keeps only a
     * `detail` handler from it. Never with `stop`.
     */
    beside: v.optional(v.literal(true)),
    /**
     * A page with no sign of a sign-in going on whose route sign-in input is hidden in a
     * closed dialog, watched or not, with no code field whose words say where its code
     * comes from (`judgedCodeSource`, ADR 0029 amendment of 2026-12-10): its path shows two
     * states, as a dialog's confirmation of the sign-in and the signed-in page, so a kept
     * judgement or a marker would answer it wrongly. A page with such a code field keeps
     * its rule, as the service keys its judgement by that code source. The
     * service judges it afresh for this login only: no kept judgement answers it, the
     * recipe's markers do not keep it from the judge (its route fill fields still do), and
     * nothing of its answer is kept. It counts toward the recipe's judgements of the day;
     * once those are spent, the request is answered as without the flag. Never with `stop`
     * or `beside`, which it leaves without effect.
     */
    rejudge: v.optional(v.literal(true)),
    /**
     * The page is the document of the `sent` route's own press, which submitted the address
     * alone and keeps the route's sign-in input hidden (ADR 0029 amendment of 2026-12-24):
     * nothing signs the person in there, so of its answers the service keeps only a
     * `challenge` and its handlers, never a marker or another verdict, and no judgement
     * kept for the path's other pages answers it. Only with the `sent` route. With
     * `rejudge` too, that decides and nothing is kept.
     */
    addressOnly: v.optional(v.literal(true)),
    /**
     * A code page that opened directly, with no step of a sign-in before it (ADR 0049
     * amendment of 2026-12-25). A login would start there and submit the code, so the judge is
     * asked, by instructions of their own, whether the code finishes a sign-in or proves who
     * the signed-in owner is. The service keeps only a `sent-code` or `totp` handler from the
     * answer, and no judgement of such a page answers another request, nor the reverse.
     */
    direct: v.optional(v.literal(true)),
    /** The device makes the model calls with its own key (ADR 0040). */
    deviceModel: v.optional(deviceModelSchema),
  }),
  v.check(
    (request) => request.stop !== true || request.route === "password",
    "A stop is a password login's",
  ),
  v.check(
    (request) =>
      request.beside !== true ||
      (request.stop !== true &&
        request.route === "password" &&
        parseRecipeBranch(request.branch)?.branch === undefined),
    "A page beside the sign-in form is a password login's without a chooser or a stop",
  ),
  v.check(
    (request) => request.addressOnly !== true || request.route === "sent",
    "A page after the address alone was submitted is a sent login's",
  ),
  v.check(
    (request) =>
      request.direct !== true ||
      (request.route === "password" &&
        !request.stop &&
        !request.beside &&
        !request.rejudge &&
        parseRecipeBranch(request.branch)?.branch === undefined),
    "A code page that opened directly is no other page of a login, nor a chooser's",
  ),
);

/**
 * `POST /v1/recipes/:recipeId/page-sample`: the signed-in page of a login of the given
 * revision that its signed-in marker completed without a model call, kept in the request
 * log for evaluation and never sent to a model (ADR 0029, owner 2026-10-18 08:05 UTC). The
 * page is on the recipe's origin and described as the judge's page is. The service keeps
 * one per recipe and branch (a layout, ADR 0060) in `PAGE_SAMPLE_INTERVAL_MS` and answers
 * 201 when it kept this one, 204 when it already had one.
 */
export const recipePageSampleRequestSchema = v.strictObject({
  version: v.literal(1),
  revision: writtenRevision,
  /** The login's route, as the judge is told it; the service checks the revision has it. */
  route: loginRouteSchema,
  /** The layout the login ran (ADR 0060), and for a chooser recipe the branch it took. */
  branch: recipeBranchSchema,
  observation: loginObservationSchema,
  /**
   * The login account's slots, exactly as the judge request would carry them, so the
   * logged sample is the request the judge would get (owner 2026-10-23).
   */
  slots: v.union([semanticSlotsSchema, v.strictTuple([])]),
});

export const recipeCompletionResultSchema = v.variant("status", [
  /**
   * `change` is the recipe with the page's marker added (ADR 0029); absent when the recipe
   * has that marker or four already.
   */
  v.strictObject({
    version: v.literal(1),
    status: v.literal("signed-in"),
    change: v.optional(activeChange),
  }),
  v.strictObject({ version: v.literal(1), status: v.literal("rejected") }),
  /**
   * `change` is the recipe with a handler added for the judged page; the login that sent
   * the page may take it over (ADR 0027). `questions` pairs each secret question's answer
   * input the judge kept with the request slot that holds its answer, and the question as
   * the page shows it (ADR 0061): for this account only, kept in no recipe, and filled
   * from only once the owner confirms it.
   */
  v.strictObject({
    version: v.literal(1),
    status: v.literal("challenge"),
    change: v.optional(activeChange),
    questions: v.optional(
      v.pipe(
        v.array(
          v.strictObject({
            field: loginFieldTargetSchema,
            slot: slotReference,
            shown: shownQuestionSchema,
          }),
        ),
        v.minLength(1),
        v.maxLength(3),
      ),
    ),
  }),
  /**
   * The person is signed in and the page only offers something they may put off, such as a
   * prompt to check two-factor settings or add a passkey (ADR 0065). Nothing is learned:
   * the login completes there as signed in and leaves the page to the person.
   */
  v.strictObject({ version: v.literal(1), status: v.literal("optional") }),
  v.strictObject({ version: v.literal(1), status: v.literal("unclear") }),
  v.strictObject({
    version: v.literal(1),
    status: v.literal("failed"),
    error: generationFailureSchema,
  }),
  v.strictObject({
    version: v.literal(1),
    status: v.literal("unavailable"),
    reason: generationUnavailableReasonSchema,
  }),
  /** Only for a request with `deviceModel`: the model call the device makes next. */
  deviceModelCallSchema,
]);

export type RecipeGenerationRequest = v.InferOutput<typeof recipeGenerationRequestSchema>;
export type RecipeGenerationResult = v.InferOutput<typeof recipeGenerationResultSchema>;
export type EntryGenerationRequest = v.InferOutput<typeof entryGenerationRequestSchema>;
export type EntryGenerationResult = v.InferOutput<typeof entryGenerationResultSchema>;
export type LogoutGenerationRequest = v.InferOutput<typeof logoutGenerationRequestSchema>;
export type LogoutGenerationResult = v.InferOutput<typeof logoutGenerationResultSchema>;
export type LogoutAbstention = v.InferOutput<typeof logoutAbstentionSchema>;
export type RecipeCompletionRequest = v.InferOutput<typeof recipeCompletionRequestSchema>;
export type RecipeCompletionResult = v.InferOutput<typeof recipeCompletionResultSchema>;
export type RecipePageSampleRequest = v.InferOutput<typeof recipePageSampleRequestSchema>;
export type GenerationOutputRejection = v.InferOutput<typeof generationOutputRejectionSchema>;
export type GenerationUnavailableReason = v.InferOutput<typeof generationUnavailableReasonSchema>;

/** The endpoint accepts two disjoint modes; native completion remains unchanged. */
export const completionRequestSchema = v.union([
  recipeCompletionRequestSchema,
  ssoCompletionRequestSchema,
]);
export type CompletionRequest = v.InferOutput<typeof completionRequestSchema>;
