import type { CardChoiceRequest, CardChoiceResult } from "@pateat/contracts";
import {
  cardChoiceInput,
  cardChoiceInstructions,
  cardChoicePromptVersion,
  createCardChoiceJudge,
  outputRejection,
} from "@pateat/inference";
import type { GenerationBackend, UnsentRequest } from "./backend";
import { cardJudgementCount } from "./card-form";
import {
  answerUnsent,
  failed,
  failureOf,
  modelCall,
  roleConfig,
  unavailable,
} from "./generate/responses";

/**
 * `POST /v1/card-choices` (ADR 0035, second card amendment of 2026-12-25): the card of a
 * card verification form, chosen by the vault items' names when they decide nothing on the
 * device. It counts as one of the owner's card judgements of the UTC day, over whose limit
 * it answers `card-form-limit` without a call. Every call goes to Claude. Nothing is stored
 * but the request log's row, which holds the names as they were sent; its path is `/`, as
 * the request names no page. The device keeps the answer.
 */
export async function judgeCardChoice(
  backend: GenerationBackend,
  request: CardChoiceRequest,
): Promise<CardChoiceResult> {
  const { origin, login, cards } = request;
  const logged = {
    role: "card-choice",
    promptVersion: await cardChoicePromptVersion(),
    origin,
    path: "/",
    request: {
      instructions: cardChoiceInstructions,
      observation: cardChoiceInput({ origin, login, cards }),
    },
  } satisfies UnsentRequest;
  const call = await backend.call({
    ...logged,
    device: request.deviceModel,
    ...cardJudgementCount(backend, request.deviceModel),
    invoke: (model) => createCardChoiceJudge({ model, ...roleConfig })({ origin, login, cards }),
    logValue: (value) => value,
  });
  if (call.status === "unavailable") return answerUnsent(backend, logged, unavailable(call.reason));
  if (call.status === "device-call") return modelCall(call);
  const { outcome } = call;
  if (outcome.status === "failed") {
    const rejection = outputRejection(outcome);
    // The most and longest names a request may hold stay below the input limit, so each
    // failure here is of a call, which logged its own row.
    return { ...failed(failureOf(outcome.error)), ...(rejection ? { rejection } : {}) };
  }
  if (outcome.status === "abstained")
    return {
      version: 1,
      status: "abstained",
      reason:
        outcome.reason === "ambiguous" || outcome.reason === "unsafe-instructions"
          ? outcome.reason
          : "no-match",
    };
  return { version: 1, status: "chosen", card: outcome.value.card };
}
