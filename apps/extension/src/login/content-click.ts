import { isButton, modalOf } from "../page/text";
import { signInDialogs } from "../page/sign-in-layer";
import { pressElement } from "../page/script-url-click";
import { closestAcross, formOf, inputsOf, queryAll, readingPage } from "../page/shadow";
import {
  disabledControl,
  passwordChoice,
  pressable,
  targetCheck,
  targetState,
  writable,
} from "../page/target-state";
import {
  answersShown,
  codeDestination,
  control as shownControl,
  controlTexts,
  sendConfirmation,
  shownDestination,
  showsField,
  takesClick,
  type CodeDestination,
} from "../page/code-destination";
import type { DestinationShown } from "../page/destination-radio";
import { ownCodeDestination, pressDone, shownBeside } from "../page/own-code-destination";
import { pageChange } from "../page/page-change";
import { beforePress, staySignedInAnswer, type BeforePress } from "../page/stay-signed-in";
import { authenticatorChoice } from "../page/authenticator-choice";
import { emailCodeChoice, mailShown } from "../page/email-code-choice";
import { unreadyForm } from "../page/fill-checks";
import { clickDestinations } from "../page/form-destination";
import { listChoice } from "../page/account-list";
import { loginFormInputs } from "../page/picture-check";
import { submittedPage, unsolvedCaptcha } from "../page/sign-in-state";
import { watchResponses } from "./content-responses";
import { codeFieldSource } from "../page/code-source";
import { codePageMiss, pagePath, matches, signInRefusal, submitButton } from "./content-dom";
import type { LoginStep, LoginTarget } from "@pateat/contracts";
import type { NativeStep } from "./content-native-step";

/** The inputs of the form a click on `element` is in, or the page's for one outside a form. */
function clickedForm(element: HTMLElement) {
  const form = isButton(element)
    ? formOf(element)
    : (closestAcross(element, "form") as HTMLFormElement | null);
  return {
    form,
    inputs: form ? inputsOf(form, document) : queryAll<HTMLInputElement>(document, "input"),
  };
}

/** Presses a click step's element, once every check of the page around it passed. */
export async function clickStep(native: NativeStep, step: Extract<LoginStep, { kind: "click" }>) {
  const { context, command, operation, effects, fail, checks } = native;
  const { nativeCancelled, destinationRefusal, measureNext } = native;
  const waited = await checks.deferredLoad();
  if (waited) return waited;
  // The person pressed this button a moment ago (ADR 0092 amendment of 2026-12-25): the code
  // they asked for is on its way, and a second press would make it void.
  if (step.codeField && context.codeAsked) return { ok: true, mutation: "possible" };
  let element: HTMLElement | undefined;
  // A picture's characters hold back only a press that sends the form: a submit button's, or
  // one in a form this attempt filled (ADR 0029 amendment of 2026-12-30).
  const unsolved = (button: HTMLElement, filled: typeof context.filled) => {
    const { form, inputs } = clickedForm(button);
    const own = (input: HTMLInputElement) => filled.has(input);
    if (!(form && submitButton(button)) && !inputs.some(own)) return unsolvedCaptcha(document, []);
    // Outside every form, the page's other forms are not the login's.
    return unsolvedCaptcha(document, form ? inputs : loginFormInputs(document, own));
  };
  // A disabled button left to the person beside an unsolved CAPTCHA (ADR 0029, S4).
  let leftForCaptcha = false;
  // Whether the page still has the code sent where the login waits for it (ADR 0092 amendment
  // of 2026-12-30).
  const awaited = (shown: DestinationShown) =>
    shown.recipient !== "differs" &&
    (command.destination?.channel === undefined ||
      shown.channel === undefined ||
      shown.channel === command.destination.channel);
  const sends = (target: LoginTarget): CodeDestination | undefined => {
    const page = codeDestination(document, target);
    return page &&
      !("miss" in page) &&
      awaited(shownDestination(document, page, command.destination?.username))
      ? page
      : undefined;
  };
  // The button of a mailed code, while its page offers it (amendments of 2026-12-25 and
  // 2026-12-30).
  const mails = (target: LoginTarget): HTMLElement | undefined => {
    const page = emailCodeChoice(document, target, { strict: command.emailCodeStrict === true });
    return page && !("miss" in page) && awaited(mailShown(page, command.destination?.username))
      ? page.control
      : undefined;
  };
  if (command.list) {
    // A chooser's click on its list goes where the list's choice is now (ADR 0028).
    const choice = listChoice(document, command.list);
    command.list.username = "";
    command.list.others.fill("");
    element = choice.click === command.list.click ? choice.element : undefined;
    if (!element) return fail("structural-mismatch", "target-missing");
  } else if (step.sendsCode) {
    // The page asks where to send a code and offers one address or number (ADR 0092
    // amendment of 2026-12-24), as `code-destination` readiness took it; its button may still
    // wait for that choice.
    // One that takes the code itself needs that input still empty (amendment of 2026-12-25).
    const page = step.codeField
      ? ownCodeDestination(document, step.target, step.codeField)
      : sends(step.target);
    if (!page || "miss" in page) return fail("structural-mismatch", "target-missing");
    element = page.control;
  } else {
    // A control named by its accessible name may be a link to a fragment of the page
    // only as a `password` handler's button (ADR 0048 amendment of 2026-10-19), and a
    // route step's click by that name presses a native button alone (2026-10-23). A
    // click layer is pressed only while it shows the step's text (ADR 0090).
    const named = step.target.by === "accessible-name";
    const fragment = named && command.passwordChoice === true;
    const [only, other] = matches(step.target);
    const pressed = other === undefined && pressable(only, { fragment, shows: step.shows });
    // A control the page keeps disabled beside a CAPTCHA the person has not solved is
    // left to them below, as a pressable one under it is, and never pressed even once
    // the CAPTCHA passed meanwhile (ADR 0029, S4, amendment of 2026-12-19).
    const disabled =
      !pressed &&
      other === undefined &&
      disabledControl(only) &&
      targetCheck(document, step.target, "clickable") === "not-clickable" &&
      unsolved(only, context.filled);
    leftForCaptcha = disabled;
    const target = pressed || disabled ? only : undefined;
    if (!target || (named && !command.passwordChoice && !isButton(target)))
      return fail("structural-mismatch", "target-missing");
    // A `password` handler's button whose text no longer names the password, as one
    // the page rendered again with other text, is never pressed (ADR 0048).
    if (command.passwordChoice && !passwordChoice(target, { fragment }))
      return fail("structural-mismatch", "target-missing");
    // Likewise an `authenticator` handler's button whose text no longer names an
    // authenticator app's code (ADR 0081).
    if (command.authenticatorChoice && !authenticatorChoice(target))
      return fail("structural-mismatch", "target-missing");
    // And an `email-code` handler's while its page still offers a mailed code (ADR 0092
    // amendment of 2026-12-25).
    if (command.emailCodeChoice && mails(step.target) !== target)
      return fail("structural-mismatch", "target-missing");
    // And a `passkey` handler's button that a step of the recipe clicks on the same path too,
    // on any page but the passkey's (ADR 0049 amendment of 2026-12-26).
    if (
      command.passkeyPage &&
      targetState(document, step.target, "passkey-heading-button") !== "unique"
    )
      return fail("structural-mismatch", "target-missing");
    element = target;
  }
  // A click that submits a form sends it, through the button's own `formaction` too,
  // only to this document's origin or a destination the background allows (ADR 0051),
  // also when the element sits inside the submit button or labels it. Any other click
  // submits no form.
  const clicked = element;
  const submitRefused = await destinationRefusal(() => clickDestinations(clicked));
  if (submitRefused === "document-cancelled" || submitRefused === "operation-expired")
    return fail("cancelled", submitRefused);
  if (submitRefused) return fail("structural-mismatch", submitRefused);
  // The click's form's inputs, or the page's for an element outside a form.
  const { form, inputs: formInputs } = clickedForm(element);
  const fills = context.filled;
  // A button named by its text within the sign-in form is pressed only in a form this
  // attempt filled, never another's that became the only match, as when the filled
  // form's password was hidden or retyped (ADR 0072 amendment of 2026-11-17); one
  // outside every form only in the open dialog (`signInDialogs`) of an input this attempt
  // filled (amendments of 2026-12-09 and 2026-12-27).
  if (
    step.target.by === "password-form-text" &&
    !(form
      ? formInputs.some((input) => fills.has(input))
      : filledInModal(element, formInputs, fills))
  )
    return fail("structural-mismatch", "target-missing");
  const choices = context.chosen;
  const passwordsBefore = context.shownBefore;
  // The next fills are checked against the next click.
  context.forgetFills();
  // A select a split date's part was chosen in must still show that option, which
  // the form-change check below cannot read (ADR 0061).
  if (
    choices.some(([select, option]) => !select.isConnected || select.selectedOptions[0] !== option)
  )
    return fail("cancelled", "field-changed");
  // The page changed the form under the fill: never send it without its values.
  if (
    unreadyForm(formInputs, {
      filled: (input) => fills.has(input),
      shownBefore: (input) => passwordsBefore?.has(input) === true,
      writable,
      submit: step.purpose === "submit",
    })
  )
    return fail("structural-mismatch", "form-changed");
  const other = checks.clickOther(element) ?? checks.deferredOther(step.purpose === "submit");
  if (other) return other;
  // The page of a login that started at its code may have changed since the code went in, as
  // while its button waited to be enabled (ADR 0049 amendment of 2026-12-24).
  // So may the page the person's own steps led to (ADR 0092 amendment of 2026-12-24).
  if (command.codeStart || command.codeChosen === "person") {
    const kind = command.codeStart;
    const typed = (input: HTMLInputElement) => fills.has(input);
    // A learned form's button may stand in another form than its code.
    const code =
      formInputs.find(typed) ??
      (kind === "step-totp"
        ? queryAll<HTMLInputElement>(document, "input").find(typed)
        : undefined);
    if (!code || codePageMiss(code, element, kind)) return fail("structural-mismatch", "code-page");
    if ((kind === "moved-totp" || kind === "step-totp") && codeFieldSource(code) === "sent")
      return fail("structural-mismatch", "code-sent");
  }
  // The page after the account's username, whose password input is marked `new-password`,
  // is read once more: one that no longer reads as it was learned gets no press, nor does one
  // whose input holds anything but what this attempt typed (ADR 0018 amendment of
  // 2026-12-25).
  const signInMiss = () => {
    const refusal = step.signInPage && signInRefusal(clicked, step.signInPage, fills);
    return (
      refusal && fail(refusal === "not-sign-in" ? "structural-mismatch" : "cancelled", refusal)
    );
  };
  const signInMissed = signInMiss();
  if (signInMissed) return signInMissed;
  // An advance's next step is measured in this task, just before the click, and so
  // is what the page shows before it (ADR 0029).
  measureNext();
  context.submitted = {
    ...submittedPage(
      document,
      formInputs.filter(writable),
      // A keypad's input Pateat filled is read-only (ADR 0067).
      new Set(formInputs.filter((input) => input.readOnly && fills.has(input))),
    ),
    ...(form ? {} : { own: formInputs.filter((input) => fills.has(input)) }),
  };
  // A CAPTCHA the page shows and that has not passed is left to the person, who
  // presses the button after solving it; the background reads the page as after a
  // click (ADR 0029, S4).
  if (!command.list && (leftForCaptcha || unsolved(clicked, fills))) return fail("captcha");
  effects.mutated = true;
  if (command.responses) watchResponses(context, command.responses, clicked);
  // The page may change between the press's events, as the fill's checks allow for:
  // a press the page stopped after `pointerdown` may have acted as the click, so it is
  // answered as made; one the moving events already stopped clicked nothing. One whose page
  // stopped reading as a sign-in page is never answered as made.
  let changed: ReturnType<typeof signInMiss>;
  const pressing = () => {
    if (nativeCancelled() || pagePath() !== step.path || Date.now() >= operation.expiresAt)
      return false;
    changed = signInMiss();
    return !changed;
  };
  const waiting = {
    expiresAt: operation.expiresAt,
    stop: context.waits.signal,
    // The dialog's own form, too, is sent only where the background allows (ADR 0051).
    refused: async (button: HTMLElement) =>
      (await destinationRefusal(() => clickDestinations(button))) !== undefined,
  };
  if (step.sendsCode) {
    // Read again in the task of each event of the press, the click's own included.
    const unasked = () => pressing() && !context.codeAsked;
    if (step.codeField) await sendCodeHere(step.target, step.codeField, unasked, waiting);
    else await sendCode(step.target, pressing, waiting, () => sends(step.target));
    return { ok: true, mutation: "possible" };
  }
  const leaving = new AbortController();
  const asked = command.codeSubmit
    ? { before: readingPage(() => beforePress(document, clicked)), leaving }
    : undefined;
  const mailed = command.emailCodeChoice ? answersShown(document) : undefined;
  const leave = () => leaving.abort();
  if (asked || mailed) window.addEventListener("beforeunload", leave);
  try {
    // The ways to choose between are read again in the task of each event of the press.
    const pressed = await pressElement(
      element,
      command.emailCodeStrict ? () => pressing() && mails(step.target) === clicked : pressing,
    );
    // Stopped before the click, also after an event the page may have answered.
    if (changed) return changed;
    if (pressed === "missed")
      return nativeCancelled()
        ? fail("cancelled", "document-cancelled")
        : pagePath() !== step.path
          ? fail("cancelled", "page-changed")
          : Date.now() >= operation.expiresAt
            ? fail("cancelled", "operation-expired")
            : fail("structural-mismatch", "target-missing");
    if (asked) await declineToStay(clicked, asked, pressing, waiting);
    if (mailed)
      await answerMailQuestion(
        { control: clicked, target: step.target, before: mailed },
        pressing,
        waiting,
        leaving.signal,
      );
    return { ok: true, mutation: "possible" };
  } finally {
    window.removeEventListener("beforeunload", leave);
  }
}

/** How a press after the step's own goes on: until when, and where it may send a form. */
interface Waiting {
  readonly expiresAt: number;
  readonly stop: AbortSignal;
  readonly refused: (button: HTMLElement) => Promise<boolean>;
}

/**
 * How long after a code's button is pressed a dialog that asks whether to stay signed in is
 * waited for. The page opens it itself, before it sends the code (国立国会図書館サーチ), so this
 * is a bound (ADR 0082), not time the page needs.
 */
const STAY_QUESTION_MS = 1_000;

/**
 * Signs in without staying signed in when the page answers the press of a code's button with a
 * dialog that asks only that (`staySignedInAnswer`, owner, 2026-12-25). Reads the page again at
 * each of its changes until it leaves its path or document or {@link STAY_QUESTION_MS} ran out.
 * Any other dialog is left to the person.
 */
async function declineToStay(
  clicked: HTMLElement,
  { before, leaving }: { before: BeforePress; leaving: AbortController },
  pressing: () => boolean,
  { expiresAt, stop, refused }: Waiting,
): Promise<void> {
  const until = Math.min(expiresAt - ANSWER_MS, Date.now() + STAY_QUESTION_MS);
  const answer = () => readingPage(() => staySignedInAnswer(document, clicked, before));
  // A page on its way to another document opens no dialog, and the step's answer must leave
  // before the document does.
  const { signal: leaves } = leaving;
  const going = () => pressing() && !leaves.aborted && Date.now() < expiresAt - ANSWER_MS;
  // The first read is made whatever the time is, and none starts after it ran out.
  for (let first = true; going() && (first || Date.now() < until); first = false) {
    const button = answer();
    if (button) {
      // oxlint-disable-next-line no-await-in-loop -- one question to the background a dialog
      if ((await refused(button)) || !going()) return;
      // The page may have drawn its dialog again meanwhile.
      if (answer() !== button) continue;
      // oxlint-disable-next-line no-await-in-loop -- the one press that ends the loop
      await pressElement(button, () => going() && answer() === button);
      return;
    }
    // oxlint-disable-next-line no-await-in-loop -- each wait ends at the page's next change
    await pageChange(document, until, AbortSignal.any([stop, leaves]));
  }
}

/** What is left of an operation's time once its last press is made, for its answer. */
const ANSWER_MS = 1_000;

/**
 * Makes the site send a sign-in's one-time code (ADR 0092 amendment of 2026-12-24): chooses
 * the page's one address or number, or the address beside a phone (amendment of 2026-12-30),
 * presses its button once that takes a click, and agrees to the question the page then asks
 * when its words say only that the code is sent there (`sendConfirmation`). The page is read
 * again at each of its changes (ADR 0082), until it leaves its path, shows an input to fill, as
 * the code's, or the operation's time ends; a button that goes or turns busy says nothing, as
 * the question may still open. Nothing is chosen or pressed once `read` finds
 * no such page, as one whose address is another's. Whatever the page did not allow is left to the person, who finds the page as it
 * is: the login holds the click as any handler's and reads what follows.
 */
async function sendCode(
  target: LoginTarget,
  pressing: () => boolean,
  { expiresAt, stop, refused }: Waiting,
  read: () => CodeDestination | undefined,
): Promise<void> {
  const until = expiresAt - ANSWER_MS;
  const going = () => pressing() && Date.now() < until;
  // A page without a radio button has nothing to choose (amendment of 2026-12-25).
  const chosen = ({ radio, others }: CodeDestination) =>
    radio?.checked !== false && !others.some((other) => other.checked);
  let page = read();
  // Where another option is checked after the choice, the person took it or the page still
  // holds it, so nothing is chosen again. A page that drew its options again has none checked.
  for (let chose = false; page; page = read()) {
    const { radio, others } = page;
    if (radio && !radio.checked && !(chose && others.some((other) => other.checked))) {
      // A click, so the page's own handlers run.
      radio.click();
      chose = true;
      if (!radio.checked && !others.some((other) => other.checked)) return;
      // The page may have changed under them.
      page = read();
    }
    if (page && chosen(page) && takesClick(page.control)) break;
    // oxlint-disable-next-line no-await-in-loop -- each wait ends at the page's next change
    await pageChange(document, until, stop);
    if (!going()) return;
  }
  if (!page) return;
  const { control } = page;
  const before = answersShown(document);
  // A page with a choice is read again in the task of each event of the press.
  const still = () => {
    if (!page.strict || !going()) return going();
    const now = read();
    return now?.control === control && chosen(now);
  };
  if ((await pressElement(control, still)) !== "clicked") return;
  await answerQuestion({ control, target, before }, going, () => showsField(document), {
    expiresAt: until,
    stop,
    refused,
  });
}

/**
 * The same on the page that takes the code itself (ADR 0092 amendment of 2026-12-25), whose
 * input shows all along: after the press the page is read until it shows something else than
 * the button's own text, as 「送信しました」, the button takes no click any more or says something
 * else than that it is busy (`pressDone`), or the page goes. A page on its way to another
 * document may change meanwhile, and that document is the answer. Nothing is pressed once the
 * person pressed the button (`codeAsked`), whose code is awaited as if Pateat had.
 */
async function sendCodeHere(
  target: LoginTarget,
  field: LoginTarget,
  pressing: () => boolean,
  { expiresAt, stop, refused }: Waiting,
): Promise<void> {
  const until = expiresAt - ANSWER_MS;
  const going = () => pressing() && Date.now() < until;
  const page = ownCodeDestination(document, target, field);
  if (!page || "miss" in page) return;
  const { control } = page;
  const before = answersShown(document);
  const own = controlTexts(control);
  const shown = shownBeside(document, control);
  const leaving = new AbortController();
  const leave = () => leaving.abort();
  window.addEventListener("beforeunload", leave);
  try {
    if ((await pressElement(control, going)) !== "clicked") return;
    const answered = () =>
      !leaving.signal.aborted &&
      (pressDone(control, own) || shownBeside(document, control) !== shown);
    await answerQuestion({ control, target, before }, going, answered, {
      expiresAt: until,
      stop,
      refused,
    });
  } finally {
    window.removeEventListener("beforeunload", leave);
  }
}

/**
 * After the press of a mailed code's button the page may ask whether to send it, as one that
 * asks where to send a code does (ADR 0092 amendment of 2026-12-30). It is read until it leaves
 * its path or document, shows an input to fill, or the button no longer shows.
 */
async function answerMailQuestion(
  pressed: { control: HTMLElement; target: LoginTarget; before: ReadonlySet<Element> },
  pressing: () => boolean,
  { expiresAt, stop, refused }: Waiting,
  leaves: AbortSignal,
): Promise<void> {
  const until = expiresAt - ANSWER_MS;
  await answerQuestion(
    pressed,
    () => pressing() && !leaves.aborted && Date.now() < until,
    () => showsField(document) || !shownControl(pressed.control),
    { expiresAt: until, stop: AbortSignal.any([stop, leaves]), refused },
  );
}

/**
 * Reads the page at each of its changes after the press of `control`, until it is `answered`
 * or time ends, and agrees to the question it asks about sending the code there.
 */
async function answerQuestion(
  {
    control,
    target,
    before,
  }: { control: HTMLElement; target: LoginTarget; before: ReadonlySet<Element> },
  going: () => boolean,
  answered: () => boolean,
  { expiresAt: until, stop, refused }: Waiting,
): Promise<void> {
  while (going()) {
    const question = () =>
      readingPage(() => sendConfirmation(document, { control, target }, before));
    const agree = question();
    if (agree) {
      // oxlint-disable-next-line no-await-in-loop -- one question to the background a dialog
      if ((await refused(agree)) || !going()) return;
      // The page may have drawn its question again meanwhile.
      if (question() !== agree) continue;
      // oxlint-disable-next-line no-await-in-loop -- the one press that ends the loop
      await pressElement(agree, () => going() && question() === agree);
      return;
    }
    if (answered()) return;
    // oxlint-disable-next-line no-await-in-loop -- each wait ends at the page's next change
    await pageChange(document, until, stop);
  }
}

/**
 * Whether `element`, outside every form, sits in an open dialog (`signInDialogs`) that is
 * also the innermost around one of `inputs` this attempt filled (`modalOf`, ADR 0072
 * amendment of 2026-12-09).
 */
function filledInModal(
  element: Element,
  inputs: readonly HTMLInputElement[],
  fills: { has: (input: HTMLInputElement) => boolean },
): boolean {
  const open = signInDialogs(element.ownerDocument);
  const modal = modalOf(element, open);
  return (
    modal !== undefined &&
    inputs.some((input) => fills.has(input) && modalOf(input, open) === modal)
  );
}
