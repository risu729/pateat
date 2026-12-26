import type { CardFormRequest, CardFormResult, DeviceModel } from "@pateat/contracts";
import {
  cardFormInstructions,
  cardFormPromptVersion,
  createCardFormJudge,
  outputRejection,
} from "@pateat/inference";
import type { GenerationBackend, UnsentRequest } from "./backend";
import { utcDayStart } from "./generate/policy";
import {
  answerUnsent,
  failed,
  failureOf,
  modelCall,
  roleConfig,
  unavailable,
} from "./generate/responses";

// The card judgement of a payment page (ADR 0035 amendment of 2026-12-11): one document's
// card inputs and, for the tab's top document, its frames' roles. No recipe is read or
// written; the device keeps the answer.

/**
 * The owner's card judgements per UTC day, wherever the page was judged (ADR 0035's
 * amendment of 2026-12-11; 100 until the owner asked for much looser daily limits on
 * 2026-12-24): about $14 a day at 1.4 cents a page.
 */
export const CARD_FORM_JUDGEMENTS_PER_DAY = 1_000;

/**
 * What a request that counts as one of the day's card judgements checks and writes around
 * its first model call: a card judgement, or a card choice (`card-choice.ts`).
 */
export const cardJudgementCount = (
  backend: Pick<GenerationBackend, "cardFormsSince" | "recordCardForm">,
  device: DeviceModel | undefined,
) => ({
  gate: async (now: number) =>
    !device?.responses.length &&
    (await backend.cardFormsSince(utcDayStart(now))) >= CARD_FORM_JUDGEMENTS_PER_DAY
      ? ("card-form-limit" as const)
      : undefined,
  // Earlier days' counts decide nothing any more.
  beforeSend: (now: number) => backend.recordCardForm(now, utcDayStart(now)),
});

/**
 * `POST /v1/card-forms`. A request over the owner's daily count of card judgements is
 * answered `card-form-limit` without a model call. The count is of requests, each counted
 * once just before its first model call, whatever fallbacks it made. A device's own key
 * (ADR 0040) sends its request again with each call's response: only its first pass, with
 * none yet, is checked, so a request the device has paid calls for is never refused for the
 * count. Every call goes to Claude: Clef answers only sign-in forms (ADR 0083).
 */
export async function judgeCardForm(
  backend: GenerationBackend,
  request: CardFormRequest,
): Promise<CardFormResult> {
  const { document, observation, frames } = request;
  // What the request log keeps of the request, sent or not (ADR 0012): the description the
  // device made, every number of it already hidden (`cardFormRequestSchema`).
  const logged = {
    role: "card-form",
    promptVersion: await cardFormPromptVersion(),
    origin: observation.origin,
    path: observation.path,
    request: {
      instructions: cardFormInstructions,
      document,
      observation,
      ...(frames ? { frames } : {}),
    },
  } satisfies UnsentRequest;
  if (!observation.complete) return answerUnsent(backend, logged, failed("incomplete-observation"));

  const call = await backend.call({
    ...logged,
    device: request.deviceModel,
    ...cardJudgementCount(backend, request.deviceModel),
    invoke: (model) =>
      createCardFormJudge({ model, ...roleConfig })({
        document,
        observation,
        ...(frames ? { frames } : {}),
      }),
    logValue: (value) => value,
  });
  if (call.status === "unavailable") return answerUnsent(backend, logged, unavailable(call.reason));
  if (call.status === "device-call") return modelCall(call);
  const { outcome } = call;
  if (outcome.status === "failed") {
    const rejection = outputRejection(outcome);
    const answer = { ...failed(failureOf(outcome.error)), ...(rejection ? { rejection } : {}) };
    // A request the role refused locally, as one too large, was never sent.
    return outcome.calls === 0 ? answerUnsent(backend, logged, answer) : answer;
  }
  if (outcome.status === "abstained")
    return {
      version: 1,
      status: "abstained",
      reason:
        outcome.reason === "no-card-form" ||
        outcome.reason === "ambiguous" ||
        outcome.reason === "unsafe-instructions"
          ? outcome.reason
          : "insufficient-evidence",
    };
  // Why a bank account's digits were left out is for the request log alone.
  const { accountDropped: _dropped, ...judgement } = outcome.value;
  return { version: 1, status: "judged", ...judgement };
}
