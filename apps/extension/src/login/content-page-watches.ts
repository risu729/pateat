import type * as v from "valibot";
import { createChoiceCode } from "./content-choice-code";
import { createConfirmCode } from "./content-confirm-code";
import { createPageMoneyWatch } from "./content-page-money";
import type { readySchema } from "./wire";

/**
 * What a top document watches of a page after the login, as the worker's answer to its
 * announcement asks: a code sent to the person (`createConfirmCode`), also during a login one
 * that is chosen, not typed (`createChoiceCode`), and whether the page may move money
 * (`createPageMoneyWatch`).
 */
export function createPageWatches(
  context: { token: string; readonly cancelled: boolean },
  { top }: { top?: boolean | undefined } = {},
) {
  const code = createConfirmCode(context, { top });
  const choice = createChoiceCode(context, { top });
  const money = createPageMoneyWatch(top);
  return {
    age: code.age,
    choose: choice.choose,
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
    },
  };
}
