import type { AskReason } from "../choice-wire";
import type { LaterStart } from "./types";

/** The document and login an admission would start or resume, as its decisions read them. */
export interface StartFacts {
  /** The tab's own login goes on in this document. */
  readonly resumed: boolean;
  /** The document follows an account switch of the tab's login. */
  readonly switched: boolean;
  /** Why the tab asks for an account, if it does. */
  readonly ask: AskReason | undefined;
  /** Automatic login of the site is paused and nothing goes on (ADR 0062). */
  readonly paused: boolean;
  /** The document is the tab's page, not a frame of it. */
  readonly top: boolean;
}

/**
 * Whether the document is filled with the single account to use while the tab asks, without
 * pressing anything (ADR 0021 D). The relogin limit fills nothing (ADR 0062), nor does a
 * site that asks every time after a one-time pick, also while the tab asks for another
 * reason (ADR 0063). A page the site rejected a login on is never filled again, on any
 * path, and any other is filled once on each path.
 */
export const fillsWhileAsking = (
  { resumed, switched, ask }: Pick<StartFacts, "resumed" | "switched" | "ask">,
  filled: { everyTime: boolean; rejected: boolean; onPath: boolean },
): boolean =>
  ask !== undefined &&
  ask !== "relogin-limit" &&
  !filled.everyTime &&
  !resumed &&
  !switched &&
  !filled.rejected &&
  !filled.onPath;

/** The route a recipe lacks for what the chosen item holds (ADR 0058 A). */
export type UnfitRoute = "passkey" | "password" | "sent";

export interface RepairFacts extends StartFacts {
  /** The start page is a chooser's list. */
  readonly chooser: boolean;
  /** The list's page shows the form of its "another account" branch instead (ADR 0028). */
  readonly shownOther: boolean;
  /** The list is still read for its "another account" button (ADR 0036). */
  readonly deferred: boolean;
  /** The page shows a later step of the recipe alone (ADR 0049). */
  readonly later: boolean;
  /** The probe build's own page. */
  readonly probe: boolean;
  /** The recipe was generated, not shipped. */
  readonly generated: boolean;
  /** The service takes repairs. */
  readonly repairs: boolean;
  /** A login of the recipe runs or is watched in a tab. */
  readonly inUse: boolean;
}

/**
 * What keeps the start page of a recipe the chosen item cannot run from being sent for
 * repair in this visit (ADR 0058 A, amended by ADR 0041), or undefined when it is sent:
 * only for a new login of the tab's page, or of a frame of it for the password route (ADR
 * 0086), that starts at the recipe's first step, neither while the tab asks nor after an
 * account switch, nor on a chooser's list, and while no login of the recipe runs or is
 * watched in any tab.
 */
export function repairKept(unfit: UnfitRoute, facts: RepairFacts): string | undefined {
  const kept: [string, boolean][] = [
    ["resumed", facts.resumed],
    ["switched", facts.switched],
    ["tab-asks", facts.ask !== undefined],
    ["chooser", facts.chooser],
    ["shown-other", facts.shownOther],
    ["deferred", facts.deferred],
    ["later-start", facts.later],
    ["paused", facts.paused],
    ["frame", unfit === "passkey" && !facts.top],
    ["probe", facts.probe],
    ["not-generated", !facts.generated],
    ["no-repairs", !facts.repairs],
    ["recipe-in-use", facts.inUse],
  ];
  return kept.find(([, keeps]) => keeps)?.[0];
}

/**
 * Whether a page whose recipe has no route for the item's passkey still waits for the
 * page's own passkey request, which may come only after this start (ADR 0034 amendment of
 * 2026-10-25).
 */
export const awaitsPageRequest = (
  unfit: UnfitRoute | undefined,
  { resumed, switched, ask, paused, top }: StartFacts,
  request: {
    /** The request came already. */
    pending: boolean;
    /** The recipe's `passkey` route answers the page's request, as it has no button. */
    answers: boolean;
  },
): boolean =>
  unfit === "passkey" &&
  !request.pending &&
  !resumed &&
  !switched &&
  ask === undefined &&
  !paused &&
  top &&
  request.answers;

/**
 * Where a login starts whose page shows a later step alone (ADR 0049): at the first step
 * that shows in the variant its account fits, or that a passkey answer falls back to. An
 * item without a password goes no further than the step before its password.
 */
export function laterStart(
  later: Pick<LaterStart, "variants" | "partial">,
  plan: { variant: number | undefined; stopAt: number | undefined },
):
  | { startAt: number; partial: boolean }
  | { miss: "later-variant" | "password-empty:later-start" } {
  const { variant, stopAt } = plan;
  const startAt = variant === undefined ? undefined : later.variants.get(variant)?.[0];
  if (startAt === undefined) return { miss: "later-variant" };
  if (stopAt !== undefined && stopAt <= startAt) return { miss: "password-empty:later-start" };
  return { startAt, partial: later.partial.has(`${variant}:${startAt}`) };
}
