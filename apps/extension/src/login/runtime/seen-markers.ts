import { saveSession } from "./attempt";
import { terminal } from "./attempt-state";
import { SEEN_MARKER_MS } from "./constants";
import { sharesCookies } from "./hold";
import { markerProofs, shownMarkers } from "./markers";
import type { SeenMarkers } from "./session-schemas";
import { quietly } from "./session-store";
import { siteOf, type markerProof } from "./steps";
import type { Runtime } from "./state";
import type { Execution, LiveDocument } from "./types";

// A site may show its signed-in marker, such as a sign-out link in a fixed menu, on a page
// it opens to anyone. A page that showed one while nobody was known to be signed in does not
// prove a login whose own result was not confirmed (ADR 0029 amendment of 2026-12-30, #2564).

/** The most pages kept; the oldest go first. */
const MAX_PAGES = 64;

const placeOf = (origin: string) => siteOf(origin) ?? origin;
/** Names a page of the normal or an incognito session. */
export const seenKey = ({
  origin,
  path,
  incognito,
}: Pick<SeenMarkers, "origin" | "path" | "incognito">) => `${incognito} ${origin}${path}`;
const incognitoTab = (rt: Runtime, tabId: number) => rt.incognitoTabs.get(tabId) === true;

const fresh = ({ at }: SeenMarkers) => Date.now() - at < SEEN_MARKER_MS;

/** Keeps a page as the latest, and drops the expired ones and those over the bound. */
function keepPage(rt: Runtime, page: Omit<SeenMarkers, "at">): void {
  const key = seenKey(page);
  rt.seenMarkers.delete(key);
  rt.seenMarkers.set(key, { ...page, at: Date.now() });
  for (const [oldest, entry] of rt.seenMarkers)
    if (rt.seenMarkers.size > MAX_PAGES || !fresh(entry)) rt.seenMarkers.delete(oldest);
  void quietly(rt, () => saveSession(rt));
}

/**
 * Whether a marker on the site may be true, or may be this login's own: a login of a tab that
 * shares its cookies signed in there, or is not decided yet, or the document is the page right
 * after a sign-in form was submitted or a passkey answered.
 */
function maybeSignedIn(rt: Runtime, { document }: LiveDocument): boolean {
  const { tabId, documentId, origin } = document;
  if (rt.afterSignIn.get(tabId) === documentId) return true;
  if (rt.passkeyAnswers.get(`${tabId} ${origin}`)?.signedIn === documentId) return true;
  const here = (otherTabId: number, ...origins: string[]) =>
    origins.some((other) => placeOf(other) === placeOf(origin)) &&
    sharesCookies(rt, tabId, otherTabId);
  return (
    [...rt.persisted.values()].some(
      (login) =>
        (login.state === "authenticated" || !terminal(login)) &&
        here(login.document.tabId, login.account.origin, login.document.origin),
    ) ||
    [...rt.sso.flows.values()].some(
      (flow) =>
        !flow.ended && here(flow.rpLive.document.tabId, flow.account.origin, flow.selected.origin),
    )
  );
}

/**
 * Reads the tab's page, which no login runs on, for the signed-in markers of its origin's
 * recipes, and keeps those it shows while nobody is known to be signed in. Only once per
 * announcement: a marker that renders later is missed.
 */
export async function noteSeenMarkers(rt: Runtime, live: LiveDocument): Promise<void> {
  const { tabId, frameId, origin } = live.document;
  if (frameId !== 0) return;
  const shown = await shownMarkers(rt, live, await markerProofs(rt, origin, origin));
  if (shown && !maybeSignedIn(rt, live))
    keepPage(rt, { ...shown, origin, incognito: incognitoTab(rt, tabId) });
}

/** Forgets the site's pages: it signed someone in, so a marker on them may have been true. */
export function forgetSeenMarkers(rt: Runtime, origin: string, tabId: number): void {
  let changed = false;
  for (const [key, entry] of rt.seenMarkers)
    if (entry.incognito === incognitoTab(rt, tabId) && placeOf(entry.origin) === placeOf(origin))
      changed = rt.seenMarkers.delete(key);
  if (changed) void quietly(rt, () => saveSession(rt));
}

/**
 * What the markers in `targets`, read on `live` at `path` for the login of `metadata`, say:
 * they prove its sign-in, or every one shown is `seen`. That is so for a watched login, whose
 * own result was not confirmed, on a page that showed the same marker before the login began.
 */
export function markersSay(
  rt: Runtime,
  { metadata, live }: Pick<Execution, "metadata" | "live">,
  proof: ReturnType<typeof markerProof>,
  { path, targets }: { path: string; targets: readonly string[] },
): "proved" | "seen" | undefined {
  const shown = proof.shownIn(targets);
  if (!shown.length) return undefined;
  const { tabId, frameId, origin } = live.document;
  if (metadata.watch === undefined || frameId !== 0) return "proved";
  const page = rt.seenMarkers.get(seenKey({ origin, path, incognito: incognitoTab(rt, tabId) }));
  if (!page || !fresh(page) || shown.some((marker) => !page.markers.includes(marker)))
    return "proved";
  return "seen";
}
