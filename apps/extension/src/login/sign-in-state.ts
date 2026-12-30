// The sign-in state of ADR 0029 for the page after an effect step that no check explained.
// On the `password` route a confirmed decision acts (delivery 2); `unknown` only logs.

import { observedPath } from "../observation/path";

/** The signs read from the page (ADR 0029). */
export interface SignInSigns {
  /** S1: one of the route's sign-in elements shows. */
  readonly s1: boolean;
  /** S2: a shown password input that is not for a new password. */
  readonly s2: boolean;
  /** S3: a shown input for a one-time code, or a page that asks for one or where to send it. */
  readonly s3: boolean;
  /** S4: a shown CAPTCHA widget. */
  readonly s4: boolean;
  /** S5: the top document asked for a passkey, outside conditional mediation, after the step. */
  readonly s5: boolean;
  /**
   * F1: an input became `aria-invalid="true"` in the submitted document, or, with
   * `reshown`, one of the sign-in inputs is.
   */
  readonly f1: boolean;
  /**
   * F2: an alert shows new text in the submitted document, or, with `reshown`, an alert next
   * to the sign-in form shows any text.
   */
  readonly f2: boolean;
  /** E1: the recipe's signed-in marker shows, on any path. */
  readonly e1: boolean;
  /** E2: the username shows in the page header or navigation. */
  readonly e2: boolean;
  /** E3: the page is the same-origin return target the sign-in page's URL named. */
  readonly e3: boolean;
  /**
   * S1 holds in the first new document of the login's frame (the top one for a top-level
   * login, ADR 0086) after the attempt's password submission: the site showed its sign-in form again as a new page, and F1 and F2 were read on it
   * without an earlier reading to compare with.
   */
  readonly reshown?: true;
  /**
   * A signed-in marker shows that proves nothing: the page showed it before the watched login
   * began, while nobody was known to be signed in (amendment of 2026-12-30).
   */
  readonly e1Seen?: true;
}

/**
 * Why a page where S1 holds is not read as the sign-in form shown again (`reshown`), for
 * the log (ADR 0019): no effect step of this attempt is known (`no-effect`, as after a
 * worker restart), the last one asked for a passkey (`passkey-step`) or did not submit
 * (`not-submit`, as an `advance`), the page is the document the step ran in
 * (`same-document`, read against its own reading instead), no other top document came
 * within 30 seconds of the step (`late`), or this is a later document than the first one
 * that did (`later-document`).
 */
export type ReshownMiss =
  | "no-effect"
  | "passkey-step"
  | "not-submit"
  | "same-document"
  | "late"
  | "later-document";

/**
 * What ADR 0029 would do with the page: `rejected` (a failure shows next to the sign-in
 * fields), `unknown` (the sign-in fields show, or a marker that proves nothing: `e1Seen`), `continuing` (another sign-in step shows;
 * the judge learns a handler), `signed-in` (evidence without a model call) or `judge` (no
 * sign and no evidence; the judge decides, and an undecided answer completes). A failure
 * beside a CAPTCHA counts too: it says that the sign-in did not go through, not that the
 * password is wrong (ADR 0029 amendment of 2026-12-25).
 */
export type SignInDecision = "rejected" | "unknown" | "continuing" | "signed-in" | "judge";

export function decideSignInState(signs: SignInSigns): SignInDecision {
  if (signs.s1) return signs.f1 || signs.f2 ? "rejected" : "unknown";
  if (signs.s2 || signs.s3 || signs.s4 || signs.s5) return "continuing";
  if (signs.e1 || signs.e2 || signs.e3) return "signed-in";
  // A page that shows such a marker to anyone looks signed in to the judge too.
  return signs.e1Seen ? "unknown" : "judge";
}

/**
 * E3: whether `current` is a same-origin URL or path that a query value of `start`, the
 * sign-in page's URL, names, as `?return_to=/settings` or `?next=https%3A%2F%2F…`. Any
 * parameter name counts. A target that is `/`, one of `excluded` (the sign-in paths) or
 * the sign-in page's own path does not count, as a failed sign-in may land there too.
 * Paths are compared without the query, each as observations carry it (`observedPath`,
 * ADR 0039), as `excluded` and `current` already are.
 */
export function reachedReturnTarget(
  start: string,
  current: string,
  excluded: readonly string[],
): boolean {
  const startUrl = URL.parse(start);
  if (!startUrl) return false;
  const currentUrl = URL.parse(current);
  if (!currentUrl) return false;
  if (currentUrl.origin !== startUrl.origin) return false;
  const path = observedPath(currentUrl.pathname);
  if (path === "/" || path === observedPath(startUrl.pathname) || excluded.includes(path))
    return false;
  for (const value of startUrl.searchParams.values()) {
    // A protocol-relative `//host/path` names another origin.
    if (!/^\/(?!\/)|^https?:/iu.test(value)) continue;
    const target = URL.parse(value, startUrl.origin);
    if (!target) continue;
    if (target.origin === startUrl.origin && observedPath(target.pathname) === path) return true;
  }
  return false;
}
