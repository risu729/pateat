import type * as v from "valibot";
import { sendMessage } from "../messaging/protocol";
import { pageChoices, readChoices, type ChoiceClicks } from "../page/choice-code";
import { choicePress, choiceRefusals, type ChoicePress } from "../page/choice-press";
import { watchTaken } from "../page/choice-taken";
import { settled } from "../page/quiet";
import { pressElement } from "../page/script-url-click";
import { disabledControl } from "../page/target-state";
import { lookOnChange, offerQuietMs, pagePath } from "./content-dom";
import { otherOrigins, pressable, pressDestinations } from "./content-press-ready";
import type { choiceCodeResultSchema, commandSchema } from "./wire";

// The press of the one button that sends a mailed one-time password chosen by its pictures or
// checkboxes (ADR 0092, third amendment of 2026-12-31), in the document that chose them: once,
// when the page took every choice, nobody touched the page, it still reads as one to press and
// the worker agrees. A page that sends them itself is not pressed.

export type Choose = Extract<
  v.InferOutput<typeof commandSchema>,
  { type: "login.choice-code.choose" }
>;
type Result = v.InferOutput<typeof choiceCodeResultSchema>;
type Refusal = Extract<NonNullable<Result["press"]>, { ok: false }>["reason"];

/** How long an error after the press is waited for, on a page that stays. */
const errorLimitMs = 15_000;

/**
 * After the choices were sent, tells once that the same page refused them in place: it says so,
 * other than `before` they were chosen, or takes back what was chosen. An alert that says neither
 * is told of first as such, as the site may have taken them. `stopped` ends it with the document's
 * work.
 */
export function watchRefused(
  { token }: { token: string },
  { path, press }: Choose,
  before: ReadonlyMap<string, unknown>,
  stopped: AbortSignal,
): void {
  if (!press) return;
  const chosen = pageChoices(document)?.started === true;
  let alerted = false;
  const watch = lookOnChange(document, () => {
    if (pagePath() !== path) return watch.stop();
    const said = [...choiceRefusals(document)].flatMap(([text, how]) =>
      before.has(text) ? [] : how,
    );
    const sure = said.includes("said") || (chosen && pageChoices(document)?.started === false);
    if (!sure && (alerted || !said.length)) return;
    if (sure) watch.stop();
    alerted = true;
    void sendMessage("login", {
      version: 1,
      type: "login.choice-code.refused",
      token,
      pressId: press.id,
      ...(sure ? {} : { alert: true }),
    }).catch(() => undefined);
  });
  const limit = AbortSignal.any([stopped, AbortSignal.timeout(errorLimitMs)]);
  limit.addEventListener("abort", () => watch.stop(), { once: true });
}

/** The page sent the choices before Pateat pressed anything. */
const submitted: Result = { ok: true, press: { ok: true, itself: true } };
const refused = (reason: Refusal): Result => ({ ok: true, press: { ok: false, reason } });

/**
 * Follows the clicks on the choices of `command` and presses the button after them, or undefined
 * when the command asks for no press. `last` is called right before the last click.
 */
export function createChoicePress(
  context: { token: string; readonly cancelled: boolean },
  { path, names, chosen, press }: Choose,
  last: () => void,
) {
  if (!press) return undefined;
  const { id, expiresAt, login = false } = press;
  const listening = new AbortController();
  const taken = watchTaken(() => readChoices(document, { disabled: true }));
  let touched = false;
  /** The last choice is clicked, or about to be. */
  let complete = false;
  /** The page sent a form since then, or before it, without all that the mail named. */
  let sent = false;
  let early = false;
  let readsData = false;

  const options = { capture: true, signal: listening.signal };
  // Pateat's own clicks are not trusted, though the changes they make to a checkbox are.
  for (const type of ["pointerdown", "keydown", "click"])
    addEventListener(
      type,
      (event) => {
        touched ||= event.isTrusted;
      },
      options,
    );
  document.addEventListener(
    "submit",
    () => {
      if (complete) sent = true;
      else early = true;
    },
    options,
  );
  // `form.submit()` tells only of the data it makes, which a page may also read at each choice.
  document.addEventListener(
    "formdata",
    () => {
      if (!complete) readsData = true;
      else if (!readsData) sent = true;
    },
    options,
  );
  const itself = () => complete && !early && (sent || pagePath() !== path);

  const clicks: ChoiceClicks = {
    idle: taken.idle,
    clicked: taken.clicked,
    last: () => {
      complete = true;
      last();
    },
  };

  let found: (ChoicePress & { destinations: string }) | undefined;
  /** Why the page may not be pressed as it is now; the first page read is the one pressed. */
  function miss(): Refusal | undefined {
    if (context.cancelled || early || pagePath() !== path || Date.now() >= expiresAt)
      return "page-changed";
    if (touched) return "touched";
    const page = choicePress(document, names, chosen, login);
    if (typeof page === "string") return page;
    if (!taken.all()) return "not-taken";
    const goesTo = pressDestinations(page.boxes, page.button);
    if (goesTo.some(({ kind }) => kind === "refused")) return "destination";
    const destinations = JSON.stringify(goesTo);
    found ??= { ...page, destinations };
    return found.button === page.button &&
      found.form === page.form &&
      found.destinations === destinations
      ? undefined
      : "page-changed";
  }
  return {
    clicks,
    /** Presses once the choices were clicked; `ok` says that they are chosen. */
    async after(ok: boolean): Promise<Result> {
      if (itself()) return submitted;
      if (!ok) return { ok };
      // What the page still changes, as a choice it takes back, comes before the press.
      await settled(document, offerQuietMs, Math.min(expiresAt, Date.now() + 2 * offerQuietMs));
      if (itself()) return submitted;
      const before = miss();
      if (before || !found) return refused(before ?? "button");
      const { button, boxes } = found;
      const usable = await pressable(button, expiresAt);
      if (itself()) return submitted;
      if (!usable) return refused("button-disabled");
      const allowed = await sendMessage("login", {
        version: 1,
        type: "login.choice-code.authorize",
        token: context.token,
        pressId: id,
        destinations: otherOrigins(pressDestinations(boxes, button)),
      }).catch(() => undefined);
      if (itself()) return submitted;
      if (allowed !== true) return refused("not-allowed");
      const after = miss();
      if (after) return refused(after);
      const pressed = await pressElement(
        button,
        () => !itself() && miss() === undefined && !disabledControl(button),
      );
      if (pressed === "clicked") return { ok: true, press: { ok: true } };
      return itself() ? submitted : refused("not-pressed");
    },
    stop: () => listening.abort(),
  };
}
