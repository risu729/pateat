import type * as v from "valibot";
import { formAccounts, showsOtherAccount } from "../page/accounts";
import { emptyDate } from "../page/birth-date-fields";
import { chooseFor, choosingRadio } from "../page/choice-radio";
import { fillBaseline, rejectsFill, unreadyForm } from "../page/fill-checks";
import { nextFrame } from "../page/frames";
import { pressElement } from "../page/script-url-click";
import { formOf, inputsOf } from "../page/shadow";
import { unsolvedCaptcha } from "../page/sign-in-state";
import { choosable, disabledControl, targetState, writable } from "../page/target-state";
import { sendMessage } from "../messaging/protocol";
import { acceptsSecret, maskedSecret } from "./inputs";
import { enter, fitsControl, isOnly, matches, pagePath, stillAsks, takes } from "./content-dom";
import type { Control } from "./content-dom";
import { phonesFor } from "./content-phone";
import { otherOrigins, pressable, pressDestinations } from "./content-press-ready";
import { stopSiteValues } from "../page/site-values";
import type { ContentSession } from "./content-session";
import type { commandSchema, detailFilledSchema } from "./wire";

type Command = Extract<v.InferOutput<typeof commandSchema>, { type: "login.detail.fill" }>;
type Filled = v.InferOutput<typeof detailFilledSchema>;
type Left = NonNullable<Filled["left"]>;
type Target = NonNullable<Command["press"]>["others"][number];

/** What is kept of the fill's time for its answer. */
const ANSWER_MS = 500;

/**
 * Whether the page still waits for another of its details: an empty input that takes a value
 * now, unless a radio button that is not checked would choose it, as the other way to confirm.
 */
function stillEmpty(target: Target): boolean {
  const [input, second] = matches(target);
  if (second || !(input instanceof HTMLInputElement || input instanceof HTMLSelectElement))
    return false;
  return (
    emptyDate(input) &&
    (writable(input) || choosable(input)) &&
    choosingRadio(input)?.checked !== false
  );
}

/**
 * The popup's fill of a personal detail (ADR 0061): its input, or every input of a split value,
 * each checked before any is filled, a radio and a phone number's country first. A page that
 * takes the value from a software keyboard gets its keys pressed (ADR 0067). With `press`, the
 * page's button is pressed then, once, as a login does for a linked value (ADR 0061 amendment of
 * 2027-01-01). The values and the username never leave this function.
 */
export async function detailFill(
  context: ContentSession,
  command: Command,
): Promise<Filled | { ok: false; reason?: "other-account" }> {
  // What the page sets in its inputs from now on may be Pateat's own filling.
  stopSiteValues(window);
  const fields = command.fields.map((field) => ({ ...field }));
  for (const field of command.fields) field.value = "";
  const username = command.account?.username;
  if (command.account) command.account.username = "";
  const listening = new AbortController();
  /** The page sent its form before Pateat pressed anything. */
  const itself: Filled = { ok: true, ...(command.press ? { pressed: true } : {}) };
  try {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
    const controls = fields.map((field) => {
      const found = matches(field.target);
      return found.length === 1 ? found[0] : undefined;
    });
    const phones = phonesFor(controls, fields);
    const usable = (control: Element | undefined, field: (typeof fields)[number]) =>
      takes(control, field.secret) &&
      acceptsSecret(control as Control, field.secret) &&
      stillAsks(control as Control, field.question) &&
      fitsControl(control as Control, field);
    if (
      context.cancelled ||
      pagePath() !== command.path ||
      !setter ||
      !phones ||
      fields.some((field, position) => !usable(controls[position], field))
    )
      return { ok: false };
    // Every part is in one form, or every part outside any form, as a login's fill
    // requires (`fields-split`).
    const form = formOf(controls[0] as Control);
    if (controls.some((control) => formOf(control as Control) !== form)) return { ok: false };
    if (new Set(controls).size !== controls.length) return { ok: false };
    // Every control that can submit the form is checked before any value goes into it, the
    // shown button and the default button a pressed Enter uses with their overrides, as the
    // person may submit it too (ADR 0051).
    const buttons = matches(command.submit);
    const button = buttons.length === 1 ? buttons[0] : undefined;
    if (
      !(button instanceof HTMLElement) ||
      targetState(document, command.submit, "shown") !== "unique"
    )
      return { ok: false };
    const destinations = () => pressDestinations(controls as Control[], button);
    const before = destinations();
    if (before.some((entry) => entry.kind === "refused")) return { ok: false };
    const unchanged = () =>
      !context.cancelled &&
      command.origin === self.origin &&
      pagePath() === command.path &&
      Date.now() < command.expiresAt &&
      isOnly(matches(command.submit), button) &&
      targetState(document, command.submit, "shown") === "unique" &&
      fields.every(
        (field, position) =>
          isOnly(matches(field.target), controls[position]!) &&
          usable(controls[position], field) &&
          formOf(controls[position] as Control) === form,
      ) &&
      JSON.stringify(destinations()) === JSON.stringify(before);
    if (!unchanged()) return { ok: false };
    const mayGoOn = async (stage: "type" | "press") =>
      (await sendMessage("login", {
        version: 1,
        type: "login.detail.authorize",
        token: context.token,
        fillId: command.fillId,
        stage,
        destinations: otherOrigins(before),
      }).catch(() => undefined)) === true;
    if (!(await mayGoOn("type")) || !unchanged()) return { ok: false };
    // A value goes only to the login item's account when the page shows one, as a
    // login's fill does (owner decision, 2026-10-11).
    const otherAccount = () =>
      username !== undefined &&
      showsOtherAccount(formAccounts(document, form, controls as Element[]), username, {
        masked: fields.some((field) => maskedSecret(field.secret)),
      });
    if (otherAccount()) return { ok: false, reason: "other-account" };
    // A page may send its form itself, as at the last character: it is not pressed as well. A
    // script's `form.submit()` tells of no `submit`, but of the document that it leaves; a
    // `submit` does not leave a shadow tree, so the form's own root is listened to.
    let sent = false;
    const once = { capture: true, signal: listening.signal };
    for (const root of new Set<Node>(form ? [document, form.getRootNode()] : []))
      root.addEventListener("submit", ({ target }) => (sent ||= target === form), once);
    window.addEventListener("beforeunload", () => (sent = true), once);
    // A button the page disables again after it could be pressed may say that the page sent
    // the value by a request of its own. Both may happen in one task, so the records are read.
    let pressableOnce = !disabledControl(button);
    let takenBack = false;
    const buttonSeen = new MutationObserver((records) => {
      takenBack ||= records.some(({ attributeName, oldValue }) =>
        attributeName === "disabled"
          ? oldValue === null
          : oldValue !== "true" && disabledControl(button),
      );
      pressableOnce ||= takenBack || !disabledControl(button);
    });
    for (const around of [button, button.closest("fieldset")])
      if (around)
        buttonSeen.observe(around, {
          attributeFilter: ["disabled", "aria-disabled"],
          attributeOldValue: true,
        });
    listening.signal.addEventListener("abort", () => buttonSeen.disconnect());
    const baseline = fillBaseline(controls as Control[]);
    const inputs = () =>
      form
        ? inputsOf(form, document)
        : controls.filter((entry) => entry instanceof HTMLInputElement);
    const shownBefore = new Set(inputs().filter(writable));
    for (const [position, field] of fields.entries()) {
      const control = controls[position] as Control;
      // The page's handlers for the previous input run first.
      // eslint-disable-next-line no-await-in-loop
      if (position > 0) await nextFrame();
      if (sent) return itself;
      // The radio's click may change the input, so its checks run again.
      if (!unchanged() || !chooseFor(control) || !unchanged()) return { ok: false };
      // eslint-disable-next-line no-await-in-loop
      if (!((await phones.get(control)?.()) ?? true) || !unchanged()) return { ok: false };
      // eslint-disable-next-line no-await-in-loop
      const stopped = await enter(control, field, setter, {
        between: () => (!unchanged() ? "field-changed" : undefined),
        keys: { stop: context.waits.signal },
      });
      if (sent) return itself;
      if (stopped !== undefined || !unchanged()) return { ok: false };
    }
    if (!command.press) return { ok: true };
    const entered = (controls as Control[]).map((control) => control.value);
    /** Why the button is the person's, if it is. */
    const left = (): Left | undefined => {
      if (!unchanged()) return "page-changed";
      if (
        controls.some((control, at) => {
          const { value } = control as Control;
          return value === "" || value !== entered[at];
        }) ||
        unreadyForm(inputs(), {
          filled: (input) => controls.includes(input),
          shownBefore: (input) => shownBefore.has(input),
          writable,
          submit: true,
        })
      )
        return "form-changed";
      if (rejectsFill(controls as Control[], baseline)) return "value-refused";
      if (command.press!.others.some(stillEmpty)) return "asks-more";
      if (otherAccount()) return "other-account";
      return unsolvedCaptcha(document, inputs()) ? "captcha" : undefined;
    };
    await nextFrame();
    if (sent) return itself;
    const early = left();
    if (early) return { ok: true, left: early };
    if (pressableOnce && disabledControl(button)) return { ok: true, left: "button-disabled" };
    // While the value went in, a page that checks it may have disabled its button for a while.
    takenBack = false;
    const enabled = await pressable(button, command.expiresAt - ANSWER_MS);
    if (sent) return itself;
    if (!enabled || takenBack) return { ok: true, left: "button-disabled" };
    // The background keeps the choice now, as the page may be gone before this answers.
    const allowed = await mayGoOn("press");
    if (sent) return itself;
    if (!allowed) return { ok: true, left: "not-allowed" };
    const late = left();
    if (late) return { ok: true, left: late };
    const pressed = await pressElement(
      button,
      () => !sent && !takenBack && !disabledControl(button) && left() === undefined,
    );
    return pressed === "clicked" || sent
      ? { ok: true, pressed: true }
      : { ok: true, left: "not-pressed" };
  } finally {
    listening.abort();
    for (const field of fields) field.value = "";
  }
}
