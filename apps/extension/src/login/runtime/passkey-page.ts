import * as v from "valibot";
import { isPasskeyBrowserSite } from "@pateat/contracts";
import { passkeyPageSchema } from "../wire";
import { waitForChange } from "./birth-date-signal";
import { loginHere } from "./birth-date-watch";
import { restsAfterLogin, senderPage, verified } from "./confirm-birth-date";
import { confirmPageNow, eligibleItem } from "./confirm-code-account";
import { report } from "./attempt";
import type { Runtime } from "./state";
import { frameKey } from "./steps";
import type { Sender } from "./types";

// A page after the login that only confirms who the person is by their passkey, once its one
// button is pressed (ADR 0035 amendment of 2026-12-31 on passkey pages; owner, 2026-12-31 13:16
// UTC). The document finds it (`content-passkey-page.ts`); this decides whether it may press.
// The passkey the page then asks for is answered with the login's own item, as after a press of
// the person's (`decideReverification`).

/**
 * How long after its press the page may ask for the passkey: a site fetches what it is asked
 * with first.
 */
const ASKS_WITHIN_MS = 10_000;

/** Works on what a document says of such a page, or answers undefined for another message. */
export function passkeyPageMessage(
  rt: Runtime,
  message: unknown,
  sender: Sender,
): Promise<boolean | void> | undefined {
  const asked = v.safeParse(passkeyPageSchema, message);
  return asked.success ? mayPress(rt, asked.output, sender) : undefined;
}

/**
 * Why the page may not be pressed, or undefined: another reason than `busy` and `not-allowed`
 * stays as long as the page.
 */
async function pressRefusal(
  rt: Runtime,
  { path, signs }: v.InferOutput<typeof passkeyPageSchema>,
  live: NonNullable<Awaited<ReturnType<typeof senderPage>>>,
  login: NonNullable<ReturnType<typeof loginHere>>,
): Promise<string | undefined> {
  const { tabId, documentId, origin } = live.document;
  const { pageReach, pageMoney } = rt.options;
  // The browser would ask the person for a passkey that Pateat does not hold.
  if (!login.facts.passkey) return "no-passkey";
  if (!pageReach || !pageMoney) return "reached-unknown";
  const rests = () => restsAfterLogin(rt, live, login.id) && !rt.birthDates.work.has(tabId);
  if (!rests()) return "busy";
  const page = await confirmPageNow(rt, live, rests);
  if (page?.live.path !== path) return rests() ? "not-allowed" : "busy";
  if (isPasskeyBrowserSite(page.snapshot.snapshot.settings, origin)) return "browser-site";
  const { connectionId, itemId } = login.account;
  const account = { origin, connectionId, itemId };
  const known = verified(rt, { id: login.id, live }, connectionId);
  if (!(await eligibleItem(rt, page, account, known))) return "not-allowed";
  const at = { documentId, path };
  // A page before says nothing here once a link on it was followed (amendment of 2027-01-02).
  const around = await pageMoney.around(tabId, at, signs, true);
  if (around !== "none") return `money-${around}`;
  const reach = await pageReach.of(tabId, at);
  if (reach !== "link") return `reached-${reach}`;
  return rests() ? undefined : "busy";
}
const PASSING: ReadonlySet<string> = new Set(["busy", "not-allowed"]);

/** Answers true when the page may be pressed, once, or false when a reason may pass. */
async function mayPress(
  rt: Runtime,
  asked: v.InferOutput<typeof passkeyPageSchema>,
  sender: Sender,
): Promise<boolean | void> {
  const live = await senderPage(rt, asked.token, sender);
  await rt.vars.loaded;
  await rt.vars.sessionLoaded;
  await rt.confirmFill.loaded;
  if (!live || rt.documents.get(frameKey(live.document))?.token !== asked.token) return;
  const { tabId, documentId, origin } = live.document;
  const login = loginHere(rt, tabId, origin);
  if (!login) return;
  const log = (outcome: "press" | "no-press", reason: string) =>
    report(
      rt,
      { frameId: 0, documentId },
      { type: "identity-page", tabId, origin, outcome, reason },
    );
  const refusal = await pressRefusal(rt, asked, live, login);
  if (refusal !== undefined) {
    const waits = PASSING.has(refusal) && waitForChange(rt, live, refusal);
    if (waits !== "known") log("no-press", refusal);
    return waits ? false : undefined;
  }
  // Two questions of one page may have come this far.
  const { path } = asked;
  if (fresh(rt.passkeyPresses.get(tabId), documentId, path)) return;
  // From now on the page counts as reached by a pressed button, also after a reload or another
  // login, so that it is not pressed again until a link leads to it once more.
  rt.passkeyPresses.set(tabId, { documentId, path, at: Date.now() });
  await rt.options.pageReach?.acted(tabId, path);
  log("press", "passkey");
  return true;
}

type Pressed = { documentId: string; path: string; at: number };
/** Whether `pressed` is this page's, just now. A clock set back counts nothing. */
function fresh(pressed: Pressed | undefined, documentId: string, path: string | undefined) {
  if (pressed?.documentId !== documentId || pressed.path !== path) return false;
  const age = Date.now() - pressed.at;
  return age >= 0 && age < ASKS_WITHIN_MS;
}
/**
 * Whether Pateat just pressed the button of the page on `path` that now asks for the passkey.
 * The tab's first request after the press uses it up, whoever made it.
 */
export function pressedPasskeyPage(
  rt: Runtime,
  tabId: number,
  documentId: string,
  path: string | undefined,
): boolean {
  const pressed = rt.passkeyPresses.get(tabId);
  rt.passkeyPresses.delete(tabId);
  return fresh(pressed, documentId, path);
}
