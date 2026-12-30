import type * as v from "valibot";
import { cardHints } from "../page/card-hints";
import { codeDestination, shownDestination } from "../page/code-destination";
import { emailCodeChoice, mailShown } from "../page/email-code-choice";
import { askedQuestion } from "../page/question";
import { writable } from "../page/target-state";
import { matches, pagePath } from "./content-dom";
import type { commandSchema } from "./wire/commands";
import type { DestinationOption } from "./wire/results";

// The worker's questions about one element of the page, answered at once with an index or
// fixed words: never a text of the page.

type Command = v.InferOutput<typeof commandSchema>;
type Question = Extract<
  Command,
  { type: "login.detail.question" | "login.detail.card" | "login.destination.option" }
>;

/** Whether `command` is one {@link pageAnswer} answers. */
export const asksPage = (command: Command): command is Question =>
  command.type === "login.detail.question" ||
  command.type === "login.detail.card" ||
  command.type === "login.destination.option";

/** The answer; as for an element the page does not show once the login is `cancelled`. */
export function pageAnswer(command: Question, cancelled: boolean): object {
  const here = !cancelled && pagePath() === command.path;
  if (command.type === "login.destination.option") {
    const { username } = command;
    delete command.username;
    const read = () => {
      if (command.emailCodeChoice) {
        const choice = emailCodeChoice(document, command.target, {
          strict: command.emailCodeStrict === true,
        });
        return choice && !("miss" in choice) ? mailShown(choice, username) : undefined;
      }
      const page = codeDestination(document, command.target);
      return page && !("miss" in page) ? shownDestination(document, page, username) : undefined;
    };
    const shown = here ? read() : undefined;
    const answer: DestinationOption = shown ? { ok: true, ...shown } : { ok: false };
    return answer;
  }
  const found = here ? matches(command.target) : [];
  const input = found.length === 1 ? found[0] : undefined;
  if (command.type === "login.detail.question") {
    const index = writable(input) ? askedQuestion(input, command.names) : undefined;
    return index === undefined ? { ok: true } : { ok: true, index };
  }
  // Only the hint tokens leave the document, never the page's text (ADR 0061).
  return writable(input)
    ? { ok: true, ...cardHints(input, document.title) }
    : { ok: true, last4: [], brands: [] };
}
