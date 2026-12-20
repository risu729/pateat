import {
  type LoginAttemptMetadata,
  type LoginDocument,
  type LoginChooserRecipe,
  type LoginRecipe,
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
  notStarted: (detail: string, visit?: ConfirmVisit) => void;
  recorded: LoginAttemptMetadata | undefined;
  /**
   * This admission released a finished login of the tab that never proved it signed in,
   * as one that left the origin (ADR 0062 A): the login it starts never takes the `sent`
   * route, since ADR 0062's limit does not count such a login (ADR 0092 amendment of
   * 2026-12-20).
   */
  unconfirmed?: true;
  askKey: string;
  ask: AskReason | undefined;
  switched: boolean;
  previous: LoginAttemptMetadata | undefined;
  recipe: LoginRecipe | undefined;
  layoutChoices: LayoutChoice[];
  layoutCount: number;
  chooser: LoginChooserRecipe | undefined;
  shownOther: boolean;
  later: LaterStart | undefined;
  revised: boolean;
  start: { path: string } | undefined;
  /**
   * The page shows only a recipe's `passkey` handler a login may start at (ADR 0049
   * amendment of 2026-12-19): no first step, so `start` is unset. Once such a start is
   * admitted, `start` is its path and `handler` the handler's index in `recipe`.
   */
  handlerStart?: { path: string };
  handler?: number;
  signIn: { path: string; identifier?: true | undefined; passkey?: true | undefined } | undefined;
  shown: Shown | undefined;
  list: ListOffer | undefined;
  entryHello: Announced | undefined;
  unoffered: Unoffered | undefined;
};

export type AdmitStartContext = AdmitContext & { recipe: LoginRecipe };
