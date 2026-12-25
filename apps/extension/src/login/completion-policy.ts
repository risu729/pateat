import type { LoginRoute } from "@pateat/contracts";
import type { SignInDecision } from "./sign-in-state";

type JudgeVerdict = "signed-in" | "rejected" | "challenge" | "optional" | "unclear" | "retry";
type Reading = { decision: SignInDecision; confirmed: boolean };

/**
 * Why the judge gave no verdict that still completes a page with no sign and no evidence
 * (ADR 0029): the model could not decide (no reason), the path was judged before, as
 * undecided or signed in, or a spending or judgement limit applies. A page judged
 * `challenge` or `rejected` before, an unanswered request, a failure, a conflict or a
 * missing service does not.
 */
const UNDECIDED_COMPLETES = new Set([
  undefined,
  "already-judged",
  "judged-signed-in",
  "judgement-limit",
  "daily-limit",
  "monthly-limit",
]);

/**
 * Whether an undecided page can complete, pending a fresh reading after the judge. Either
 * kind completes only once this attempt's credential went back (`sent`): a password or code
 * it typed and submitted, or Pateat's answer to its step's passkey request, whatever the
 * route (owner, 2026-11-08 02:58 UTC: no rule split by sign-in method), since a quiet page
 * before it may be the sign-in page still; an `unclear` page on a path judged signed in
 * before needs none. An `unclear` page completes while the login is
 * not watched and the judge's reason allows it (ADR 0029). An optional page after the
 * sign-in (ADR 0065) completes watched or not, with no radio button, select or text area
 * left out of its description (`inputLeftOut`). Neither completes before a stop at a missing
 * password, and both need a page that shows no sign and no evidence.
 */
export function undecidedCandidate({
  verdict,
  reason,
  reading,
  watched,
  stopAt,
  sent = false,
  inputLeftOut = false,
}: {
  verdict: JudgeVerdict;
  reason?: string | undefined;
  reading?: Reading | undefined;
  watched: boolean;
  stopAt?: number | undefined;
  sent?: boolean;
  inputLeftOut?: boolean;
}): { completes: boolean; stopHeld: boolean } {
  const optional = verdict === "optional";
  const undecided = verdict === "unclear";
  // A login stopped before its missing password needs the judge's own signed-in answer
  // (ADR 0036), including a path it found signed in before; an optional page does not
  // count (ADR 0065).
  const stopHeld = (undecided || optional) && stopAt !== undefined && reason !== "judged-signed-in";
  const quiet = reading?.confirmed === true && reading.decision === "judge" && !stopHeld;
  if (optional) return { completes: quiet && sent && !inputLeftOut, stopHeld };
  // A path the judge found signed in before needs no credential of this attempt, as at a
  // stop (ADR 0036): the site may sign the person in after the identifier alone.
  const completes =
    undecided &&
    quiet &&
    !watched &&
    (sent || reason === "judged-signed-in") &&
    UNDECIDED_COMPLETES.has(reason);
  return { completes, stopHeld };
}

/**
 * Whether a page with nothing to describe for the judge (`no-candidates`) completes the
 * login unconfirmed, pending a fresh reading (ADR 0029 amendment of 2026-11-28): a
 * confirmed reading with no sign and no evidence, on a page that shows only click layers
 * and leaves out no field or choice (`layersOnly`), in the top document the login's own
 * step ran in (`ownDocument`), still on a path of the route's sign-in steps (`signInPath`),
 * from which the route's sign-in inputs are gone even hidden (`fieldsGone`), once this
 * attempt's credential went back (`sent`), while the login is not watched and has no stop
 * before a missing password. UNSW Endeavour's student record chooser, drawn only in layers
 * with no link or button on its sign-in path, is such a page; Oracle's "Verify your
 * identity" page, still loading on its own path (ADR 0027 amendment of 2026-11-04), is not.
 */
export function emptyPageCompletes({
  reading,
  watched,
  stopAt,
  sent,
  ownDocument,
  signInPath,
  layersOnly,
  fieldsGone,
}: {
  reading?: Reading | undefined;
  watched: boolean;
  stopAt?: number | undefined;
  sent: boolean;
  ownDocument: boolean;
  signInPath: boolean;
  layersOnly: boolean;
  fieldsGone: boolean;
}): boolean {
  return (
    emptyPageMiss({
      reading,
      watched,
      stopAt,
      sent,
      ownDocument,
      signInPath,
      layersOnly,
      fieldsGone,
    }) === undefined
  );
}

/**
 * The first condition of `emptyPageCompletes` that does not hold, for the log, or nothing
 * when the page completes the login (ADR 0029 amendment of 2026-11-28).
 */
export function emptyPageMiss(page: Parameters<typeof emptyPageCompletes>[0]) {
  const misses = [
    ["reading", page.reading?.confirmed === true && page.reading.decision === "judge"],
    ["watched", !page.watched],
    ["stop", page.stopAt === undefined],
    ["unsent", page.sent],
    ["document", page.ownDocument],
    ["path", page.signInPath],
    ["layers", page.layersOnly],
    ["fields", page.fieldsGone],
  ] as const;
  return misses.find(([, holds]) => !holds)?.[0];
}

/**
 * The judge may take a while: the fresh page must be loaded without a sign-in step.
 * A disabled field left out of its description prevents undecided completion (ADR 0029).
 */
export function settleCompletion({
  completes,
  stopHeld,
  again,
  disabledLeftOut,
  hiddenField,
  path,
  passkeyButton = false,
}: {
  completes: boolean;
  stopHeld: boolean;
  /**
   * The login went on after its passkey button (ADR 0060 amendment of 2026-11-18): its
   * stop still holds the completion, but its item may hold a password, so none is named.
   */
  passkeyButton?: boolean;
  again?: { decision: SignInDecision; loaded: boolean; path?: string } | undefined;
  disabledLeftOut?: boolean;
  /**
   * A route's sign-in input is kept hidden on the page, in a new document after the
   * login's own step (ADR 0029 amendment of 2026-11-21), on a page that asks for a code
   * (amendment of 2026-11-22), or in a closed dialog on a page with no sign (amendments
   * of 2026-12-09 and 2026-12-10): only the judge's `signed-in` completes it, and not even
   * that where the `sent` route's press hid its form (`addressOnly` of
   * {@link judgedCompletionResult}, amendment of 2026-12-24).
   */
  hiddenField?: boolean;
  /**
   * An optional page's path (ADR 0065), which the fresh reading must still be on; left out
   * for an undecided page, which ADR 0029 lets route on while it is judged.
   */
  path?: string;
}): {
  completes: boolean;
  notCompleted: "disabled-left-out" | "hidden-field" | "password-empty" | undefined;
} {
  if (completes)
    completes =
      again?.loaded === true &&
      (path === undefined || again.path === path) &&
      (again.decision === "judge" || again.decision === "signed-in");
  const notCompleted =
    completes && disabledLeftOut
      ? "disabled-left-out"
      : completes && hiddenField
        ? "hidden-field"
        : stopHeld && !passkeyButton
          ? "password-empty"
          : undefined;
  return { completes: completes && !stopHeld && notCompleted === undefined, notCompleted };
}

/** A confirmed sign of another sign-in step (S2 to S5) without the sign-in fields. */
const continuing = (reading: Reading | undefined) =>
  reading?.confirmed === true && reading.decision === "continuing";

/**
 * Outcome of an ordinary judged page; move and stop pages have their own rules. An optional
 * page that did not complete fails closed (ADR 0065): a `challenge` once the attempt sent its
 * credential, as when it shows a sign of a sign-in step or changed before the fresh reading;
 * before that, as on the page after an identifier, it is not known to be signed in at all.
 */
export function judgedCompletionResult({
  verdict,
  reason,
  reading,
  completes,
  stopHeld,
  route,
  stopAt,
  sent = false,
  rejects = route !== "passkey",
  addressOnly = false,
}: {
  verdict: JudgeVerdict;
  reason?: string | undefined;
  reading?: Reading | undefined;
  completes: boolean;
  stopHeld: boolean;
  route: LoginRoute;
  stopAt?: number | undefined;
  sent?: boolean;
  /**
   * Whether a failure rejects the login's credential (`failureRejects`): on the `passkey`
   * route only in a new document after Pateat's answer, and on the `sent` route not while
   * only the address was submitted.
   */
  rejects?: boolean;
  /**
   * The page is the document of the `sent` route's press, which submitted the address alone
   * and keeps its form hidden (ADR 0029 amendment of 2026-12-24): even the judge's
   * `signed-in` completes nothing there and counts as undecided.
   */
  addressOnly?: boolean;
}): {
  result: "authenticated" | "credential-rejected" | "challenge" | "unknown";
  confirmed: boolean;
} {
  if (!addressOnly && (verdict === "signed-in" || completes))
    return {
      result: "authenticated",
      confirmed:
        verdict === "signed-in" ||
        verdict === "optional" ||
        (verdict === "unclear" && reason === "judged-signed-in"),
    };
  // Only an `addressOnly` page's `signed-in` gets here.
  const undecided = verdict === "unclear" || verdict === "signed-in";
  const result =
    verdict === "rejected"
      ? "credential-rejected"
      : verdict === "challenge" ||
          (verdict === "optional" && sent) ||
          reason === "judged-challenge" ||
          (undecided && continuing(reading)) ||
          stopHeld
        ? "challenge"
        : "unknown";
  // A rejection of no credential challenges, as on the passkey route but in a new document
  // after Pateat's answer (owner, 2026-11-08), and a missing-password stop challenges an unknown page
  // (ADR 0027, ADR 0036), as elsewhere in the runtime.
  return {
    result:
      (!rejects && result === "credential-rejected") ||
      (stopAt !== undefined && result === "unknown")
        ? "challenge"
        : result,
    confirmed: false,
  };
}
