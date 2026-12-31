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
import { claimConfirm, hasConfirmClaim, type ConfirmStop, type ConfirmWork } from "./confirm-state";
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
import { pageAsksForCode } from "./confirm-code-wait";
import { preparePress } from "./identity-press";
import { heldSettings } from "./plan-2";
import { OBSERVED_TARGETS_MAX } from "./sign-in-fill";
import { accountDestinationRefusal } from "./step-destination";
import {
  CONFIRM_ATTEMPT_PREFIX,
  CONFIRM_PICK_ATTEMPT_PREFIX,
  CONFIRM_ONLY_ATTEMPT_ID,
  CONFIRM_REGISTRATION_ATTEMPT_ID,
  CONFIRM_SHOWN_ATTEMPT_ID,
} from "../sign-in-fill-page";
import type { Runtime } from "./state";
import type { LiveDocument, Sender } from "./types";

type Fill = Extract<LoginStep, { kind: "fill" }>;
/**
 * A safe fill on this path; no button, keypad, code or effectful input is executable. The button
 * of a page that only confirms the person is no recipe's step (`identity-press.ts`).
 */
export function confirmationSteps(
  recipe: LoginRecipe,
  path: string,
): { step: Fill; index: number }[] {
  return passwordVariants(recipe).flatMap((_, variant) => {
    const steps = routeSteps(recipe, { route: "password", variant });
    const index = steps.findIndex((step) => step.path === path && step.kind === "fill");
    const first = steps[index];
    const step = first && fillOnlyStep(first);
    return step?.kind === "fill" && step.effect === "prepare" ? [{ step, index }] : [];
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
    operation.step.effect !== "prepare" ||
    operation.step.fields.some((field) => field.keypad || field.slot === "totp")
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
  return (
    latest !== undefined &&
    latest.fence() &&
    work.operation === operation &&
    Date.now() < operation.expiresAt
  );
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

/**
 * The claim of a step's fill on the document and path: the login's or the press's own, and
 * one claim for a fill in a tab without Pateat's login, whether for the account the page
 * shows or for its only matching account, so neither fills a page the other filled, also
 * after a worker restart. A registration page's fill claims its document whatever its path.
 */
const claimOf = (work: ConfirmWork, recipe: LoginRecipe, index: number) =>
  work.shown === "registration"
    ? registrationClaim(work.live)
    : JSON.stringify([
        work.shown ? "shown" : work.id,
        work.live.document,
        work.live.path,
        recipe.id,
        index,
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
  steps: readonly { step: Fill }[],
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
  const steps = confirmationSteps(recipe, work.live.path);
  const stop = (at: ConfirmStop) => {
    work.stoppedAt = at;
    return "stopped" as const;
  };
  // Nothing to fill on this path: no account is read and no window opens for it.
  if (!steps.length) return stop("no-step");
  if (steps.some(({ index }) => hasConfirmClaim(rt, claimOf(work, recipe, index))))
    return "claimed";
  // It authorizes no value: each step's plan below reads the vault again.
  const found = await confirmAccount(rt, work, heldSettings);
  if (!found) return stop("account");
  const reprompted = await confirmReprompt(rt, work, found);
  if (reprompted !== true) return reprompted || stop("reprompt");
  work.reprompted = true;
  if (found.scope !== undefined) work.scopeMark = found.scope;
  work.policyRevision = found.snapshot.snapshot.revision;
  if (found.connection.snapshotId !== undefined) work.snapshotId = found.connection.snapshotId;
  for (const { step, index } of steps) {
    const slots = step.fields.map((field) => field.slot);
    delete work.answer;
    let plan = await confirmPlan(rt, work, recipe, slots);
    if (!plan && !registers && confirmCurrent(rt, work)) {
      const answer = await findAnswer(rt, work, recipe, step, found, () => unready(rt, work, step));
      if (answer !== "found") {
        stop(confirmCurrent(rt, work) ? answer : "changed");
        continue;
      }
      plan = await confirmPlan(rt, work, recipe, slots);
    }
    if (!plan) {
      stop(confirmCurrent(rt, work) ? "plan" : "changed");
      continue;
    }
    const waits = await unready(rt, work, step);
    if (waits) {
      stop(waits);
      continue;
    }
    if (await fillsCardCode(rt, work, step)) {
      stop("card-code");
      continue;
    }
    if (!confirmCurrent(rt, work)) return stop("changed");
    if (!(await claimConfirm(rt, work, claimOf(work, recipe, index)))) return stop("claim");
    // The person's press may replace a value Pateat put in the page; a login's may not.
    const attemptId = registers
      ? CONFIRM_REGISTRATION_ATTEMPT_ID
      : work.shown === "only"
        ? CONFIRM_ONLY_ATTEMPT_ID
        : work.shown
          ? CONFIRM_SHOWN_ATTEMPT_ID
          : (work.pick ? CONFIRM_PICK_ATTEMPT_PREFIX : CONFIRM_ATTEMPT_PREFIX) + work.id;
    const values: {
      slot: string;
      value: string;
      secret?: ReturnType<typeof loginSecretKind>;
      question?: AskedQuestion;
    }[] = [];
    let account: { username: string } | undefined;
    let press: Exclude<Awaited<ReturnType<typeof preparePress>>, "refused">;
    let answered: v.SafeParseResult<typeof executionResultSchema> | undefined;
    const read = (fieldId: string) =>
      readAfterLogin(
        rt,
        { account: plan.account, connection: plan.connection, fieldId },
        attemptId,
        () => (confirmCurrent(rt, work) ? work.live : undefined),
      );
    try {
      for (const field of step.fields) {
        const reference = plan.binding.slots.find((entry) => entry.slot === field.slot);
        if (!reference) return stop("plan");
        const secret = loginSecretKind(plan.connection, plan.account.itemId, reference.fieldId);
        if (secret === "otp") return stop("value");
        // A registration page takes the one password twice, read once.
        const same = plan.binding.slots.find((entry) => entry.fieldId === reference.fieldId);
        const value =
          values.find((entry) => entry.slot === same?.slot)?.value ??
          (await read(reference.fieldId));
        if (!value) return stop("value");
        if (!confirmCurrent(rt, work)) return stop("changed");
        // An identifier its split inputs cannot take never reaches the page (ADR 0089).
        if (field.split && !splitIdentifier(value, field.split)) return stop("value");
        // Only its question named this field, so the page checks that in any input.
        const ask = answerAsk(work, field.slot);
        if (ask) {
          const answer = detailValue("secret-answer", undefined, value);
          if (answer === undefined) return stop("value");
          values.push({ slot: field.slot, value: answer, secret: "answer", question: ask });
          continue;
        }
        const question =
          secret === "hidden" ? hiddenQuestion(rt, plan, reference.fieldId) : undefined;
        values.push({
          slot: field.slot,
          value,
          ...(secret ? { secret } : {}),
          ...(question ? { question } : {}),
        });
      }
      const username = loginUsernameFieldId(plan.connection, plan.account.itemId);
      if (username) {
        const value = await read(username);
        if (!confirmCurrent(rt, work)) return stop("changed");
        if (value) account = { username: value };
      }
      const prepared = await preparePress(rt, work, plan, step, values);
      if (prepared === "refused") return stop("value");
      press = prepared;
      const latest = await confirmPlan(rt, work, recipe, slots);
      // The later plan read everything again, so a sync since the earlier one is no change.
      if (!latest || !sameAuthority(plan, latest) || !latest.fence()) return stop("changed");
      // The operation's time starts after these checks, as a login step's does: they may have
      // waited for a sync, and a managed vault's reads for those of other tabs (ADR 0093
      // amendment of 2026-12-30).
      const operation: LoginOperation = {
        version: 1,
        attemptId,
        operationId: newId(),
        document: work.live.document,
        policyRevision: work.policyRevision,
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
          ...(account ? { account } : {}),
        }).catch(() => undefined),
      );
      answered = response;
      if (!confirmCurrent(rt, work)) return stop("changed");
      const ok =
        response.success &&
        response.output.ok &&
        response.output.operationId === operation.operationId &&
        response.output.documentId === work.live.document.documentId;
      // The evaluation rows are logged when the fill settles (`settleConfirmFill`).
      if (!ok) return stop("delivery");
      if (response.output.mutation === "none") return "kept";
      await press?.run(values[0]?.value ?? "", operation.expiresAt, account?.username);
      return "filled";
    } catch (error) {
      // A remote vault did not give a value: nothing went to the page.
      if (!(error instanceof RemoteReadError)) throw error;
      return stop(confirmCurrent(rt, work) ? "value" : "changed");
    } finally {
      await press?.done(answered);
      for (const value of values) value.value = "";
      if (account) account.username = "";
      delete work.operation;
    }
  }
  // Every step was skipped: the last step's reason stands.
  return !registers && work.stoppedAt === "not-ready" && (await isCodePage(rt, work, steps))
    ? "code-page"
    : "stopped";
}

/* eslint-enable no-await-in-loop */
