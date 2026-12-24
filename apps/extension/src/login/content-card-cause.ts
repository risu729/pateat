import type {
  CardDocumentCause,
  CardDocumentCheck,
  CardFillCommand,
  CardFillInput,
} from "./card-fill-wire";

/** An input's name in the log: its card detail, and its part when it has one. */
export const inputName = (input: CardFillInput) =>
  input.part === undefined ? input.field : `${input.field}:${input.part}`;

/** Which check failed, and at which input of the command when one did. */
export type Miss = { check?: CardDocumentCheck | undefined; at?: number | undefined };

/** A document's cause of failure at `stage`, by the check and input `miss` names. */
export function causeOf(
  command: CardFillCommand,
  stage: CardDocumentCause["stage"],
  miss: Miss | undefined,
  typed?: number,
): CardDocumentCause {
  const input = miss?.at === undefined ? undefined : command.inputs[miss.at];
  return {
    stage,
    ...(input && { input: inputName(input) }),
    ...(miss?.check && { check: miss.check }),
    ...(typed !== undefined && { typed }),
  };
}
