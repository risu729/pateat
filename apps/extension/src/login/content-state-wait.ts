import { documentLoaded } from "../page/document-load";
import { pageChange } from "../page/page-change";
import { robotCheckPage } from "../page/robot-check-page";
import { readingPage } from "../page/shadow";
import { unsolvedCaptcha } from "../page/sign-in-state";

/** How often at most a CAPTCHA wait compares the page's whole reading with its first. */
const READING_GAP_MS = 1000;

/**
 * What a `login.state` waits for in the page before it reads it, or `undefined` to read it
 * at once: with `captchaWithinMs`, while a shown CAPTCHA is still unsolved, for it to pass or
 * go, or for a page that is only a robot check to be left, for anything else the reading
 * answers to change, as a failure shown beside it, or for the person's own press. The CAPTCHA
 * is checked again when the page signals a change or `pageChange`'s half-second bound passes
 * (ADR 0082), the whole reading at most once a second of those, so a person who takes long to
 * solve it is not read over and over by the worker (ADR 0029 amendment of 2026-12-26); with
 * `loadWithinMs`, for a document still loading to load (ADR 0029, amended 2026-11-03). `read` is
 * the reading the answer gives, which changes nothing in the page, and `inputs` the inputs of the
 * form the login is at.
 */
export function stateWait(
  document: Document,
  command: { loadWithinMs?: number | undefined; captchaWithinMs?: number | undefined },
  read: () => unknown,
  inputs: () => readonly HTMLInputElement[],
  stop: AbortSignal,
): Promise<unknown> | undefined {
  if (command.captchaWithinMs !== undefined) {
    const until = Date.now() + command.captchaWithinMs;
    const reading = () => JSON.stringify(readingPage(read));
    const first = reading();
    // The CAPTCHA's own state is checked at each change of the page; the whole reading, which
    // costs more, at most once a second of those changes.
    let readAt = Date.now();
    const waits = () => {
      if (!readingPage(() => robotCheckPage(document) || unsolvedCaptcha(document, inputs())))
        return false;
      if (Date.now() - readAt < READING_GAP_MS) return true;
      readAt = Date.now();
      return reading() === first;
    };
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
