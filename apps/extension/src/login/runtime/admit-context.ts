import {
  type LoginAttemptMetadata,
  type LoginDocument,
  type LoginChooserRecipe,
  type LoginRecipe,
  type StartHandlerKind,
} from "@pateat/contracts";
import {
  type Shown,
  type ListOffer,
  type Announced,
  type Unoffered,
  type Readiness,
  type LiveDocument,
  type ConfirmVisit,
  type LayoutChoice,
  type LaterStart,
} from "./types";
import type { ShownBranch } from "./admit-layouts";
import type { AskReason } from "../choice-wire";
import type { ManualAuthorization } from "./manual-scope";

export type AdmitContext = {
  document: LoginDocument;
  /**
   * When this announcement reached the worker, and the document's service and person time
   * then, for the local log's `startMs` (ADR 0019).
   */
  received: { at: number; spentMs: number };
  key: string;
  incognito: boolean | undefined;
  siteOrigin: string;
  live: LiveDocument;
  paused: boolean;
  manual?: ManualAuthorization;
  refuse: (
    reason: string,
    detail?: string,
    unrelated?: boolean,
    candidates?: number,
  ) => Promise<Readiness>;
  notStarted: (detail: string, visit?: ConfirmVisit, unsent?: string) => void;
  recorded: LoginAttemptMetadata | undefined;
  /**
   * This admission released a finished login of the tab that never proved it signed in,
   * as one that left the origin (ADR 0062 A): the login it starts never takes the `sent`
   * route, since ADR 0062's limit does not count such a login (ADR 0092 amendment of
   * 2026-12-20).
   */
  unconfirmed?: true;
  /**
   * The page an SSO flow of the tab reached asks for the item's second secret
   * (`ssoAsksAgain`): it is classified or filled as a verification, with no SSO offer.
   */
  ssoAsksAgain?: true;
  askKey: string;
  ask: AskReason | undefined;
  switched: boolean;
  previous: LoginAttemptMetadata | undefined;
  recipe: LoginRecipe | undefined;
  layoutChoices: LayoutChoice[];
  /**
   * The recipe's layouts that fit the page less than `layoutChoices`, newest first: tried
   * only once one of those is refused on its form (`planStart`, ADR 0049 amendment of
   * 2026-12-25).
   */
  layoutsLeft?: LayoutChoice[];
  layoutCount: number;
  chooser: LoginChooserRecipe | undefined;
  /** The branch of the list the page shows in the list's place, without a click (ADR 0028). */
  shownBranch: ShownBranch | undefined;
  later: LaterStart | undefined;
  revised: boolean;
  start: { path: string } | undefined;
  /**
   * The page shows only a recipe's handler a login may start at, of this kind (ADR 0049
   * amendments of 2026-12-19 and 2026-12-24): no first step, so `start` is unset. Once such
   * a start is admitted, `start` is its path and `handler` the handler's index in `recipe`.
   */
  handlerStart?: { path: string; kind: StartHandlerKind };
  handler?: number;
  signIn: { path: string; identifier?: true | undefined; passkey?: true | undefined } | undefined;
  shown: Shown | undefined;
  list: ListOffer | undefined;
  entryHello: Announced | undefined;
  unoffered: Unoffered | undefined;
};

export type AdmitStartContext = AdmitContext & { recipe: LoginRecipe };
