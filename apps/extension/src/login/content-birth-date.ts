import type * as v from "valibot";
import { formAccounts, showsOtherAccount } from "../page/accounts";
import {
  dateText,
  emptyDate,
  fitsDate,
  holdsDate,
  type BirthDateField,
  type DateControl,
} from "../page/birth-date-fields";
import { birthDatePage, birthDateState } from "../page/birth-date-page";
import { fillBaseline, rejectsFill } from "../page/fill-checks";
import { fillTouched } from "../page/fill-edits";
import {
  clickDestinations,
  formDestinations,
  submitterDestinations,
} from "../page/form-destination";
import { nextFrame } from "../page/frames";
import { settled } from "../page/quiet";
import { pressElement } from "../page/script-url-click";
import { stopSiteValues } from "../page/site-values";
import { disabledControl } from "../page/target-state";
import { sendMessage } from "../messaging/protocol";
import { enter, lookOnChange, offerQuietMs, offerWaitMs, pagePath } from "./content-dom";
import type { birthDateFillResultSchema, commandSchema } from "./wire";

// A page after the login that asks only for the birth date, to confirm it (ADR 0035 amendment
// of 2026-12-31): the top document tells the worker of it, and types and submits what the worker
// answers with, checking the page anew before each step. It also tells of a page that asks for
// the birth date once more, by which the worker knows that the site refused one.

type Context = { token: string; readonly cancelled: boolean };
type Command = Extract<v.InferOutput<typeof commandSchema>, { type: "login.birth-date.fill" }>;
type Result = v.InferOutput<typeof birthDateFillResultSchema>;
type Refusal = Extract<Result, { ok: false }>["reason"];

/** How often one path is told of, as a page that makes its form anew each time is not worth more. */
const REPORTS_PER_PATH = 3;

const untouched = (fields: readonly BirthDateField[]) =>
  fields.every(({ control }) => !fillTouched(window, control));

/** What a page shows: `empty`, one to fill, or a birth date's form that is none (`birthDateState`). */
type Shown = { shows: "empty" | "asked" | "refused"; controls: DateControl[] };
function shownNow(): Shown | undefined {
  const page = birthDatePage(document);
  if (page && untouched(page.fields))
    return { shows: "empty", controls: page.fields.map(({ control }) => control) };
  const shows = birthDateState(document);
  return shows && { shows, controls: [] };
}

/**
 * Once `look` was called, tells the worker of each such page, when it is loaded and quiet. The
 * worker answers false when it could not fill the page for a reason that may pass, as a site
 * that is paused; the page is then told of again at the next `look`, which the worker asks for
 * once something changed.
 */
export function createBirthDateWatch(context: Context, top = window.top === window) {
  let watching: ReturnType<typeof lookOnChange> | undefined;
  let told: (Shown & { path: string; later?: true; asked?: true }) | undefined;
  let counts: { path: string; of: Record<Shown["shows"], number> } | undefined;
  let waiting = false;
  const stopped = new AbortController();

  const known = ({ shows, controls }: Shown) =>
    (told?.path === pagePath() &&
      told.shows === shows &&
      told.controls.every((entry, at) => entry === controls[at])) ||
    (counts?.path === pagePath() && counts.of[shows] >= REPORTS_PER_PATH);
  function shownNew(): Shown | undefined {
    if (context.cancelled || stopped.signal.aborted || document.readyState !== "complete")
      return undefined;
    const shown = shownNow();
    return shown && !known(shown) ? shown : undefined;
  }
  async function read(): Promise<void> {
    if (waiting || !shownNew()) return;
    waiting = true;
    try {
      await settled(document, offerQuietMs, Date.now() + offerWaitMs);
    } finally {
      waiting = false;
    }
    const shown = shownNew();
    if (!shown) return;
    const path = pagePath();
    const now: typeof told = { ...shown, path };
    told = now;
    if (counts?.path !== path) counts = { path, of: { empty: 0, asked: 0, refused: 0 } };
    counts.of[shown.shows] += 1;
    const heard = await sendMessage("login", {
      version: 1,
      type: "login.document.birth-date",
      token: context.token,
      path,
      shows: shown.shows,
    });
    if (heard !== false || told !== now) return;
    // It was not used, so it does not count, however often the worker asks for it again.
    told.later = true;
    counts.of[shown.shows] -= 1;
    // What changed meanwhile was told of before this answer came.
    if (told.asked) look();
  }
  function look(): void {
    if (!top || stopped.signal.aborted) return;
    if (told?.later) told = undefined;
    else if (told) told.asked = true;
    if (!watching) {
      watching = lookOnChange(document, () => void read().catch(() => undefined));
      addEventListener("load", watching.later, { signal: stopped.signal });
    }
    watching.later();
  }
  return {
    look,
    stop(): void {
      stopped.abort();
      watching?.stop();
    },
  };
}

/** The page sent its form before Pateat pressed anything. */
const submitted: Result = { ok: true, itself: true };

/** Resolves true once `button` can be pressed, or false at `until`: a page may wait for the date. */
function pressable(button: HTMLElement, until: number): Promise<boolean> {
  if (!disabledControl(button)) return Promise.resolve(true);
  return new Promise((resolve) => {
    const end = (usable: boolean) => {
      clearTimeout(limit);
      watch.stop();
      resolve(usable);
    };
    const watch = lookOnChange(document, () => {
      if (!disabledControl(button)) end(true);
    });
    const limit = setTimeout(() => end(false), Math.max(0, until - Date.now()));
  });
}

/**
 * Types the date into the page's inputs and presses its one button. The page is read anew
 * before each input and right before the press, its words too, and must stay the same but for the
 * inputs filled by then, each of which holds its part. A page whose own check refuses a value, or
 * that changed anything else, is not submitted. One that submits its form itself once it holds
 * the date is not pressed. The date and the username never leave this function.
 */
export async function fillBirthDate(context: Context, command: Command): Promise<Result> {
  // What the page sets in its inputs from now on may be Pateat's own filling.
  stopSiteValues(window);
  const date = { ...command.date };
  command.date = { year: "", month: "", day: "" };
  const username = command.account?.username;
  if (command.account) command.account.username = "";
  const refused = (reason: Refusal): Result => ({ ok: false, reason });
  const listening = new AbortController();
  let sent = false;
  try {
    const entered = new Set<DateControl>();
    const here = () =>
      !context.cancelled &&
      command.origin === self.origin &&
      pagePath() === command.path &&
      Date.now() < command.expiresAt;
    const read = (typing = false) =>
      here()
        ? birthDatePage(document, {
            filled: (field) =>
              entered.has(field.control) ? holdsDate(field, date) : emptyDate(field.control),
            typing,
          })
        : undefined;
    const page = read();
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    if (!page || !setter) return refused("page-changed");
    const { fields, button, form } = page;
    const controls = fields.map(({ control }) => control);
    if (!untouched(fields)) return refused("edited");
    if (!fields.every((field) => fitsDate(field, date))) return refused("value-unfit");
    // Every control that can submit the form counts, as a pressed Enter uses its default
    // button (ADR 0051).
    const destinations = () => [
      ...controls.flatMap((control) => formDestinations(control, "fill")),
      ...submitterDestinations(controls),
      ...clickDestinations(button),
    ];
    const before = destinations();
    if (before.some((entry) => entry.kind === "refused")) return refused("destination");
    const same = (typing = false) => {
      const now = read(typing);
      return (
        now?.button === button &&
        now.form === form &&
        now.fields.length === fields.length &&
        now.fields.every(
          ({ control, part, format }, at) =>
            control === controls[at] && part === fields[at]!.part && format === fields[at]!.format,
        ) &&
        untouched(fields) &&
        JSON.stringify(destinations()) === JSON.stringify(before)
      );
    };
    const mayGoOn = async (stage: "type" | "press") =>
      (await sendMessage("login", {
        version: 1,
        type: "login.birth-date.authorize",
        token: context.token,
        fillId: command.fillId,
        stage,
        destinations: [
          ...new Set(before.flatMap((entry) => (entry.kind === "other-origin" ? [entry.url] : []))),
        ],
      }).catch(() => undefined)) === true;
    const otherAccount = () =>
      username !== undefined &&
      showsOtherAccount(formAccounts(document, form, controls), username, { masked: false });
    // Asked before the worker keeps that this login's one fill was used.
    if (otherAccount()) return refused("other-account");
    if (!(await mayGoOn("type"))) return refused("not-allowed");
    // A page may submit its form itself at the last digit. A script's `form.submit()` tells of
    // no `submit`, but of the `formdata` it makes, as does a script that sends that by itself.
    // One made before the whole date is in is for something else.
    for (const type of ["submit", "formdata"])
      document.addEventListener(
        type,
        ({ target }) => {
          if (
            target === form &&
            (type === "submit" || fields.every((field) => holdsDate(field, date)))
          )
            sent = true;
        },
        { capture: true, signal: listening.signal },
      );
    const baseline = fillBaseline(controls);
    for (const field of fields) {
      // The page's handlers for the previous input run first.
      // eslint-disable-next-line no-await-in-loop
      if (entered.size) await nextFrame();
      if (sent) return submitted;
      if (!same(true)) return refused("page-changed");
      // eslint-disable-next-line no-await-in-loop
      const stop = await enter(
        field.control,
        { value: dateText(field, date), part: field.part },
        setter,
        { between: () => (sent ? "sent" : here() ? undefined : "page-changed") },
      );
      if (sent) return submitted;
      if (stop === "page-changed") return refused(stop);
      if (stop !== undefined) return refused("value-refused");
      entered.add(field.control);
    }
    await nextFrame();
    if (sent) return submitted;
    const wrong = () => rejectsFill(controls, baseline) || birthDateState(document) === "refused";
    if (!fields.every((field) => holdsDate(field, date)) || wrong())
      return refused("value-refused");
    if (!same()) return refused("page-changed");
    const usable = await pressable(button, command.expiresAt);
    if (sent) return submitted;
    if (!usable) return refused("button-disabled");
    const allowed = await mayGoOn("press");
    if (sent) return submitted;
    if (!allowed) return refused("not-allowed");
    if (wrong()) return refused("value-refused");
    if (otherAccount()) return refused("other-account");
    const ready = () => !sent && same() && !disabledControl(button);
    if (!ready()) return refused("page-changed");
    const pressed = await pressElement(button, ready);
    return pressed === "clicked" ? { ok: true } : sent ? submitted : refused("not-pressed");
  } finally {
    listening.abort();
    date.year = date.month = date.day = "";
  }
}
