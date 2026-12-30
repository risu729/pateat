import * as v from "valibot";
import {
  loginObservationSchema,
  passkeyAnswersRequest,
  type LoginAttemptMetadata,
  type LoginChooserRecipe,
  type LoginObservation,
  type LoginRecipe,
} from "@pateat/contracts";
import { observedPath } from "../../observation/path";
import type { ServiceTiming } from "../../service/transport";
import { extractResultSchema, observationSchema, stateResultSchema } from "../wire";
import { report, send, spend, spinning } from "./attempt";
import { openStop } from "./attempt-state";
import type { LoginGeneration } from "./deps";
import { judgedReads, judgeSlots } from "./generation-scope";
import { hideUsernames, readUsernames, usernameShape } from "./markers";
import { attemptRecipe } from "./moves";
import type { LoginReport } from "./report";
import type { Runtime } from "./state";
import { branchOf, frameKey, judgedPage, markerProof } from "./steps";
import type { LiveDocument } from "./types";

/** What the judge answered for a page a login's tab moved to, and how it was described. */
export type MoveAnswer = {
  verdict: Awaited<ReturnType<LoginGeneration["judge"]>>["verdict"];
  reason?: string;
  /** The recipe a `challenge` added what the page asks for to, as the service stored it. */
  added?: LoginRecipe | LoginChooserRecipe;
  disabledLeftOut: boolean;
  inputLeftOut: boolean;
  /** The path the page was judged on. */
  path: string;
};

/**
 * What the judge of a page is told of its login, or of the one that would start there (no
 * `id`); `document` is the login's own, in another tab for a page of a tab it opened.
 */
export type JudgedLogin = Pick<
  LoginAttemptMetadata,
  "recipeId" | "recipeRevision" | "route" | "account" | "layout" | "chooser"
> & { id?: string; document?: Pick<LiveDocument["document"], "tabId"> };

type MoveJudgeReport = Extract<LoginReport, { type: "judge" }>;

/**
 * Logs what became of the judgement of `document`, the page a login's tab moved to, one of a
 * tab it opened, named by its own tab ID alone, or the code page a login would start at.
 */
const judgeReporter =
  (rt: Runtime, record: JudgedLogin, document: LiveDocument["document"]) =>
  (
    verdict: MoveJudgeReport["verdict"],
    reason?: string,
    detail: { disabledLeftOut?: true; timing?: ServiceTiming } = {},
  ) =>
    report(rt, document, {
      type: "judge",
      tabId: document.tabId,
      origin: document.origin,
      recipeId: record.recipeId,
      recipeRevision: record.recipeRevision,
      route: record.route,
      verdict,
      ...(reason ? { reason } : {}),
      ...(record.id === undefined
        ? { codePage: true as const }
        : record.document?.tabId === document.tabId
          ? { moved: true as const }
          : {}),
      ...detail,
    });

/** Whether the tab shows another document than `live`'s by now. */
const gone = (rt: Runtime, { document }: LiveDocument) =>
  rt.documents.get(frameKey(document))?.document.documentId !== document.documentId;

/**
 * Has `live`, a page of another origin a login's tab moved to or the code page a login would
 * start at, describe itself as the judge is told of it; `unsent` says why it has no
 * description the judge may get.
 */
export async function describeMove(
  rt: Runtime,
  live: LiveDocument,
  recipe: LoginRecipe,
): Promise<{
  observation?: LoginObservation;
  unsent: string;
  disabledLeftOut: boolean;
  inputLeftOut: boolean;
}> {
  const none = (unsent: string) => ({ unsent, disabledLeftOut: false, inputLeftOut: false });
  const extracted = await send(rt, live, judgedPage(recipe)).then(
    (answer) => v.safeParse(extractResultSchema, answer),
    () => undefined,
  );
  if (!extracted) return none("unreachable");
  if (!extracted.success) return none("invalid-page");
  const { output } = extracted;
  if (!output.ok) return none(output.reason);
  const parsed = v.safeParse(loginObservationSchema, output.observation);
  if (!parsed.success) return none("invalid-page");
  const observation = parsed.output;
  if (!observation.complete) return none(output.gap || "incomplete");
  // The page may have changed its own URL since it announced (history.pushState), as a
  // signed-in single-page app does while it loads; no recipe path applies on this
  // origin, so the page is judged at the path it shows now.
  if (observation.origin !== live.document.origin) return none("page-changed");
  return {
    observation,
    unsent: "",
    disabledLeftOut: output.disabledLeftOut === true,
    inputLeftOut: output.inputLeftOut === true,
  };
}

/**
 * Describes `live`, a page of another origin a login's tab moved to, or the code page a login
 * would start at (ADR 0049 amendment of 2026-12-25), and asks the judge of ADR 0029 once, with
 * every matching account's username hidden from it. Of the second the judge is told that no
 * step of a sign-in led there (`direct`). `undefined`, logged as `not-sent`, for a page that
 * cannot be described or sent, or one that went away. `username` is the login's own.
 */
export async function askMoveJudge(
  rt: Runtime,
  record: JudgedLogin,
  live: LiveDocument,
  recipe: LoginRecipe,
  username: string,
): Promise<MoveAnswer | undefined> {
  const { document } = live;
  const reportJudge = judgeReporter(rt, record, document);
  const stale = () => gone(rt, live);
  if (!rt.generation) {
    reportJudge("not-sent", "no-service");
    return undefined;
  }
  const { observation, unsent, disabledLeftOut, inputLeftOut } = await describeMove(
    rt,
    live,
    recipe,
  );
  const left = () => (disabledLeftOut ? { disabledLeftOut: true as const } : {});
  if (stale()) return undefined;
  if (!observation) {
    reportJudge("not-sent", unsent, left());
    return undefined;
  }
  // The login's own username's shape, for the judge's slots, from the value already read.
  const shape = usernameShape(rt, { complete: true }, username ? [username] : []);
  // The usernames of the items that match the page are hidden too, as for any judged page.
  const matching = await judgedReads(rt, live);
  const others = await readUsernames(
    rt,
    live,
    matching?.reads.filter(
      ({ connection, itemId }) =>
        connection.id !== record.account.connectionId || itemId !== record.account.itemId,
    ),
  );
  const hidden = hideUsernames(rt, observation, others && [username, ...others], live);
  if (stale()) return undefined;
  if ("reason" in hidden) {
    reportJudge("not-sent", hidden.reason, left());
    return undefined;
  }
  // The account's slots go with the page, as for every judged page (owner 2026-10-23).
  const judged = await judgeSlots(rt, document.origin, record.account, record.route, {
    usernameShape: shape,
  });
  if (stale()) return undefined;
  const spin = spinning(rt, document.tabId);
  const asked = Date.now();
  const {
    verdict,
    reason,
    timing,
    recipe: added,
  } = await rt.generation
    .judge(
      recipe.id,
      recipe.revision,
      // The service knows no `passkey` route on a recipe without its button; the page's
      // own request stands for that route the same way (ADR 0034), as for any judged page.
      record.route === "sent"
        ? "sent"
        : record.route === "passkey" && !passkeyAnswersRequest(recipe)
          ? "passkey"
          : "password",
      hidden.observation,
      spin.sent(() => reportJudge("sent", undefined, left())),
      // A description that left out a disabled field says so (ADR 0029); only `signed-in`
      // completes a moved login then.
      branchOf(record),
      disabledLeftOut ? true : undefined,
      undefined,
      judged.slots,
      ...(record.id === undefined ? ([undefined, undefined, undefined, true] as const) : []),
    )
    .finally(spin.stop);
  if (record.id !== undefined) spend(rt, record.id, Date.now() - asked, timing);
  reportJudge(verdict, reason, { ...left(), ...(timing ? { timing } : {}) });
  return {
    verdict,
    ...(reason === undefined ? {} : { reason }),
    ...(added === undefined ? {} : { added }),
    disabledLeftOut,
    inputLeftOut,
    path: observation.path,
  };
}

/**
 * For a login of any route whose tab moved to `live`, a quiet page of another origin
 * (`stepMoveFits`) that does not show the account's username (ADR 0022), as after an
 * identifier's Next, or a frame's watched login past its credential's 30 seconds
 * (`frameMoveFits`): whether a signed-in marker learned on that origin shows, or else the
 * judge of ADR 0029, asked once, answers `signed-in` for the page or found it signed in
 * before, or answers `optional` (ADR 0065) for a page described without leaving a
 * disabled field out, once the attempt sent its credential (a password, a TOTP code or a
 * passkey answer) and without a stop (ADR 0036). A judge that cannot decide, a page that
 * cannot be described or sent, and any other verdict end the login `left-origin` (a
 * watched one where it stopped), each logged. Once the answer is back, the page must still be
 * loaded and show no password field, code input or CAPTCHA, with no passkey request since
 * `since`, the step the move follows. `username` is the login's own, hidden from the page as for
 * any judged page.
 */
export async function judgeMove(
  rt: Runtime,
  record: LoginAttemptMetadata,
  live: LiveDocument,
  username: string,
  since: number,
): Promise<boolean> {
  const { document } = live;
  const recipe = await attemptRecipe(rt, record);
  const reportJudge = judgeReporter(rt, record, document);
  const stale = () => gone(rt, live);
  if (!recipe) {
    reportJudge("not-sent", "recipe-unavailable");
    return false;
  }
  // A marker learned on this origin proves the sign-in, as on the recipe's own origin.
  const proof = markerProof(recipe, document.origin);
  if (proof.targets.length > 0) {
    let observed: v.InferOutput<typeof observationSchema> | undefined;
    try {
      const parsed = v.safeParse(
        observationSchema,
        await send(rt, live, {
          type: "login.observe",
          path: live.path,
          targets: proof.targets,
          require: proof.shown,
          links: proof.links,
          hidden: proof.hidden,
        }),
      );
      observed = parsed.success ? parsed.output : undefined;
    } catch {
      observed = undefined;
    }
    if (stale()) return false;
    if (observed && proof.proves(observed.targets)) return true;
    if (
      observed?.targets.some(
        (state, index) => proof.links[index] && (state === "unique" || state === "ambiguous"),
      )
    ) {
      // A marker shows, but does not prove the sign-in: the service would not judge it.
      reportJudge("not-sent", "marker-shown");
      return false;
    }
  }
  const answer = await askMoveJudge(rt, record, live, recipe, username);
  if (!answer) return false;
  const { verdict, reason, disabledLeftOut, inputLeftOut } = answer;
  if (verdict === "rejected") live.moveMiss = "judged-rejected";
  // `optional` (ADR 0065) completes it only on a full description with no radio button,
  // select or text area left out, once the attempt's credential went back: the item's
  // password or a TOTP code it submitted, or Pateat's answer to its step's passkey request,
  // whatever the route (owner, 2026-11-08; a move within the site may follow an
  // identifier's Next), and not for a login stopped before its missing password, which
  // only `signed-in` proves (ADR 0036).
  const fill = rt.passwordFills.get(document.tabId);
  const effect = rt.effects.get(document.tabId);
  const own = effect?.attemptId === record.id ? effect : undefined;
  const requestAt = own?.requestAt;
  const sent =
    (fill?.attemptId === record.id && fill.submitted) ||
    own?.code !== undefined ||
    (requestAt !== undefined &&
      [document.origin, record.document.origin, recipe.origin].some(
        (from) => (rt.passkeyAnswers.get(`${document.tabId} ${from}`)?.at ?? -1) >= requestAt,
      ));
  const optional = verdict === "optional";
  if (
    verdict !== "signed-in" &&
    !(verdict === "unclear" && reason === "judged-signed-in") &&
    !(
      optional &&
      !disabledLeftOut &&
      !inputLeftOut &&
      openStop(rt, record, [document.origin, record.document.origin, recipe.origin]) ===
        undefined &&
      sent
    )
  )
    return false;
  // An optional page must still be on the path it was judged on.
  if (optional) {
    let at: unknown;
    try {
      at = await send(rt, live, { type: "login.observe", path: live.path, targets: [] });
    } catch {
      return false;
    }
    const shown = v.safeParse(observationSchema, at);
    if (stale() || !shown.success || observedPath(shown.output.path) !== answer.path) return false;
  }
  // The answer can take a while: the page must still be loaded and show no sign-in step.
  let again: unknown;
  try {
    again = await send(rt, live, { type: "login.state" });
  } catch {
    return false;
  }
  const parsed = v.safeParse(stateResultSchema, again);
  if (stale() || !parsed.success || !parsed.output.ok || !parsed.output.loaded) return false;
  const { signs } = parsed.output;
  const requested = rt.passkeyRequests.get(`${document.tabId} ${document.origin}`);
  return !signs.password && !signs.code && !signs.captcha && (requested ?? 0) < since;
}
