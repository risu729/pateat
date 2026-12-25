// The recipe generation routes of ADR 0018: one page per call, appended to one recipe
// per origin and start path (ADR 0016), and a page no recipe check explained judged for
// the recipe's completion or a handler (ADR 0027).

export {
  active,
  answerUnsent,
  failed,
  failureOf,
  modelCall,
  roleConfig,
  unavailable,
  type UnsentAnswer,
} from "./generate/responses";
export {
  ATTEMPT_WINDOW_MS,
  attemptWindow,
  generatedEntryRecipeId,
  generatedRecipeId,
  JUDGEMENTS_PER_RECIPE_DAY,
  MIN_GENERATION_RECIPE_ROOM_BYTES,
  staleHead,
} from "./generate/policy";
export { buildLoginLayout, type LayoutPage } from "./generate/layout";
export { generateRecipe } from "./generate/recipe";
export { generateEntry } from "./generate/entry";
export { judgeCompletion, judgedInputs, samplePage } from "./generate/completion";
export { judgedCodeSource } from "@pateat/contracts";

export { generateSso } from "./generate/sso";
export { sameFormRecipe, showsFirstPage } from "./generate/start-alias";
