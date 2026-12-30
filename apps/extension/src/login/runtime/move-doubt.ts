import * as v from "valibot";
import type { LoginAttemptMetadata } from "@pateat/contracts";
import { loginMoveFits } from "@pateat/contracts/site";
import { observationSchema } from "../wire";
import { agentLoginFailed } from "./agent-account";
import { send } from "./attempt";
import { moveUsername, quietMove } from "./moves";
import { ssoChild } from "./sso-state";
import type { Runtime } from "./state";
import { SIGN_IN_RECHECK_MS, SITE_MOVE_MS } from "./constants";
import { announceAgain } from "./move-end";
import { frameKey } from "./steps";
import type { LiveDocument } from "./types";

/**
 * A last path segment that names a sign-in, as `optus-login.fcc` or `signin.aspx`, and none
 * that names what follows one, as `login-success` or `login_callback`.
 */
const signInName = /(?:^|[-_.])(?:log|sign)[-_]?(?:in|on)(?:$|[-_.])/iu;
const signInOver = /success|complete|callback|redirect|return|result|done|finish/iu;

/** Whether `path` ends in a name of a sign-in. */
export function signInPath(path: string): boolean {
  const last = path.split("/").findLast((segment) => segment !== "") ?? "";
  return signInName.test(last) && !signInOver.test(last);
}

/**
 * A status that a site gives a page it refuses or cannot make. Not 404 or 410: some sites
 * answer so for every page of a single-page app (ADR 0029 amendment of 2026-12-25).
 */
const refusing = (status: number | undefined): status is number =>
  status !== undefined && status >= 400 && status !== 404 && status !== 410;

/** The path `live` shows now: a page may change it in place after it announced itself. */
async function shownPath(rt: Runtime, live: LiveDocument): Promise<string> {
  const answer = await send(rt, live, {
    type: "login.observe",
    path: live.path,
    targets: [],
  }).catch(() => undefined);
  const shown = v.safeParse(observationSchema, answer);
  return shown.success ? shown.output.path : live.path;
}

/**
 * What the judge said of `live`, the page `record`'s tab moved to, if this document announced
 * itself before and was judged then, or still is; `moveMiss` then names a refusal.
 */
export function judgedMove(
  rt: Runtime,
  record: LoginAttemptMetadata,
  live: LiveDocument,
): Promise<boolean> | undefined {
  const judging = rt.moveJudgements.get(record.id);
  if (judging?.live.document.documentId !== live.document.documentId) return undefined;
  return judging.verdict.then((signedIn) => {
    if (judging.live.moveMiss === "judged-rejected") live.moveMiss = "judged-rejected";
    return signedIn;
  });
}

/**
 * Whether `live`, the page a login's tab moved to right after its credential step at `since`,
 * signed it in (ADR 0022): it is quiet, and where the page itself speaks against a sign-in
 * something also proves it (amendment of 2026-12-30). An error page must show the account's
 * username in its header or navigation, else `moveMiss` is `error-page`. A page of the
 * login's own site whose path names a sign-in is read as one after another step (`proved`);
 * undecided, it is `unproven`.
 * The page an identity provider's login returns to is the SSO flow's to read.
 */
export async function quietAfterCredential(
  rt: Runtime,
  record: LoginAttemptMetadata,
  live: LiveDocument,
  since: number,
  proved: () => Promise<boolean>,
): Promise<boolean> {
  if (!(await quietMove(rt, live, since))) return false;
  if (ssoChild(rt.sso, record)) return true;
  if (refusing(live.errorStatus)) {
    const name = await moveUsername(rt, record, live);
    if (name && (await quietMove(rt, live, since, name))) return true;
    // A sign-in step or a request that came meanwhile says more, and may hold the login.
    if (live.moveMiss === undefined || live.moveMiss === "not-quiet") live.moveMiss = "error-page";
    return false;
  }
  if (
    !signInPath(live.path) ||
    !loginMoveFits(record.document.origin, live.document.origin, false) ||
    !signInPath(await shownPath(rt, live))
  )
    return true;
  if (await (judgedMove(rt, record, live) ?? proved()))
    return rt.documents.get(frameKey(live.document)) === live;
  // What the page shows by now may hold the login, or it went on. Still quiet, it may only
  // stand between the sign-in and the site's page: the tab's next page is checked instead.
  if (live.moveMiss !== "judged-rejected" && (await quietMove(rt, live, since))) {
    live.moveMiss = "unproven";
    // Without one, the page announces itself again once no move completes the login any more,
    // which ends the login, so that a sign-in step the page shows by then gets its own.
    const left = since + SITE_MOVE_MS + SIGN_IN_RECHECK_MS - Date.now();
    setTimeout(
      () => {
        if (rt.documents.get(frameKey(live.document)) === live)
          announceAgain(live.document.tabId, live.document);
      },
      Math.max(SIGN_IN_RECHECK_MS, left),
    );
  }
  return false;
}

/**
 * Tells the agent of a managed browser that the page a login's tab moved to refused it, once
 * the login ended there: the agent would take the page for the next one of the sign-in.
 */
export function moveToAgent(rt: Runtime, record: LoginAttemptMetadata, live: LiveDocument): void {
  if (ssoChild(rt.sso, record)) return;
  if (live.moveMiss === "error-page")
    agentLoginFailed(rt, live.document, `error-page:${live.errorStatus}`);
  else if (live.moveMiss === "judged-rejected")
    agentLoginFailed(rt, live.document, "failure-shown");
}
