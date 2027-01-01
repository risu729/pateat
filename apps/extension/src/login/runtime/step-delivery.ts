import {
  attemptPlan,
  keypadStep,
  deliverLoginOperation,
  loginStepEffect,
  isDetailSlot,
  pressesStepButton,
  type LoginOperation,
} from "@pateat/contracts";
import { registrableSite } from "@pateat/contracts/site";
import { type InPlaceNext } from "../wire";
import { timed, withholdSpans } from "./spans";
import { passwordSubmitted } from "./failure";
import { type Execution } from "./types";
import { noteCredentialSent } from "./credential-sent";
import { send } from "./attempt";
import { startedAtCode } from "./code-start";
import { pressedSentRoute } from "./destination-option";
import { destinationChosen } from "./sent-code";
import { asksForPasskey, codeStep, selfSubmitStep } from "./steps";
import { mayTypeAfterPress } from "./identifier-first";
import { mayGoUnasked } from "./passkey-unasked";
import type { StepSecrets } from "./step-values";
import type { Runtime } from "./state";

/** The next steps an advance's page measures just before its effect (ADR 0013, 0060). */
export interface MeasuredNext {
  readonly inPlace: InPlaceNext | undefined;
  readonly siblings: readonly { layout: string; next: InPlaceNext }[];
}

/**
 * Sends one operation to its page with its values and records what the tab was sent. It
 * waits for nothing before the message goes out, so the checks just before it still hold:
 * keep it without `async` and `await`.
 */
export function deliverStep(
  rt: Runtime,
  run: Execution,
  operation: LoginOperation,
  { values, chosen, expected, destination, list }: StepSecrets,
  { inPlace, siblings: siblingsNext }: MeasuredNext,
): Promise<unknown> {
  const after = attemptPlan(run.recipe, run.metadata)?.[operation.stepIndex + 1]?.step;
  const codeSubmit =
    codeStep(run.recipe, run.metadata, operation.stepIndex) === "fill" &&
    codeStep(run.recipe, run.metadata, operation.stepIndex + 1) === "click" &&
    after?.kind === "click"
      ? after.target
      : undefined;
  const ownHandler = attemptPlan(run.recipe, run.metadata)?.[operation.stepIndex]?.handler;
  // A `password` handler's button is pressed only while its rendered text, read in the
  // same task as the press, still names the password choice (ADR 0048).
  const passwordChoice =
    operation.step.kind === "click" &&
    ownHandler !== undefined &&
    run.recipe.handlers?.[ownHandler]?.kind === "password";
  // So is an `authenticator` handler's, while its text names an authenticator app's code
  // (ADR 0081).
  const authenticatorChoice =
    operation.step.kind === "click" &&
    ownHandler !== undefined &&
    run.recipe.handlers?.[ownHandler]?.kind === "authenticator";
  // And an `email-code` handler's, while its page offers a mailed code (ADR 0092 amendment of
  // 2026-12-25).
  const emailCodeChoice =
    operation.step.kind === "click" &&
    ownHandler !== undefined &&
    run.recipe.handlers?.[ownHandler]?.kind === "email-code";
  // And a `passkey` handler's whose button a step of the recipe clicks there too, while its
  // page is the passkey's (ADR 0049 amendment of 2026-12-26).
  const entered = ownHandler === undefined ? undefined : run.recipe.handlers?.[ownHandler];
  const passkeyPage = entered !== undefined && pressesStepButton(run.recipe, entered);
  run.delivered = true;
  const { tabId } = run.live.document;
  if (values.some((entry) => entry.secret === "password")) {
    const fill = rt.passwordFills.get(tabId);
    if (fill?.attemptId === run.metadata.id) delete fill.forgot;
    else rt.passwordFills.set(tabId, { attemptId: run.metadata.id, submitted: false });
  }
  if (
    operation.step.kind === "click" ||
    (operation.step.kind === "fill" && operation.step.effect !== "prepare")
  ) {
    const at = Date.now();
    const request = asksForPasskey(run.recipe, run.metadata, operation.stepIndex);
    const before = rt.effects.get(tabId);
    // Only a handler's later steps keep the request of the step before them: a route
    // change, as a fall-back to the password after a passkey answer the site refused,
    // starts without one.
    const requestAt = request
      ? at
      : ownHandler !== undefined && before?.attemptId === run.metadata.id
        ? before.requestAt
        : undefined;
    rt.effects.set(tabId, {
      attemptId: run.metadata.id,
      at,
      document: run.live.document,
      submits: loginStepEffect(operation.step) === "submit",
      passkey:
        run.metadata.route === "passkey" ||
        (ownHandler !== undefined && run.recipe.handlers?.[ownHandler]?.kind === "passkey"),
      request,
      ...(requestAt === undefined ? {} : { requestAt }),
      ...(codeStep(run.recipe, run.metadata, operation.stepIndex) ? { code: at } : {}),
    });
    // A passkey handler's click asks for the passkey; it does not submit the password.
    const fill = rt.passwordFills.get(tabId);
    if (
      fill?.attemptId === run.metadata.id &&
      loginStepEffect(operation.step) === "submit" &&
      !rt.effects.get(tabId)?.passkey
    ) {
      // A later submit, as of a code, sends the password no more.
      if (!fill.forgot) {
        passwordSubmitted(rt, run.metadata, operation.operationId);
        fill.sentAt = at;
      }
      fill.submitted = true;
      fill.at = at;
    }
  } else if (codeSubmit) {
    // The page may submit the code by itself once it is in (ADR 0027), and leave
    // before it answers, so the code counts from its delivery; the page the tab moves
    // to must still show the sign-in (ADR 0022).
    const effect = rt.effects.get(tabId);
    if (effect?.attemptId === run.metadata.id) effect.code = Date.now();
  }
  if (operation.step.kind === "fill" && rt.signInUrls.get(tabId)?.attemptId !== run.metadata.id)
    rt.signInUrls.set(tabId, { attemptId: run.metadata.id, url: run.live.url });
  noteCredentialSent(rt, run, operation);
  // The comparison with the shown account may wait for the click that follows the fill
  // on its path, unless the page may submit without it (ADR 0049 amendment of
  // 2026-11-03).
  const following = attemptPlan(run.recipe, run.metadata)?.[operation.stepIndex + 1]?.step;
  const accountAtPress =
    expected !== undefined &&
    !run.metadata.fillOnly &&
    !run.metadata.signInFill &&
    operation.step.kind === "fill" &&
    loginStepEffect(operation.step) === "prepare" &&
    !keypadStep(operation.step) &&
    !codeSubmit &&
    codeStep(run.recipe, run.metadata, operation.stepIndex) === undefined &&
    selfSubmitStep(run.recipe, run.metadata, operation.stepIndex) === undefined &&
    following?.kind === "click" &&
    following.path === operation.step.path;
  // The operation's time counts again from its delivery, so the checks and vault reads
  // above, which an SSO hop's login repeats for its flow's scope, leave the page its
  // whole time to authorize and run the step (ADR 0026, amendment of 2026-11-21).
  const delivered = deliverLoginOperation(operation);
  // With each step of a `sent-code` handler: who chose where its code went.
  const own = attemptPlan(run.recipe, run.metadata)?.[operation.stepIndex]?.handler;
  const codeChosen =
    own !== undefined && run.recipe.handlers?.[own]?.kind === "sent-code"
      ? destinationChosen(rt, run)
      : undefined;
  run.operation = delivered;
  if (chosen.size)
    rt.chosenSecrets.set(run.metadata.id, {
      operationId: delivered.operationId,
      values: chosen,
    });
  // The code's fill and press of a login that started at its page (ADR 0049 amendments of
  // 2026-12-24 and 2027-01-01), not those of a handler it entered later or of a later step.
  const startKind = startedAtCode(run.recipe, run.metadata);
  const plan = attemptPlan(run.recipe, run.metadata) ?? [];
  const firstSubmit = plan.findIndex(({ step }) => loginStepEffect(step) !== "prepare");
  const atStart =
    startKind === "step-totp"
      ? operation.stepIndex <= Math.max(firstSubmit, 0)
      : ownHandler !== undefined && ownHandler === run.metadata.startHandler;
  const codeStart = atStart ? startKind : undefined;
  const responses =
    mayGoUnasked(rt, run, operation.stepIndex) ||
    mayTypeAfterPress(run, operation.stepIndex) ||
    (run.metadata.route === "password" &&
      operation.step.kind === "click" &&
      operation.step.purpose === "submit")
      ? registrableSite(run.live.document.origin)
      : undefined;
  const execute = () =>
    send(rt, run.live, {
      type: "login.execute",
      operation: delivered,
      values,
      ...(expected ? { account: expected } : {}),
      ...(accountAtPress ? { accountAtPress: true as const } : {}),
      ...(destination ? { destination } : {}),
      ...(codeStart ? { codeStart } : {}),
      ...(list ? { list } : {}),
      // One switch per tab: an attempt that follows a switch never clicks another.
      // A fill-only login never clicks, not even a switch (ADR 0021 D), nor does one
      // that started at a handler or a code's page: another account ends it (ADR 0049).
      ...(expected &&
      run.metadata.startHandler === undefined &&
      startKind === undefined &&
      !run.metadata.accountSwitched &&
      !run.metadata.fillOnly &&
      !run.metadata.signInFill
        ? run.recipe.accountSwitch
          ? { accountSwitch: run.recipe.accountSwitch }
          : { otherSwitch: true as const }
        : {}),
      // A `totp` handler's code fill watches for the page submitting the code itself; a
      // handler's without a button types the code as its submission (ADR 0027).
      ...(codeSubmit
        ? { code: { submit: codeSubmit } }
        : operation.step.kind === "fill" &&
            operation.step.effect === "submit" &&
            codeStep(run.recipe, run.metadata, operation.stepIndex) === "fill"
          ? { code: {} }
          : {}),
      ...(passwordChoice ? { passwordChoice: true as const } : {}),
      ...(authenticatorChoice ? { authenticatorChoice: true as const } : {}),
      ...(emailCodeChoice ? { emailCodeChoice: true as const } : {}),
      // After the `sent` route's button only one whose own text shows an address is strict.
      ...(emailCodeChoice &&
      (!pressedSentRoute(run, operation.stepIndex) || run.comparesDestination === true)
        ? { emailCodeStrict: true as const }
        : {}),
      ...(passkeyPage ? { passkeyPage: true as const } : {}),
      ...(codeChosen ? { codeChosen } : {}),
      // A frame may be taken away once its code is accepted, with no sign before, and its
      // answer must have left by then: only the page itself waits for a dialog.
      ...(operation.document.frameId === 0 &&
      codeStep(run.recipe, run.metadata, operation.stepIndex) === "click"
        ? { codeSubmit: true as const }
        : {}),
      // A `detail` handler's input is filled after its choosing radio (ADR 0061).
      ...(!run.metadata.signInFill &&
      operation.step.kind === "fill" &&
      operation.step.fields.some((field) => isDetailSlot(field.slot))
        ? { choose: true as const }
        : {}),
      // An advance whose next step is on its path has the document measure that step
      // just before its effect, in the same task (ADR 0013).
      ...(inPlace ? { next: inPlace } : {}),
      ...(siblingsNext.length ? { siblings: siblingsNext.map(({ next }) => next) } : {}),
      // The press of the page's passkey button the login may go on from (ADR 0034), or the
      // one that sends the password, whose answer may refuse every attempt (ADR 0029).
      ...(responses === undefined ? {} : { responses }),
    });
  // How long a fill took is never recorded: it would tell a value's length (ADR 0012).
  // A software keyboard's presses take long enough that what is left of the login's
  // own time would tell it, so such a login logs no parts at all (ADR 0067).
  if (keypadStep(operation.step)) withholdSpans(rt, run.metadata.id);
  return operation.step.kind === "fill" ? execute() : timed(rt, run, "commandMs", execute);
}
