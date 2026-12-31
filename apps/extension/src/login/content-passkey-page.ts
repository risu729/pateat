import { moneySigns } from "../page/money";
import { passkeyPage } from "../page/passkey-page";
import { pressElement } from "../page/script-url-click";
import { sendMessage } from "../messaging/protocol";
import { pressDestinations } from "./content-press-ready";
import { lookOnChange, offerQuietMs, pagePath } from "./content-dom";

// A page after the login that only confirms who the person is by their passkey (ADR 0035
// amendment of 2026-12-31 on passkey pages): the top document finds it, asks the worker whether
// it may press its one button, and presses it once. The passkey the page then asks for is
// answered as one after a press of the person's (`passkey-reverify.ts`).

/** What the person or their agent does on the page while the worker is asked, which is theirs. */
const acts = ["click", "submit", "keydown"];

/**
 * Once `look` was called, asks about each such page when it has said the same for `offerQuietMs`,
 * but for a time that counts down. A page is asked about once: again only when the worker
 * answered false, as for a site that is paused, or gave no answer, and then has it looked at
 * again (`look`).
 * `reachTold` resolves once the worker knows how the page was reached.
 */
export function createPasskeyPageWatch(
  context: { token: string; readonly cancelled: boolean },
  reachTold: () => Promise<unknown>,
  top = window.top === window,
) {
  let watching: ReturnType<typeof lookOnChange> | undefined;
  let seen: { path: string; said: string; at: number } | undefined;
  let told: { path: string; said: string; later?: true; asked?: true } | undefined;
  let again: ReturnType<typeof setTimeout> | undefined;
  const stopped = new AbortController();
  const live = () => !context.cancelled && !stopped.signal.aborted;

  /** The button of the page that still says the same, unless its form leaves for another origin. */
  function buttonOf(path: string, said: string): HTMLElement | undefined {
    const page = pagePath() === path ? passkeyPage(document) : undefined;
    if (page?.said !== said) return undefined;
    const destinations = pressDestinations([], page.button);
    return destinations.every(({ kind }) => kind === "allowed") ? page.button : undefined;
  }
  async function ask(path: string, said: string): Promise<void> {
    const now: NonNullable<typeof told> = { path, said };
    told = now;
    if (!buttonOf(path, said)) return;
    const listening = new AbortController();
    let acted = false;
    for (const type of acts)
      addEventListener(type, (event) => (acted ||= event.isTrusted || type === "submit"), {
        signal: listening.signal,
        capture: true,
        passive: true,
      });
    const toPress = () => (live() && !acted ? buttonOf(path, said) : undefined);
    try {
      await reachTold();
      const allowed = await sendMessage("login", {
        version: 1,
        type: "login.document.passkey-page",
        token: context.token,
        path,
        signs: moneySigns(document),
        // A worker that stopped before it answered may be asked again.
      }).catch(() => false);
      const button = allowed === true ? toPress() : undefined;
      if (button) await pressElement(button, () => toPress() === button);
      if (allowed !== false || told !== now) return;
      told.later = true;
      // What changed meanwhile was told of before this answer came.
      if (told.asked) look();
    } finally {
      listening.abort();
    }
  }
  function read(): void {
    clearTimeout(again);
    if (!live() || document.readyState !== "complete") return;
    const path = pagePath();
    if (told?.path !== path) told = undefined;
    const said = passkeyPage(document)?.said;
    if (said === undefined) seen = undefined;
    if (said === undefined || told?.said === said) return;
    if (seen?.path !== path || seen.said !== said) seen = { path, said, at: Date.now() };
    const left = seen.at + offerQuietMs - Date.now();
    if (left > 0) again = setTimeout(read, left);
    else void ask(path, said).catch(() => undefined);
  }
  function look(): void {
    if (!top || stopped.signal.aborted) return;
    if (told?.later) told = undefined;
    else if (told) told.asked = true;
    if (!watching) {
      watching = lookOnChange(document, read);
      addEventListener("load", watching.later, { signal: stopped.signal });
    }
    watching.later();
  }
  return {
    look,
    stop(): void {
      stopped.abort();
      clearTimeout(again);
      watching?.stop();
    },
  };
}
