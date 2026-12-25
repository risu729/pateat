import type {
  CardChoiceAbstention,
  CardChoiceRequest,
  CardChoiceResult,
  GenerationUnavailableReason,
} from "@pateat/contracts";
import type { ServiceConnection } from "./runtime";
import type { ServiceTransport, TransportFailure } from "./transport";

/** What the worker makes of a card choice (ADR 0035, second card amendment of 2026-12-25). */
export type CardChoiceOutcome =
  | { outcome: "chosen"; card: string }
  | { outcome: "abstained"; reason: CardChoiceAbstention }
  | { outcome: "unavailable"; reason: GenerationUnavailableReason }
  | {
      outcome: "failed";
      reason:
        | Extract<CardChoiceResult, { status: "failed" }>["error"]
        | TransportFailure
        | "timeout"
        | "device-rejected";
    }
  /** No paired service, and no key of this device's own to ask with (ADR 0040). */
  | { outcome: "skipped"; reason: "not-connected" };

/**
 * The extension side of `POST /v1/card-choices`, on the paths of the card judgement
 * (`card-form.ts`): the paired service, with the device's own key where it has one, or that
 * key alone. A card is taken only when its ID is one of the request's.
 */
export function createCardChoiceService(options: {
  service: { connection(): Promise<ServiceConnection | undefined> };
  transport: Pick<ServiceTransport, "judgeCardChoice">;
}) {
  return {
    async choose(request: CardChoiceRequest): Promise<CardChoiceOutcome> {
      const connection = await options.service.connection().catch(() => undefined);
      if (!connection || connection.rejected)
        return { outcome: "skipped", reason: "not-connected" };
      const answer = await options.transport.judgeCardChoice(
        connection.origin,
        connection.credential,
        request,
      );
      if (answer.kind === "rejected") return { outcome: "failed", reason: "device-rejected" };
      if (answer.kind === "failed") return { outcome: "failed", reason: answer.error };
      const { result } = answer;
      switch (result.status) {
        case "chosen":
          return request.cards.some((card) => card.id === result.card)
            ? { outcome: "chosen", card: result.card }
            : { outcome: "failed", reason: "unexpected-response" };
        case "abstained":
          return { outcome: "abstained", reason: result.reason };
        case "failed":
          return { outcome: "failed", reason: result.error };
        case "unavailable":
          return { outcome: "unavailable", reason: result.reason };
        // A model call reaches here only when the transport makes no device calls.
        case "model-call":
          return { outcome: "failed", reason: "unexpected-response" };
      }
    },
  };
}
