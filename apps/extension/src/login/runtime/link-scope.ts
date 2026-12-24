import { registrableSite } from "@pateat/contracts/site";
import { browser } from "wxt/browser";
import { recipientFits } from "../../service/code-waits";
import { observedPath } from "../../observation/path";
import { loginUsernameFieldId, RemoteReadError } from "../vault";
import { readField } from "./field-read";
import { terminal } from "./attempt-state";
import { allowed } from "./plan-2";
import type { Execution } from "./types";
import type { Runtime } from "./state";

// Where and when a sign-in link sent to the person may be opened (ADR 0092, delivery 8): what
// both a link the service matched (`sent-link.ts`) and one the person is asked about
// (`link-offer.ts`) are checked against.

/** Where the link may be opened: the login, its tab and the link page's document. */
export type SentLinkScope = {
  attemptId: string;
  tabId: number;
  documentId: string;
  origin: string;
  path: string;
  site: string;
};

/**
 * The login, still the same one in the scope's tab, still watched on the link page's own
 * document, or undefined.
 */
export function scopedRun(rt: Runtime, scope: SentLinkScope): Execution | undefined {
  const run = rt.attempts.get(scope.tabId);
  if (!run || run.metadata.id !== scope.attemptId || terminal(run.metadata)) return undefined;
  if (run.metadata.state !== "watching") return undefined;
  const { document } = run.live;
  return document.documentId === scope.documentId &&
    document.frameId === 0 &&
    document.tabId === scope.tabId &&
    document.origin === scope.origin
    ? run
    : undefined;
}

/** Whether `url`, of the scope's tab, is still the link page's origin and path. */
export function urlOnPage(url: string | undefined, scope: SentLinkScope): boolean {
  const shown = url === undefined ? null : URL.parse(url);
  return (
    shown !== null &&
    shown.origin === scope.origin &&
    // The scope's path is the handler's, as observed (ADR 0039): a token segment of the
    // page's own path, as `/login/check-email/<uuid>`, reads as one there.
    observedPath(shown.pathname) === scope.path &&
    registrableSite(shown.origin) === scope.site
  );
}

/** Whether the scope's tab still shows the link page's origin and path. */
export async function tabOnPage(scope: SentLinkScope): Promise<boolean> {
  const tab = await browser.tabs.get(scope.tabId).catch(() => undefined);
  return urlOnPage(tab?.url, scope);
}

/**
 * Whether the link may sign in to the scope's site: an https URL without user info whose
 * host has the site, or a learned email sender itself, as its registrable domain, as the
 * service matched it (ADR 0092, Matching). Checked again here, as the service is not the
 * only safeguard.
 */
export function linkFits(url: string, site: string, learned: readonly string[]): boolean {
  const parsed = URL.parse(url);
  if (!parsed || parsed.protocol !== "https:" || parsed.username !== "" || parsed.password !== "")
    return false;
  const found = registrableSite(parsed.origin);
  if (!found) return false;
  return (
    found === site || learned.some((sender) => sender.toLowerCase().replace(/\.$/u, "") === found)
  );
}

/**
 * How the address the link was sent to compares with the item's username: as `recipientFits`,
 * `unread` when a remote vault did not give the username, or `ended` when the login may no
 * longer read it. The username is read from the vault only now, and dropped at once.
 */
export async function recipientOf(
  rt: Runtime,
  scope: SentLinkScope,
  recipient: string | null,
): Promise<ReturnType<typeof recipientFits> | "unread" | "ended"> {
  const run = scopedRun(rt, scope);
  const authorized = run && (await allowed(rt, run));
  if (!authorized || scopedRun(rt, scope) !== run) return "ended";
  const fieldId = loginUsernameFieldId(authorized.connection, run.metadata.account.itemId);
  let unread = false;
  let username = fieldId
    ? await readField(rt, run, {
        account: run.metadata.account,
        connection: authorized.connection,
        fieldId,
      }).catch((error: unknown) => {
        unread = error instanceof RemoteReadError;
        return undefined;
      })
    : undefined;
  if (unread) return "unread";
  const fits = username ? recipientFits(recipient, username) : "unknown";
  username = "";
  return fits;
}
