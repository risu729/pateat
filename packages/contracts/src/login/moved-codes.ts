import * as v from "valibot";
import {
  loginFieldTargetSchema,
  loginOriginSchema,
  loginTargetSchema,
  path,
  sameLoginTarget,
  unique,
} from "./targets";

/** The most code pages on other origins a route holds (`movedCodesSchema`). */
export const MAX_MOVED_CODES = 4;
/**
 * A page on another origin of the recipe's site that asks for the authenticator app's code
 * once the password was sent (ADR 0022 amendment of 2026-12-25): the code input `field`, and
 * the button `target` that sends the code, absent on a page that shows none. It counts only
 * on its own origin and path. It is no handler: handlers are found by their path alone and
 * run on the recipe's own origin.
 */
export const movedCodeSchema = v.pipe(
  v.strictObject({
    origin: loginOriginSchema,
    path,
    field: loginFieldTargetSchema,
    target: v.optional(loginTargetSchema),
  }),
  v.check(({ origin }) => origin.startsWith("https://"), "A moved code page is an HTTPS page"),
  v.check(
    ({ field, target }) => target === undefined || !sameLoginTarget(field, target),
    "The code field cannot be its submit button",
  ),
  v.check(
    ({ field }) => field.by !== "password-form-field" && field.by !== "password-form-name",
    "A moved code page's field is not named by a sign-in form",
  ),
  v.check(
    ({ target }) =>
      target === undefined ||
      !["accessible-name", "password-form-text", "password-form-field", "code-boxes"].includes(
        target.by,
      ),
    "A moved code page's button is named by an attribute, its text or its label",
  ),
);
export type MovedCode = v.InferOutput<typeof movedCodeSchema>;
/**
 * A route's code pages on other origins, one per page. A page keeps its place: a judge of a
 * page that changed names its input and button anew there, and other pages are appended.
 */
export const movedCodesSchema = v.pipe(
  v.array(movedCodeSchema),
  v.minLength(1),
  v.maxLength(MAX_MOVED_CODES),
  v.check(
    (codes) => unique(codes.map((code) => `${code.origin}${code.path}`)),
    "Duplicate moved code pages",
  ),
);
type WithMovedCodes = { movedCodes?: MovedCode[] | undefined };
/**
 * Whether none of the route's moved code pages is of `origin`, the recipe's own. That each is
 * of the same site is checked where a page is learned and again where a code is typed
 * (`loginMoveFits`), as the list of public suffixes is not part of these schemas.
 */
export const movedCodesOffOrigin = (origin: string, route: WithMovedCodes) =>
  !(route.movedCodes ?? []).some((code) => code.origin === origin);
/** Whether `after` holds the pages of `before` at their places, with maybe more after them. */
export const extendsMovedCodes = (
  { movedCodes: before = [] }: WithMovedCodes,
  { movedCodes: after = [] }: WithMovedCodes,
) =>
  after.length >= before.length &&
  before.every(
    (code, index) => code.origin === after[index]!.origin && code.path === after[index]!.path,
  );
/** The route's moved code page at `pagePath` of `origin`, if it has one. */
export const movedCodeAt = (route: WithMovedCodes, origin: string, pagePath: string) =>
  route.movedCodes?.find((code) => code.origin === origin && code.path === pagePath);
