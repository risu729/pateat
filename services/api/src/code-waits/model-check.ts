import {
  CLEF_LIMITS,
  CLEF_MIN_PROBABILITY,
  MAX_OUTPUT_TOKENS,
  ROLE_LIMITS,
  type GenerationCall,
  type GenerationCallResult,
} from "@pateat/generation";
import {
  claudeRefusalCategory,
  codeSourceDecisionPromptVersion,
  codeSourceInstructions,
  codeSourcePromptVersion,
  createCodeSourceDecider,
  createCodeSourceJudge,
  type CodeSourceAnswer,
  type CodeSourceRequest,
  type FiniteChoiceModel,
} from "@pateat/inference";
import { callClaude } from "../claude/calls";
import type { CallEnv } from "../claude/call-types";

/**
 * How long the model check may take for one offer (ADR 0092): fumi waits at most 5,000 ms
 * for an offer's answer, and the rest is the service's own reads and the claim.
 */
export const MODEL_CHECK_MS = 3_500;

/**
 * How long a check fumi was answered without may still go on, from its start: a Claude call's
 * own limit after a Clef call that ran to `MODEL_CHECK_MS`, and inside the 30 seconds a Worker
 * gives `waitUntil` (ADR 0092, amendment of 2026-12-31).
 */
export const LATE_CHECK_MS = 15_000;

/** A check's answer by its budget's end, or what is still to come after it. */
export type CodeSourceCheck = {
  answer?: CodeSourceAnswer | undefined;
  /** The answer of a check the budget cut short, `undefined` when none came. */
  late?: Promise<CodeSourceAnswer | undefined>;
};

type CheckResult = GenerationCallResult<CodeSourceAnswer> | undefined;

/** The check's answer, when it came; `undefined` for a call unavailable, failed or unsure. */
const answerOf = (result: CheckResult) =>
  result?.status === "called" && result.outcome.status === "ok" ? result.outcome.value : undefined;

/** What `running` gives before `deadline` aborts, else `undefined`. */
async function byDeadline<T>(running: Promise<T>, deadline: AbortSignal): Promise<T | undefined> {
  if (deadline.aborted) return undefined;
  const { promise: timedOut, resolve } = Promise.withResolvers<undefined>();
  const stop = () => resolve(undefined);
  deadline.addEventListener("abort", stop, { once: true });
  try {
    const result = await Promise.race([running, timedOut]);
    return deadline.aborted ? undefined : result;
  } finally {
    deadline.removeEventListener("abort", stop);
  }
}

/**
 * Asks whether a mail's or SMS's sender is the waiting page's site (ADR 0092, Matching,
 * step 4), through the service's model path: Clef first, Claude when Clef does not answer
 * `yes` (ADR 0083; ADR 0092, amendment of 2026-12-24), with the owner's credential, call
 * slots, spend stops and the judge's model choices. The request holds only masked text
 * (`maskSource`). Claude's `yes` comes with the words that name the site
 * (`codeSourceKeywords`), Clef's with none.
 *
 * With `learnKeywords`, for a wait whose site has no learned keyword on the source's
 * channel, and while the service can ask Clef through its binding, Claude is asked beside
 * Clef (ADR 0092, Learned senders and keywords), once Clef's request holds a call slot, so
 * that the extra call never takes the last slot from the one that decides; in the same
 * budget, under the same credential, slot and spend rules, and logged as its own row. Clef's
 * `yes` decides, and takes Claude's keywords only when Claude also answered `yes` before
 * `deadline`, or before Clef where Clef answered later; otherwise it comes with none. Without Clef's `yes`, Claude's answer decides,
 * as it would after Clef; a Claude call that found no free slot is asked again then.
 *
 * Each request log row keeps the site, the title, the channel, the answer and how many
 * keywords came, never the sender, subject, text or the keywords themselves. There is no
 * `answer` when none came before `deadline` aborted, or the call was unavailable or failed:
 * the source then does not match by this step. A check still running at `deadline` goes on
 * until `lateDeadline`, and `late` gives what it answers then. A Clef `yes` that only waited
 * for Claude's keywords is an answer at `deadline`.
 */
export async function askCodeSource(
  env: CallEnv,
  ownerId: string,
  request: Omit<CodeSourceRequest, "abortSignal">,
  options: {
    deadline: AbortSignal;
    /** Ends the calls themselves: after `deadline`, or once no answer is needed any more. */
    lateDeadline: AbortSignal;
    waitUntil: (promise: Promise<unknown>) => void;
    /** The wait's site has no learned keyword on the source's channel. */
    learnKeywords?: boolean;
  },
): Promise<CodeSourceCheck> {
  const { deadline, lateDeadline } = options;
  if (deadline.aborted) return {};
  const asked = { ...request, abortSignal: lateDeadline };
  const [promptVersion, clefPromptVersion] = await Promise.all([
    codeSourcePromptVersion(),
    codeSourceDecisionPromptVersion(),
  ]);
  const call: GenerationCall<CodeSourceAnswer> = {
    role: "judge",
    promptVersion,
    origin: `https://${request.site}`,
    path: "",
    request: {
      instructions: codeSourceInstructions,
      // What the log keeps of the input: never the sender, subject or text.
      observation: {
        check: "code-source",
        site: request.site,
        title: request.title,
        channel: request.channel,
      },
    },
    // The check is for a wait, not a recipe.
    recipe: { recipeId: "", branch: "", baseRevision: 0 },
    invoke: (model) =>
      createCodeSourceJudge({
        model,
        limits: ROLE_LIMITS,
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        refusalCategory: claudeRefusalCategory,
      })(asked),
    logValue: ({ answer, keywords }) =>
      keywords.length ? { answer, keywords: keywords.length } : { answer },
  };
  const clef = {
    promptVersion: clefPromptVersion,
    invoke: (model: FiniteChoiceModel) =>
      createCodeSourceDecider({
        model,
        limits: { ...CLEF_LIMITS, timeoutMs: MODEL_CHECK_MS },
        minProbability: CLEF_MIN_PROBABILITY,
      })(asked),
  };
  const ask = (asking: GenerationCall<CodeSourceAnswer>): Promise<CheckResult> =>
    callClaude(env, ownerId, { startedAt: Date.now(), waitUntil: options.waitUntil }, asking).catch(
      () => undefined,
    );
  /** What `checking` gives by `deadline`, and else what it gives later. */
  const checkOf = async (
    checking: Promise<CodeSourceAnswer | undefined>,
  ): Promise<CodeSourceCheck> => {
    const answer = await byDeadline(checking, deadline);
    return answer || !deadline.aborted ? { answer } : { late: checking };
  };
  if (!options.learnKeywords || !env.AI)
    return checkOf(byDeadline(ask({ ...call, firstChoice: clef }), lateDeadline).then(answerOf));

  // Claude beside Clef: started from Clef's gate, which runs once its request holds a slot;
  // a Clef request that ends without one (`busy`) starts no Claude call.
  const { promise: claude, resolve: settleClaude } = Promise.withResolvers<CheckResult>();
  const decided = ask({
    ...call,
    firstChoice: { ...clef, alone: true },
    gate: async () => {
      settleClaude(ask(call));
      return undefined;
    },
  });
  void decided.then(() => settleClaude(undefined));
  let clefSaidYes = false;
  // What Claude has answered so far: a Clef `yes` that comes late still takes its keywords.
  let besideClef: CheckResult;
  void claude.then((result) => (besideClef = result));
  const decide = async (): Promise<CodeSourceAnswer | undefined> => {
    const sure = answerOf(await byDeadline(decided, lateDeadline));
    if (sure?.answer === "yes") {
      clefSaidYes = true;
      const named = answerOf((await byDeadline(claude, deadline)) ?? besideClef);
      return { answer: "yes", keywords: named?.answer === "yes" ? named.keywords : [] };
    }
    const beside = await byDeadline(claude, lateDeadline);
    // Without Clef's `yes`, Claude, already asked, decides, as it would after Clef. When the
    // owner's other calls left it no slot, it is asked again now that Clef's is free.
    if (beside?.status === "unavailable" && beside.reason === "busy")
      return answerOf(await byDeadline(ask(call), lateDeadline));
    return answerOf(beside);
  };
  const check = await checkOf(decide());
  // At the deadline Clef's `yes` waits for no keywords any more, so it is there at once.
  return clefSaidYes && check.late ? { answer: await check.late } : check;
}
