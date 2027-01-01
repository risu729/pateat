import type * as v from "valibot";
import { createBirthDateWatch } from "./content-birth-date";
import { createChoiceCode } from "./content-choice-code";
import { createConfirmCode } from "./content-confirm-code";
import { createIdentityPage } from "./content-identity-page";
import { createPageMoneyWatch } from "./content-page-money";
import { createPageReachWatch } from "./content-page-reach";
import { createPasskeyPageWatch } from "./content-passkey-page";
import type { readySchema } from "./wire";

/**
 * What a top document watches of a page after the login. The worker's answer to its
 * announcement asks for a code sent to the person (`createConfirmCode`), also during a login one
 * that is chosen, not typed (`createChoiceCode`), and whether the page may move money
 * (`createPageMoneyWatch`) and how it was reached (`createPageReachWatch`), which a command asks
 * for before that answer too (`watchPages`), and commands of their own for a page that asks only for the birth date (`createBirthDateWatch`) and for one
 * that only confirms who the person is by another value (`createIdentityPage`) or by their
 * passkey (`createPasskeyPageWatch`).
 */
export function createPageWatches(
  context: { token: string; readonly cancelled: boolean },
  { top }: { top?: boolean | undefined } = {},
) {
  const code = createConfirmCode(context, { top });
  const choice = createChoiceCode(context, { top });
  const money = createPageMoneyWatch(top);
  const reach = createPageReachWatch(top);
  const birthDate = createBirthDateWatch(context, top);
  const identity = createIdentityPage(context);
  const passkey = createPasskeyPageWatch(context, reach.told, top);
  return {
    age: code.age,
    choose: choice.choose,
    /** The tab had a login of the site: says what its pages show and how the next are reached. */
    watchPages(): void {
      money.answered(true);
      reach.answered(true);
    },
    /** A login does a step here: what is pressed after it says how the next page is reached. */
    loginActs: () => void reach.told(),
    /** A login signed in here: looks for a page that asks for the birth date or the passkey. */
    signedIn(): void {
      void reach.told();
      birthDate.look();
      passkey.look();
    },
    /** Says whether the page only confirms the person, once the worker knows how it was reached. */
    lookIdentity: async (command: Parameters<typeof identity.look>[0]) => {
      await reach.told();
      return identity.look(command);
    },
    pressIdentity: identity.press,
    /** Takes the worker's answer to the document announced on `path`. */
    answered(answer: v.InferOutput<typeof readySchema>, path: string | undefined): void {
      code.answered(answer.codes, path);
      choice.answered(answer.choices);
      money.answered(answer.pageMoney);
      reach.answered(answer.pageReach);
    },
    stop(): void {
      code.stop();
      choice.stop();
      money.stop();
      reach.stop();
      birthDate.stop();
      identity.stop();
      passkey.stop();
    },
  };
}
