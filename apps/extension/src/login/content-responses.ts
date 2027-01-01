import { queryAll } from "../page/shadow";
import { openModals, shown } from "../page/text";
import type { ContentSession } from "./content-session";

/** What the page's own requests came back with since a press (`watchResponses`). */
export type PressResponses = {
  /** One of them came back with an HTTP error. */
  failed: boolean;
  /** The status of the last one that said the site takes no attempt now (`refusing`). */
  refused?: number;
  /** When the last of them ended, on `performance.now()`'s clock. */
  endedAt: number;
  /** The person typed or clicked in the page. */
  personActed: boolean;
  /** The button pressed. */
  pressed: Element;
  /** The password inputs that showed at the press. */
  passwords: readonly Element[];
  /** The modal dialogs already open at the press. */
  modals: ReadonlySet<Element>;
  stop: () => void;
};

/**
 * A status that says nothing of what was typed: too many requests, or a fault of the site
 * (ADR 0029 amendment of 2026-12-30). Not 401 or 403, which some sites give a wrong password.
 */
const refusing = (status: number) => status === 429 || (status >= 500 && status <= 599);

/** Whether a resource is a script's own request to `site` or one of its subdomains. */
function ownRequest(entry: PerformanceResourceTiming, site: string): boolean {
  if (entry.initiatorType !== "fetch" && entry.initiatorType !== "xmlhttprequest") return false;
  const hostname = URL.parse(entry.name)?.hostname;
  return hostname === site || hostname?.endsWith(`.${site}`) === true;
}

const shownPasswords = (): Element[] =>
  queryAll(document, 'input[type="password"]').filter((input) => shown(input));

/**
 * Follows, from just before a press on, the requests the page's scripts then start to their
 * own site: whether one came back with an HTTP error, and when the last ended (ADR 0034
 * amendment of 2026-12-25). An observer rather than the page's list of resources, which
 * stops at 250. A response of another origin that it does not share has no status, so it
 * counts as no error. Only these facts and the status of a refusal are kept, never a URL,
 * with whether the person typed or clicked in the page since.
 */
export function watchResponses(context: ContentSession, site: string, pressed: Element): void {
  const since = performance.now();
  const take = (entries: PerformanceEntryList) => {
    for (const entry of entries as PerformanceResourceTiming[]) {
      if (entry.startTime < since || !ownRequest(entry, site)) continue;
      if (entry.responseStatus >= 400) responses.failed = true;
      // A later answer about what was typed, as to a try of the person's, takes its place.
      if (refusing(entry.responseStatus)) responses.refused = entry.responseStatus;
      else if (entry.responseStatus >= 400) delete responses.refused;
      responses.endedAt = Math.max(responses.endedAt, entry.responseEnd);
    }
  };
  const observer = new PerformanceObserver((list) => take(list.getEntries()));
  const listeners = new AbortController();
  const responses: PressResponses = {
    failed: false,
    endedAt: since,
    personActed: false,
    pressed,
    passwords: shownPasswords(),
    modals: new Set(openModals(document)),
    stop: () => {
      observer.disconnect();
      listeners.abort();
    },
  };
  // Pateat's own press and fills are never trusted events.
  for (const type of ["input", "click"])
    window.addEventListener(
      type,
      (event) => {
        if (event.isTrusted) responses.personActed = true;
      },
      { capture: true, signal: listeners.signal },
    );
  context.responses?.stop();
  context.responses = responses;
  observer.observe({ type: "resource" });
}

/**
 * How long ago the page's last own request since the press ended, once one of them came back
 * with an error; `undefined` without an error.
 */
export function quietSinceError(context: ContentSession): number | undefined {
  const { responses } = context;
  return responses?.failed
    ? Math.max(0, Math.trunc(performance.now() - responses.endedAt))
    : undefined;
}

/**
 * Whether the page took the pressed button out, as one that swaps its view in place does,
 * even when another button of the same text stands there now. A page may draw the next view
 * with the same button element: then it took out every password input that showed at the
 * press, and shows none now (ADR 0027 amendment of 2027-01-01).
 */
export const replacedPressed = ({ responses }: ContentSession): boolean =>
  responses !== undefined &&
  (!responses.pressed.isConnected ||
    (responses.passwords.length > 0 &&
      responses.passwords.every((input) => !input.isConnected) &&
      shownPasswords().length === 0));

/**
 * Whether the page is no longer the one the button was pressed on, or may ask for a passkey
 * unseen: the person did something there, a modal dialog opened, or the page embeds another
 * one that it lets ask for a passkey, since the passkey scripts run in the tab's own page
 * alone. Without a followed press nothing is known, so it counts as changed.
 */
export const changedSincePress = ({ responses }: ContentSession, document: Document): boolean =>
  !responses ||
  responses.personActed ||
  openModals(document).some((modal) => !responses.modals.has(modal)) ||
  queryAll<HTMLIFrameElement>(document, "iframe[allow]").some((frame) =>
    frame.allow.includes("publickey-credentials-get"),
  );
