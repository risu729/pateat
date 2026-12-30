import {
  attemptPlan,
  attemptUsesCode,
  handlerFact,
  handlerSteps,
  handlerTargets,
  manualDetails,
  mayPressPasskey,
  loginStepEffect,
  ownCodeHandler,
  passwordVariants,
  routeSignInPaths,
  sameLoginTarget,
  transitionLoginAttempt,
  type LoginAttemptEvent,
  type LoginHandler,
  type LoginStep,
} from "@pateat/contracts";
import { type Execution, type DetailWait } from "./types";
import { stopsPastPlan } from "./attempt-state";
import { parkedOn } from "./passkey";
import { asksPasskey, observe, passkeyStepAnswered } from "./reconcile";
import { handlerOrder, codeFieldOf, markerProof, autoSubmitted } from "./steps";
import { readSignInState, reconcileBounded } from "./sign-in";
import { current, report, change, reportHandlerMiss } from "./attempt";
import { type LoginReport, unfilledDetails } from "./report";
import { detailInput, asksAnotherQuestion, forgetDetail, offerDetails } from "./detail-fill";
import { popupDetailFill } from "./detail-popup";
import { allowed } from "./plan-2";
import {
  choseDestination,
  destinationChosen,
  endPersonsWait,
  sentCodeSubmitted,
} from "./sent-code";
import { destinationWait, freshDestinationWait, registerSentCode } from "./sent-code-register";
import { codeFieldAgain, routeFieldsOn } from "./sent-code-page";
import { watchedCodeKinds } from "./judge";
import { rememberRefusal } from "./moved-in-place";
import { awaitSentLink } from "./sent-link";
import { followsSentLink } from "./sent-route";
import { passkeyPressed } from "./methods";
import {
  learnSecondFactorPasskey,
  passkeyRequirement,
  passkeyUnnamed,
  prefersPasskey,
  stillOnList,
} from "./passkey-first";
import { CONTINUATION_STABLE_MS } from "./constants";
import type { Runtime } from "./state";

/** Where only a `passkey` handler is entered, and how the login goes on without one. */
export type HandlerStop = {
  /** The login ends, or goes on, without a handler. */
  end: () => Promise<void>;
  /**
   * The handler is pressed instead of the steps still to run, by a login that may still type
   * its password or has its stop ahead (`mayPressPasskey`, ADR 0036 amendments of 2026-12-25
   * and 2026-12-30).
   */
  instead?: true;
};

/** The handlers that go on with another way to sign in, or to confirm it, than a passkey. */
const otherMethods: ReadonlySet<LoginHandler["kind"]> = new Set([
  "password",
  "totp",
  "authenticator",
  "sent-code",
  "email-code",
  "code-destination",
]);

/**
 * Enters a handler of the recipe on this path all of whose elements show (ADR 0027).
 * Several shown: the first not yet entered whose fact the item has, a `passkey` handler
 * before a `totp` handler, as the routes put the passkey first and it types nothing. A
 * `totp` handler is never entered by a login that already types a code, needs the item's
 * code field (`codeFieldOf`), and is never entered on a page whose words around its code
 * field say the code was sent, by email, SMS or otherwise (`totp-code`, ADR 0027
 * amendment of 2026-11-17): such a page is a handler miss logged `code-sent`. Returns
 * whether the attempt moved on: to the handler's steps, or to `challenge` when no shown
 * handler qualifies or the attempt's budget has no room for it. At a login's stop before
 * its item's missing password (`stop`, ADR 0036), only a `passkey` handler is entered,
 * before the stop step, and the login ends there with `stop.end` instead. A `password`
 * handler goes first, and only for a login that types its password and has not filled it
 * yet; one shown but refused ends the login as `challenge` rather than letting another
 * handler beside it be entered (ADR 0048). An `authenticator` handler, which goes on to
 * the code page, comes after a `totp` one, needs what a `totp` handler needs, and is
 * pressed only in the tab's top document on the recipe's own origin by a login that does
 * not only fill (ADR 0081). `held` when the handler whose click this document holds shows
 * again here, before the login settled: the page is held as while its button still shows
 * (ADR 0027), since the button may show again for a moment before the site moves on.
 * While watched, only a `totp` handler not entered yet is, its code field empty on a page
 * that names an authenticator app (`watched-totp-code`, ADR 0027 amendment of 2026-11-17). In
 * place of a sent code's page whose button still shows, the page must refuse no code (`next-code`).
 * A `sent-code` handler is entered only on a page whose words around its empty code field
 * say the code was sent (`sent-code`), and with the login's wait for the code (ADR 0092). A
 * `code-destination` handler, which makes the site send that code, needs the same wait, a
 * page that offers one address or number, and a login that filled its password in the tab's
 * own page, or pressed the `sent` route's button there; one login enters one such handler
 * (ADR 0092 amendment of 2026-12-24). One whose page takes the code itself is followed by the
 * `sent-code` handler of the same input, though its button still shows, and that handler is
 * entered without it only once the page says it sent a code (amendment of 2026-12-25). An
 * `email-code` handler, which takes a mailed code on a page that offers several ways, needs
 * that press and the same wait, and comes before it (its amendment of 2026-12-25).
 * For an item with a passkey, the `passkey` handler goes before a `password` one too, one
 * the page shows and the recipe lacks is learned first, and none of the other ways is
 * entered on a page that shows the passkey's button again after its press (ADR 0036
 * amendment of 2026-12-25).
 */
export async function enterHandler(
  rt: Runtime,
  run: Execution,
  path: string,
  stop?: HandlerStop,
): Promise<boolean | "held"> {
  // A hand-off types its identifier alone, so it enters no handler (#1847).
  if (run.metadata.ssoHandoff) return false;
  // A fresh handler's elements must be usable: its code field a shown writable input, on
  // a page that does not say its code was sent, and its button shown, enabled or not, as
  // a Verify button disabled until the code is typed is; so a hidden code input rendered
  // with the sign-in form never stands for a code page. The click step itself waits for
  // the button to be enabled. A `totp` handler whose button is also a route step's on
  // this path, as in a form that asks for the code after the password, needs every fill
  // field of the route there gone: while one shows, the page is still the sign-in page. A
  // handler that already ran counts as shown again when its elements show as they show
  // when it is entered, disabled or busy included, and, on a page that shows a fill field
  // of the route writable, the sign-in page again, whenever they are there at all, hidden
  // too, so it never runs twice and a refused value is never filled again; only in the
  // document that holds its click is one the page hid gone instead (ADR 0027 amendment of
  // 2026-11-21).
  const routeFields = routeFieldsOn(run.recipe, path);
  const routeClicks = passwordVariants(run.recipe)
    .flatMap((variant) => variant.steps)
    .filter((step) => step.path === path)
    .flatMap((step) => (step.kind === "click" ? [step.target] : []));
  // A login that may still type its password, on the `password` route without a stop, never
  // enters a `passkey` handler on a path where its plan still has a route step to run that
  // fills the password, nor while a fill field of the route shows on this path, as one
  // learned beside the password field at another login's stop (ADR 0036): the button never
  // pre-empts the password it types, even while the page swaps its identifier for its
  // password field. A route step still to run that fills only another slot, as a code on
  // the page after the password, does not keep it out. A login with a stop, recorded when
  // it started and kept whatever the vault later holds, never types it. A login that presses
  // the passkey instead gets its stop with the handler (`passkeyInstead`).
  const typesPassword =
    run.metadata.route === "password" && run.metadata.stopAt === undefined && !stop?.instead;
  // The first plan step not yet run: the one after the step in flight, or the current one.
  const unrun =
    run.metadata.operationId === undefined ? run.metadata.stepIndex : run.metadata.stepIndex + 1;
  const plan = attemptPlan(run.recipe, run.metadata) ?? [];
  const passwordAhead =
    typesPassword &&
    plan.some(
      (entry, index) =>
        index >= unrun &&
        entry.handler === undefined &&
        entry.step.kind === "fill" &&
        entry.step.path === path &&
        entry.step.fields.some((field) => field.slot === "password"),
    );
  const passwordLater = plan.some(
    (entry, index) =>
      index >= unrun &&
      entry.handler === undefined &&
      entry.step.kind === "fill" &&
      entry.step.fields.some((field) => field.slot === "password"),
  );
  // An item with a passkey takes it before the button that goes on to its password (ADR 0048
  // amendment of 2026-12-25), and never types that password after it.
  const passkeyBefore = prefersPasskey(rt, run);
  const passkeyInstead = passkeyBefore && passwordLater && mayPressPasskey(run.metadata);
  // A `password` handler's button goes on to the password this login types (ADR 0048): only
  // a login that types it, does not only fill, runs on the recipe's own origin, in the
  // tab's page or a frame of it (ADR 0086), and has not filled its password yet presses it.
  const choosesPassword =
    typesPassword &&
    run.metadata.fillOnly !== true &&
    run.live.document.origin === run.recipe.origin &&
    !plan.some(
      (entry, index) =>
        index < unrun &&
        entry.step.kind === "fill" &&
        entry.step.fields.some((field) => field.slot === "password"),
    );
  // An `authenticator` handler's button goes on to the code page (ADR 0081): only a login
  // whose credential went back already, a password it filled or Pateat's answer to its
  // step's passkey request, whatever the route (owner, 2026-11-08), that does not only fill
  // and runs on the recipe's own origin presses it, so a button that offers a code instead
  // of the password or passkey never skips that first factor.
  const choosesAuthenticator =
    (plan.some(
      (entry, index) =>
        index < unrun &&
        entry.step.kind === "fill" &&
        entry.step.fields.some((field) => field.slot === "password"),
    ) ||
      passkeyStepAnswered(rt, run)) &&
    run.metadata.fillOnly !== true &&
    run.live.document.origin === run.recipe.origin;
  // A `code-destination` handler's button makes the site send a code (ADR 0092 amendment of
  // 2026-12-24): only a login that filled its password already, in the tab's own page,
  // presses it, never one that only fills.
  // So does one without a password that pressed the `sent` route's button, whose account is
  // the one it typed there (its amendment of 2026-12-25).
  const pressedSent =
    run.metadata.route === "sent" &&
    plan.some(
      (entry, index) => index < unrun && entry.handler === undefined && entry.step.kind === "click",
    );
  const choosesDestination =
    (pressedSent ||
      plan.some(
        (entry, index) =>
          index < unrun &&
          entry.step.kind === "fill" &&
          entry.step.fields.some((field) => field.slot === "password"),
      )) &&
    run.metadata.fillOnly !== true &&
    run.live.document.origin === run.recipe.origin &&
    run.live.document.frameId === 0;
  // This login, or the person it left the choice to, had the site send its code (ADR 0092
  // amendment of 2026-12-24), so the code page after it asks for that one unless it names an
  // authenticator app.
  const chose = destinationChosen(rt, run);
  // Whether the button of a page that sends the code to its own input was pressed (its
  // amendment of 2026-12-25), and the handler of the other step on that page.
  const pressedSend = choseDestination(run) || chose === "person";
  const ownCode = (
    handler: Extract<LoginHandler, { kind: "code-destination" | "sent-code" }>,
    kind: "code-destination" | "sent-code",
  ) => ownCodeHandler(run.recipe.handlers, handler, kind);
  const ranBefore = (handler: LoginHandler | undefined) =>
    handler !== undefined &&
    run.metadata.handlers.some(({ index }) => run.recipe.handlers?.[index] === handler);
  // The handler whose click this document performed and holds: its button the page only
  // hid is gone, as for the hold, not shown again (ADR 0027).
  const held =
    run.heldClick === run.metadata.stepIndex ? plan[run.metadata.stepIndex]?.handler : undefined;
  // A watched login enters only a `totp` handler it has not run, for the authenticator
  // app's code its page asks for after the person's own step (ADR 0027 amendment of
  // 2026-11-17); the page is otherwise the person's, so nothing else is entered or refused.
  // It enters a `sent-code` handler too once it left the choice of the code's address to the
  // person (ADR 0092 amendment of 2026-12-24).
  const watching = run.metadata.state === "watching";
  const watchedKinds = watchedCodeKinds(rt, run);
  // A sent code's page that now asks for an authenticator app's code in the same input is the
  // next page, not that handler's shown again.
  const leftCodes = new Set<number>();
  for (const { index } of run.metadata.handlers)
    if (
      run.recipe.handlers?.[index]?.path === path &&
      // oxlint-disable-next-line no-await-in-loop -- a login enters a few handlers at most
      (await sentCodeLeftForApp(rt, run, index))
    )
      leftCodes.add(index);
  if (!current(rt, run)) return true;
  // The page is still the list, or the form that asks which account it is.
  const early = new Set<number>();
  if (!stop?.instead)
    for (const [index, handler] of (run.recipe.handlers ?? []).entries())
      if (
        handler.kind === "passkey" &&
        handler.path === path &&
        // One that ran and shows again ends the login, on the list too.
        !run.metadata.handlers.some((entered) => entered.index === index) &&
        (passkeyUnnamed(run) ||
          // oxlint-disable-next-line no-await-in-loop -- a path has one `passkey` handler at most
          (await stillOnList(rt, run, path, handler.target, routeFields)))
      )
        early.add(index);
  if (!current(rt, run)) return true;
  const typedSent = run.metadata.handlers.some(({ index }) => {
    const handler = run.recipe.handlers?.[index];
    return handler?.kind === "sent-code" && handler.path === path;
  });
  // The page shows in place of a sent code's, whose button still shows, and may refuse that code.
  const besideSent =
    held !== undefined &&
    run.recipe.handlers?.[held]?.kind === "sent-code" &&
    run.nextInPlace === path;
  const entries = (run.recipe.handlers ?? []).flatMap((handler, index) => {
    if (
      handler.path !== path ||
      leftCodes.has(index) ||
      early.has(index) ||
      (run.lateCode === true &&
        handler.kind !== "totp" &&
        handler.kind !== "sent-code" &&
        !run.metadata.handlers.some((entered) => entered.index === index)) ||
      (watching &&
        (!watchedKinds.has(handler.kind) ||
          run.metadata.handlers.some((entered) => entered.index === index))) ||
      (run.metadata.signInFill === true &&
        (handler.kind !== "detail" ||
          run.metadata.handlers.some((entry) => entry.index === index))) ||
      (stop && handler.kind !== "passkey") ||
      // After a failure shown the passkey's button is another way to press sign-in, and so
      // the person's (ADR 0029 amendment of 2026-12-25).
      (run.metadata.failureShown === true &&
        handler.kind === "passkey" &&
        !run.metadata.handlers.some((entered) => entered.index === index)) ||
      // Only a login that pressed the button that sends the mail, with the username alone
      // typed, reads a page that says a sign-in link was sent (ADR 0092, delivery 8).
      (handler.kind === "link" && !followsSentLink(run)) ||
      (passwordAhead && !passkeyInstead && handler.kind === "passkey") ||
      (!choosesPassword && handler.kind === "password") ||
      (!choosesAuthenticator && handler.kind === "authenticator") ||
      (!choosesDestination && handler.kind === "code-destination") ||
      // An `email-code` handler's button takes a mailed code instead of another way: only a
      // login without a password, which the site sends one anyway, presses it.
      (!(choosesDestination && pressedSent) && handler.kind === "email-code")
    )
      return [];
    const ran = run.metadata.handlers.some((entered) => entered.index === index);
    // Beside a sent code this login typed on the path, only a page that names the app takes the
    // app's code, and none that says or said a code was refused (ADR 0027 amendment of
    // 2026-12-25).
    const afterSent = handler.kind === "totp" && typedSent;
    // The next page in place of a sent code's, at another path, must refuse none either, but it
    // need not name the app unless a page had to before (`next-code`, amendment of 2026-12-27).
    if (
      handler.kind === "totp" &&
      (typedSent || besideSent) &&
      !ran &&
      run.codeRefusedAt?.has(path)
    )
      return [];
    // A `password`, `authenticator`, `email-code` or `code-destination` handler is pressed only while none
    // of the route's fill fields shows on its path: a page that shows one gets it filled instead.
    // A code's field that shares a route field's locator on this path is the code page's only
    // while no field of the route shows there as a sign-in's: one that names itself a code's
    // does not (`shown-input`, ADR 0029 amendment of 2026-12-25).
    const codeField =
      handler.kind === "totp" || handler.kind === "sent-code" || handler.kind === "code-destination"
        ? handler.field
        : undefined;
    const shared =
      codeField !== undefined && routeFields.some((field) => sameLoginTarget(field, codeField));
    const sameForm =
      !ran &&
      (shared ||
        ((handler.kind === "totp" || handler.kind === "sent-code") &&
          routeClicks.some(
            (target) => handler.target !== undefined && sameLoginTarget(target, handler.target),
          )) ||
        (handler.kind === "passkey" && typesPassword) ||
        // A link page has no element: it shows when the route's fill fields are gone or
        // hidden (`shown-input` below).
        handler.kind === "link" ||
        handler.kind === "password" ||
        handler.kind === "authenticator" ||
        handler.kind === "email-code" ||
        handler.kind === "code-destination");
    // As one that ran shows again: a code destination's button may be a link.
    const shownAgain =
      handler.kind === "code-destination" ? ("shown-control" as const) : ("shown" as const);
    // The code's own page needs the button that then submits the code too, so no code is sent
    // that Pateat could not submit (ADR 0092 amendment of 2026-12-25).
    const typing = handler.kind === "code-destination" && ownCode(handler, "sent-code");
    const targets = [
      ...handlerTargets(handler),
      ...(!ran && typing && typing.target ? [typing.target] : []),
      // Pressed instead of a step, its button must be enabled too: the step may enable it.
      ...(!ran && stop?.instead ? handlerTargets(handler) : []),
    ];
    // Which of its elements need only be there once it ran: an input, which a choice page may
    // disable.
    const inputs = (at: number) =>
      at < targets.length - 1 &&
      (handler.kind === "detail" ||
        (handler.kind === "code-destination" && handler.field !== undefined));
    // A handler that ran is read twice, then beside the route's fill fields: its elements
    // there at all, and shown as it shows when entered, so a page that only keeps them
    // hidden, as My Digital Connect's signed-in page keeps its detail form (2026-11-21),
    // is its page shown again only while it is the sign-in page again. The held handler
    // needs every element shown already, and one whose second reading would not fit an
    // observation's 24 elements counts its elements there at all, as before.
    const again =
      ran && index !== held && 2 * targets.length + routeFields.length <= 24
        ? [...targets, ...routeFields]
        : [];
    return [
      {
        handler,
        index,
        targets: [...targets, ...(sameForm ? routeFields : []), ...again],
        require: [
          ...(ran
            ? targets.map((_, at) =>
                !inputs(at) && (index === held || handler.kind === "code-destination")
                  ? shownAgain
                  : ("present" as const),
              )
            : handler.kind === "totp"
              ? // Its code field writable on a page whose words do not say the code was
                // sent, so an emailed code's page on the same path never takes the TOTP
                // (ADR 0027 amendment of 2026-11-17), and its button shown. While watched,
                // the field must be empty on a page that names an authenticator app, so a
                // code the person is typing, or a page that does not say, is theirs. So must it
                // once this login had a code sent.
                (
                  [
                    afterSent || ((besideSent || run.lateCode === true) && (watching || chose))
                      ? "next-app-code"
                      : besideSent || run.lateCode === true
                        ? "next-code"
                        : watching || chose
                          ? "watched-totp-code"
                          : "totp-code",
                    "shown",
                  ] as const
                ).slice(0, targets.length)
              : handler.kind === "sent-code"
                ? // Its code field empty and writable on a page whose words say the code was
                  // sent, so an authenticator app's page on the same path and input never
                  // waits for a mail (ADR 0092), and its button shown. Once this login
                  // chose where its code goes, the words need only name no authenticator app
                  // (amendment of 2026-12-24). A page whose own button sends the code must
                  // say that it did, unless this login or the person pressed that button.
                  (
                    [
                      !pressedSend && ownCode(handler, "code-destination")
                        ? "stated-code"
                        : chose
                          ? "chosen-code"
                          : "sent-code",
                      "shown",
                    ] as const
                  ).slice(0, targets.length)
                : handler.kind === "detail"
                  ? // Its inputs present, as a choice page may disable all but one, and its
                    // button shown (ADR 0061).
                    ([...targets.slice(0, -1).map(() => "present" as const), "shown"] as const)
                  : handler.kind === "password"
                    ? // Shown, and its rendered text names the password choice (ADR 0048).
                      (["password-choice"] as const)
                    : handler.kind === "authenticator"
                      ? // Shown, and its text names an authenticator app's code (ADR 0081).
                        (["authenticator-choice"] as const)
                      : handler.kind === "email-code"
                        ? // The one button of its page that takes a mailed code (ADR 0092
                          // amendment of 2026-12-25).
                          (["email-code-choice"] as const)
                        : handler.kind === "code-destination"
                          ? // On a page that asks where to send a code and offers one address
                            // or number (ADR 0092 amendment of 2026-12-24), or takes the
                            // code itself, once it is sent (amendment of 2026-12-25).
                            handler.field
                            ? (["chosen-code", "own-code-destination", "shown"] as const).slice(
                                0,
                                targets.length,
                              )
                            : (["code-destination"] as const)
                          : handler.kind === "link"
                            ? // No element of its own, so nothing here: one more would read each
                              // target after it by the requirement of the one before.
                              []
                            : handler.kind === "passkey"
                              ? // Not a bare "Continue" or "ログイン" beside a field to type in
                                // (ADR 0036 amendment of 2026-12-25).
                                [
                                  passkeyRequirement(run.recipe, handler),
                                  ...(stop?.instead ? (["clickable"] as const) : []),
                                ]
                              : (["shown"] as const)),
          // A link page needs the route's inputs hidden or gone: one that still shows, only
          // disabled while the site answers the press, is the sign-in page (ADR 0092
          // amendment of 2026-12-24).
          ...(sameForm
            ? routeFields.map(() =>
                handler.kind === "link" || shared
                  ? ("shown-input" as const)
                  : ("writable" as const),
              )
            : []),
          // Shown again as it shows when entered: a `detail` handler's inputs present and
          // its button shown, every other element shown.
          ...(again.length
            ? targets.map((_, at) => (inputs(at) ? ("present" as const) : shownAgain))
            : []),
          ...(again.length ? routeFields.map(() => "writable" as const) : []),
        ],
        own: targets.length,
        again: again.length > 0,
      },
    ];
  });
  if (!entries.length) return false;
  // A separate observation, so the recipe's own bound of 24 elements still holds; past it,
  // the handlers that do not fit are not entered.
  let room = 24;
  const observable = entries.filter((entry) => {
    if (entry.targets.length > room) return false;
    room -= entry.targets.length;
    return true;
  });
  if (!observable.length) return false;
  const reportHandler = (
    { handler, index }: (typeof entries)[number],
    outcome: Extract<LoginReport, { type: "handler" }>["outcome"],
  ) =>
    report(rt, run.live.document, {
      type: "handler",
      tabId: run.live.document.tabId,
      origin: run.live.document.origin,
      recipeId: run.recipe.id,
      recipeRevision: run.recipe.revision,
      handler: index,
      kind: handler.kind,
      outcome,
      steps: handlerSteps(handler).length,
      ...unfilledDetails(handler, outcome),
    });
  const orderOf = (kind: LoginHandler["kind"]) =>
    kind === "passkey" && passkeyBefore ? -1 : handlerOrder[kind];
  const byOrder = (left: (typeof entries)[number], right: (typeof entries)[number]) =>
    orderOf(left.handler.kind) - orderOf(right.handler.kind);
  // The page did not show a handler this login has not run yet as it needs: the reason
  // for the first such handler in entry order is kept, and logged once the login leaves
  // the page to the person (`handlerMiss`), as a code page left to the person (#1381) must
  // be told apart in the log from one Pateat filled (ADR 0019); in a watch, where the page
  // is already the person's, it is logged at once. `moved` when the page left the path
  // before it was read; otherwise each own target's check, as `ok.missing` for a code
  // field there and a button gone, or several (`matches-2`), hidden or not usable.
  const notShown = (why: (entry: (typeof observable)[number]) => string, at = path) => {
    const fresh = observable
      .filter((entry) => !run.metadata.handlers.some((entered) => entered.index === entry.index))
      .sort(byOrder)[0];
    if (!fresh) return;
    run.handlerMiss = {
      documentId: run.live.document.documentId,
      path: at,
      handler: fresh.index,
      kind: fresh.handler.kind,
      steps: handlerSteps(fresh.handler).length,
      why: codes(why(fresh)),
    };
    if (run.metadata.state === "watching") reportHandlerMiss(rt, run);
  };
  // Only this reading's miss is kept: an earlier one is of a page read again now.
  delete run.handlerMiss;
  delete run.destinationMiss;
  const observed = await observe(
    rt,
    run,
    observable.flatMap((entry) => entry.targets),
    observable.flatMap((entry) => entry.require),
    { explain: true },
  );
  if (!observed) return false;
  if (observed.path !== path) {
    // Named by the path the page moved to, which the line's URL shows.
    notShown(() => "moved", observed.path);
    return false;
  }
  // A page may refuse the sent code beside another input than the one that took it.
  let codeAt = 0;
  for (const { handler, targets } of observable) {
    if (besideSent && handler.kind === "totp" && observed.checks?.[codeAt] === "code-refused")
      rememberRefusal(run, path);
    codeAt += targets.length;
  }
  const stillShown = (state: string) => state !== "missing" && state !== "unusable";
  let offset = 0;
  const offsets = new Map<number, number>();
  let shown = observable
    .filter((entry) => {
      offsets.set(entry.index, offset);
      const states = observed.targets.slice(offset, offset + entry.targets.length);
      offset += entry.targets.length;
      if (states.length !== entry.targets.length) return false;
      const own = states.slice(0, entry.own);
      const rest = states.slice(entry.own);
      if (!own.every((state) => state === "unique")) return false;
      // Several route inputs shown at once keep a link page the sign-in page too.
      if (entry.handler.kind === "link") return !rest.some(stillShown);
      if (!entry.again) return rest.every((state) => state !== "unique");
      return (
        rest.slice(0, entry.own).every((state) => state === "unique") ||
        rest.slice(entry.own).some((state) => state === "unique")
      );
    })
    .sort(byOrder);
  // A link page has no element, so a page that took its path to ask this account for its
  // password looks the same, also before it draws that input: a login that may type one goes
  // on to it, and enters the link page once the page, loaded, has shown none for as long as a
  // next page must show its own (ADR 0092 amendment of 2026-12-25). So does one with a stop
  // just past its plan, for the password or the passkey its stop is for (ADR 0036): a request
  // made since the step, one parked on this path at any time or one answered since the step.
  const linkShown = shown.some((entry) => entry.handler.kind === "link");
  if ((typesPassword || stopsPastPlan(run.metadata)) && linkShown) {
    const reading = await readSignInState(rt, run);
    if (!current(rt, run)) return true;
    const { documentId } = run.live.document;
    const passkeyAsked = () =>
      !typesPassword &&
      (reading?.signs.s5 === true ||
        asksPasskey(rt, run, path) ||
        parkedOn(rt, run.live.document, path) !== undefined);
    if (reading?.loaded !== true || reading.signs.s2 || passkeyAsked()) delete run.linkPage;
    else if (run.linkPage?.documentId !== documentId || run.linkPage.path !== path)
      run.linkPage = { documentId, path, since: Date.now() };
    if (!run.linkPage || Date.now() - run.linkPage.since < CONTINUATION_STABLE_MS)
      shown = shown.filter((entry) => entry.handler.kind !== "link");
  } else delete run.linkPage;
  if (!shown.length) {
    for (const { index, handler } of observable) {
      const check = observed.checks?.[offsets.get(index) ?? 0];
      if (check === "code-destinations")
        run.destinationMiss = { documentId: run.live.document.documentId, path, handler: index };
      // The person typed on the code's page, or chose an authenticator app there.
      if (handler.kind === "sent-code" && (check === "code-typed" || check === "code-not-sent"))
        endPersonsWait(rt, run);
    }
    notShown((entry) => {
      const from = offsets.get(entry.index) ?? 0;
      const own = (observed.checks ?? observed.targets).slice(from, from + entry.own);
      // A route field still shown beside a code page's button keeps it the sign-in page.
      const besideForm = observed.targets
        .slice(from + entry.own, from + entry.targets.length)
        .some(entry.handler.kind === "link" ? stillShown : (state) => state === "unique");
      return [...own, ...(besideForm ? ["sign-in-shown"] : [])].join(".");
    });
    return false;
  }
  // A `detail` handler learned beside the sign-in form on a route path (ADR 0061) is not
  // entered for the first time while that form shows a failure beside its fields: the
  // password was wrong, and the login marks a failure shown rather than entering it.
  if (
    shown.some(
      (entry) =>
        entry.handler.kind === "detail" &&
        !run.metadata.handlers.some((entered) => entered.index === entry.index),
    ) &&
    routeSignInPaths(run.recipe, run.metadata.route).includes(path)
  ) {
    const reading = await readSignInState(rt, run);
    if (!current(rt, run)) return true;
    if (reading?.decision === "rejected") {
      shown = shown.filter(
        (entry) =>
          entry.handler.kind !== "detail" ||
          run.metadata.handlers.some((entered) => entered.index === entry.index),
      );
      if (!shown.length) return false;
    }
  }
  const challenge = () =>
    stop
      ? stop.end()
      : change(rt, run, { type: "OBSERVED", result: "challenge", document: run.live.document });
  // A handler page shown again after its handler ran is left to the person, and so is a
  // second code in one login, so a wrong code or key is never retried into a lockout.
  // Neither does a page that shows this login's passkey button again after its press get
  // another method: a sign-in that failed is the person's (owner, 2026-12-25).
  const passkeyAgain = shown.some(
    (entry) =>
      entry.handler.kind === "passkey" &&
      run.metadata.handlers.some((entered) => entered.index === entry.index),
  );
  const refusal = (entry: (typeof entries)[number]) => {
    if (
      run.metadata.handlers.some((entered) => entered.index === entry.index) ||
      (passkeyAgain && otherMethods.has(entry.handler.kind))
    )
      return "shown-again" as const;
    const { handler } = entry;
    // A `detail` handler fills a value of a vault item linked to the login (ADR 0061):
    // one whose inputs ask only for details Pateat never fills is left to the person as
    // such, and so is one with no linked value for a writable input.
    if (handler.kind === "detail") {
      if (detailPicks.get(entry.index) !== undefined) return undefined;
      if (detailWaits.has(entry.index)) return "detail-reprompt" as const;
      return handler.fields.every((field) => manualDetails.includes(field.detail))
        ? ("detail-manual" as const)
        : ("detail-unlinked" as const);
    }
    // A sent code or link comes from the login's wait, not the item (ADR 0092).
    if (handler.kind === "sent-code" || handler.kind === "link") return undefined;
    // One login makes the site send one code: a second page that asks where is the
    // person's (ADR 0092 amendment of 2026-12-24).
    // The choice of a mailed code sends none for certain, so that page may follow it.
    // So is one of the page's own once the person pressed it, once the login typed a code
    // there, as one the site sent by itself and refused, or in a login that started again
    // because that page was left (amendment of 2026-12-25).
    if (handler.kind === "code-destination" || handler.kind === "email-code")
      return choseDestination(run) ||
        chose === "person" ||
        (handler.kind === "code-destination" &&
          handler.field !== undefined &&
          (run.metadata.codeAsked === true ||
            run.metadata.restarted === true ||
            ranBefore(ownCode(handler, "sent-code"))))
        ? ("code-used" as const)
        : undefined;
    const fact = handlerFact[handler.kind];
    if (!run.metadata.facts[fact]) return "missing-fact" as const;
    // A login that already typed or means to type a code never goes on to another one,
    // through the code field or the button that leads to it (ADR 0081).
    return (handler.kind === "totp" || handler.kind === "authenticator") &&
      attemptUsesCode(run.recipe, run.metadata)
      ? ("code-used" as const)
      : undefined;
  };
  // Which input of each shown `detail` handler this login fills: the first with a linked
  // value it may read and that is writable now (ADR 0061).
  const detailPicks = new Map<number, number | undefined>();
  // A handler whose only linked value is in an item that waits for the master password.
  const detailWaits = new Map<number, DetailWait>();
  for (const entry of shown)
    if (
      entry.handler.kind === "detail" &&
      !run.metadata.handlers.some((entered) => entered.index === entry.index)
    )
      detailPicks.set(
        entry.index,
        // oxlint-disable-next-line no-await-in-loop -- each check observes the live page through the content script
        await detailInput(rt, run, entry.handler, (wait) => detailWaits.set(entry.index, wait)),
      );
  if (!current(rt, run)) return true;
  // A page that asks for a code, or how to confirm the sign-in, may offer a passkey the
  // recipe does not know yet, also when the item has no code to type (ADR 0036 amendment of
  // 2026-12-25).
  if (!stop && !watching && shown.some((entry) => otherMethods.has(entry.handler.kind))) {
    if (await learnSecondFactorPasskey(rt, run, path)) return true;
    if (!current(rt, run)) return true;
  }
  // A `password` handler goes first but for an item with a passkey; refused, as when its
  // button shows again after its press, it ends the login there (ADR 0048).
  const fresh =
    shown[0]!.handler.kind === "password" && refusal(shown[0]!) !== undefined
      ? undefined
      : shown.find((entry) => refusal(entry) === undefined);
  // The handler this document clicked, shown again while the click is held: read as the
  // hold reads its button, so a page drawn again on the way to the signed-in page
  // (VRChat, 2026-11-08 04:48 UTC) neither ends the login, logs `shown-again`, nor drops
  // a `detail` handler's link.
  if (
    !fresh &&
    !stop &&
    held !== undefined &&
    run.metadata.settled !== true &&
    shown.some((entry) => entry.index === held)
  )
    return "held";
  // A `detail` handler's page shown again after its fill means the site refused the
  // value, so its link is not used again (ADR 0061); one that now asks another of the
  // item's secret questions asks a new question instead, so the answer's link stays.
  const newQuestion = new Set<number>();
  for (const entry of shown) {
    const answered = run.answers?.get(entry.index);
    if (
      entry.handler.kind === "detail" &&
      answered !== undefined &&
      refusal(entry) === "shown-again" &&
      // eslint-disable-next-line no-await-in-loop
      (await asksAnotherQuestion(rt, run, entry.handler, entry.index, answered))
    )
      newQuestion.add(entry.index);
    if (!current(rt, run)) return true;
  }
  if (shown.some((entry) => entry.handler.kind === "detail" && refusal(entry) === "shown-again")) {
    await forgetDetail(rt, run, newQuestion);
    if (!current(rt, run)) return true;
  }
  if (!fresh && run.metadata.signInFill) return false;
  // The document the press of the page's own send button loaded may show that button before
  // the code's input takes a value (ADR 0092 amendment of 2026-12-25).
  if (!fresh && !stop) {
    const [typing] = shown.flatMap(({ handler }) =>
      handler.kind === "code-destination"
        ? (ownCodeHandler(run.recipe.handlers, handler, "sent-code") ?? [])
        : [],
    );
    if (
      typing &&
      choseDestination(run) &&
      !ranBefore(typing) &&
      (await codeFieldAgain(rt, run, typing))
    )
      return current(rt, run) ? enterHandler(rt, run, path) : true;
    if (!current(rt, run)) return true;
  }
  if (!fresh) {
    const refused = refusal(shown[0]!)!;
    reportHandler(shown[0]!, refused);
    // The popup proposes the vault fields that could give the details (ADR 0061), and a
    // link whose value the page asked for again is not used again.
    const handler = shown[0]!.handler;
    if (
      handler.kind === "detail" &&
      (refused === "detail-unlinked" ||
        refused === "detail-reprompt" ||
        newQuestion.has(shown[0]!.index)) &&
      !stop
    )
      await offerDetails(rt, run, handler, shown[0]!.index);
    await challenge();
    // The linked value's item waits for the master password (owner, 2026-10-23 21:50
    // UTC): the window asks, and once the vault accepts it the value is filled as the
    // popup's Fill fills it, leaving the button to the person.
    const wait = detailWaits.get(shown[0]!.index);
    if (refused === "detail-reprompt" && wait && !stop)
      void popupDetailFill(
        rt,
        {
          version: 1,
          type: "login.detail.fill",
          tabId: run.live.document.tabId,
          documentId: run.live.document.documentId,
          detail: wait.detail,
          connectionId: run.metadata.account.connectionId,
          itemId: wait.itemId,
          fieldId: wait.fieldId,
        },
        { targets: wait.targets, ...(wait.proposed ? { proposed: true } : {}) },
      ).catch(() => undefined);
    return true;
  }
  // A sent code needs the login's wait (ADR 0092): one registered before the click that led
  // here, or now, on the login's first such page, once the judge named it. Without one the
  // code is the person's, and so is the choice of where it goes: Pateat makes the site send
  // no code it could not type (amendment of 2026-12-24). A page that shows its input beside
  // the button gets a new wait, so an earlier code is never typed there (of 2026-12-25).
  if (
    (fresh.handler.kind === "sent-code" && !(await registerSentCode(rt, run))) ||
    (fresh.handler.kind === "code-destination" &&
      !(await (fresh.handler.field ? freshDestinationWait : destinationWait)(
        rt,
        run,
        fresh.handler.channel,
      ))) ||
    (fresh.handler.kind === "email-code" && !(await destinationWait(rt, run, "email")))
  ) {
    if (!current(rt, run)) return true;
    reportHandler(fresh, "no-code-wait");
    await challenge();
    return true;
  }
  if (!current(rt, run)) return true;
  // A page that says a sign-in link was sent (ADR 0092, delivery 8): the login leaves it
  // to the person, watched, and opens the link its wait brings in its own tab. Without a
  // wait that can bring one, the page is the person's.
  if (fresh.handler.kind === "link") {
    const waiting = await awaitSentLink(rt, run, path, async () => {
      reportHandler(fresh, "link-wait");
      await challenge();
    });
    if (waiting || !current(rt, run)) return true;
    reportHandler(fresh, "no-code-wait");
    await challenge();
    return true;
  }
  if (fresh.handler.kind === "totp" || fresh.handler.kind === "authenticator") {
    // The code is made from the item's code field: its built-in TOTP, or the Text or
    // Hidden custom field its saved binding names, which the account must allow. The
    // button that goes on to the code is pressed only for a code the login can type.
    const authorized = await allowed(rt, run);
    if (!authorized) return true;
    const code = codeFieldOf(
      authorized.connection,
      run.metadata.account.itemId,
      authorized.bindings,
      run.recipe,
    );
    if (!code || !authorized.fieldIds.includes(code)) {
      reportHandler(fresh, "missing-fact");
      await challenge();
      return true;
    }
  }
  const field = fresh.handler.kind === "detail" ? detailPicks.get(fresh.index) : undefined;
  const steps = handlerSteps(fresh.handler, field);
  const event: LoginAttemptEvent = {
    type: "HANDLER",
    handler: fresh.index,
    ...(field === undefined ? {} : { field }),
    steps: steps.length,
    effects: steps.filter((step) => {
      const effect = loginStepEffect(step);
      return effect === "advance" || effect === "submit";
    }).length,
    document: run.live.document,
    // A login that pressed the passkey rather than the button that goes on to its password
    // never types that password after it.
    ...(stop?.instead ||
    (fresh.handler.kind === "passkey" &&
      passkeyInstead &&
      (passwordAhead || shown.some((entry) => entry.handler.kind === "password")))
      ? { instead: true as const }
      : {}),
  };
  // At a stop the attempt stays ready either way: only an entered handler counts.
  const entered = transitionLoginAttempt(run.metadata, event);
  if (entered.state !== "ready" || entered.handlers.length === run.metadata.handlers.length) {
    reportHandler(fresh, "no-room");
    if (run.metadata.signInFill) return false;
    await challenge();
    return true;
  }
  reportHandler(fresh, "entered");
  if (fresh.handler.kind === "passkey") passkeyPressed(rt, run.metadata.id);
  run.addressWaiting = false;
  // An earlier failure's element that still shows here is not this handler's (ADR 0029).
  const { rejection } = run.recipe;
  if (run.metadata.failureShown && rejection) {
    const earlier = await observe(rt, run, [rejection], ["present"]);
    if (!current(rt, run)) return true;
    if (earlier?.targets[0] === "unique") run.staleRejection = true;
  }
  await change(rt, run, event);
  return true;
}

/**
 * Whether the page took the sent code of this login's handler `index` and now asks for an
 * authenticator app's code on the same path, in an empty input found as that handler's, as
 * Vercel's one input takes the mailed code and then the app's (ADR 0027 amendment of
 * 2026-12-25, #2292). The page's words tell the two apart. One that says a code was refused is
 * still that handler's page, whatever other code it offers to take, also once it no longer
 * says so (`codeRefusedAt`), as a message that closes by itself.
 */
export async function sentCodeLeftForApp(
  rt: Runtime,
  run: Execution,
  index: number,
): Promise<boolean> {
  const handler = run.recipe.handlers?.[index];
  if (handler?.kind !== "sent-code") return false;
  const observed = await observe(rt, run, [handler.field], ["next-app-code"], { explain: true });
  if (observed?.path === handler.path && observed.checks?.[0] === "code-refused")
    rememberRefusal(run, handler.path);
  if (run.codeRefusedAt?.has(handler.path)) return false;
  return observed?.path === handler.path && observed.targets[0] === "unique";
}

/** Dot-joined check codes cut to whole codes within the log's 64 characters. */
function codes(joined: string): string {
  if (joined.length <= 64) return joined;
  const cut = joined.slice(0, 65);
  return cut.slice(0, cut.lastIndexOf("."));
}

/**
 * After a `totp` handler's fill, whether the page moved on by itself before the click
 * found its button (ADR 0027): to another path, or to a signed-in marker or the rejection
 * without the button. A button still shown is clicked once as planned.
 */
export async function submittedByPage(
  rt: Runtime,
  run: Execution,
  click: Extract<LoginStep, { kind: "click" }>,
): Promise<boolean> {
  const { rejection } = run.recipe;
  const proof = markerProof(run.recipe);
  const observed = await observe(
    rt,
    run,
    [click.target, ...proof.targets, ...(rejection ? [rejection] : [])],
    ["shown", ...proof.shown, ...(rejection ? ["present" as const] : [])],
    proof.links.length > 0
      ? { links: [false, ...proof.links], hidden: [false, ...proof.hidden] }
      : {},
  );
  if (!observed || !current(rt, run)) return false;
  if (observed.path !== click.path) return true;
  if (observed.targets[0] === "unique") return false;
  return (
    proof.proves(observed.targets, 1) ||
    (rejection !== undefined && observed.targets[1 + proof.targets.length] === "unique")
  );
}

/**
 * The page submitted a TOTP code by itself, a `totp` handler's or a route step's: the
 * code's click counts as done, and the page is settled as after a click. The code is
 * never filled again.
 * Returns whether the attempt took it.
 */
export async function codeSubmitted(rt: Runtime, run: Execution): Promise<boolean> {
  await change(rt, run, autoSubmitted(run.recipe, run.metadata));
  if (
    !current(rt, run) ||
    run.metadata.state !== "reconciling" ||
    run.metadata.operationKind !== "click"
  )
    return false;
  // The page submitted the code Pateat typed, as its click would have (ADR 0092).
  sentCodeSubmitted(rt, run, run.metadata.stepIndex);
  // Held as after the click: a page that shows "Verifying" with the button still there
  // is neither judged nor settled while it verifies.
  run.heldClick = run.metadata.stepIndex;
  delete run.heldForCaptcha;
  await reconcileBounded(rt, run);
  return true;
}
