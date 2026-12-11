import {
  CLEF_LIMITS,
  CLEF_MIN_PROBABILITY,
  MAX_OUTPUT_TOKENS,
  ROLE_LIMITS,
  type GenerationCall,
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
} from "@pateat/inference";
import { callClaude } from "../claude/calls";
import type { CallEnv } from "../claude/call-types";

/**
 * How long the model check may take for one offer (ADR 0092): fumi waits at most 5,000 ms
 * for an offer's answer, and the rest is the service's own reads and the claim.
 */
export const MODEL_CHECK_MS = 3_500;

/**
 * Asks whether a mail's or SMS's sender is the waiting page's site (ADR 0092, Matching,
 * step 4), through the service's model path: Clef first, Claude when Clef does not answer
 * (ADR 0083), with the owner's credential, call slots, spend stops and the judge's model
 * choices. The request holds only masked text (`maskSource`). Claude's `yes` comes with the
 * words that name the site (`codeSourceKeywords`), Clef's with none. The request log row
 * keeps the site, the title, the channel, the answer and how many keywords came, never
 * the sender, subject, text or the keywords themselves.
 * Answers `undefined` when no answer came before `deadline` aborted, or the call was
 * unavailable or failed: the source then does not match by this step. A call still running
 * at the deadline goes on in `waitUntil`, so it is charged and logged.
 */
export async function askCodeSource(
  env: CallEnv,
  ownerId: string,
  request: Omit<CodeSourceRequest, "abortSignal">,
  options: { deadline: AbortSignal; waitUntil: (promise: Promise<unknown>) => void },
): Promise<CodeSourceAnswer | undefined> {
  const { deadline } = options;
  if (deadline.aborted) return undefined;
  const asked = { ...request, abortSignal: deadline };
  const call: GenerationCall<CodeSourceAnswer> = {
    role: "judge",
    promptVersion: await codeSourcePromptVersion(),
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
        limits: { ...ROLE_LIMITS, timeoutMs: MODEL_CHECK_MS },
        maxOutputTokens: MAX_OUTPUT_TOKENS,
        refusalCategory: claudeRefusalCategory,
      })(asked),
    firstChoice: {
      promptVersion: await codeSourceDecisionPromptVersion(),
      invoke: (model) =>
        createCodeSourceDecider({
          model,
          limits: { ...CLEF_LIMITS, timeoutMs: MODEL_CHECK_MS },
          minProbability: CLEF_MIN_PROBABILITY,
        })(asked),
    },
    logValue: ({ answer, keywords }) =>
      keywords.length ? { answer, keywords: keywords.length } : { answer },
  };
  const trace = { startedAt: Date.now(), waitUntil: options.waitUntil };
  const running = callClaude(env, ownerId, trace, call).catch(() => undefined);
  const { promise: timedOut, resolve } = Promise.withResolvers<undefined>();
  const stop = () => resolve(undefined);
  deadline.addEventListener("abort", stop, { once: true });
  try {
    const result = await Promise.race([running, timedOut]);
    if (deadline.aborted || result?.status !== "called" || result.outcome.status !== "ok")
      return undefined;
    return result.outcome.value;
  } finally {
    deadline.removeEventListener("abort", stop);
  }
}
