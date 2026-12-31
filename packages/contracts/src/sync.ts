import * as v from "valibot";
import { loginIdentifierSchema } from "./login/targets";
import { loginOutcomeSchema } from "./login/account";
import { recipeBranchSchema } from "./login/branch-schema";
import { recipeLayoutKeySchema } from "./login/route-schema";
import { storedLoginRecipeSchema } from "./login/document-schema";
import { profileIdSchema } from "./pairing";
import { localSettingsSchema } from "./settings";
import {
  loginHeldMethodsSchema,
  loginMethodWhySchema,
  loginUsedMethodsSchema,
} from "./login-methods";

// Contracts for the optional private settings/recipe service. Synced documents are
// server-readable policy and recipe metadata; vault values, provider sessions,
// unlock material and device-local field policies are never part of them.

const revision = v.pipe(
  v.number(),
  v.integer(),
  v.minValue(0),
  v.maxValue(Number.MAX_SAFE_INTEGER - 1),
);
const writtenRevision = v.pipe(revision, v.minValue(1));
/** Names one settings upload of a device, so its answer can be told apart from others. */
const settingsWriteId = v.pipe(v.string(), v.uuid());
const sequence = v.pipe(
  v.number(),
  v.integer(),
  v.minValue(0),
  v.maxValue(Number.MAX_SAFE_INTEGER),
);

export const SYNC_PAGE_LIMIT = 100;
export const syncRecipeIdSchema = loginIdentifierSchema;
/**
 * Whether a recipe ID is one the service generated (`gen-` and 32 hex digits), derived
 * from its origin and start path, so a page generated again gets the same ID (ADR 0016).
 */
export function isGeneratedRecipeId(recipeId: string): boolean {
  return /^gen-[0-9a-f]{32}$/u.test(recipeId);
}

/** Revision 0 means the owner has never stored settings on the service. */
export const syncSettingsStateSchema = v.pipe(
  v.strictObject({
    version: v.literal(1),
    profileId: profileIdSchema,
    revision,
    settings: v.nullable(localSettingsSchema),
    /**
     * Set while no device has written this profile's own settings yet, as for a profile
     * created during pairing: the first device then keeps its own entries (ADR 0076).
     */
    newProfile: v.optional(v.literal(true)),
    /**
     * For a paired device's own requests: the `writeId` of its last write that the service
     * stored. A device whose write got no answer learns from it whether that write
     * committed, so its merge base never treats an uploaded entry as an edit not yet sent.
     */
    written: v.optional(settingsWriteId),
  }),
  v.check(
    (state) => (state.revision === 0) === (state.settings === null),
    "Only revision 0 has no settings",
  ),
);
/**
 * The largest settings document a writer stores. It holds 1,000 bindings and 1,000 site
 * defaults, the most their lists take, at the sizes real ones have (about 370 and 240
 * bytes). The service keeps the document in two D1 values of at most 2 MB each, and a device
 * keeps up to five copies during a sync in the 10 MB of `storage.local`.
 */
export const MAX_SETTINGS_DOCUMENT_BYTES = 768 * 1024;
/** Active recipes per owner, or on a device without a pairing; revoking one frees its place. */
export const MAX_ACTIVE_RECIPES = 1_000;
/** UTF-8 bytes of an owner's active recipe documents; tombstones do not count. */
export const MAX_ACTIVE_RECIPE_BYTES = 1.5 * 1024 * 1024;
/** Serialized device cache, including its envelope; leaves margin above the service cap. */
export const MAX_RECIPE_CACHE_BYTES = 2 * 1024 * 1024;
export const settingsDocumentBytes = (settings: unknown) =>
  new TextEncoder().encode(JSON.stringify(settings)).byteLength;

export const syncSettingsWriteSchema = v.pipe(
  v.strictObject({
    version: v.literal(1),
    expectedRevision: revision,
    settings: localSettingsSchema,
    /** Sent by a device; the owner's web pages leave it out. */
    writeId: v.optional(settingsWriteId),
  }),
  v.check((write) => write.settings.connections.length === 0, "Connections stay on devices"),
  v.check(
    (write) => settingsDocumentBytes(write.settings) <= MAX_SETTINGS_DOCUMENT_BYTES,
    "The settings document is too large",
  ),
);

/**
 * Why a sign-in entry press led nowhere (ADR 0031): the next page was on another site, showed
 * no sign-in input, or was a sign-up form.
 */
export const entryBlockReasonSchema = v.picklist(["left-site", "no-sign-in", "sign-up"]);
export type EntryBlockReason = v.InferOutput<typeof entryBlockReasonSchema>;
/**
 * The block of an entry recipe revision the owner holds (ADR 0031, amended 2026-11-16): the
 * first reason a device reported for that revision, and when the service stored it. No
 * device presses that revision again; a newer revision or a revocation ends it.
 */
export const syncEntryBlockSchema = v.strictObject({
  reason: entryBlockReasonSchema,
  /** Epoch milliseconds of the service's clock, within the range a `Date` holds. */
  blockedAt: v.pipe(v.number(), v.safeInteger(), v.minValue(0), v.maxValue(8_640_000_000_000_000)),
});
export type SyncEntryBlock = v.InferOutput<typeof syncEntryBlockSchema>;

/**
 * The stored recipe carries the sync identity, so a cached copy cannot drift from it. It is
 * a login recipe with its layouts (ADR 0060), an entry recipe (ADR 0031) or a chooser
 * recipe (ADR 0028) with its layouts. An active entry recipe carries `entryBlock` once a
 * device reported that its revision led nowhere.
 */
export const syncRecipeChangeSchema = v.pipe(
  v.variant("state", [
    v.strictObject({
      recipeId: syncRecipeIdSchema,
      revision: writtenRevision,
      state: v.literal("active"),
      recipe: storedLoginRecipeSchema,
      entryBlock: v.optional(syncEntryBlockSchema),
    }),
    v.strictObject({
      recipeId: syncRecipeIdSchema,
      revision: writtenRevision,
      state: v.literal("revoked"),
    }),
  ]),
  v.check(
    (change) =>
      change.state === "revoked" ||
      (change.recipe.id === change.recipeId && change.recipe.revision === change.revision),
    "Recipe identity does not match its sync revision",
  ),
  v.check(
    (change) => change.state === "revoked" || !change.entryBlock || "entry" in change.recipe,
    "Only an entry recipe is blocked",
  ),
);
export const syncRecipeChangesSchema = v.strictObject({
  version: v.literal(1),
  changes: v.pipe(
    v.array(syncRecipeChangeSchema),
    v.maxLength(SYNC_PAGE_LIMIT),
    v.check(
      (changes) => new Set(changes.map((change) => change.recipeId)).size === changes.length,
      "Duplicate recipe changes",
    ),
  ),
  /** Opaque to clients: pass it back as `after` to continue. */
  cursor: sequence,
  complete: v.boolean(),
});

/** A revoked recipe stays a tombstone; a later active revision may replace it explicitly. */
export const syncRecipeWriteSchema = v.pipe(
  v.variant("state", [
    v.strictObject({
      version: v.literal(1),
      expectedRevision: revision,
      state: v.literal("active"),
      recipe: storedLoginRecipeSchema,
    }),
    v.strictObject({
      version: v.literal(1),
      expectedRevision: writtenRevision,
      state: v.literal("revoked"),
    }),
  ]),
  v.check(
    (write) => write.state === "revoked" || write.recipe.revision === write.expectedRevision + 1,
    "Recipe revision must follow the expected revision",
  ),
);
export const syncRecipeWriteResultSchema = v.strictObject({
  version: v.literal(1),
  change: syncRecipeChangeSchema,
});

export const syncErrorCodeSchema = v.picklist([
  "bad_request",
  "unauthorized",
  "device_revoked",
  /** Unused for `DEVICE_IDLE_LIMIT_MS`; the device must pair again. */
  "device_expired",
  "not_found",
  "method_not_allowed",
  "payload_too_large",
  /** Shared settings would make at least one live profile exceed the document byte limit. */
  "settings_limit",
  "unsupported_media_type",
  "rate_limited",
  /** The write would make the owner hold more active recipes or recipe bytes than the service keeps. */
  "recipe_limit",
  /** The owner already has as many live code waits as the service keeps (ADR 0092). */
  "code_wait_limit",
  "internal_error",
]);
export const syncErrorSchema = v.variant("error", [
  v.strictObject({ error: syncErrorCodeSchema }),
  v.strictObject({ error: v.literal("settings_conflict"), current: syncSettingsStateSchema }),
  v.strictObject({
    error: v.literal("recipe_conflict"),
    current: v.nullable(syncRecipeChangeSchema),
  }),
]);

export type SyncSettingsState = v.InferOutput<typeof syncSettingsStateSchema>;
export type SyncSettingsWrite = v.InferOutput<typeof syncSettingsWriteSchema>;
export type SyncRecipeChange = v.InferOutput<typeof syncRecipeChangeSchema>;
export type SyncRecipeChanges = v.InferOutput<typeof syncRecipeChangesSchema>;
export type SyncRecipeWrite = v.InferOutput<typeof syncRecipeWriteSchema>;
export type SyncRecipeWriteResult = v.InferOutput<typeof syncRecipeWriteResultSchema>;
export type SyncError = v.InferOutput<typeof syncErrorSchema>;

/**
 * `GET /v1/device`: what the service holds for the calling device's owner, for the
 * diagnostics page (ADR 0019). Counts, times and codes only.
 */
export const syncDeviceStateSchema = v.strictObject({
  version: v.literal(1),
  /** When this device was paired. */
  pairedAt: sequence,
  /** The owner's recipes that are not deleted. */
  recipes: sequence,
  /** The owner's settings revision; 0 when none is stored. */
  settingsRevision: revision,
  /** Whether recipe generation would be attempted now, without asking Claude. */
  generation: v.picklist([
    "ok",
    "credentials-not-configured",
    "issuer-unavailable",
    "monthly-limit",
    "daily-limit",
  ]),
});
export type SyncDeviceState = v.InferOutput<typeof syncDeviceStateSchema>;

/**
 * Why a login ended where it did, as a fixed code (ADR 0019, amended 2026-10-18): the
 * worker's stop causes, the page's own reasons for a failed or cancelled step, `settled`
 * for a result that settled as unknown, and `unconfirmed` for a sign-in on an undecided
 * page. The extension's `StopCause` must stay inside this list.
 */
export const loginOutcomeCauseSchema = v.picklist([
  // The worker's stop causes.
  "elements-timeout",
  "answer-failed",
  "code-not-submitted",
  "no-operation",
  "operation-invalid",
  "slot-unbound",
  "no-answer",
  "page-submitted",
  "document-gone",
  "captcha-shown",
  "sign-in-shown",
  "failure-shown",
  "identifier-unfit",
  // The page's reasons for a cancelled or failed step.
  "not-authorized",
  "document-cancelled",
  "operation-used",
  "operation-expired",
  "page-changed",
  "field-changed",
  "threw",
  "form-replaced",
  "target-missing",
  "form-changed",
  "assert-failed",
  "unexpected-values",
  "fields-shared",
  "fields-split",
  "split-mismatch",
  "characters-mismatch",
  "characters-refused",
  "secret-refused",
  "unsupported-input",
  "code-watch-failed",
  "form-off-origin",
  "form-destination-unchecked",
  "keypad-missing",
  "keypad-key-missing",
  "keypad-pressed",
  "typed-refused",
  "input-value-missing",
  "input-type-mismatch",
  "input-pattern-mismatch",
  "input-too-long",
  "input-too-short",
  "input-range-underflow",
  "input-range-overflow",
  "input-step-mismatch",
  "input-bad-input",
  "input-custom-error",
  "aria-invalid",
  "alert-shown",
  "status-shown",
  "form-invalid",
  "code-unwatched",
  "code-typed",
  "code-not-sent",
  "code-sent",
  "code-letters",
  "code-unnamed",
  "code-page",
  "not-sign-in",
  "phone-country",
  // Flags of the attempt itself.
  "settled",
  "unconfirmed",
]);
/**
 * `POST /v1/recipes/:recipeId/outcome`: how the first login of a recipe revision on this
 * device ended, for the evaluation corpus (ADR 0019 and ADR 0012, amended 2026-10-18). Codes
 * and numbers only: never a URL, page text, reason text, label, value or username. The
 * service adds the time.
 */
export const loginOutcomeReportSchema = v.strictObject({
  version: v.literal(1),
  revision: writtenRevision,
  /** The layout the login ran (ADR 0060), and for a chooser recipe the branch it took. */
  branch: recipeBranchSchema,
  outcome: loginOutcomeSchema,
  cause: v.optional(loginOutcomeCauseSchema),
  /** The attempt's step index when it ended: route steps and entered handlers' (at most 40). */
  step: v.pipe(v.number(), v.integer(), v.minValue(0), v.maxValue(40)),
});
/** The extension's build: its commit, or `development` for a build outside git. */
export const extensionBuildSchema = v.pipe(
  v.string(),
  v.regex(/^(?:[0-9a-f]{7,40}|development)$/u),
);
/** The longest time a login record carries: a day; no login takes that long. */
export const MAX_LOGIN_RECORD_MS = 86_400_000;
const loginMilliseconds = v.pipe(
  v.number(),
  v.integer(),
  v.minValue(0),
  v.maxValue(MAX_LOGIN_RECORD_MS),
);
/**
 * Where a login's own time (`otherMs`) went, in milliseconds rounded down to 100 (ADR 0019,
 * amendment of 2026-11-03), as the login record carries them (ADR 0055, amendment of
 * 2026-11-03): `beforeShownMs` from when the document was seen until it first showed a
 * sign-in on the login's path, part of the login's time and mostly of `otherMs`, though
 * generation may run in it; `startMs` from that until
 * the login started; `awaitMs` waiting for a step's elements; `saveMs` and `statusMs`
 * storing the record and telling the page after each change; `checkMs` the policy checks;
 * `vaultMs` reading the values to fill; and `commandMs` a step's command to the page and
 * its answer, never a fill's.
 */
export const LOGIN_RECORD_PARTS = [
  "beforeShownMs",
  "startMs",
  "awaitMs",
  "saveMs",
  "statusMs",
  "checkMs",
  "vaultMs",
  "commandMs",
] as const;
export type LoginRecordPart = (typeof LOGIN_RECORD_PARTS)[number];
const loginPart = v.optional(v.pipe(loginMilliseconds, v.multipleOf(100)));
/**
 * `POST /v1/recipes/:recipeId/logins`: one login on a recipe revision that ended, signed in
 * or blocked (ADR 0055), with its result code, a cause from the fixed list, the extension
 * build and how long it took, with where Pateat's own time went, for the owner's
 * dashboard. Codes and whole milliseconds only: never a URL, origin, page text, reason
 * text, label, value, username or typing time. The service adds the site, from the recipe revision, and the time.
 */
export const loginRecordSchema = v.pipe(
  v.strictObject({
    version: v.literal(1),
    revision: writtenRevision,
    /** The layout the login ran (ADR 0060), and for a chooser recipe the branch it took. */
    branch: recipeBranchSchema,
    outcome: loginOutcomeSchema,
    cause: v.optional(loginOutcomeCauseSchema),
    extensionBuild: extensionBuildSchema,
    /** From when the extension saw the login's first page until the login ended. */
    totalMs: loginMilliseconds,
    /** Waiting for the service: generation, judging and the recipe sync after them. */
    serviceMs: loginMilliseconds,
    /**
     * Of `serviceMs`, the network part: each request's round trip less the service's own time
     * from its `Server-Timing` header. A request whose answer did not name that time, or that
     * got no answer, adds nothing.
     */
    networkMs: loginMilliseconds,
    /** Waiting for the person: a code or approval, a click left to them, an account pick. */
    personMs: loginMilliseconds,
    /**
     * Waiting for the site: from a step that may change the page, or the sign-in entry press
     * before the login, until the login read the page's answer, a page load included.
     */
    pageMs: loginMilliseconds,
    /**
     * Where Pateat's own time went ({@link LOGIN_RECORD_PARTS}): all of them, 0 for none, or
     * none when the device kept none, as for a login that typed on a software keyboard or one
     * that a restarted worker resumed.
     */
    beforeShownMs: loginPart,
    startMs: loginPart,
    awaitMs: loginPart,
    saveMs: loginPart,
    statusMs: loginPart,
    checkMs: loginPart,
    vaultMs: loginPart,
    commandMs: loginPart,
    /**
     * Which sign-in method the login used, beside those its item holds (ADR 0055, amendment
     * of 2026-11-18): the route it ran (`password`, `passkey`, `sso`, or `sent` for a code or
     * link sent to the person, ADR 0092), what it used before
     * it completed (`loginMethodList`, as `passkey`, `password`, `passkey.password` or
     * `none`), the item's methods, and why it did not use the best of them, when it did
     * not. All of `route`, `used` and `held`, or none when the device kept none, as for a
     * login that a restarted worker resumed.
     */
    route: v.optional(v.picklist(["password", "passkey", "sso", "sent"])),
    used: v.optional(loginUsedMethodsSchema),
    held: v.optional(loginHeldMethodsSchema),
    routeWhy: v.optional(loginMethodWhySchema),
  }),
  v.check(
    (record) => new Set(LOGIN_RECORD_PARTS.map((part) => record[part] === undefined)).size === 1,
    "A login record carries all of its parts or none.",
  ),
  v.check(
    (record) =>
      new Set([record.route, record.used, record.held].map((field) => field === undefined)).size ===
        1 &&
      (record.routeWhy === undefined || record.held !== undefined),
    "A login record carries its route, used and held methods together, or none.",
  ),
);
/**
 * `POST /v1/recipes/:recipeId/use`: a login started on this recipe revision and layout,
 * whatever happened after, so the service does not revoke the recipe or the layout as
 * unused (ADR 0058, ADR 0060). It also covers the logins that send no login record, as a
 * fill-only one or one that stops before an item's missing password. The revision and
 * layout key only: never a URL, origin, page text, value or username, and the service adds
 * the time.
 */
export const recipeUseReportSchema = v.strictObject({
  version: v.literal(1),
  revision: writtenRevision,
  layout: recipeLayoutKeySchema,
});
/**
 * `POST /v1/recipes/:recipeId/entry-block`: an entry recipe revision whose press led nowhere
 * on a device (ADR 0031, amended 2026-11-16). The service keeps the first reason of each
 * revision; it is the owner's recipe state, not a login record, so `serviceReports` does
 * not turn it off.
 */
export const entryBlockReportSchema = v.strictObject({
  version: v.literal(1),
  revision: writtenRevision,
  reason: entryBlockReasonSchema,
});
export type EntryBlockReport = v.InferOutput<typeof entryBlockReportSchema>;
export type LoginOutcomeCause = v.InferOutput<typeof loginOutcomeCauseSchema>;
export type LoginOutcomeReport = v.InferOutput<typeof loginOutcomeReportSchema>;
export type LoginRecord = v.InferOutput<typeof loginRecordSchema>;
export type RecipeUseReport = v.InferOutput<typeof recipeUseReportSchema>;
