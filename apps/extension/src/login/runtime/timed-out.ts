import * as v from "valibot";
import { isSiteAllowed, isSiteExcluded, type LocalSettings } from "@pateat/contracts";
import { LOGIN_STEP_WAIT_MS, timedOutLookResultSchema, timedOutPressResultSchema } from "../wire";
import { linkRefusal, returnTarget } from "../entry";
import { report, saveSession, send } from "./attempt";
import { terminal } from "./attempt-state";
import { TIMED_OUT_PRESS_MS } from "./constants";
import { siteHeldElsewhere, vaultMatches } from "./entry-press";
import { heldElsewhere, tabAttempt } from "./hold";
import { signInPermission } from "./page-permission";
import { pauseOf } from "./pause";
import { quietly } from "./session-store";
import type { Runtime } from "./state";
import { frameKey, sameSiteAs, siteOf } from "./steps";
import type { LiveDocument } from "./types";

// A page that only says its session timed out, whose one control leads back into the site
// (ADR 0031 amendment of 2026-12-28, owner 2026-12-28 01:38 UTC). Pressing it signs nothing
// in: the page it leads to is admitted as any page is.

/**
 * Why the page is not this module's to leave, without reading a setting or a vault: a login
 * of this tab or another one holds the site, the page follows a sign-in form submitted by
 * hand, or its URL names a page to return to, so its entry is looked for instead.
 */
function held(
  rt: Runtime,
  { url, document: { tabId, documentId, origin } }: LiveDocument,
): string | undefined {
  const site = siteOf(origin);
  if (site === undefined) return "no-site";
  const running = tabAttempt(rt, tabId);
  if ((running && !terminal(running)) || rt.sso.flows.has(tabId)) return "login-running";
  if (siteHeldElsewhere(rt, tabId, site) || heldElsewhere(rt, tabId, origin)) return "site-held";
  if (rt.afterSignIn.get(tabId) === documentId) return "after-sign-in";
  if (rt.entryPresses.get(tabId)?.documentId === documentId) return "entry-pressed";
  return returnTarget(new URL(url), sameSiteAs(url)) ? "return-target" : undefined;
}

/** Why Pateat presses nothing on this page now, or the settings it may under. */
async function refusal(rt: Runtime, live: LiveDocument): Promise<string | LocalSettings> {
  const busy = held(rt, live);
  if (busy) return busy;
  if ((await pauseOf(rt, live)) !== undefined) return "paused";
  const matched = await vaultMatches(rt, live).catch(() => undefined);
  if (!matched) return "settings-unavailable";
  if (!matched.items.length) return matched.unavailable ? "vault-unavailable" : "no-vault-match";
  if (signInPermission(matched.settings, live).permission !== "auto") return "sign-in-fill";
  return matched.settings;
}

/**
 * Asks each path of the tab's top document once whether it is such a page, before any setting
 * or vault is read, and presses its control on a site a vault item matches: at most once per
 * tab in `TIMED_OUT_PRESS_MS`, stored before the press, so neither a site that leads back to
 * its notice nor an idle tab a site keeps timing out is pressed again and again. A page that
 * was not quiet in time, or whose vault could not tell, is asked again when it announces again.
 */
export async function leaveTimedOut(rt: Runtime, live: LiveDocument): Promise<void> {
  const { tabId, documentId, frameId, origin } = live.document;
  if (frameId !== 0 || live.timedOut || held(rt, live)) return;
  live.timedOut = "asked";
  const key = frameKey(live.document);
  const shown = () => {
    const now = rt.documents.get(key);
    return now?.document.documentId === documentId && now.path === live.path ? now : undefined;
  };
  const askAgain = () => {
    const now = shown();
    if (now) delete now.timedOut;
  };
  const look = v.safeParse(
    timedOutLookResultSchema,
    await send(rt, live, {
      type: "login.timed-out.look",
      timeoutMs: LOGIN_STEP_WAIT_MS,
    }).catch(() => undefined),
  );
  if (!look.success || !look.output.ok) return askAgain();
  if (!look.output.shows || !shown()) return;
  const { url, href } = look.output;
  const log = (outcome: "pressed" | "refused", reason?: string) =>
    report(
      rt,
      { frameId: 0 },
      { type: "timed-out", tabId, origin, outcome, ...(reason ? { reason } : {}) },
    );
  // An entry press of the tab and this one never run at once (`pressEntry`).
  if (rt.pressing.has(tabId)) return log("refused", "in-progress");
  rt.pressing.set(tabId, documentId);
  try {
    const refused = await press(rt, { ...live, url }, href, shown);
    if (refused?.endsWith("-unavailable")) askAgain();
    log(refused ? "refused" : "pressed", refused);
  } finally {
    if (rt.pressing.get(tabId) === documentId) rt.pressing.delete(tabId);
  }
}

/** Presses the control after every check, or says which refused it. */
async function press(
  rt: Runtime,
  live: LiveDocument,
  href: string | undefined,
  shown: () => LiveDocument | undefined,
): Promise<string | undefined> {
  const { url } = live;
  const { tabId, origin } = live.document;
  const page = URL.parse(url);
  if (page?.origin !== origin) return "page-changed";
  const last = rt.timedOutPresses.get(tabId);
  if (last !== undefined && Date.now() - last < TIMED_OUT_PRESS_MS) return "press-limit";
  /** Every check of the page, the site and the control's destination, as they are now. */
  const check = async (): Promise<string | undefined> => {
    const settings = await refusal(rt, live);
    if (typeof settings === "string") return settings;
    if (href === undefined) return shown() ? undefined : "page-changed";
    const destination = URL.parse(href);
    const why = destination ? linkRefusal(destination, sameSiteAs(url), page) : "link-off-site";
    if (why) return why;
    if (isSiteExcluded(settings, href)) return "destination-excluded";
    if (!isSiteAllowed(settings, href)) return "destination-not-allowed";
    return shown() ? undefined : "page-changed";
  };
  const early = await check();
  if (early) return early;
  rt.timedOutPresses.set(tabId, Date.now());
  const undo = async () => {
    rt.timedOutPresses.delete(tabId);
    await quietly(rt, () => saveSession(rt));
  };
  try {
    await saveSession(rt);
  } catch {
    // Not kept, a restarted worker would press again and again.
    rt.timedOutPresses.delete(tabId);
    return "storage-unavailable";
  }
  // A pause, a login or a settings change meanwhile still stops it.
  const late = (await check()) ?? ((await pauseOf(rt, live)) === undefined ? undefined : "paused");
  const now = shown();
  if (late || !now) {
    await undo();
    return late ?? "page-changed";
  }
  now.timedOut = "pressed";
  const pressed = v.safeParse(
    timedOutPressResultSchema,
    await send(rt, live, {
      type: "login.timed-out.press",
      url,
      ...(href === undefined ? {} : { href }),
    }).catch(() => undefined),
  );
  // Without an answer the page may have left with the press, which then counts.
  if (!pressed.success) return "unconfirmed";
  if (pressed.output.ok) return undefined;
  now.timedOut = "asked";
  await undo();
  return "target-changed";
}
