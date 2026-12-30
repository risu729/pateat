import * as v from "valibot";
import {
  attemptPlan,
  attemptUsesCode,
  pagesLeft,
  watchedAtStop,
  loginObservationSchema,
  passkeyAnswersRequest,
  routeFillTargets,
  routeSignInPaths,
  routeSignInTargets,
  showsBesideForm,
  type LoginAttemptMetadata,
  type LoginMarkerTarget,
  type LoginObservation,
  type SemanticSlot,
  type ValueShape,
  judgedCodeSource,
} from "@pateat/contracts";
import type { ServiceTiming } from "../../service/transport";
import { DESCRIBED_WATCH_MAX_MS, extractResultSchema } from "../wire";
import { observedPath } from "../../observation/path";
import {
  emptyPageMiss,
  judgedCompletionResult,
  settleCompletion,
  undecidedCandidate,
} from "../completion-policy";
import { type Execution, type SignInReading } from "./types";
import { report, send, current, change, spinning, spend } from "./attempt";
import { judgedReads, usernameReads, judgeSlots } from "./generation-scope";
import { alignedUsernames, usernameShape, hideUsernames } from "./markers";
import { branchOf, judgedPage, pairedQuestions } from "./steps";
import { type LoginReport } from "./report";
import { pauseOf } from "./pause";
import { effectful, openStop, settledHere, terminal } from "./attempt-state";
import { failureRejects, observe, passkeyStepAnswered, toStop } from "./reconcile";
import { afterOwnStep, inOwnStepDocument, passkeyButton, readSignInState } from "./sign-in";
import { onLoginStart, routeOf, takeOver } from "./continuation";
import { endPersonsWait, mayAskPersonsCode } from "./sent-code";
import { onSentPage } from "./sent-route";
import { DESCRIBED_WATCHES, WATCH_MS } from "./constants";
import type { Runtime } from "./state";

/**
 * After an effect step that no check explained, sends the resulting page so the
 * service can judge it and learn a signed-in marker or a handler (ADR 0018, ADR 0027).
 * Returns whether the attempt settled or moved on. A page that still shows the route's
 * fields on one of its paths, or a signed-in marker, is not sent. At most
 * `MAX_JUDGED_PAGES` pages count per effect step, and as many again while the login is
 * watched (ADR 0027): a page counts in the attempt once its complete description is in
 * hand, before the request, so a restart cannot resend without bound, and is given back
 * only for a temporary refusal before any model call.
 */
/** Logs why the page was not sent to the judge, as a code: never page text. */
export function notJudged(
  rt: Runtime,
  run: Execution,
  reason: string,
  /** Why a page with nothing to describe did not complete the login (ADR 0029). */
  { emptyMiss }: { emptyMiss?: string } = {},
): false {
  run.unjudged = reason;
  report(rt, run.live.document, {
    type: "judge",
    tabId: run.live.document.tabId,
    origin: run.live.document.origin,
    recipeId: run.recipe.id,
    recipeRevision: run.recipe.revision,
    route: run.metadata.route,
    verdict: "not-sent",
    reason,
    ...(emptyMiss ? { emptyMiss } : {}),
    ...(run.metadata.watch ? { watched: true as const } : {}),
  });
  return false;
}

/**
 * The usernames hidden from a judged page: those of the items that match it, as for a
 * page sent for generation, and the login's own account's even when it does not match
 * the page's URL, with the shape of the login's own (`usernameShape`) for the judge's
 * slots, so it is read once. `undefined` when one cannot be read.
 */
export async function judgedUsernames(
  rt: Runtime,
  run: Execution,
): Promise<{ usernames: string[]; shape: ValueShape | undefined } | undefined> {
  const { connectionId, itemId } = run.metadata.account;
  const matching = await judgedReads(rt, run.live);
  if (!matching) return undefined;
  const { scope } = matching;
  let { reads } = matching;
  if (
    !scope?.items.some(
      ({ connection, item }) => connection.id === connectionId && item.id === itemId,
    )
  ) {
    const snapshot = await rt.settings.handle({ version: 1, type: "settings.get" });
    if (!snapshot.ok) return undefined;
    const connection = snapshot.catalog.connections.find((entry) => entry.id === connectionId);
    const item = connection?.items.find((entry) => entry.id === itemId);
    if (!connection || !item) return undefined;
    reads = [
      ...reads,
      ...usernameReads(rt, {
        items: [{ connection, item }],
        settings: snapshot.snapshot.settings,
        catalog: snapshot.catalog,
      }),
    ];
  }
  const own = (read: (typeof reads)[number]) =>
    read.connection.id === connectionId && read.itemId === itemId;
  // The login's own first, all in one read.
  const ordered = [...reads.filter(own), ...reads.filter((read) => !own(read))];
  const values = await alignedUsernames(rt, run.live, ordered);
  if (!values) return undefined;
  const named = (value: string) => value !== "";
  const shape = usernameShape(
    rt,
    { complete: true },
    values.slice(0, ordered.filter(own).length).filter(named),
  );
  return { usernames: values.filter(named), shape };
}

/**
 * The page's description for the judge, on `path`, with the usernames of the items that
 * match it and the login's own hidden; or why it is not sent (`unsent`), with whether a
 * page with nothing to describe shows only click layers (`layersOnly`, ADR 0029 amendment
 * of 2026-11-28), or nothing when the run was superseded meanwhile.
 */
export async function describeForJudge(
  rt: Runtime,
  run: Execution,
  path: string,
): Promise<
  | {
      observation: LoginObservation;
      disabledLeftOut: boolean;
      inputLeftOut: boolean;
      usernameShape?: ValueShape;
    }
  | { unsent: string; layersOnly?: true }
  | undefined
> {
  let observation: LoginObservation | undefined;
  let unsent = "unreachable";
  let layersOnly = false;
  let disabledLeftOut = false;
  let inputLeftOut = false;
  try {
    const extracted = v.safeParse(
      extractResultSchema,
      await send(rt, run.live, judgedPage(run.recipe)),
    );
    const parsed =
      extracted.success && extracted.output.ok
        ? v.safeParse(loginObservationSchema, extracted.output.observation)
        : undefined;
    if (!extracted.success || !parsed?.success) {
      unsent = extracted.success && !extracted.output.ok ? extracted.output.reason : "invalid-page";
      layersOnly =
        extracted.success && !extracted.output.ok && extracted.output.layersOnly === true;
    } else if (!parsed.output.complete)
      unsent = (extracted.output.ok && extracted.output.gap) || "incomplete";
    else if (
      parsed.output.origin !== run.live.document.origin ||
      // The description carries the path with any token-like segment replaced.
      parsed.output.path !== observedPath(path)
    )
      unsent = "page-changed";
    else {
      observation = parsed.output;
      disabledLeftOut = extracted.output.ok && extracted.output.disabledLeftOut === true;
      inputLeftOut = extracted.output.ok && extracted.output.inputLeftOut === true;
    }
  } catch {
    // The page could not be asked: `unreachable`.
  }
  if (!current(rt, run)) return undefined;
  if (!observation) return { unsent, ...(layersOnly ? { layersOnly: true as const } : {}) };
  // A judged page can show the identifier just entered: the usernames of the items that
  // match it, and the login's own, are hidden first.
  const usernames = await judgedUsernames(rt, run).catch(() => undefined);
  const hidden = hideUsernames(rt, observation, usernames?.usernames, run.live);
  if (!current(rt, run)) return undefined;
  if ("reason" in hidden) return { unsent: hidden.reason };
  return {
    observation: hidden.observation,
    disabledLeftOut,
    inputLeftOut,
    ...(usernames?.shape ? { usernameShape: usernames.shape } : {}),
  };
}

/**
 * Completes the login unconfirmed on a page with nothing to describe for the judge that
 * shows only click layers (`layersOnly`), in the top document its own step ran in, on a
 * sign-in path of its route (`signInPath`), once none of the route's sign-in inputs
 * (`fills`) is found there even hidden and a fresh reading on the same path still shows
 * no sign of a sign-in going on (ADR 0029 amendment of 2026-11-28). A login whose result
 * settled as unknown in that same document, on the page before it was drawn, is read so
 * once the document says it shows only click layers, as Endeavour's chooser drawn eleven
 * seconds after "log on" (Real Chrome, 2026-11-28 07:44 UTC); any other watched login is
 * not. Returns `true` when it settled or the run was superseded, else the first condition
 * that did not hold, for the log.
 */
async function emptyPageCompleted(
  rt: Runtime,
  run: Execution,
  reading: SignInReading | undefined,
  signInPath: boolean,
  fills: LoginMarkerTarget[],
  { layersOnly, path }: { layersOnly: boolean; path: string },
): Promise<true | string> {
  const { watch } = run.metadata;
  const policy = {
    reading,
    // Unless its result settled as unknown on this document's empty page (ADR 0027).
    watched: watch !== undefined && !settledHere(run),
    stopAt: openStop(rt, run.metadata, [run.live.document.origin, run.recipe.origin]),
    sent: credentialSent(rt, run) || passkeyStepAnswered(rt, run),
    ownDocument: run.live.document.frameId === 0 && inOwnStepDocument(rt, run),
    signInPath,
    layersOnly,
  };
  const early = emptyPageMiss({ ...policy, fieldsGone: true });
  if (early) return early;
  // Every copy, hidden or not, as several hidden copies would otherwise read as none.
  const kept = fills.length
    ? await observe(
        rt,
        run,
        fills,
        fills.map(() => "input" as const),
        { hidden: fills.map(() => true) },
      )
    : { targets: [] };
  if (!current(rt, run)) return true;
  const fieldsGone =
    kept !== undefined &&
    kept.targets.every((state) => state === "missing" || state === "unusable");
  const late = emptyPageMiss({ ...policy, fieldsGone });
  if (late) return late;
  const again = await readSignInState(rt, run);
  if (!current(rt, run)) return true;
  if (!settleCompletion({ completes: true, stopHeld: false, again, path }).completes)
    return "again";
  report(rt, run.live.document, {
    type: "judge",
    tabId: run.live.document.tabId,
    origin: run.live.document.origin,
    recipeId: run.recipe.id,
    recipeRevision: run.recipe.revision,
    route: run.metadata.route,
    verdict: "not-sent",
    reason: "no-candidates",
    completed: true,
    ...(watch ? { watched: true as const } : {}),
  });
  delete run.choice;
  await change(rt, run, {
    type: "OBSERVED",
    result: "authenticated",
    document: run.live.document,
    unconfirmed: true,
  });
  return true;
}

/**
 * Asks the top document of a login, whose judged page described nothing, to say
 * once it shows something to describe, while the login may still be watched (ADR 0027
 * amendment of 2026-11-04): a page still loading, as Oracle's "Verify your identity" page
 * read eight seconds after the click (2026-11-04 11:26 UTC), is then read again as the
 * tab's next page, instead of never, since a settled login's own document is not read
 * again. The document checks at each change of the page (ADR 0082), never on a timer.
 * With `layers`, for a page that missed completing the login only for showing no click
 * layers, it says so also once it shows only click layers (ADR 0029 amendment of
 * 2026-11-28). With `modals`, for a page whose route's sign-in input is hidden in a closed
 * dialog behind an open modal dialog, it says so instead once one of the modal dialogs
 * open then closes, as the person's press of a button in ANA's confirmation of the sign-in
 * signs in within the same document (ADR 0029 amendment of 2026-12-10, #1674). Each
 * document is asked so at most `DESCRIBED_WATCHES` times in all.
 */
export function watchDescribed(
  rt: Runtime,
  run: Execution,
  { layers = false, modals = false }: { layers?: boolean; modals?: boolean } = {},
): void {
  const { document } = run.live;
  if (document.frameId !== 0) return;
  const since = run.metadata.watch?.since;
  const left = since === undefined ? WATCH_MS : WATCH_MS - (Date.now() - since);
  if (left <= 0) return;
  // A page that keeps turning empty again asks at most `DESCRIBED_WATCHES` times.
  const asked = run.emptyWatches?.documentId === document.documentId ? run.emptyWatches.count : 0;
  if (asked >= DESCRIBED_WATCHES) return;
  run.emptyWatches = { documentId: document.documentId, count: asked + 1 };
  run.emptyJudged = document.documentId;
  delete run.described;
  void send(rt, run.live, {
    type: "login.extract.watch",
    timeoutMs: Math.min(Math.ceil(left), DESCRIBED_WATCH_MAX_MS),
    ...(layers ? { layers: true as const } : {}),
    ...(modals ? { modals: true as const } : {}),
  }).catch(() => undefined);
}

/**
 * Sends the page a login ended on, once its recipe's signed-in marker completed it with no
 * model call in the login, as a sample for evaluation (ADR 0029, owner 2026-10-18 08:05
 * UTC): described as for the judge, with the same usernames hidden, at most once in 30
 * days per recipe and branch on this device. It runs in the background after the login
 * ended and never changes it, its badge or its timing; any failure only loses the sample.
 * Conservatively (agent's choice), a login that sent a page to the judge or for
 * continuation, was watched or settled as unknown before, was in a frame, filled only, or
 * stopped at a missing password, is never sampled, nor is a page described with a
 * disabled field left out, or a site excluded since the login started.
 */
export function sampleSignedIn(
  rt: Runtime,
  run: Execution,
  before: LoginAttemptMetadata,
  path: string,
): void {
  const { metadata, recipe, live } = run;
  const sample = rt.generation?.samplePage?.bind(rt.generation);
  if (
    !sample ||
    !current(rt, run) ||
    metadata.state !== "authenticated" ||
    metadata.outcome !== "authenticated" ||
    metadata.unconfirmed ||
    before.state === "authenticated" ||
    live.document.frameId !== 0 ||
    metadata.pageOrigin !== undefined ||
    live.document.origin !== recipe.origin ||
    before.fillOnly ||
    before.judged !== undefined ||
    before.watch !== undefined ||
    before.settled ||
    before.stopAt !== undefined ||
    before.stopJudged ||
    before.continuation !== undefined
  )
    return;
  const branch = branchOf(metadata);
  const reportSample = (
    outcome: Extract<LoginReport, { type: "sample" }>["outcome"],
    reason?: string,
  ) =>
    report(rt, live.document, {
      type: "sample",
      tabId: live.document.tabId,
      origin: live.document.origin,
      recipeId: recipe.id,
      recipeRevision: recipe.revision,
      route: metadata.route,
      outcome,
      ...(reason ? { reason } : {}),
    });
  /**
   * Why the sample is not sent: the site is paused, as when a pause or an exclusion rule
   * started meanwhile, since a paused site sends no page (ADR 0062).
   */
  const excluded = async (): Promise<string | undefined> => {
    const snapshot = await rt.settings.handle({ version: 1, type: "settings.get" });
    if (!snapshot.ok) return "settings-unavailable";
    return (await pauseOf(rt, live)) ? "paused" : undefined;
  };
  /** The page as the judge would get it, while it is still the one the login ended on. */
  const describe = async (): Promise<
    { observation: LoginObservation; slots: SemanticSlot[] } | { unsent: string }
  > => {
    const ended = () =>
      current(rt, run) && run.metadata.id === metadata.id && run.metadata.state === "authenticated";
    if (!ended()) return { unsent: "page-changed" };
    const stop = await excluded();
    if (stop) return { unsent: stop };
    if (!ended()) return { unsent: "page-changed" };
    const described = await describeForJudge(rt, run, path);
    if (!described || !ended()) return { unsent: "page-changed" };
    if ("unsent" in described) return described;
    if (described.disabledLeftOut) return { unsent: "disabled-left-out" };
    // The account's slots, as the judge request would carry them (owner 2026-10-23).
    const judged = await judgeSlots(rt, live.document.origin, metadata.account, metadata.route, {
      usernameShape: described.usernameShape,
    });
    if (!ended()) return { unsent: "page-changed" };
    return { observation: described.observation, slots: judged.slots };
  };
  void sample(
    {
      recipeId: recipe.id,
      revision: recipe.revision,
      // As the judge is told it (`learn`).
      route:
        metadata.route === "passkey" && passkeyAnswersRequest(recipe) ? "password" : metadata.route,
      ...(branch ? { branch } : {}),
    },
    describe,
    // A pause started while the page was described or the sample recorded still stops it.
    async () => {
      const stop = await excluded();
      if (!stop) reportSample("sent");
      return stop;
    },
  )
    .then((answer) =>
      answer.outcome === "not-due"
        ? undefined
        : reportSample(answer.outcome, "reason" in answer ? answer.reason : undefined),
    )
    .catch(() => undefined);
}

/**
 * Whether this attempt has sent the account's credential (ADR 0065): its latest effect
 * step submitted, after a route step that typed the password or a second factor's
 * handler (a handler missing from the recipe does not count). The page after an
 * identifier's Next, or after a `password`, `authenticator`, `email-code` or `code-destination` handler's
 * button (ADR 0048, ADR 0081, ADR 0092), is no page after the sign-in. A passkey step, the route's own or a `passkey`
 * handler's click, counts only once Pateat's answer went back (`passkeyStepAnswered`), as
 * only the bridge knows it did.
 */
export function credentialSent(_rt: Runtime, run: Execution): boolean {
  const { metadata, recipe } = run;
  if (metadata.operationEffect !== "submit") return false;
  const ran = metadata.operationId === undefined ? metadata.stepIndex : metadata.stepIndex + 1;
  return (attemptPlan(recipe, metadata) ?? [])
    .slice(0, ran)
    .some((entry) =>
      entry.handler === undefined
        ? entry.step.kind === "fill" && entry.step.fields.some((field) => field.slot === "password")
        : ![
            undefined,
            "password",
            "authenticator",
            "email-code",
            "code-destination",
            "passkey",
          ].includes(recipe.handlers?.[entry.handler]?.kind),
    );
}

/**
 * Whether this login, watched, may type its item's TOTP into a page that asks for an
 * authenticator app's code (ADR 0027 amendment of 2026-11-17): in the tab's page on the
 * recipe's own origin, by a login that does not only fill, whose item has a TOTP and that
 * typed or means to type no code yet.
 */
export function watchesCode(run: Execution): boolean {
  const { metadata, recipe } = run;
  const { document } = run.live;
  return (
    metadata.state === "watching" &&
    metadata.fillOnly !== true &&
    metadata.signInFill !== true &&
    document.frameId === 0 &&
    document.origin === recipe.origin &&
    metadata.facts.totp === true &&
    !attemptUsesCode(recipe, metadata)
  );
}

/**
 * The kinds of handler this login, watched, may enter: `totp` (`watchesCode`), and
 * `sent-code` once the person was left to choose where its code goes or a mailed link led on
 * (`mayAskPersonsCode`), under the same bounds (ADR 0092 amendments of 2026-12-24 and
 * 2026-12-25).
 */
export function watchedCodeKinds(rt: Runtime, run: Execution): ReadonlySet<string> {
  const { metadata, recipe, live } = run;
  const sent =
    metadata.state === "watching" &&
    metadata.fillOnly !== true &&
    metadata.signInFill !== true &&
    live.document.frameId === 0 &&
    live.document.origin === recipe.origin &&
    mayAskPersonsCode(rt, run);
  return new Set([...(watchesCode(run) ? ["totp"] : []), ...(sent ? ["sent-code"] : [])]);
}

export async function learn(
  rt: Runtime,
  run: Execution,
  reading?: SignInReading,
  /**
   * `code`: a watched login's page that asks for another sign-in step, sent only when its
   * words name an authenticator app as where its code comes from (`judgedCodeSource`), or do
   * not once the person chose where a code goes (`watchedCodeKinds`), and whose `totp` or
   * `sent-code` handler the judge learns is taken over and entered (ADR 0027 amendment of
   * 2026-11-17).
   */
  options: { code?: true } = {},
): Promise<boolean> {
  const { recipe, metadata } = run;
  const { operationId } = metadata;
  // A login watched at its stop has no step in flight; its watch's pages are judged as any
  // watched login's are (ADR 0036, ADR 0027).
  const stopWatched = watchedAtStop(metadata);
  if (!rt.generation || (!stopWatched && (!effectful(metadata) || !operationId))) return false;
  const notSent = (reason: string) => notJudged(rt, run, reason);
  if (pagesLeft(metadata, operationId) <= 0) return notSent("page-limit");
  // Every variant's fill fields and paths count, as on the service, which is never told
  // the variant; on the passkey route, its button and the password form, on its path and
  // the password route's (ADR 0027).
  const paths = routeSignInPaths(recipe, metadata.route);
  const marker = (recipe.completion ?? [])
    .filter((entry) => entry.origin === undefined)
    .map((entry) => entry.target);
  const fills = routeSignInTargets(recipe, metadata.route).slice(0, 24 - marker.length);
  // A sign-in input counts even hidden, but only shown in a new document after the login's
  // own step, which may keep hidden copies of the form once signed in, as My Digital
  // Connect's does (ADR 0029 amendment of 2026-11-21), and on a page that asks for a
  // one-time code with no CAPTCHA (`asksCode`): a single-page site may hide its form in the
  // same document to ask for an authenticator app's code, as Reddit's does (amendment of
  // 2026-11-22). On a page with no sign at all (`judge`), one only hidden in a closed dialog
  // does not count either, whether or not another modal dialog is open: ANA closes its
  // sign-in dialog in the step's own document and either asks to confirm the sign-in in
  // another modal dialog (amendment of 2026-12-09, #1674) or shows the signed-in page with
  // no modal open, its closed dialogs keeping the inputs hidden (amendment of 2026-12-10).
  // Nor does one only hidden in the document of the `sent` route's press, which submitted
  // the address alone: a site hides its email form there to say that it sent a link or a
  // code, as platform.claude.com's does (amendment of 2026-12-24, #2049).
  const noSign = reading?.decision === "judge";
  const sentPage = onSentPage(rt, run);
  const field =
    afterOwnStep(rt, run) || sentPage || (reading?.decision === "continuing" && reading.asksCode)
      ? ("shown-input" as const)
      : noSign
        ? ("input-unless-closed-dialog" as const)
        : ("input" as const);
  // A hidden marker proves nothing and does not keep the page from the judge.
  const remaining = await observe(
    rt,
    run,
    [...fills, ...marker],
    [
      ...fills.map((target) => (passkeyButton(rt, run, target) ? "present" : field)),
      ...marker.map(() => "shown" as const),
    ],
    marker.length > 0
      ? {
          links: [...fills.map(() => false), ...marker.map(() => true)],
          hidden: [...fills.map(() => false), ...marker.map(() => true)],
        }
      : {},
  );
  if (!remaining) {
    // A superseded run or a refused one (logged with its own cause) says nothing here.
    if (current(rt, run) && !terminal(run.metadata)) notSent("unreachable");
    return false;
  }
  // A route's sign-in field shows on another path too (S1): such a page is never complete
  // (ADR 0029), and the description may leave the field out when no locator names it.
  const fieldShown =
    paths.includes(remaining.path) &&
    remaining.targets
      .slice(0, fills.length)
      .some((state) => state !== "missing" && state !== "unusable");
  // Where only a shown sign-in input counts, or not one hidden in a closed dialog, one only
  // kept hidden lets the page go to the judge, but the login then completes only on the
  // judge's own `signed-in`, never as an undecided or optional page, as a failure page may
  // keep its form hidden too (ADR 0029 amendments of 2026-11-21 and 2026-12-10). One that
  // cannot be read counts.
  let hiddenField = false;
  // Whether, on a page with no sign, such an input is one element hidden in a closed
  // dialog: the path shows two states, the dialog's confirmation and the signed-in page, so
  // the page is judged afresh with `rejudge`, and a marker that shows there without proving
  // the sign-in, as its `absent` input counts hidden, does not keep it from the judge
  // (amendment of 2026-12-10).
  let closedDialogField = false;
  // Whether an open modal dialog stands in front of that closed dialog, in the tab's page:
  // the page is read again once that modal closes (amendment of 2026-12-10).
  let behindModal = false;
  if (field !== "input" && !fieldShown && paths.includes(remaining.path) && fills.length) {
    // Every copy, as several hidden copies would otherwise read as none.
    const kept = await observe(
      rt,
      run,
      fills,
      fills.map(() => "input" as const),
      { hidden: fills.map(() => true) },
    );
    if (!current(rt, run)) return true;
    const found = (state: string) => state !== "missing" && state !== "unusable";
    hiddenField = kept === undefined || kept.targets.some(found);
    // The route inputs found hidden; where they could not be read, every one but a passkey
    // button, so one read `unusable` under the closed-dialog rule below counts as in a
    // closed dialog and such a page is never judged and kept without `rejudge`. That
    // reading is also `unusable` for a disabled input or a target that is no input,
    // which errs toward the strict path: judged afresh, completing only on `signed-in`.
    const hiddenAt = (index: number) =>
      kept === undefined
        ? !passkeyButton(rt, run, fills[index]!)
        : found(kept.targets[index] ?? "missing");
    if (noSign && fills.some((_, index) => hiddenAt(index))) {
      // Where the gate read the closed-dialog rule, its answer; otherwise, in a new
      // document after the login's own step, asked now.
      const dialog =
        field === "input-unless-closed-dialog"
          ? remaining
          : await observe(
              rt,
              run,
              fills,
              fills.map(() => "input-unless-closed-dialog" as const),
            );
      if (!current(rt, run)) return true;
      const inDialog = (target: { targets: readonly string[] } | undefined) =>
        target !== undefined &&
        fills.some((_, index) => hiddenAt(index) && target.targets[index] === "unusable");
      closedDialogField = inDialog(dialog);
      if (closedDialogField && run.live.document.frameId === 0) {
        const modal = await observe(
          rt,
          run,
          fills,
          fills.map(() => "input-unless-modal" as const),
        );
        if (!current(rt, run)) return true;
        behindModal = inDialog(modal);
      }
    }
  }
  /** Asks the tab's page to say once the modal in front of the form closes. */
  const watchModals = () => {
    if (behindModal) watchDescribed(rt, run, { modals: true });
  };
  // One on a route path of a password login without a chooser or a stop, read on the
  // recipe's own origin, in the tab's page or a frame of it (ADR 0086), may stand beside
  // another form that asks for a detail, which is judged on its own (ADR 0061); a failure
  // shown beside the sign-in form never is, nor a page whose sign-in state was not read.
  const besideCandidate =
    fieldShown &&
    reading !== undefined &&
    reading.decision !== "rejected" &&
    metadata.route === "password" &&
    !metadata.chooser &&
    metadata.stopAt === undefined &&
    run.live.document.origin === recipe.origin;
  if (
    !besideCandidate &&
    (reading?.decision === "unknown" || reading?.decision === "rejected" || fieldShown)
  )
    // On a page without a form, only a marker it showed before the login keeps it back.
    return notSent(reading?.markerSeen ? "marker-shown" : "sign-in-shown");
  // A marker shows, but the completion check did not prove the sign-in: more than one
  // match, or an element it needs gone is there. On a page whose route input is only
  // hidden in a closed dialog, the page goes to the judge with `rejudge`, which the service
  // judges though a marker shows, and the login completes only on the judge's own
  // `signed-in` (`hiddenField`, ADR 0029 amendment of 2026-12-10).
  const markerShown = remaining.targets
    .slice(fills.length)
    .some((state) => state === "unique" || state === "ambiguous");
  if (markerShown && !closedDialogField) return notSent("marker-shown");
  const described = await describeForJudge(rt, run, remaining.path);
  if (!described) return true;
  // A page that cannot be described completely is not sent and does not count. One that
  // describes nothing, as a page still loading, is read again once it shows something,
  // unless it completes the login unconfirmed (ADR 0029 amendment of 2026-11-28).
  if ("unsent" in described) {
    if (!besideCandidate && described.unsent === "no-candidates") {
      const empty = { layersOnly: described.layersOnly === true, path: remaining.path };
      const miss = await emptyPageCompleted(
        rt,
        run,
        reading,
        paths.includes(remaining.path),
        fills,
        empty,
      );
      if (miss === true) return true;
      watchDescribed(rt, run, { layers: miss === "layers" });
      return notJudged(rt, run, described.unsent, { emptyMiss: miss });
    }
    watchModals();
    return notSent(besideCandidate ? "sign-in-shown" : described.unsent);
  }
  // A page described here is read as it is now: a report of it showing something is moot.
  // One with a modal dialog in front of the route's closed sign-in form is asked, before
  // the judge's answer, to say once that modal closes, so a press of the person's while the
  // judge reads it is not missed: the page is then read again while the login is watched
  // (ADR 0029 amendment of 2026-12-10).
  delete run.emptyJudged;
  delete run.described;
  watchModals();
  const { observation, disabledLeftOut, inputLeftOut, usernameShape: shape } = described;
  // A watched code page that does not name an authenticator app is the person's: no
  // handler the judge could learn there would be entered. One with no sign of a sign-in
  // going on whose words name one, as ImmiAccount's page with only a plain text code
  // input (ADR 0027 amendment of 2026-11-22), is a code page too once described.
  const codeSource = judgedCodeSource(observation);
  // Once the person was left to choose where the code goes, the page is of that code unless
  // it names an authenticator app (ADR 0092 amendment of 2026-12-24).
  const codeKind = codeSource === "authenticator" ? "totp" : "sent-code";
  const kinds = watchedCodeKinds(rt, run);
  const codePage = kinds.has(codeKind);
  if (codeKind === "totp") endPersonsWait(rt, run);
  if (options.code && !codePage) return notSent("code-unnamed");
  // The sign-in form beside another form with a text-like input and its own button, on a
  // path without a `detail` handler, as the service checks (ADR 0061); otherwise the page
  // is still the sign-in page.
  const beside =
    besideCandidate &&
    showsBesideForm(observation, routeFillTargets(recipe, "password")) &&
    !(recipe.handlers ?? []).some(
      (handler) => handler.kind === "detail" && handler.path === observation.path,
    );
  if (besideCandidate && !beside) return notSent("sign-in-shown");
  // A page whose route input is only hidden in a closed dialog, watched or not: its path
  // shows two states, as ANA's confirmation of the sign-in and its signed-in page share
  // their path and inputs, so no kept judgement answers it and no marker keeps it from the
  // judge. It is judged afresh for this login, and the service keeps nothing of it (ADR
  // 0029 amendment of 2026-12-10). Never a page with a code field whose words say where
  // its code comes from, watched or not, as ANA's two-step dialog in front of the closed
  // sign-in dialog: its judgement keeps the `totp` handler a login takes over, and the
  // service keys it by that code source, so it never answers the path's pages without a
  // code field. A page beside the sign-in form never gets here, as its route input shows.
  // The step's and the watch's page limits bound it.
  const rejudge = closedDialogField && codeSource === "";
  // Where the `sent` route's press hid the form, only the address was submitted: the service
  // is told, so it keeps no marker or `signed-in` of such a page, and not even the judge's own
  // `signed-in` completes the login there (ADR 0029 amendment of 2026-12-24).
  const addressOnly = sentPage && hiddenField;
  // A code page whose marker shows keeps the earlier rule.
  if (markerShown && !rejudge) return notSent("marker-shown");
  const left = pagesLeft(run.metadata, operationId);
  await change(rt, run, { type: "JUDGING", operationId });
  if (!current(rt, run)) return true;
  if (pagesLeft(run.metadata, operationId) !== left - 1) return false;
  // The account's slots go with the page, as with a generation request (owner 2026-10-23).
  const judged = await judgeSlots(rt, run.live.document.origin, metadata.account, metadata.route, {
    usernameShape: shape,
  });
  if (!current(rt, run)) return true;
  const watchedPage = run.metadata.watch !== undefined;
  // The answer's timing, once it came (ADR 0019).
  let timed: { timing?: ServiceTiming } = {};
  const reportJudge = (
    verdict: Extract<LoginReport, { type: "judge" }>["verdict"],
    detail: {
      reason?: string;
      takenOver?: boolean;
      completed?: true;
      notCompleted?: "disabled-left-out" | "hidden-field" | "password-empty";
    } = {},
  ) =>
    report(rt, run.live.document, {
      type: "judge",
      tabId: run.live.document.tabId,
      origin: run.live.document.origin,
      recipeId: recipe.id,
      recipeRevision: recipe.revision,
      route: metadata.route,
      verdict,
      ...detail,
      ...(watchedPage ? { watched: true as const } : {}),
      ...(rejudge ? { rejudge: true as const } : {}),
      ...(addressOnly ? { addressOnly: true as const } : {}),
      ...(disabledLeftOut ? { disabledLeftOut: true as const } : {}),
      ...(beside ? { beside: true as const } : {}),
      ...timed,
    });
  // The login's layout and chooser branch (ADR 0060), and whether the description left a
  // disabled field out (ADR 0029). The account's slots go after them, and `beside` only
  // for a page beside the sign-in form (ADR 0061).
  const branch = branchOf(metadata);
  const spin = spinning(rt, run.live.document.tabId);
  const asked = Date.now();
  const {
    verdict,
    reason,
    recipe: added,
    questions,
    timing,
  } = await rt.generation
    .judge(
      recipe.id,
      recipe.revision,
      // The service knows no `passkey` route on a recipe without its button; the page's
      // own request is answered beside the password form, which the service checks for
      // that route the same way (ADR 0034).
      metadata.route === "passkey" && passkeyAnswersRequest(recipe) ? "password" : metadata.route,
      observation,
      spin.sent(() => reportJudge("sent")),
      branch,
      disabledLeftOut ? true : undefined,
      undefined,
      judged.slots,
      ...(addressOnly
        ? [undefined, rejudge ? (true as const) : undefined, true as const]
        : rejudge
          ? [undefined, true as const]
          : beside
            ? [true as const]
            : []),
    )
    .finally(spin.stop);
  // The judge's pairings of the page's secret questions with the account's fields, kept
  // for the popup to propose, never to fill from (ADR 0061).
  const paired = pairedQuestions(remaining.path, questions, judged.offers);
  if (paired) run.paired = paired;
  else delete run.paired;
  spend(rt, metadata.id, Date.now() - asked, timing);
  if (timing) timed = { timing };
  if (!current(rt, run)) {
    reportJudge(verdict, {
      ...(reason ? { reason } : {}),
      ...(added ? { takenOver: false } : {}),
    });
    return true;
  }
  // A temporary refusal, such as a busy service, gives the page back.
  if (verdict === "retry") await change(rt, run, { type: "UNJUDGED", operationId });
  // A page with no sign and no evidence completes when the judge cannot decide, unless
  // the login is watched (ADR 0027); one with a sign of another sign-in step goes to the
  // person, as does a page judged `challenge` before (ADR 0029). An optional page after
  // the sign-in completes as signed in, watched or not, and is left as it is (ADR 0065),
  // without a stop before a missing password and with no radio button, select or text
  // area left out of its description; on the same path once read again. Either completes
  // only once this attempt's credential went back: a password or code it submitted, or
  // Pateat's answer to its step's passkey request, on any route.
  const sent = credentialSent(rt, run) || passkeyStepAnswered(rt, run);
  const candidate = undecidedCandidate({
    verdict,
    reason,
    reading,
    watched: run.metadata.watch !== undefined,
    stopAt: openStop(rt, run.metadata, [run.live.document.origin, run.recipe.origin]),
    sent,
    inputLeftOut,
  });
  let again: Awaited<ReturnType<typeof readSignInState>>;
  // The judge's answer can take a while: the page completes only if, once the answer is
  // back, it has loaded and still shows no sign of a sign-in going on.
  if (candidate.completes) {
    again = await readSignInState(rt, run);
    if (!current(rt, run)) {
      reportJudge(verdict, { ...(reason ? { reason } : {}) });
      return true;
    }
  }
  const { completes, notCompleted } = settleCompletion({
    ...candidate,
    again,
    disabledLeftOut,
    // A page judged afresh completes only on the judge's own `signed-in`.
    hiddenField: hiddenField || rejudge,
    passkeyButton: run.metadata.passkeyButton === true || run.metadata.pressedInstead === true,
    // Only an optional page must still be on its path: an undecided one keeps ADR 0029's
    // rule, as on a single-page app that routes on while it is judged.
    ...(verdict === "optional" ? { path: remaining.path } : {}),
  });
  // Reported before the takeover's own entries, once whether it is taken over is known.
  let reported = false;
  // A watched login only reads its pages; it never runs a learned handler (ADR 0027), but
  // for the `totp` handler of a page that asks for an authenticator app's code (ADR 0027
  // amendment of 2026-11-17), which `enterHandler` alone enters while watched. A watched
  // login takes over only a revision with such a handler on the page's path, so one that
  // learned another handler leaves the watch's recipe as it was.
  const watchedTotp =
    codePage &&
    (routeOf(rt, run, added && onLoginStart(run, added))?.handlers ?? []).some(
      (handler, index) =>
        handler.kind === codeKind &&
        handler.path === remaining.path &&
        !run.metadata.handlers.some((entered) => entered.index === index),
    );
  const movedOn =
    verdict === "challenge" &&
    added !== undefined &&
    (run.metadata.state !== "watching" || watchedTotp) &&
    current(rt, run) &&
    (await takeOver(rt, run, added, remaining.path, () => {
      reported = true;
      reportJudge(verdict, { takenOver: true });
    }));
  if (!reported)
    reportJudge(verdict, {
      ...(reason ? { reason } : {}),
      ...(added ? { takenOver: false } : {}),
      ...(completes ? { completed: true } : {}),
      ...(notCompleted
        ? { notCompleted }
        : addressOnly && verdict === "signed-in"
          ? { notCompleted: "hidden-field" as const }
          : {}),
    });
  if (movedOn || !current(rt, run)) return true;
  const { result, confirmed } = judgedCompletionResult({
    verdict,
    reason,
    reading,
    completes,
    stopHeld: candidate.stopHeld,
    route: run.metadata.route,
    stopAt: openStop(rt, run.metadata, [run.live.document.origin, run.recipe.origin]),
    sent,
    rejects: failureRejects(rt, run),
    addressOnly,
  });
  // The page after the final advance before a stop just past the plan's last step, not
  // found signed in or rejected and with no handler taken over, takes the login to its
  // stop, where the page's passkey request is answered (ADR 0036).
  if (result === "challenge" && (await toStop(rt, run))) return true;
  // A login watched at its stop submitted no password, so a page judged rejected refuses
  // none: the login stays watched (ADR 0036).
  if (stopWatched && result === "failure") return true;
  const unconfirmed = result === "authenticated" && !confirmed;
  if (unconfirmed) delete run.choice;
  await change(rt, run, {
    type: "OBSERVED",
    result,
    document: run.live.document,
    ...(unconfirmed ? { unconfirmed: true } : {}),
  });
  return true;
}
