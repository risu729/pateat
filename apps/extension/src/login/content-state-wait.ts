import { documentLoaded } from "../page/document-load";
import { pageChange } from "../page/page-change";
import { readingPage } from "../page/shadow";
import { passedCaptcha, showsCaptcha } from "../page/sign-in-state";

/**
 * What a `login.state` waits for in the page before it reads it, or `undefined` to read it
 * at once: with `captchaWithinMs`, while a shown CAPTCHA is still unsolved, for it to pass or
 * go, for anything else the reading answers to change, as a failure shown beside it, or for
 * the person's own press, each checked again only when the page signals a change (ADR 0082), so a person who takes long
 * to solve it is not read over and over by the worker (ADR 0029 amendment of 2026-12-26);
 * with `loadWithinMs`, for a document still loading to load (ADR 0029, amended 2026-11-03).
 * `read` is the reading the answer gives, which changes nothing in the page.
 */
export function stateWait(
  document: Document,
  command: { loadWithinMs?: number | undefined; captchaWithinMs?: number | undefined },
  read: () => unknown,
  stop: AbortSignal,
): Promise<unknown> | undefined {
  if (command.captchaWithinMs !== undefined) {
    const until = Date.now() + command.captchaWithinMs;
    const reading = () => JSON.stringify(readingPage(read));
    const first = reading();
    const waits = () =>
      readingPage(() => showsCaptcha(document) && !passedCaptcha(document)) && reading() === first;
    // A press of the person's own ends the wait too, so the worker reads the CAPTCHA still
    // unsolved after it, as a press then sent nothing the site took (ADR 0029, S4).
    const pressed = new AbortController();
    const ended = AbortSignal.any([stop, pressed.signal]);
    const press = (event: Event) => {
      if (event.isTrusted) pressed.abort();
    };
    for (const type of ["click", "keydown"])
      document.addEventListener(type, press, { capture: true, passive: true, signal: ended });
    return (async () => {
      while (!ended.aborted && Date.now() < until && waits()) {
        // eslint-disable-next-line no-await-in-loop -- each check follows the page's change
        await pageChange(document, until, ended);
      }
    })().finally(() => pressed.abort());
  }
  if (command.loadWithinMs === undefined || document.readyState === "complete") return undefined;
  return documentLoaded(document, Date.now() + command.loadWithinMs, stop);
}
