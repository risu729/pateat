import { judgeSsoCompletion } from "./sso-completion";
import {
  canonicalJson,
  codeInputByName,
  codeWasSent,
  handlerTargets,
  ownCodeHandler,
  parseRecipeBranch,
  recipeHasRoute,
  routeFillTargets,
  routeSignInPaths,
  routeSignInTargets,
  signsInWithPasskey,
  sameLoginTarget,
  showsBesideForm,
  isChooserDocument,
  isCodeField,
  judgedCodeSource,
  saysCodeSent,
  observationAsksForCode,
  judgedCodeInput,
  fillRoles,
  splitCodeInputs,
  typesUsernameAlone,
  type GenerationUnavailableReason,
  type LoginObservation,
  type LoginRecipe,
  type ObservedCandidate,
  type LoginMarkerTarget,
  type LoginRoute,
  type CompletionRequest,
  type RecipeCompletionResult,
  type RecipePageSampleRequest,
  type StoredLoginRecipe,
} from "@pateat/contracts";
import { loginMoveFits } from "@pateat/contracts/site";
import {
  addCompletion,
  addHandler,
  addMovedCode,
  completionInstructions,
  completionPromptVersion,
  completionStopInstructions,
  completionStopPromptVersion,
  completionBesideInstructions,
  completionBesidePromptVersion,
  completionDirectInstructions,
  completionDirectPromptVersion,
  createCompletionJudge,
  createDirectPageJudge,
  recipeElements,
  type SignInJudgement,
} from "@pateat/inference";
import {
  type GenerationBackend,
  type JudgementKey,
  type KeptJudgement,
  type PageJudgementVerdict,
  type UnitSources,
  type UnsentRequest,
} from "../backend";
import { branchUnit, handlerUnit, markerUnit, movedCodeUnit } from "../units";
import {
  type UnsentAnswer,
  roleConfig,
  answerUnsent,
  unavailable,
  failed,
  failureOf,
  modelCall,
  answerable,
} from "./responses";
import {
  addressOnlyVersion,
  ATTEMPT_WINDOW_MS,
  judgementFailed,
  judgementQuota,
  movedPageVersion,
  utcDayStart,
  staleHead,
} from "./policy";
import { routeOf, runsBranch, stored, markWritten, writeJudged } from "./layout";
import { onStartPath } from "./start-alias";

/**
 * Whether the page shows one of a route's sign-in fields. A code's input that such a field's
 * locator names is none, as the extension reads it (ADR 0029 amendment of 2026-12-25).
 */
const showsForm = (observation: LoginObservation, fields: readonly LoginMarkerTarget[]) =>
  observation.candidates.some(
    (candidate) =>
      !codeInputByName(candidate) &&
      fields.some((field) => sameLoginTarget(field, candidate.target)),
  );

/**
 * The paths the judge is told the login ran on: from the stored recipe, never from the
 * request; a branch's login started on its chooser's list.
 */
function judgedLoginPaths(head: StoredLoginRecipe, recipe: LoginRecipe, route: LoginRoute) {
  return [
    ...new Set([
      ...(isChooserDocument(head) ? [head.chooser.path] : []),
      ...routeSignInPaths(recipe, route),
      ...(recipe.handlers ?? []).map((handler) => handler.path),
    ]),
  ];
}

/**
 * The status that answers a judgement's decision. A page that only reports an error of the
 * site, the connection or the session is one the person goes on from, as a `challenge` with
 * no handler: it neither refuses the credentials nor completes the login, and the login may
 * start once more from the sign-in page (ADR 0029 amendment of 2026-12-31). On another origin
 * that the login's tab moved to, it speaks against the sign-in as a refusal does (ADR 0022
 * amendment of 2026-12-30): after a `challenge` there, the tab's next quiet page would
 * complete the login.
 */
const statusOf = <Decision extends SignInJudgement["decision"]>(
  decision: Decision,
  moved: boolean,
) =>
  decision === "error"
    ? moved
      ? "rejected"
      : "challenge"
    : (decision as Exclude<Decision, "error">);

/** The roles of the inputs a judged page's kept `challenge` is tied to (ADR 0029). */
const judgedInputRoles: ReadonlySet<ObservedCandidate["role"]> = new Set([...fillRoles, "select"]);

/**
 * The digest of the inputs a judged description shows: each fill-role field's and select's
 * role, locator and label with its numbers as `#`, and whether the service reads it as a
 * code input, of a split code
 * (`splitCodeInputs`) or on its own (`isCodeField`, `judgedCodeInput`), in order of
 * neither the page nor the description. A kept `challenge` answers only a page described
 * with the same inputs: one judged on a description that missed its code field, as a page
 * read while it was still being drawn may, kept no handler for it (ADR 0029 amendment of
 * 2026-11-06); nor did one whose code input the service did not read as one, as Epic
 * Games' and HCP Cloud's before the code rules took them (ADR 0027 amendment of
 * 2026-11-07), which is judged again once they do; nor did one whose input had no label,
 * as EPOS Net's card security code before its table row's header named it (ADR 0029
 * amendment of 2026-12-11), which is judged again once its label changes.
 */
export async function judgedInputs(observation: LoginObservation, stop = false): Promise<string> {
  const code = (candidate: ObservedCandidate) =>
    splitCodeInputs(observation, candidate)
      ? "split"
      : isCodeField(candidate) || judgedCodeInput(candidate)
        ? "code"
        : null;
  const inputs = observation.candidates
    .filter((candidate) => judgedInputRoles.has(candidate.role))
    .map((candidate) =>
      JSON.stringify([
        candidate.role,
        candidate.target,
        code(candidate),
        // Numbers left out, so a label that counts down or names a time does not change it.
        candidate.label?.replace(/\p{N}+/gu, "#") ?? null,
      ]),
    )
    .toSorted();
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(
      JSON.stringify(
        // A stop's page is judged for its passkey button, so one added later is judged again.
        stop && observation.candidates.some(signsInWithPasskey) ? [...inputs, "passkey"] : inputs,
      ),
    ),
  );
  return new Uint8Array(digest).toHex().slice(0, 16);
}

/**
 * `POST /v1/recipes/:recipeId/completion`: judges a page after an effect step of the
 * login's route (ADR 0027), on the recipe's origin or on another origin that the login's
 * tab moved to (ADR 0022). Returns `undefined` for a missing recipe and `null` for a page
 * of an origin no move could reach, which the route answers as 404 and 400.
 */
export async function judgeCompletion(
  backend: GenerationBackend,
  recipeId: string,
  request: CompletionRequest,
): Promise<RecipeCompletionResult | undefined | null> {
  if ("kind" in request) return judgeSsoCompletion(backend, recipeId, request);
  const head = await backend.readHead(recipeId);
  if (!head) return undefined;
  const { route, branch, partial, slots } = request;
  // A page on one of the recipe's other start paths is judged as one of its start path
  // (ADR 0060 amendment of 2026-11-18).
  const observation = onStartPath(head, request.observation);
  // A page at a `password` login's stop before its item's missing password (ADR 0036, owner
  // 2026-10-13 05:39 UTC): judged though it shows the route's password field, for a
  // `passkey` handler only.
  const stop = request.stop === true;
  // A page that still shows the route's sign-in form beside another form (ADR 0061): judged
  // though it shows a route fill field, for a `detail` handler only.
  const beside = request.beside === true;
  // A code page that opened directly (ADR 0049 amendment of 2026-12-25): judged by
  // instructions of its own, for the handler of its code only.
  const direct = request.direct === true;
  // A page whose route input the extension found only hidden in a closed dialog, with no
  // code field that names its code's source, watched or not: its path shows two states,
  // as a sign-in's confirmation and the signed-in page that share their path and inputs,
  // which a kept judgement or a marker would answer wrongly (ADR 0029 amendment of
  // 2026-12-10). It is judged afresh for this login only, and kept nowhere, while the
  // recipe's judgements of the UTC day leave room; once they are spent, it is answered as
  // without the flag. Never for a stop's page or one beside the sign-in form, judged for a
  // handler.
  const quota = judgementQuota(backend, recipeId, request.deviceModel);
  const rejudge = request.rejudge === true && !stop && !beside && (await quota.hasRoom(Date.now()));
  // The document of the `sent` route's press, which submitted the address alone and keeps
  // its form hidden (ADR 0029 amendment of 2026-12-24): it is judged for its handlers, and
  // no `signed-in` answer is right there. A page judged afresh keeps nothing, so `rejudge`
  // decides where both apply.
  const addressOnly = request.addressOnly === true;
  // Each layout (ADR 0060), and each branch of a chooser layout, is judged on its own; its
  // limit per day is the recipe's.
  const judgedBranch = branch;
  // A stop's page is judged under its own prompt version, so its row never answers another
  // login's page of the path, nor theirs it (ADR 0036); so is a page beside the sign-in
  // form (ADR 0061), and one that opened directly. Rows of every current version stay.
  const usualVersion = await completionPromptVersion();
  const stopVersion = await completionStopPromptVersion();
  const besideVersion = await completionBesidePromptVersion();
  const directVersion = await completionDirectPromptVersion();
  const [promptVersion, instructions] = stop
    ? [stopVersion, completionStopInstructions]
    : beside
      ? [besideVersion, completionBesideInstructions]
      : direct
        ? [directVersion, completionDirectInstructions]
        : [usualVersion, completionInstructions];
  /**
   * What the request log keeps of the request, sent or not (ADR 0012): without the login
   * paths while the request names no route of the stored revision to take them from.
   */
  const logged = (loginPaths?: string[]) =>
    ({
      role: "judge",
      promptVersion,
      origin: observation.origin,
      path: observation.path,
      request: {
        instructions,
        recipeId,
        route,
        ...(loginPaths ? { loginPaths } : {}),
        // The account's slots, logged as a generation request's are (owner 2026-10-23).
        slots,
        observation,
        ...(stop ? { stop } : {}),
        ...(beside ? { beside } : {}),
        ...(rejudge ? { rejudge } : {}),
        ...(addressOnly ? { addressOnly } : {}),
        ...(direct ? { direct } : {}),
      },
      recipe: { recipeId, branch: judgedBranch, baseRevision: head.revision },
    }) satisfies UnsentRequest;
  const unsent = (answer: Extract<RecipeCompletionResult, UnsentAnswer>, loginPaths?: string[]) =>
    answerUnsent(backend, logged(loginPaths), answer);
  if (head.state === "revoked") return unsent(unavailable("recipe-revoked"));
  // Only a page of the route that ran, on a route the stored recipe has, is judged, also
  // after a write of the recipe's other layouts (`runsBranch`, ADR 0060): the
  // recipe's own, or for a chooser (ADR 0028) the route of the branch the login took. An
  // entry recipe (ADR 0031) has no route.
  const recipe = routeOf(head.recipe, branch);
  // A page of another origin is one a login's tab moved to right after its last step, on
  // any route (ADR 0022, owner 2026-11-08): of the site, or of another site right after a
  // credential step, which a page answered by itself may ask for without any recipe step,
  // so the extension alone knows it. The recipe's paths are not that origin's, and its
  // markers there carry that origin.
  const moved = observation.origin !== head.recipe.origin;
  if (moved && !loginMoveFits(head.recipe.origin, observation.origin, true)) return null;
  // Only a page of the site itself may ask for the item's code (its amendment of 2026-12-25).
  const movedOnSite = moved && loginMoveFits(head.recipe.origin, observation.origin, false);
  if (
    !recipe ||
    !recipeHasRoute(recipe, route) ||
    !(await runsBranch(backend, head, branch, request.revision))
  )
    return unsent(unavailable("recipe-conflict"));
  const loginPaths = judgedLoginPaths(head.recipe, recipe, route);
  if (!observation.complete) return unsent(failed("incomplete-observation"), loginPaths);
  // A list of accounts shown again is the sign-in's start, not its result (ADR 0028). A
  // stop's page is judged only on its own origin, on a chooser's branch too (ADR 0036
  // amendment of 2026-12-25); a page beside the sign-in form only on a layout's own route
  // there, never a chooser branch's (ADR 0061); one that opened directly only on its origin,
  // as a login starts at no other's handler (ADR 0049).
  if (
    observation.accounts ||
    ((stop || beside || direct) && moved) ||
    (beside && parseRecipeBranch(branch)?.branch !== undefined)
  )
    return unsent(unavailable("not-judgeable"), loginPaths);
  // The checks use the stored recipe, never the request: a page that still shows one of
  // the password route's fill fields, of any variant and on any path, or a signed-in
  // marker is not judged; a page judged afresh (`rejudge`) is judged with a marker shown,
  // which there did not prove the sign-in (ADR 0029 amendment of 2026-12-10), and so is a
  // page that asks for a one-time code or where to send it, where a marker proves nothing
  // (`observationAsksForCode`, ADR 0029 amendment of 2026-12-24). The
  // request never names the variant the login ran. The passkey route starts beside that
  // form, so the form counts for it too; and a page on its sign-in paths that still shows
  // its button is not judged either: its passkey exchange may still be running, as the
  // extension holds it.
  const markers = observationAsksForCode(observation)
    ? []
    : (recipe.completion ?? [])
        .filter((marker) => (marker.origin ?? head.recipe.origin) === observation.origin)
        .map((marker) => marker.target);
  const shown = (targets: readonly LoginMarkerTarget[]) =>
    observation.candidates.some((candidate) =>
      targets.some((target) => sameLoginTarget(target, candidate.target)),
    );
  // A stop's page is a page of the sign-in by design: it must show one of the route's fill
  // fields, or an element of a handler on its path, as a code's field (ADR 0036 amendment of
  // 2026-12-25), and never a signed-in marker that counts.
  const stopPage = shown([
    ...routeFillTargets(recipe, "password"),
    ...(recipe.handlers ?? [])
      .filter((handler) => handler.path === observation.path)
      .flatMap(handlerTargets),
  ]);
  // A stop's page is judged only for a `passkey` handler, which a path that has one never
  // gets again (`addHandler`'s `duplicate`), so it is not sent to the model.
  const passkeyHandled = (recipe.handlers ?? []).some(
    (handler) => handler.kind === "passkey" && handler.path === observation.path,
  );
  // A page beside the sign-in form shows one of the route's fill fields on a route path,
  // and another form with a text-like input and its button (ADR 0061). It is judged only
  // for a `detail` handler, which a path that has one never gets again.
  const besidePage =
    routeSignInPaths(recipe, route).includes(observation.path) &&
    showsBesideForm(observation, routeFillTargets(recipe, "password"));
  const detailHandled = (recipe.handlers ?? []).some(
    (handler) => handler.kind === "detail" && handler.path === observation.path,
  );
  if (
    stop
      ? !stopPage || shown(markers) || passkeyHandled
      : beside
        ? !besidePage || shown(markers) || detailHandled
        : showsForm(observation, routeFillTargets(recipe, "password")) ||
          (!rejudge && shown(markers)) ||
          (routeSignInPaths(recipe, route).includes(observation.path) &&
            showsForm(observation, routeSignInTargets(recipe, route)))
  )
    return unsent(unavailable("not-judgeable"), loginPaths);

  const judgedPage: JudgementKey = {
    recipeId,
    branch: judgedBranch,
    revision: head.revision,
    origin: observation.origin,
    path: observation.path,
    promptVersion: addressOnly
      ? addressOnlyVersion(usualVersion)
      : movedOnSite
        ? movedPageVersion(usualVersion)
        : promptVersion,
    codeSource: judgedCodeSource(observation),
  };
  /**
   * The answer a kept judgement of the page gives without a model call, if any. A later
   * login of the revision completes on the path only after a `signed-in` or undecided
   * verdict (ADR 0029): one judged `challenge` or `rejected`, still being judged, or whose
   * request failed does not. A row of an earlier judge prompt does not count: a page it
   * judged `challenge` but kept no handler for, such as a code split into one-digit inputs
   * before those were learned, is judged again. A page the model could not decide on a
   * description that left out a disabled field, as a code field waiting for its code may
   * be, is judged again once the path is described in full; a description that leaves one
   * out again is `already-judged`, which the extension never completes on. A page judged
   * `optional` is judged again each time: another page of the same path, as a single-page
   * sign-in shows, may ask for a step (ADR 0065). A page judged `challenge` is judged again
   * once it is described with other inputs: the judgement may have kept no handler because
   * its description missed the field, as a code field not yet drawn (ADR 0029 amendment of
   * 2026-11-06). So is a page judged `unclear`: another page of the same path may ask for a
   * step with an input, as EPOS Net's puzzle and its card security code page share one
   * path (ADR 0029 amendment of 2026-11-11). A page judged afresh (`rejudge`) is answered
   * by no kept judgement (ADR 0029 amendment of 2026-12-10), and one of `addressOnly` only
   * by a `challenge` kept for such a page (amendment of 2026-12-24). A row whose request
   * failed answers only for ten minutes (`judgementFailed`), then the page is judged again.
   */
  const inputs = await judgedInputs(observation, stop);
  const judgedAnswer = (
    judged: KeptJudgement | undefined,
    now: number,
  ): GenerationUnavailableReason | undefined => {
    if (
      !judged ||
      judgementFailed(judged, now) ||
      (judged.verdict === "partial" && !partial) ||
      judged.verdict === "optional" ||
      ((judged.verdict === "challenge" || judged.verdict === "unclear") && judged.inputs !== inputs)
    )
      return undefined;
    return judged.verdict === "challenge"
      ? "judged-challenge"
      : judged.verdict === "rejected"
        ? "judged-rejected"
        : judged.verdict === null
          ? "judgement-unanswered"
          : judged.verdict === "signed-in"
            ? "judged-signed-in"
            : "already-judged";
  };
  /**
   * The verdict of a row this request took for other inputs, `challenge` or `unclear`:
   * until the new verdict is written the row has none, so a request that ends without one
   * puts it back with its earlier inputs. An undecided answer on a retaken `challenge`
   * keeps `challenge`: the page was a step the person takes, and a row left without a
   * verdict for ten minutes, or `unclear`, would stand in for it.
   */
  let retaken: "challenge" | "unclear" | undefined;
  let kept: KeptJudgement | undefined;
  // The verdict goes on the path's row, which tells a later login of the revision what
  // the page was (ADR 0029). A row left without one never completes a login, so a failed
  // write only costs that.
  const keepVerdict = async (verdict: PageJudgementVerdict, keptInputs?: string | null) => {
    try {
      await backend.keepVerdict(judgedPage, verdict, keptInputs);
    } catch {
      console.warn("Page judgement verdict not kept", { recipeId, verdict });
    }
  };
  // A retaken `challenge` or `unclear` row whose request failed keeps its verdict and its
  // earlier inputs, so a later login of the new ones judges the page again.
  const keepRetaken = async () => {
    if (retaken) await keepVerdict(retaken, kept?.inputs ?? null);
  };
  /**
   * The answer once the recipe's judgements of the day are spent. A page to judge afresh
   * whose day filled since the request began is answered as without the flag: a marker
   * shown stops it, then its kept row answers.
   */
  const spent = async (now: number): Promise<GenerationUnavailableReason> => {
    if (!rejudge) return "judgement-limit";
    if (shown(markers)) return "not-judgeable";
    kept = await backend.judgement(judgedPage);
    return judgedAnswer(kept, now) ?? "judgement-limit";
  };
  const judging = backend.call({
    ...logged(loginPaths),
    device: request.deviceModel,
    // Each revision, origin, path and code source is judged once per judge prompt version,
    // and a recipe `JUDGEMENTS_PER_RECIPE_DAY` times a UTC day (ADR 0027), counting every
    // request sent to a model: a page judged again, a stop's page, one beside the sign-in
    // form and one judged afresh (`rejudge`), which reads no kept judgement (ADR 0029
    // amendment of 2026-12-10).
    gate: async (now) => {
      const stale = staleHead(await backend.readHead(recipeId), head.revision);
      if (stale) return stale;
      if (!rejudge) {
        kept = await backend.judgement(judgedPage);
        const judged = judgedAnswer(kept, now);
        if (judged) return judged;
      }
      return (await quota.hasRoom(now)) ? undefined : spent(now);
    },
    beforeDeviceCall: async (now) =>
      (await quota.reserveDeviceCall(now)) ? undefined : spent(now),
    // A request the role refuses before sending counts nothing and takes no row, as a
    // generation attempt does (ADR 0027). The request is counted first: one that then finds
    // the page's row taken stays counted, so the day never holds more than its limit. A
    // `partial` or `optional` row judged again, or a `challenge` or `unclear` one of other
    // inputs, waits for its new verdict.
    // Rows of older revisions or judges go once their day is over. A row another request
    // wrote since the gate stops this one unsent, so a page is never judged twice at once
    // (ADR 0018): it answers as that row does. A page judged afresh (`rejudge`)
    // takes no row.
    beforeSend: async (now) => {
      if (!(await quota.reserveSend(now))) return spent(now);
      if (rejudge) return undefined;
      if (
        await backend.recordJudgement(
          judgedPage,
          now,
          {
            expired: utcDayStart(now),
            unanswered: now - ATTEMPT_WINDOW_MS,
            versions: [
              usualVersion,
              stopVersion,
              besideVersion,
              directVersion,
              addressOnlyVersion(usualVersion),
              movedPageVersion(usualVersion),
            ],
          },
          inputs,
        )
      ) {
        retaken =
          kept?.verdict === "challenge" || kept?.verdict === "unclear" ? kept.verdict : undefined;
        return undefined;
      }
      return judgedAnswer(await backend.judgement(judgedPage), now) ?? "judgement-unanswered";
    },
    invoke: (model) =>
      direct
        ? createDirectPageJudge({ model, ...roleConfig })({ observation, loginPaths, slots })
        : createCompletionJudge({ model, ...roleConfig })({
            observation,
            loginPaths,
            slots,
            recipeElements: recipeElements(recipe),
            ...(stop ? { stop } : {}),
            ...(beside ? { beside } : {}),
          }),
    logValue: (judgement) => judgement,
  });
  // A request that throws, as when a database write during the call fails, leaves no
  // retaken row unanswered for good.
  const call = await judging.catch(async (error: unknown) => {
    await keepRetaken();
    throw error;
  });
  if (call.status === "unavailable") {
    await keepRetaken();
    return unsent(unavailable(call.reason), loginPaths);
  }
  if (call.status === "device-call") return modelCall(call);
  const { outcome } = call;
  /**
   * The provenance of the handlers or marker this judgement adds to the judged layout and
   * branch (ADR 0060), several under the same request log row.
   */
  const named = parseRecipeBranch(branch);
  const judged = (units: string[]): UnitSources => ({
    origin: "judged",
    units: named
      ? units.map((unit) => ({ layout: named.layout, unit: branchUnit(named.branch, unit) }))
      : [],
    served: call.served,
    promptVersion,
    logId: call.logId,
  });
  if (outcome.status === "failed") {
    await keepRetaken();
    const answer = failed(failureOf(outcome.error));
    // A request the role refused locally, as one too large, was never sent.
    return outcome.calls === 0 ? unsent(answer, loginPaths) : answer;
  }
  // A page judged afresh (`rejudge`) keeps nothing: no verdict on the path's row,
  // no handler, no marker and no revision (ADR 0029 amendment of 2026-12-10). Its answer
  // is this login's alone; a signed-in answer on a page that still shows the login's own
  // elements is refused, as below.
  if (rejudge) {
    if (outcome.status === "abstained") return { version: 1, status: "unclear" };
    const answer = outcome.value;
    if (answer.decision !== "signed-in")
      return { version: 1, status: statusOf(answer.decision, moved) };
    const marker = addCompletion(recipe, observation, answer.target);
    return marker.ok || (marker.reason !== "login-page" && marker.reason !== "sign-in-choice")
      ? { version: 1, status: "signed-in" }
      : failed("invalid-output");
  }
  // Where only the address was submitted, an answer but `challenge` keeps nothing that would
  // answer the next such page: a wrong one, as `signed-in` is there, must not keep the page's
  // `link` handler from being learned. The row waits undecided, or as it was, without the
  // page's inputs, so the page is judged again, and no marker is added (ADR 0029 amendment of
  // 2026-12-24).
  if (addressOnly && (outcome.status === "abstained" || outcome.value.decision !== "challenge")) {
    await keepVerdict(retaken ?? "unclear", kept?.inputs ?? null);
    return {
      version: 1,
      status: outcome.status === "abstained" ? "unclear" : statusOf(outcome.value.decision, moved),
    };
  }
  if (outcome.status === "abstained") {
    // Undecided on a description that left a disabled field out: not kept as `unclear`,
    // so a later login does not complete on the path once the field is enabled. Undecided
    // on a page kept `challenge` before, it stays one.
    const challenge = retaken === "challenge";
    await keepVerdict(challenge ? "challenge" : partial ? "partial" : "unclear");
    return { version: 1, status: challenge ? "challenge" : "unclear" };
  }
  const judgement = outcome.value;
  // An error of the site, the connection or the session says nothing of the page the path
  // usually shows, so it answers no later login: the row waits undecided, or as it was,
  // without the page's inputs, and the page is judged again (ADR 0029 amendment of
  // 2026-12-31). A stop's page or one beside the sign-in form is judged for a handler only,
  // so it is undecided there, as any other answer is.
  if (judgement.decision === "error") {
    await keepVerdict(retaken ?? "unclear", retaken ? (kept?.inputs ?? null) : null);
    return { version: 1, status: stop || beside ? "unclear" : statusOf(judgement.decision, moved) };
  }
  // A stop's page keeps a `passkey` handler and nothing else: no rejection, no marker and
  // no `totp`, `sent-code`, `password` or `authenticator` handler. Its other answers are
  // kept as undecided, under the stop's version. So does a page beside the sign-in form,
  // with a `detail` handler (ADR 0061), and its challenge that keeps none.
  if ((stop || beside) && judgement.decision !== "challenge") {
    await keepVerdict("unclear");
    return { version: 1, status: "unclear" };
  }
  // A page beside the sign-in form keeps its verdict once its handlers are known. An
  // optional answer on a description that left out a disabled field is kept as
  // `partial`, as an abstention there is (ADR 0029, ADR 0065).
  // A signed-in page's marker is checked before its verdict is kept: a page that still
  // shows the login's own elements keeps `challenge`, so a later login of the revision
  // never completes on it as judged signed in (ADR 0029 amendment of 2026-10-24).
  const learned =
    judgement.decision === "signed-in"
      ? addCompletion(recipe, observation, judgement.target)
      : undefined;
  // A marker that chooses the authenticator app is a sign-in step's button, so its page is
  // a challenge too (ADR 0081 amendment of 2026-11-03).
  const loginPage =
    learned?.ok === false &&
    (learned.reason === "login-page" || learned.reason === "sign-in-choice");
  if (!beside)
    await keepVerdict(
      loginPage
        ? "challenge"
        : partial && judgement.decision === "optional"
          ? "partial"
          : judgement.decision,
    );
  if (judgement.decision === "rejected") return { version: 1, status: "rejected" };
  // A page the person may put off is signed in, but nothing is learned there (ADR 0065):
  // its elements may never show on the usual signed-in page, so a marker comes only from a
  // page judged `signed-in`, and the path is judged again on the next login.
  if (judgement.decision === "optional") return { version: 1, status: "optional" };
  if (judgement.decision === "challenge") {
    // A page may offer both a security key and a TOTP code, or a button that goes on to
    // the password (ADR 0048); each handler that passes its checks is kept, in one revision
    // (ADR 0027).
    let changed: LoginRecipe | undefined;
    // Kinds and refusal reasons only: never an element, label or value.
    const handlers: {
      kind: Parameters<typeof addHandler>[2]["kind"] | "moved-code";
      kept: boolean;
      reason?: string;
    }[] = [];
    /** Keeps what one kind added in the revision after the judged one, with what came before. */
    const note = (
      kind: (typeof handlers)[number]["kind"],
      base: LoginRecipe,
      added: ReturnType<typeof addHandler>,
    ) => {
      if (added.ok) changed = changed ? { ...added.recipe, revision: base.revision } : added.recipe;
      handlers.push({
        kind,
        kept: added.ok,
        ...(added.ok ? {} : { reason: added.reason }),
      });
      return added.ok;
    };
    const keep = (handler: Parameters<typeof addHandler>[2]) => {
      const base = changed ?? recipe;
      return note(handler.kind, base, addHandler(base, observation, handler));
    };
    // A page beside the sign-in form keeps only a `detail` handler (ADR 0061).
    if (judgement.passkey && beside)
      handlers.push({ kind: "passkey", kept: false, reason: "beside" });
    else if (judgement.passkey) keep({ kind: "passkey", target: judgement.passkey });
    // A stop's page keeps only a `passkey` handler (ADR 0036).
    if (judgement.password && (stop || beside))
      handlers.push({ kind: "password", kept: false, reason: stop ? "stop" : "beside" });
    else if (judgement.password) keep({ kind: "password", target: judgement.password });
    // Nor an `authenticator` handler (ADR 0081): it goes on to a code, never learned there.
    if (judgement.authenticator && (stop || beside))
      handlers.push({ kind: "authenticator", kept: false, reason: stop ? "stop" : "beside" });
    else if (judgement.authenticator)
      keep({ kind: "authenticator", target: judgement.authenticator });
    // Nor a choice of a mailed code (ADR 0092 amendments of 2026-12-25 and 2026-12-30).
    if (judgement.emailCode && (stop || beside))
      handlers.push({ kind: "email-code", kept: false, reason: stop ? "stop" : "beside" });
    else if (judgement.emailCode) keep({ kind: "email-code", target: judgement.emailCode });
    // Nor a page that asks where to send a code (ADR 0092 amendment of 2026-12-24).
    if (judgement.codeDestination && (stop || beside))
      handlers.push({ kind: "code-destination", kept: false, reason: stop ? "stop" : "beside" });
    // One on the page that takes the code itself (amendment of 2026-12-25) is kept once the
    // page's code is, below.
    else if (judgement.codeDestination && !judgement.sentCode)
      keep({ kind: "code-destination", ...judgement.codeDestination });
    // The page after one that sends a code (ADR 0092 amendment of 2026-12-24) asks for that
    // code, also when its words name no source, which the judge's answer then does not.
    const chosen = new Set(
      (recipe.handlers ?? []).flatMap((handler) =>
        handler.kind === "code-destination" && !handler.field
          ? [handler.channel]
          : handler.kind === "email-code"
            ? ["email" as const]
            : [],
      ),
    );
    if (
      judgement.totp &&
      chosen.size === 1 &&
      codeWasSent(recipe, judgedPage.codeSource) &&
      !stop &&
      !beside
    )
      keep({ kind: "sent-code", ...judgement.totp, channel: [...chosen][0]! });
    // Kept beside it, as another account's login that chose nothing may ask for an
    // authenticator app's code there; a login that chose takes only the sent one. A code on a
    // stop's page is never learned (ADR 0036), nor beside the sign-in form.
    if (judgement.totp && (stop || beside))
      handlers.push({ kind: "totp", kept: false, reason: stop ? "stop" : "beside" });
    // Nor one on a page whose texts at the code say it was sent to the person: an item's
    // authenticator code is never the one it asks for (ADR 0027 amendment of 2026-12-24).
    else if (judgement.totp && saysCodeSent(observation))
      handlers.push({ kind: "totp", kept: false, reason: "words-sent" });
    // A code page on another origin is no handler: it is kept with its origin (ADR 0022).
    else if (judgement.totp && moved) {
      const base = changed ?? recipe;
      note("moved-code", base, addMovedCode(base, observation, judgement.totp));
    } else if (judgement.totp) keep({ kind: "totp", ...judgement.totp });
    // A code the judge named but its local checks refused is logged with why (ADR 0027).
    if (judgement.totpDropped && !stop && !beside)
      handlers.push({ kind: "totp", kept: false, reason: judgement.totpDropped });
    // A code sent by email or SMS (ADR 0092), kept under the judgement's `sent` code
    // source: only on a page whose own words say the code was sent, or that names no
    // authenticator app in a recipe that chooses where its code goes or knows a mailed link's
    // page (`codeWasSent`), and never on a stop's page or beside the sign-in form. The
    // extension enters it only in a login that made that choice or waited for that link. A page whose own button sends the code keeps both handlers or neither.
    if (judgement.sentCode && (stop || beside))
      handlers.push({ kind: "sent-code", kept: false, reason: stop ? "stop" : "beside" });
    else if (judgement.sentCode && judgement.codeDestination) {
      const unpaired = changed;
      keep({ kind: "sent-code", ...judgement.sentCode });
      const code = handlers.at(-1)!;
      // The page's own code, just kept or known before.
      const known = ownCodeHandler(
        (changed ?? recipe).handlers,
        { path: observation.path, field: judgement.sentCode.field },
        "sent-code",
      );
      const both =
        known !== undefined &&
        keep({ kind: "code-destination", field: known.field, ...judgement.codeDestination });
      if (!both) {
        changed = unpaired;
        if (code.kept) Object.assign(code, { kept: false, reason: "code-destination" });
      }
    } else if (judgement.sentCode && !codeWasSent(recipe, judgedPage.codeSource))
      handlers.push({ kind: "sent-code", kept: false, reason: "words-unsent" });
    else if (judgement.sentCode) keep({ kind: "sent-code", ...judgement.sentCode });
    if (judgement.sentCodeDropped && !stop && !beside)
      handlers.push({ kind: "sent-code", kept: false, reason: judgement.sentCodeDropped });
    // A page that says a sign-in link was sent (ADR 0092, delivery 8) follows the
    // `sent` route's press, or that of a `password` route that types the username alone
    // (amendment of 2026-12-25), so only such a login's page keeps one; never a stop's page
    // or one beside the sign-in form.
    if (judgement.link && (stop || beside))
      handlers.push({ kind: "link", kept: false, reason: stop ? "stop" : "beside" });
    else if (
      judgement.link &&
      route !== "sent" &&
      !(route === "password" && typesUsernameAlone(recipe))
    )
      handlers.push({ kind: "link", kept: false, reason: "not-sent-route" });
    else if (judgement.link) keep({ kind: "link" });
    if (judgement.linkDropped && !stop && !beside)
      handlers.push({ kind: "link", kept: false, reason: `link-${judgement.linkDropped}` });
    // Nor are a stop's details (ADR 0036, ADR 0061); each dropped input is logged by why.
    if (judgement.detail && stop) handlers.push({ kind: "detail", kept: false, reason: "stop" });
    else if (judgement.detail) keep({ kind: "detail", ...judgement.detail });
    if (!stop)
      for (const reason of judgement.detailsDropped ?? [])
        handlers.push({ kind: "detail", kept: false, reason });
    if (handlers.length) console.info("Judged page handlers", { recipeId, handlers });
    // The secret questions the judge paired with this account's slots (ADR 0061) answer
    // this request only: the recipe, shared by every account, never holds a field's name.
    // Only a `detail` handler kept for the page pairs anything; a stop keeps none.
    const questions =
      judgement.questions?.length &&
      handlers.some((handler) => handler.kind === "detail" && handler.kept)
        ? { questions: judgement.questions }
        : {};
    const withHandlers = changed && stored(head.recipe, branch, changed);
    // A page beside the sign-in form is a challenge only with the `detail` handler it adds,
    // its only handler there; without one it is still the sign-in page, kept as undecided
    // (ADR 0061).
    if (beside) {
      await keepVerdict(withHandlers ? "challenge" : "unclear");
      if (!withHandlers) return { version: 1, status: "unclear" };
    }
    if (!changed || !withHandlers) {
      // The head has the page's handler already, as one another login of the layout learned
      // since this one's revision: that revision is the answer (ADR 0060 amendment of 2026-12-24).
      const known =
        head.revision !== request.revision && handlers.some(({ reason }) => reason === "duplicate");
      const change = known ? answerable(head) : undefined;
      return { version: 1, status: "challenge", ...(change ? { change } : {}), ...questions };
    }
    // Handlers are only appended, so the ones after the judged route's are this call's.
    const before = recipe.handlers?.length ?? 0;
    const added = (changed.handlers ?? []).slice(before).map((_, index) => before + index);
    // A moved code page may also be named anew at its place.
    const addedCodes = (changed.movedCodes ?? []).flatMap((code, index) => {
      const known = recipe.movedCodes?.[index];
      return known && canonicalJson(known) === canonicalJson(code) ? [] : [index];
    });
    const written = await writeJudged(
      backend,
      head,
      branch,
      changed,
      judged([...added.map(handlerUnit), ...addedCodes.map(movedCodeUnit)]),
    );
    if (written?.ok) {
      await backend.keepLogRevision(call.logId, written.change.revision);
      await markWritten(backend, recipeId, branch);
    }
    // The page is a challenge whether or not its handlers fit the owner's recipe bytes.
    if (written?.ok === false && written.limited)
      console.warn("Judged page handlers refused by the recipe limit", { recipeId });
    const change = written?.ok ? answerable(written.change) : undefined;
    return { version: 1, status: "challenge", ...(change ? { change } : {}), ...questions };
  }
  // A later signed-in page adds its marker, up to four (ADR 0029). A page whose marker
  // cannot be added is still signed in, as with four, a marker the recipe has, one that
  // breaks the recipe's bounds or one of the recipe's own elements that a site's
  // signed-in page shows by the same locator (ADR 0029 amendment of 2026-10-24): only a
  // page that still shows the login's own elements fails closed. A recipe that has a
  // marker already, or a page of another origin of the site (ADR 0022), is signed in
  // even when the revision cannot be stored.
  const signedInAnyway = recipe.completion !== undefined || moved;
  const signedIn = { version: 1, status: "signed-in" } as const;
  if (!learned) return failed("invalid-output");
  if (!learned.ok) {
    console.info("Signed-in marker not learned", { recipeId, reason: learned.reason });
    return loginPage ? failed("invalid-output") : signedIn;
  }
  const learnedRecipe = stored(head.recipe, branch, learned.recipe);
  if (!learnedRecipe) return signedInAnyway ? signedIn : failed("recipe-invalid");
  // The marker learned is the route's last one.
  const learnedMarkers = learned.recipe.completion?.length ?? 0;
  const written = await writeJudged(
    backend,
    head,
    branch,
    learned.recipe,
    judged(learnedMarkers ? [markerUnit(learnedMarkers - 1)] : []),
  );
  if (written?.ok) {
    await backend.keepLogRevision(call.logId, written.change.revision);
    await markWritten(backend, recipeId, branch);
  }
  const limited = written?.ok === false && written.limited;
  if (limited) console.warn("Signed-in marker refused by the recipe limit", { recipeId });
  const change = written?.ok ? answerable(written.change) : undefined;
  if (change) return { ...signedIn, change };
  if (signedInAnyway) return signedIn;
  return unavailable(limited ? "recipe-limit" : "recipe-conflict");
}

/**
 * Keeps a repeat login's signed-in page in the request log, with the request built as the
 * judge's would be, without a model call (ADR 0029, owner 2026-10-18 08:05 UTC): `sampled`
 * when it wrote the row, `recent` when the owner already has a sample of the recipe and
 * branch from the last 30 days. `undefined` when the recipe or its revision is not the
 * owner's or not kept, or the revision is a tombstone; `null` for a page the revision
 * cannot have ended on: another origin, an incomplete description, a list of accounts, one
 * of the route's fill fields still shown, or a route or branch the revision does not have.
 * Nothing is logged for either.
 */
export async function samplePage(
  backend: GenerationBackend,
  recipeId: string,
  request: RecipePageSampleRequest,
): Promise<"sampled" | "recent" | undefined | null> {
  const change = await backend.readRevision(recipeId, request.revision);
  if (!change || change.state !== "active") return undefined;
  const { observation, route, branch, slots } = request;
  const recipe = routeOf(change.recipe, branch);
  if (
    !recipe ||
    !recipeHasRoute(recipe, route) ||
    observation.origin !== change.recipe.origin ||
    !observation.complete ||
    observation.accounts !== undefined ||
    // As for the judge, a page that still shows one of the password route's fill fields,
    // of any variant and on any path, is not a signed-in page; kept, it would hold off the
    // recipe's next sample for 30 days.
    showsForm(observation, routeFillTargets(recipe, "password"))
  )
    return null;
  const sampled = await backend.logPageSample({
    role: "judge",
    promptVersion: await completionPromptVersion(),
    origin: observation.origin,
    path: observation.path,
    request: {
      instructions: completionInstructions,
      recipeId,
      route,
      loginPaths: judgedLoginPaths(change.recipe, recipe, route),
      // The account's slots, as the judge request carries them (owner 2026-10-23).
      slots,
      observation,
    },
    recipe: { recipeId, branch, baseRevision: change.revision },
  });
  return sampled ? "sampled" : "recent";
}
