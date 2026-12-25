import * as v from "valibot";
import { loginTargetSchema } from "@pateat/contracts";
import { LOGIN_STEP_WAIT_MS } from "./wire/constants";
const id = v.pipe(v.string(), v.minLength(1), v.maxLength(128));
const url = v.pipe(v.string(), v.minLength(1), v.maxLength(2 * 1024 * 1024));
/** Ephemeral local IdP identity fence; never part of a journal or remote request. */
export const ssoIdpExpectationSchema = v.strictObject({
  username: v.pipe(v.string(), v.minLength(1), v.maxLength(1024)),
  kind: v.picklist(["account", "continue", "stay-signed-in"]),
});
export type SsoIdpExpectation = v.InferOutput<typeof ssoIdpExpectationSchema>;
export const ssoCommandSchemas = [
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.sso.return"),
    token: id,
    username: v.optional(v.pipe(v.string(), v.minLength(1), v.maxLength(1024))),
  }),
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.sso.inspect"),
    token: id,
    target: loginTargetSchema,
  }),
  /**
   * The sign-in links the page shows beside its login form, as JRE POINT's 「JRE IDでログイン」,
   * which its login observation leaves out (ADR 0085, amendment of 2026-12-25).
   */
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.sso.links"),
    token: id,
  }),
  /**
   * Every button and link the page shows, to tell which ways to sign in it offers (ADR
   * 0085, second amendment of 2026-12-25). With `changeWithinMs`, read at the page's next
   * change, or when that time is over.
   */
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.sso.controls"),
    token: id,
    changeWithinMs: v.optional(v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(5000))),
  }),
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.sso.prepare"),
    token: id,
    flowId: id,
    operationId: id,
    target: loginTargetSchema,
    idp: v.optional(ssoIdpExpectationSchema),
  }),
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.sso.commit"),
    token: id,
    flowId: id,
    operationId: id,
    handle: id,
  }),
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.sso.idp"),
    token: id,
    /** Native IdP username used only for exact local account comparison. Never persisted. */
    username: v.pipe(v.string(), v.minLength(1), v.maxLength(1024)),
    /**
     * Before the IdP's own login began: a page that reads `unknown` may still render its
     * sign-in form, so it is read again until it reads as something else, the person acts
     * on it, or this time ends (ADR 0026, amendment of 2026-12-25).
     */
    settleMs: v.optional(
      v.pipe(v.number(), v.integer(), v.minValue(1), v.maxValue(LOGIN_STEP_WAIT_MS)),
    ),
  }),
  /**
   * A native login's stay-signed-in question after it sent its credential (ADR 0065
   * amendment of 2026-11-22): the page is read as an IdP page is (`login.sso.idp`), and only
   * its `stay-signed-in` target is prepared for one `login.stay.commit`.
   */
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.stay.prepare"),
    token: id,
    attemptId: id,
    operationId: id,
    /** The login's own username, for the same local comparison only. Never persisted. */
    username: v.pipe(v.string(), v.minLength(1), v.maxLength(1024)),
  }),
  v.strictObject({
    version: v.literal(1),
    type: v.literal("login.stay.commit"),
    token: id,
    attemptId: id,
    operationId: id,
    handle: id,
  }),
] as const;
export const ssoCommandSchema = v.variant("type", ssoCommandSchemas);
export type SsoContentCommand = v.InferOutput<typeof ssoCommandSchema>;
export const ssoInspectResultSchema = v.variant("ok", [
  v.strictObject({ ok: v.literal(false), reason: id }),
  v.strictObject({
    ok: v.literal(true),
    url,
    destinations: v.pipe(v.array(url), v.maxLength(8)),
    handle: v.optional(id),
  }),
]);
export type SsoInspection = v.InferOutput<typeof ssoInspectResultSchema>;
/** The most sign-in links a page's `login.sso.links` answer names. */
export const MAX_SIGN_IN_LINKS = 8;
export const ssoLinksResultSchema = v.strictObject({
  ok: v.literal(true),
  links: v.pipe(
    v.array(
      v.strictObject({
        target: loginTargetSchema,
        label: v.pipe(v.string(), v.minLength(1), v.maxLength(128)),
        /** Only the rules for a sign-in link let it be pressed, as one that opens a new tab. */
        eased: v.optional(v.literal(true)),
      }),
    ),
    v.maxLength(MAX_SIGN_IN_LINKS),
  ),
});
export type SsoLinks = v.InferOutput<typeof ssoLinksResultSchema>;
/** The most buttons and links a page's `login.sso.controls` answer names. */
export const MAX_SSO_CONTROLS = 400;
export const MAX_HINTS = 24;
const controlText = v.pipe(v.string(), v.minLength(1), v.maxLength(256));
export const ssoControlsResultSchema = v.strictObject({
  ok: v.literal(true),
  /** Whether these are all of the page's. */
  complete: v.boolean(),
  controls: v.pipe(
    v.array(
      v.strictObject({
        role: v.picklist(["button", "link"]),
        /** Its text, or without one its accessible name. */
        label: v.optional(controlText),
        /** Its accessible name, when it differs. */
        name: v.optional(controlText),
        /** Without either, its attributes' and pictures' words, as `btn-google`. */
        hints: v.optional(v.pipe(v.array(controlText), v.minLength(1), v.maxLength(MAX_HINTS))),
      }),
    ),
    v.maxLength(MAX_SSO_CONTROLS),
  ),
});
export type SsoControls = v.InferOutput<typeof ssoControlsResultSchema>;
export type SsoControl = SsoControls["controls"][number];
export const ssoAuthorizeSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.sso.authorize"),
  phase: v.picklist(["pointer", "click"]),
  token: id,
  flowId: id,
  operationId: id,
  handle: id,
});
/** The worker's authorization of a stay-signed-in press's phase (ADR 0065, 2026-11-22). */
export const stayAuthorizeSchema = v.strictObject({
  version: v.literal(1),
  type: v.literal("login.stay.authorize"),
  phase: v.picklist(["pointer", "click"]),
  token: id,
  attemptId: id,
  operationId: id,
  handle: id,
});
export const ssoIdpResultSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("native") }),
  v.strictObject({ kind: v.literal("unsafe"), reason: id }),
  v.strictObject({
    kind: v.literal("unknown"),
    /**
     * The page offers the person something to choose: a visible button, link, field or
     * other control, or a visible frame (ADR 0026, amendment of 2026-11-18). Only a page
     * without one, as an interstitial that sends the tab on by itself, may hold the flow.
     */
    controls: v.boolean(),
  }),
  v.strictObject({
    kind: v.picklist(["account", "continue", "stay-signed-in"]),
    target: loginTargetSchema,
  }),
]);
export type SsoIdpReading = v.InferOutput<typeof ssoIdpResultSchema>;

export const ssoReturnResultSchema = v.variant("ok", [
  v.strictObject({ ok: v.literal(false), reason: id }),
  v.strictObject({ ok: v.literal(true), identity: v.picklist(["match", "different", "absent"]) }),
]);
