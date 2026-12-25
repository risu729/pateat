import {
  attemptPlan,
  ownCodeHandler,
  passwordVariants,
  sameLoginTarget,
  type LoginHandler,
  type LoginRecipe,
  type LoginTarget,
} from "@pateat/contracts";
import { CODE_FIELD_WAIT_MS } from "./constants";
import { missNow } from "./markers";
import type { Runtime } from "./state";
import { pathNow } from "./steps";
import type { Execution, LiveDocument } from "./types";

/** The fields the recipe's `password` route fills on `path`, each once. */
export const routeFieldsOn = (recipe: LoginRecipe, path: string): LoginTarget[] =>
  passwordVariants(recipe)
    .flatMap((variant) => variant.steps)
    .filter((step) => step.path === path)
    .flatMap((step) => (step.kind === "fill" ? step.fields.map((field) => field.target) : []))
    .filter(
      (target, index, all) => all.findIndex((other) => sameLoginTarget(other, target)) === index,
    );

/**
 * Whether a new document shows the page of a `sent-code` handler whose own button had the site
 * send the code, as that handler is entered: its empty input, on a page that names no
 * authenticator app, the button that submits the code, and no field of the route as a
 * sign-in's, which may share the input's locator. The page may still be loading, or keep them
 * disabled or hidden for a moment, so each of its changes is read until they show or
 * `CODE_FIELD_WAIT_MS` ran out (ADR 0082).
 */
async function showsCodePage(
  rt: Runtime,
  recipe: LoginRecipe,
  live: LiveDocument,
  handler: Extract<LoginHandler, { kind: "sent-code" }>,
): Promise<boolean> {
  const signIn = routeFieldsOn(recipe, handler.path).slice(0, 20);
  const miss = await missNow(
    rt,
    live,
    {
      path: handler.path,
      require: "chosen-code",
      targets: [handler.field],
      ...(handler.target ? { button: handler.target } : {}),
      ...(signIn.length ? { noSignIn: signIn } : {}),
    },
    CODE_FIELD_WAIT_MS,
  );
  return miss === undefined;
}

/**
 * Whether the document the press of a page's own send button loaded, which shows that button
 * again, comes to show the code's input as the page before it did (ADR 0092 amendment of
 * 2026-12-25). Waited for once in a document.
 */
export async function codeFieldAgain(
  rt: Runtime,
  run: Execution,
  handler: Extract<LoginHandler, { kind: "sent-code" }>,
): Promise<boolean> {
  const { documentId } = run.live.document;
  if (run.codeFieldWaited === documentId) return false;
  run.codeFieldWaited = documentId;
  return showsCodePage(rt, run.recipe, run.live, handler);
}

/**
 * Whether the tab's new document `live` still asks for the code this login waits to type
 * (ADR 0092 amendment of 2026-12-25): the login or the person pressed the button that has the
 * page of that input send it, as a form that is posted back to its own path, and the document
 * shows that page again, on the same path ({@link showsCodePage}). The person may have pressed
 * a button the recipe does not name (`codeAsked`): no code went to the page, and none is
 * asked for here.
 */
export async function asksForSentCode(
  rt: Runtime,
  { recipe, metadata }: Execution,
  live: LiveDocument,
): Promise<boolean> {
  const index = attemptPlan(recipe, metadata)?.[metadata.stepIndex]?.handler;
  const handler = index === undefined ? undefined : recipe.handlers?.[index];
  if (handler?.kind !== "sent-code" || pathNow(live) !== handler.path) return false;
  const send = ownCodeHandler(recipe.handlers, handler, "code-destination");
  const pressed =
    send && metadata.handlers.some((entered) => recipe.handlers?.[entered.index] === send);
  if (!pressed && !metadata.codeAsked) return false;
  return showsCodePage(rt, recipe, live, handler);
}
