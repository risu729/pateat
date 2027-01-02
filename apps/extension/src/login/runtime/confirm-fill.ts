import * as v from "valibot";
import { browser } from "wxt/browser";
import { senderDocumentOrigin } from "../../messaging/sender";
import {
  fillOnlyStep,
  LOGIN_OPERATION_MS,
  namesSecretAnswer,
  passwordVariants,
  routeSteps,
  type LoginRecipe,
  type LoginOperation,
  type LoginStep,
  sameLoginDocument,
  splitIdentifier,
  TOTP_HANDLER_SLOT,
} from "@pateat/contracts";
import { newId } from "@pateat/contracts/ids";
import {
  awaitResultSchema,
  executionResultSchema,
  loginReadiness,
  LOGIN_STEP_WAIT_MS,
  observationSchema,
  type AskedQuestion,
} from "../wire";
import { loginSecretKind, loginUsernameFieldId, RemoteReadError } from "../vault";
import { send } from "./attempt";
import { detailValue } from "../details";
import { answerAsk, findAnswer } from "./confirm-answer";
import {
  claimConfirm,
  forgetTyped,
  hasConfirmClaim,
  noteTyped,
  typedBefore,
  typedKey,
  type ConfirmStop,
  type ConfirmWork,
} from "./confirm-state";
import {
  confirmCurrent,
  confirmPlan,
  confirmAccount,
  confirmReprompt,
  sameAuthority,
} from "./confirm-scope";
import { confirmedQuestion } from "./detail-fill";
import { detailOwner } from "./detail-source";
import { authorizeConfirmCode } from "./confirm-code-fill";
import { readAfterLogin } from "./field-read";
import { authorizeMovedCode } from "./moved-code";
import { confirmCodeIn, pageAsksForCode } from "./confirm-code-wait";
import { identityAgain, preparePress } from "./identity-press";
import { heldSettings } from "./plan-2";
import { OBSERVED_TARGETS_MAX } from "./sign-in-fill";
import { accountDestinationRefusal } from "./step-destination";
import {
  CONFIRM_ATTEMPT_PREFIX,
  CONFIRM_PICK_ATTEMPT_PREFIX,
  CONFIRM_ONLY_ATTEMPT_ID,
  CONFIRM_REGISTRATION_ATTEMPT_ID,
  CONFIRM_RESET_ATTEMPT_ID,
  CONFIRM_SHOWN_ATTEMPT_ID,
} from "../sign-in-fill-page";
import type { Runtime } from "./state";
import type { LiveDocument, Sender } from "./types";

type Fill = Extract<LoginStep, { kind: "fill" }>;
/** One fill of a verification page: ordinary fields, or an authenticator app's code alone. */
export type ConfirmPart = {
  step: Fill;
  /** The step's index in its route. */
  index: number;
  /** It types the authenticator app's code, made as it is typed. */
  code?: true;
  /**
   * The page may go on or send its form by itself once the value is in: a code, or a field the
   * recipe marks as advancing or submitting while it is typed.
   */
  goesOn?: true;
};

/**
 * What a step fills after the login (ADR 0035 amendment of 2026-12-31): its ordinary fields,
 * typed as a person types them also where that may send the page, and by itself the code of an
 * authenticator app, so neither keeps the other out.
 */
function partsOf(step: Fill, index: number): ConfirmPart[] {
  const goesOn = step.effect === "prepare" ? {} : { goesOn: true as const };
  const { event: _event, ...plain } = step;
  const typed: Fill = step.effect === "prepare" ? step : { ...plain, effect: "prepare" };
  const rest = fillOnlyStep(typed);
  const code = typed.fields.filter((field) => field.slot === TOTP_HANDLER_SLOT);
  return [
    ...(rest?.kind === "fill" ? [{ step: rest, index, ...goesOn }] : []),
    ...(code.length
      ? [{ step: { ...typed, fields: code }, index, code: true as const, goesOn: true as const }]
      : []),
  ];
}

/**
 * The fills on this path, by the recipe's variants: its first fill there and those that follow
 * it directly. No button is among them: that of a page that only confirms the person is no
 * recipe's step (`identity-press.ts`).
 */
export function confirmationSteps(recipe: LoginRecipe, path: string): ConfirmPart[][] {
  return passwordVariants(recipe).flatMap((_, variant) => {
    const steps = routeSteps(recipe, { route: "password", variant });
    const parts: ConfirmPart[] = [];
    let index = steps.findIndex((step) => step.path === path && step.kind === "fill");
    for (let step = steps[index]; step?.kind === "fill" && step.path === path;) {
      parts.push(...partsOf(step, index));
      index += 1;
      step = steps[index];
    }
    return parts.length ? [parts] : [];
  });
}

const slotsOf = (operation: LoginOperation) =>
  operation.step.kind === "fill" ? operation.step.fields.map((field) => field.slot) : [];

/**
 * The document may ask about only the currently delivered confirmation operation, or the fill
 * of a code sent to the person (`authorizeConfirmCode`), or a held login's code on another
 * origin of its site (`authorizeMovedCode`).
 */
export async function authorizeConfirmation(
  rt: Runtime,
  request: { token: string; attemptId: string; operationId: string },
  sender: Sender,
  destination?: URL,
): Promise<boolean | undefined> {
  const work = sender.tab?.id === undefined ? undefined : rt.confirmFill.work.get(sender.tab.id);
  const operation = work?.operation;
  if (!work || !operation || operation.attemptId !== request.attemptId)
    return (
      (await authorizeMovedCode(rt, request, sender, destination)) ??
      authorizeConfirmCode(rt, request, sender, destination)
    );
  if (sender.id !== browser.runtime.id) return false;
  if (
    senderDocumentOrigin(sender) === undefined ||
    !sender.documentId ||
    sender.frameId === undefined ||
    // `sender.url` keeps the URL the document loaded with, while a single-page site's
    // route to its verification shows only in the tab's URL; the account check reads that.
    work.live.token !== request.token ||
    operation.operationId !== request.operationId ||
    !sameLoginDocument(operation.document, {
      tabId: sender.tab!.id!,
      frameId: sender.frameId,
      documentId: sender.documentId,
      origin: senderDocumentOrigin(sender)!,
    }) ||
    Date.now() >= operation.expiresAt ||
    operation.step.kind !== "fill" ||
    operation.step.effect !== "prepare"
  )
    return false;
  const recipe = work.recipe;
  // This reads the vault anew. The checks below come right after it and use the metadata that a
  // managed browser holds from it; the page asks again just before it types.
  if (!work.reprompted || !recipe || !(await confirmPlan(rt, work, recipe, slotsOf(operation))))
    return false;
  if (
    destination &&
    (await accountDestinationRefusal(
      rt,
      {
        origin: work.live.document.origin,
        account: work.account,
        policyRevision: operation.policyRevision,
      },
      destination,
      () => heldSettings(rt),
    ))
  )
    return false;
  const latest = await confirmPlan(rt, work, recipe, slotsOf(operation), heldSettings);
  if (!latest?.fence() || work.operation !== operation || Date.now() >= operation.expiresAt)
    return false;
  if (!destination) work.authorized = operation;
  return true;
}

/**
 * How a confirmation fill ended: `filled` or `kept` when the page took the operation,
 * having changed a field or kept every value it found; `stopped` when it could not go on;
 * `asked` while its master password window is open; `claimed` when this document's fill
 * on this path already ran, as before a worker restart, and is never repeated; `code-page`
 * when the page shows none of the recipe's fields but one for a code sent to the person, as
 * where a site asks for it on the verification page's path: it is that code's page.
 */
export type ConfirmFillEnd = "filled" | "kept" | "stopped" | "asked" | "claimed" | "code-page";

export const registrationClaim = (live: LiveDocument) =>
  JSON.stringify(["registration", live.document]);

export const resetClaim = (live: LiveDocument) =>
  JSON.stringify(["reset", live.document, live.path]);

/**
 * The claim of a step's fill on the document and path: the login's or the press's own, and
 * one claim for a fill in a tab without Pateat's login, whether for the account the page
 * shows or for its only matching account, so neither fills a page the other filled, also
 * after a worker restart. A registration page's fill claims its document whatever its path, and
 * a password reset's its document and path.
 */
const claimOf = (work: ConfirmWork, recipe: LoginRecipe, { index, code }: ConfirmPart) =>
  work.shown === "registration"
    ? registrationClaim(work.live)
    : work.shown === "reset"
      ? resetClaim(work.live)
      : JSON.stringify([
          work.shown ? "shown" : work.id,
          work.live.document,
          work.live.path,
          recipe.id,
          index,
          ...(code ? ["code"] : []),
        ]);

/**
 * What the page must ask beside a text input for the Hidden field `fieldId` to go in as a
 * secret question's answer (ADR 0061 amendment of 2026-12-25): the question the person
 * confirmed for the field, else its name as one whole question, unless the name is only the
 * label of any secret question. The page compares it and types nothing otherwise.
 */
function hiddenQuestion(
  rt: Runtime,
  plan: NonNullable<Awaited<ReturnType<typeof confirmPlan>>>,
  fieldId: string,
): AskedQuestion | undefined {
  const found = detailOwner(rt, plan.account, plan.catalog);
  const settings = plan.snapshot.snapshot.settings;
  const question = found && confirmedQuestion(rt, settings, found.owner, plan.item, fieldId);
  if (question !== undefined) return { question };
  const name = plan.item.fields.find((field) => field.id === fieldId)?.name;
  return name && name.length <= 200 && !namesSecretAnswer(name) ? { whole: name } : undefined;
}

/**
 * Whether the page's card judgement names an input of `step` as a card's security code
 * (ADR 0035 amendment of 2026-12-25): a masked one looks like a password's, and the
 * account's password never goes into it.
 */
const fillsCardCode = async (rt: Runtime, work: ConfirmWork, step: Fill): Promise<boolean> =>
  (await rt.options.cardPage?.holdsCode(
    work.live.document,
    step.fields.map((field) => field.target),
  )) ?? false;

/**
 * Whether the page is no page of the recipe but asks for a code sent to the person: it showed
 * a code's field, and shows none of the fields `steps` fill, as the document says now.
 */
async function isCodePage(
  rt: Runtime,
  { live, pick }: ConfirmWork,
  steps: readonly ConfirmPart[],
): Promise<boolean> {
  // The person's **Fill** press hears that nothing went in.
  if (pick || !pageAsksForCode(rt, live)) return false;
  const targets = steps.flatMap(({ step }) => step.fields.map((field) => field.target));
  if (targets.length > OBSERVED_TARGETS_MAX) return false;
  const seen = v.safeParse(
    observationSchema,
    await send(rt, live, {
      type: "login.observe",
      path: live.path,
      targets,
      require: targets.map(() => "shown-input"),
    }).catch(() => undefined),
  );
  return (
    seen.success &&
    seen.output.path === live.path &&
    seen.output.targets.length === targets.length &&
    seen.output.targets.every((state) => state === "missing" || state === "unusable")
  );
}

/** Waits until the page shows the step's inputs. Why the fill stops when it does not. */
async function unready(
  rt: Runtime,
  work: ConfirmWork,
  step: Fill,
): Promise<ConfirmStop | undefined> {
  const ready = v.safeParse(
    awaitResultSchema,
    await send(rt, work.live, {
      type: "login.await",
      readiness: loginReadiness(step),
      timeoutMs: LOGIN_STEP_WAIT_MS,
    }).catch(() => undefined),
  );
  if (!confirmCurrent(rt, work)) return "changed";
  if (!ready.success) return "unreachable";
  return ready.output.ok ? undefined : "not-ready";
}

/**
 * What the page checks before an authenticator app's code goes in (ADR 0035 amendment of
 * 2026-12-31): whether a code sent to the person is awaited for its field, or after a press
 * that may have sent one, whose field was not told of yet; or that the page resets a password.
 */
function appCodeOf(
  rt: Runtime,
  { live, shown }: ConfirmWork,
): { awaited?: true } | { reset: true } {
  if (shown === "reset") return { reset: true };
  const { tabId, documentId } = live.document;
  const confirm = confirmCodeIn(rt, tabId)?.confirm;
  const awaited =
    confirm?.reason === "confirm-press" ||
    (confirm?.reason === "confirm-known" && !confirm.field) ||
    confirm?.field?.document.documentId === documentId;
  return awaited ? { awaited } : {};
}

type Found = NonNullable<Awaited<ReturnType<typeof confirmAccount>>>;
type Plan = NonNullable<Awaited<ReturnType<typeof confirmPlan>>>;
type Values = {
  slot: string;
  value: string;
  secret?: ReturnType<typeof loginSecretKind>;
  question?: AskedQuestion;
}[];

/** Reads what `step` types from the vault, or says why it types nothing. */
async function readValues(
  rt: Runtime,
  work: ConfirmWork,
  { step, code }: ConfirmPart,
  plan: Plan,
  values: Values,
  read: (fieldId: string, code?: true) => Promise<string | undefined>,
): Promise<ConfirmStop | undefined> {
  // Each read must end before the next may start.
  /* eslint-disable no-await-in-loop */
  for (const field of step.fields) {
    const reference = plan.binding.slots.find((entry) => entry.slot === field.slot);
    if (!reference) return "plan";
    const secret = code
      ? "otp"
      : loginSecretKind(plan.connection, plan.account.itemId, reference.fieldId);
    if (secret === "otp" && !code) return "value";
    // A registration page takes the one password twice, read once.
    const same = plan.binding.slots.find((entry) => entry.fieldId === reference.fieldId);
    const value =
      values.find((entry) => entry.slot === same?.slot)?.value ??
      (await read(reference.fieldId, code));
    if (!value) return "value";
    if (!confirmCurrent(rt, work)) return "changed";
    // An identifier its split inputs cannot take never reaches the page (ADR 0089).
    if (field.split && !splitIdentifier(value, field.split)) return "value";
    // Only its question named this field, so the page checks that in any input.
    const ask = answerAsk(work, field.slot);
    if (ask) {
      const answer = detailValue("secret-answer", undefined, value);
      if (answer === undefined) return "value";
      values.push({ slot: field.slot, value: answer, secret: "answer", question: ask });
      continue;
    }
    const question = secret === "hidden" ? hiddenQuestion(rt, plan, reference.fieldId) : undefined;
    values.push({
      slot: field.slot,
      value,
      ...(secret ? { secret } : {}),
      ...(question ? { question } : {}),
    });
  }
  /* eslint-enable no-await-in-loop */
  return undefined;
}

/**
 * How often an authenticator app's code is read for one fill: once more when the checks after
 * the first read took as long as an operation may.
 */
const CODE_READS = 2;

/**
 * Fills one part of the page. Undefined when it could not start, so another may; a part that
 * claimed the page and failed is `stopped`. `work.stoppedAt` says why.
 */
async function fillPart(
  rt: Runtime,
  work: ConfirmWork,
  recipe: LoginRecipe,
  found: Found,
  part: ConfirmPart,
  /** Nothing else is filled on the page, which may then only confirm the person. */
  alone: boolean,
): Promise<"filled" | "kept" | "stopped" | "code-page" | undefined> {
  const { step, index } = part;
  const stop = (at: ConfirmStop) => {
    work.stoppedAt = at;
    return "stopped" as const;
  };
  const skip = (at: ConfirmStop) => void stop(at);
  const slots = step.fields.map((field) => field.slot);
  const { tabId } = work.live.document;
  // A page that sent itself with the value and shows again gets it once more only when the
  // person asks, whatever it says.
  const key = part.goesOn && typedKey(work, slots);
  if (key && !work.pick && typedBefore(rt, tabId, key)) {
    if (!part.code) await identityAgain(rt, work, async () => !(await unready(rt, work, step)));
    return skip("typed");
  }
  delete work.answer;
  let plan = await confirmPlan(rt, work, recipe, slots);
  // No question names the field of an authenticator app's code.
  if (!plan && !part.code && work.shown !== "registration" && confirmCurrent(rt, work)) {
    const answer = await findAnswer(rt, work, recipe, step, found, () => unready(rt, work, step));
    if (answer !== "found") return skip(confirmCurrent(rt, work) ? answer : "changed");
    plan = await confirmPlan(rt, work, recipe, slots);
  }
  if (!plan) return skip(confirmCurrent(rt, work) ? "plan" : "changed");
  const waits = await unready(rt, work, step);
  if (waits) return skip(waits);
  if (await fillsCardCode(rt, work, step)) return skip("card-code");
  if (!confirmCurrent(rt, work)) return stop("changed");
  if (!(await claimConfirm(rt, work, claimOf(work, recipe, part)))) return stop("claim");
  const noted = key ? await noteTyped(rt, work, key, part.code === true) : undefined;
  if (noted === "full") return stop("claim");
  let typed = false;
  // The person's press may replace a value Pateat put in the page; a login's may not.
  const attemptId =
    work.shown === "registration"
      ? CONFIRM_REGISTRATION_ATTEMPT_ID
      : work.shown === "reset"
        ? CONFIRM_RESET_ATTEMPT_ID
        : work.shown === "only"
          ? CONFIRM_ONLY_ATTEMPT_ID
          : work.shown
            ? CONFIRM_SHOWN_ATTEMPT_ID
            : (work.pick ? CONFIRM_PICK_ATTEMPT_PREFIX : CONFIRM_ATTEMPT_PREFIX) + work.id;
  const values: Values = [];
  const forget = () => {
    for (const value of values) value.value = "";
    values.length = 0;
  };
  let account: { username: string } | undefined;
  let press: Exclude<Awaited<ReturnType<typeof preparePress>>, "refused">;
  let answered: v.SafeParseResult<typeof executionResultSchema> | undefined;
  const read = (fieldId: string, code?: true) =>
    readAfterLogin(
      rt,
      {
        account: plan.account,
        connection: plan.connection,
        fieldId,
        ...(code ? { code } : {}),
      },
      attemptId,
      () => (confirmCurrent(rt, work) ? work.live : undefined),
    );
  const readUsername = async () => {
    const username = loginUsernameFieldId(plan.connection, plan.account.itemId);
    const value = username && (await read(username));
    if (value) account = { username: value };
  };
  try {
    // A code is read last, as a login's is (ADR 0093): the time it holds runs from then on.
    if (part.code) await readUsername();
    let aged = true;
    /* eslint-disable no-await-in-loop */
    for (let round = 1; aged; round += 1) {
      if (round > CODE_READS) return stop("value");
      forget();
      const readAt = Date.now();
      const missing = await readValues(rt, work, part, plan, values, read);
      if (missing) return stop(missing);
      if (!part.code) await readUsername();
      if (!confirmCurrent(rt, work)) return stop("changed");
      // A page that asks for a code is the person's to send. Any other value is read once, so
      // this asks and claims once.
      if (!part.code) {
        const prepared = await preparePress(rt, work, plan, step, values, {
          alone,
          goesOn: part.goesOn === true,
        });
        if (prepared === "refused") return stop("value");
        press = prepared;
      }
      const latest = await confirmPlan(rt, work, recipe, slots);
      // The later plan read everything again, so a sync since the earlier one is no change.
      if (!latest || !sameAuthority(plan, latest) || !latest.fence()) return stop("changed");
      aged = part.code === true && Date.now() - readAt >= LOGIN_OPERATION_MS;
    }
    /* eslint-enable no-await-in-loop */
    // The operation's time starts after these checks, as a login step's does: they may have
    // waited for a sync, and a managed vault's reads for those of other tabs (ADR 0093
    // amendment of 2026-12-30).
    const operation: LoginOperation = {
      version: 1,
      attemptId,
      operationId: newId(),
      document: work.live.document,
      policyRevision: work.policyRevision!,
      stepIndex: index,
      step,
      signInFill: true,
      expiresAt: Date.now() + LOGIN_OPERATION_MS,
    };
    work.operation = operation;
    press?.typing();
    const response = v.safeParse(
      executionResultSchema,
      await send(rt, work.live, {
        type: "login.execute",
        operation,
        values,
        ...(part.code ? { appCode: appCodeOf(rt, work) } : {}),
        ...(part.goesOn ? { goesOn: true } : {}),
        ...(account ? { account } : {}),
      }).catch(() => undefined),
    );
    answered = response;
    const authorized = work.authorized === operation;
    typed = response.success ? response.output.mutation !== "none" : authorized;
    // A page that goes on by itself once the value is in may be gone before it answers, or as
    // the last key of its keypad is pressed.
    const left =
      part.goesOn && authorized && (!response.success || response.output.reason === "submitted");
    // Such a page sends the value itself, so its button is not pressed as well. One that took
    // only a part of the value was sent nothing.
    if (left || (part.goesOn && typed && response.success && response.output.ok))
      await press?.sent();
    if (left) return "filled";
    const ok =
      response.success &&
      response.output.ok &&
      response.output.operationId === operation.operationId &&
      response.output.documentId === work.live.document.documentId;
    if (!confirmCurrent(rt, work) && !(ok && part.goesOn)) return stop("changed");
    // The page asks for a code sent to the person here: that code's own wait goes on.
    if (response.success && response.output.detail === "code-sent" && !work.pick)
      return "code-page";
    // The evaluation rows are logged when the fill settles (`settleConfirmFill`).
    if (!ok) return stop("delivery");
    if (response.output.mutation === "none") return "kept";
    if (!part.goesOn)
      await press?.run(values[0]?.value ?? "", operation.expiresAt, account?.username);
    return "filled";
  } catch (error) {
    // A remote vault did not give a value: nothing went to the page.
    if (!(error instanceof RemoteReadError)) throw error;
    return stop(confirmCurrent(rt, work) ? "value" : "changed");
  } finally {
    await press?.done(answered, work.operation !== undefined && work.authorized === work.operation);
    forget();
    if (key && noted === "new" && !typed) await forgetTyped(rt, tabId, key);
    if (account) account.username = "";
    delete work.operation;
    delete work.authorized;
  }
}

// Variants are alternatives; reads and claims must stop before another can act.
/* eslint-disable no-await-in-loop */
export async function fillConfirmation(
  rt: Runtime,
  work: ConfirmWork,
  recipe: LoginRecipe,
): Promise<ConfirmFillEnd> {
  work.recipe = recipe;
  work.live.state = "watching";
  const registers = work.shown === "registration";
  work.live.reason = registers ? "registration-fill" : "confirm-fill";
  const variants = confirmationSteps(recipe, work.live.path);
  const steps = variants.flat();
  const stop = (at: ConfirmStop) => {
    work.stoppedAt = at;
    return "stopped" as const;
  };
  // Nothing to fill on this path: no account is read and no window opens for it.
  if (!steps.length) return stop("no-step");
  if (steps.some((part) => hasConfirmClaim(rt, claimOf(work, recipe, part)))) return "claimed";
  // It authorizes no value: each step's plan below reads the vault again.
  const found = await confirmAccount(rt, work, heldSettings);
  if (!found) return stop("account");
  const reprompted = await confirmReprompt(rt, work, found);
  if (reprompted !== true) return reprompted || stop("reprompt");
  work.reprompted = true;
  if (found.scope !== undefined) work.scopeMark = found.scope;
  work.policyRevision = found.snapshot.snapshot.revision;
  if (found.connection.snapshotId !== undefined) work.snapshotId = found.connection.snapshotId;
  for (const parts of variants) {
    let end: "filled" | "kept" | undefined;
    for (const part of parts) {
      const done = await fillPart(rt, work, recipe, found, part, parts.length === 1);
      if (done === "stopped" || done === "code-page") return end ?? done;
      if (done && end !== "filled") end = done;
    }
    if (end) return end;
  }
  // Every step was skipped: the last step's reason stands.
  return !registers &&
    (work.stoppedAt === "not-ready" || work.stoppedAt === "typed") &&
    (await isCodePage(rt, work, steps))
    ? "code-page"
    : "stopped";
}

/* eslint-enable no-await-in-loop */
