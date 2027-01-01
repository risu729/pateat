import type { LoginDocument } from "@pateat/contracts";
import { CODE_WAIT_CLOCK_SLACK_MS } from "../../service/code-waits";
import {
  MAX_CHOICE_CLAIMS,
  writeConfirmState,
  type ChoiceClaim,
  type ChoiceWaited,
} from "./confirm-state";
import type { Runtime } from "./state";

// At which pages Pateat pressed, or was about to press, the button beside the choices of a mailed
// one-time password (ADR 0092, third amendment of 2026-12-31): once during a login and once after
// it, kept in the session's record of confirmation fills before the page is asked to. A site may
// lock the account after a few wrong ones, or ask for a new registration, so a page that refused
// one, or may have, has its button left to the person for the rest of the browser session.

export type ChoiceKey = Omit<ChoiceClaim, "state">;

const samePage = (one: ChoiceKey, other: ChoiceKey) =>
  one.account === other.account && one.path === other.path;

/** Why an earlier press keeps the button of `key` to the person, or undefined when none does. */
export function choiceBarred(rt: Runtime, key: ChoiceKey): string | undefined {
  const { choices } = rt.confirmFill;
  const page = choices.filter((entry) => samePage(entry, key));
  if (page.some(({ state }) => state === "refused")) return "refused-before";
  // Whatever became of it, also when it was not made after all.
  if (
    choices.some(
      ({ login, during, path }) =>
        login === key.login && (during === key.during || path === key.path),
    )
  )
    return "pressed-before";
  return page.some(({ state }) => state === "sent") ? "sent-before" : undefined;
}

/**
 * Keeps the claim, or answers undefined when one bars it or it cannot be kept. With `refused` it
 * is no press, but a page that asked again after one.
 */
export async function claimChoice(
  rt: Runtime,
  key: ChoiceKey,
  refused = false,
): Promise<ChoiceClaim | undefined> {
  const state = rt.confirmFill;
  if (!state.healthy || (!refused && choiceBarred(rt, key) !== undefined)) return undefined;
  if (state.choices.length >= MAX_CHOICE_CLAIMS) {
    // The oldest that bars only its own login goes first: that login is long over.
    const over = state.choices.find((entry) => ["passed", "unsent"].includes(entry.state));
    if (!over) return undefined;
    state.choices = state.choices.filter((entry) => entry !== over);
  }
  const claim: ChoiceClaim = { ...key, state: refused ? "refused" : "sent" };
  state.choices.push(claim);
  try {
    await writeConfirmState(rt);
    return claim;
  } catch {
    return undefined;
  }
}

/** Keeps what became of a claim; one that cannot be written still bars its page. */
export async function settleChoice(
  rt: Runtime,
  claim: ChoiceClaim,
  state: ChoiceClaim["state"],
): Promise<void> {
  if (claim.state === state) return;
  claim.state = state;
  await writeConfirmState(rt).catch(() => undefined);
}

/** How long a page is taken to wait for its mail until the service says it. */
const WAIT_MS = 15 * 60_000 + CODE_WAIT_CLOCK_SLACK_MS;

/**
 * Keeps that a page of `login` waits for its mail. Answers whether an earlier page of the same
 * login did and ended without it: that mail may still come, and names other choices.
 */
export async function noteChoiceWait(
  rt: Runtime,
  login: string,
  { tabId, documentId }: Pick<LoginDocument, "tabId" | "documentId">,
): Promise<{ entry: ChoiceWaited; late: boolean }> {
  const state = rt.confirmFill;
  state.waited = state.waited.filter(({ until }) => until > Date.now());
  const own = state.waited.find(
    (entry) => entry.login === login && entry.documentId === documentId && !entry.over,
  );
  const late = state.waited.some((entry) => entry.login === login && entry !== own);
  const entry = own ?? { login, tabId, documentId, until: Date.now() + WAIT_MS };
  if (!own) {
    state.waited = [...state.waited, entry].slice(-MAX_CHOICE_CLAIMS);
    await writeConfirmState(rt).catch(() => undefined);
  }
  return { entry, late };
}

/** The service waits for the page's mail until `expires`. */
export async function choiceWaitExpires(
  rt: Runtime,
  entry: ChoiceWaited,
  expires: number,
): Promise<void> {
  entry.until = expires + CODE_WAIT_CLOCK_SLACK_MS;
  await writeConfirmState(rt).catch(() => undefined);
}

/** The wait got its mail (`arrived`), or ended without it, `by-hand` when the person chose. */
export async function endChoiceWait(
  rt: Runtime,
  entry: ChoiceWaited,
  how: "arrived" | "without" | "by-hand",
): Promise<void> {
  const state = rt.confirmFill;
  if (how === "arrived") state.waited = state.waited.filter((other) => other !== entry);
  else {
    entry.over = true;
    if (how === "by-hand") entry.byHand = true;
  }
  await writeConfirmState(rt).catch(() => undefined);
}

/**
 * The tab shows another document. After the person chose by hand, the site may show choices again
 * there, which the first mail may still come for; once the tab goes on from it, it took them.
 */
export function choiceWaitMoved(
  rt: Runtime,
  { tabId, documentId }: Pick<LoginDocument, "tabId" | "documentId">,
): void {
  const state = rt.confirmFill;
  let changed = false;
  state.waited = state.waited.filter((entry) => {
    if (entry.tabId !== tabId || !entry.byHand || entry.documentId === documentId) return true;
    changed ||= entry.next !== documentId;
    entry.next ??= documentId;
    return entry.next === documentId;
  });
  if (changed) void writeConfirmState(rt).catch(() => undefined);
}
