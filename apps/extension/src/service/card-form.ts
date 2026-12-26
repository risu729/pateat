import {
  cardFormResultFits,
  maskedCardFormRequest,
  type CardFormAbstention,
  type CardFormRequest,
  type CardFormResult,
  type GenerationOutputRejection,
  type GenerationUnavailableReason,
} from "@pateat/contracts";
import type { ServiceConnection } from "./runtime";
import type { ServiceTransport, TransportFailure } from "./transport";

/** What the worker makes of a card judgement (ADR 0035 amendment of 2026-12-11). */
export type CardFormOutcome =
  | ({ outcome: "judged" } & Pick<
      Extract<CardFormResult, { status: "judged" }>,
      "purpose" | "details" | "frames"
    >)
  | { outcome: "abstained"; reason: CardFormAbstention }
  /** The model was not called: the owner's daily count, a spend stop, no credential… */
  | { outcome: "unavailable"; reason: GenerationUnavailableReason }
  | {
      outcome: "failed";
      reason:
        | Extract<CardFormResult, { status: "failed" }>["error"]
        | TransportFailure
        | "timeout"
        | "device-rejected";
      /**
       * For `invalid-output`, which check refused the model's answer, as a code: the
       * card judgement's own (`parts`, `format`…), `json`, or `schema:` and the first
       * issue of the output format.
       */
      rejection?: string;
    }
  /** No paired service, and no key of this device's own to judge with (ADR 0040). */
  | { outcome: "skipped"; reason: "not-connected" };

/** Which check refused the model's answer, as the `card.form` line's code. */
const rejectionCode = (rejection: GenerationOutputRejection) =>
  rejection.check === "plan"
    ? rejection.reason
    : rejection.check === "json"
      ? "json"
      : `schema:${rejection.issue}`;

/**
 * The extension side of `POST /v1/card-forms` (ADR 0035 amendment of 2026-12-11): one
 * document of a payment page, long numbers in its locators hidden, goes to the paired
 * service with the device credential, and
 * with the device's own key to Anthropic in the calls the service hands over; unpaired, a
 * device with its own key runs the same route itself (ADR 0040). The service keeps nothing
 * but its request log row, so the worker keeps the answer.
 */
export function createCardFormService(options: {
  service: { connection(): Promise<ServiceConnection | undefined> };
  transport: Pick<ServiceTransport, "judgeCardForm">;
}) {
  const { service, transport } = options;
  return {
    async judge(request: CardFormRequest): Promise<CardFormOutcome> {
      const connection = await service.connection().catch(() => undefined);
      if (!connection || connection.rejected)
        return { outcome: "skipped", reason: "not-connected" };
      const answer = await transport.judgeCardForm(
        connection.origin,
        connection.credential,
        maskedCardFormRequest(request),
      );
      if (answer.kind === "rejected") return { outcome: "failed", reason: "device-rejected" };
      if (answer.kind === "failed") return { outcome: "failed", reason: answer.error };
      const { result } = answer;
      if (result.status === "judged") {
        // Kept only when it names the request's own inputs and frames, each once, frames
        // only for a top document, and a `same-site` frame only of the page's site.
        if (!cardFormResultFits(request, result))
          return { outcome: "failed", reason: "unexpected-response" };
        return {
          outcome: "judged",
          purpose: result.purpose,
          details: result.details,
          ...(result.frames ? { frames: result.frames } : {}),
        };
      }
      if (result.status === "abstained") return { outcome: "abstained", reason: result.reason };
      if (result.status === "failed")
        return {
          outcome: "failed",
          reason: result.error,
          ...(result.rejection ? { rejection: rejectionCode(result.rejection) } : {}),
        };
      // A model call reaches here only when the transport makes no device calls.
      if (result.status === "model-call")
        return { outcome: "failed", reason: "unexpected-response" };
      return { outcome: "unavailable", reason: result.reason };
    },
  };
}
