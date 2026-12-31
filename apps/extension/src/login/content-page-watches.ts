import type * as v from "valibot";
import { createBirthDateWatch } from "./content-birth-date";
import { createChoiceCode } from "./content-choice-code";
import { createConfirmCode } from "./content-confirm-code";
import { createPageMoneyWatch } from "./content-page-money";
import type { readySchema } from "./wire";

/**
 * What a top document watches of a page after the login. The worker's answer to its
 * announcement asks for a code sent to the person (`createConfirmCode`), also during a login one
 * that is chosen, not typed (`createChoiceCode`), and whether the page may move money
 * (`createPageMoneyWatch`), and a command of its own for a page that asks only for the birth
 * date (`createBirthDateWatch`).
 */
export function createPageWatches(
  context: { token: string; readonly cancelled: boolean },
  { top }: { top?: boolean | undefined } = {},
) {
  const code = createConfirmCode(context, { top });
  const choice = createChoiceCode(context, { top });
  const money = createPageMoneyWatch(top);
  const birthDate = createBirthDateWatch(context, top);
  return {
    age: code.age,
    choose: choice.choose,
    /** A login signed in here: looks for a page that asks for the birth date. */
    signedIn: birthDate.look,
    /** Takes the worker's answer to the document announced on `path`. */
    answered(answer: v.InferOutput<typeof readySchema>, path: string | undefined): void {
      code.answered(answer.codes, path);
      choice.answered(answer.choices);
      money.answered(answer.pageMoney);
    },
    stop(): void {
      code.stop();
      choice.stop();
      money.stop();
      birthDate.stop();
    },
  };
}
