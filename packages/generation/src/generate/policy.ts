import {
  type DeviceModel,
  type GenerationUnavailableReason,
  type LoginRecipe,
  type SyncRecipeChange,
} from "@pateat/contracts";
import {
  type AttemptKey,
  type GenerationBackend,
  type KeptJudgement,
  type RepairFamily,
} from "../backend";

/** A page tried is not sent to the model again for this long (owner, 2026-10-12). */
export const ATTEMPT_WINDOW_MS = 10 * 60 * 1000;
/** Room required before paying for a new page's recipe generation. */
export const MIN_GENERATION_RECIPE_ROOM_BYTES = 32 * 1024;
const DAY_MS = 24 * 60 * 60 * 1000;
/**
 * Judge requests per recipe per UTC day, whatever the path and the verdict (ADR 0027; 20
 * until the owner asked for much looser daily limits on 2026-12-24); each counts once,
 * however many model calls its fallbacks make.
 */
export const JUDGEMENTS_PER_RECIPE_DAY = 200;
export const utcDayStart = (now: number) => now - (now % DAY_MS);
/**
 * Whether a page's row without a verdict is one a request left that failed, as on a model
 * call that timed out, and no longer one being judged: it is `ATTEMPT_WINDOW_MS` old. Such
 * a page is judged again (ADR 0029 amendment of 2026-12-25).
 */
export const judgementFailed = (kept: KeptJudgement, now: number): boolean =>
  kept.verdict === null && kept.judgedAt !== undefined && kept.judgedAt < now - ATTEMPT_WINDOW_MS;
/**
 * One judge request's place in the recipe's judgements of the UTC day (ADR 0027 amendment
 * of 2026-12-24). A request is counted just before its first model call: where the model is
 * asked here, in `beforeSend`; for a device's own key, before the device is handed its
 * first call, since `beforeSend` runs only once it has made them all. A device's later
 * passes carry its responses: that request is counted already, so the limit no longer
 * stops it and its paid calls are used.
 */
export function judgementQuota(
  backend: GenerationBackend,
  recipeId: string,
  device: DeviceModel | undefined,
) {
  const counted = device !== undefined && device.responses.length > 0;
  /** Counts the request unless the day is full; whether it was counted. */
  const reserve = (now: number) =>
    backend.reserveJudgement(recipeId, now, {
      since: utcDayStart(now),
      limit: JUDGEMENTS_PER_RECIPE_DAY,
    });
  return {
    /** Whether the day still has room for this request, or already counts it. */
    hasRoom: async (now: number) =>
      counted ||
      (await backend.judgementsSince(recipeId, utcDayStart(now))) < JUDGEMENTS_PER_RECIPE_DAY,
    /** For `beforeSend`: a device's request was counted when it was handed its first call. */
    reserveSend: async (now: number) => device !== undefined || (await reserve(now)),
    /** For `beforeDeviceCall`. */
    reserveDeviceCall: reserve,
  };
}

/**
 * The prompt version a page of `addressOnly` (ADR 0029 amendment of 2026-12-24) keeps its
 * judgement under: the usual judge's, marked, so its row never answers another page of the
 * path, nor theirs it.
 */
export const addressOnlyVersion = (usualVersion: string) => `${usualVersion}-address-only`;

/**
 * The prompt version a page on another origin of the recipe's site keeps its judgement under
 * (ADR 0022 amendment of 2026-12-25): the usual judge's, marked, as only there a code page is
 * kept in `movedCodes`. A `challenge` kept while no recipe could hold such a page then
 * never stands in its way.
 */
export const movedPageVersion = (usualVersion: string) => `${usualVersion}-moved`;

/**
 * One generated recipe per origin and start path, so devices generating together
 * converge on it, and a page where another recipe of the origin does not start gets its
 * own (ADR 0016, "Pages where no recipe starts").
 */
export async function generatedRecipeId(origin: string, startPath: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify([origin, startPath])),
  );
  return `gen-${new Uint8Array(digest).toHex().slice(0, 32)}`;
}

/**
 * The ID of an origin and path's sign-in entry (ADR 0031 amendment of 2026-12-25): derived
 * from a different input than a generated recipe's, as a logout recipe's is, so the entry is
 * kept beside the login recipe whose form it opens on the same path.
 */
export async function generatedEntryRecipeId(origin: string, path: string) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(["entry", origin, path])),
  );
  return `gen-${new Uint8Array(digest).toHex().slice(0, 32)}`;
}

/**
 * The repair limit of ADR 0041: a device asks to repair a recipe's family at most once a
 * UTC day, whatever came of the call. The native routes (forms, lists and entries) and the
 * SSO entries (ADR 0026 amendment of 2026-11-12) are separate families, so a repair of
 * one never uses up the other's. `recheck` reads the stored head again once the request
 * holds a call slot. Two repairs at once both pass and are both charged; the recipe's
 * revision claim keeps one write (ADR 0018).
 */
export function repairWindow(
  backend: GenerationBackend,
  key: { recipeId: string; baseRevision: number; family: RepairFamily },
  recheck: () => Promise<GenerationUnavailableReason | undefined>,
) {
  const { recipeId, baseRevision, family } = key;
  return {
    gate: async (now: number) => {
      const stale = await recheck();
      if (stale) return stale;
      return (await backend.repairedSince(recipeId, family, utcDayStart(now)))
        ? "repair-limit"
        : undefined;
    },
    // Earlier days' rows decide nothing any more.
    beforeSend: (now: number) =>
      backend.recordRepair(recipeId, family, baseRevision, now, utcDayStart(now)),
  };
}

/**
 * The 10-minute retry window of one generation call and its attempt row (ADR 0016), keyed
 * by the recipe, the chooser branch (empty without one), the path and the revision the
 * call's write replaces. `recheck` reads the stored head again once the request holds a
 * call slot. The same page asked twice at once passes twice and is charged twice; the
 * recipe's revision claim keeps one write (ADR 0018).
 */
export function attemptWindow(
  backend: GenerationBackend,
  key: AttemptKey,
  recheck: () => Promise<GenerationUnavailableReason | undefined>,
  manual = false,
) {
  return {
    gate: async (now: number) => {
      const stale = await recheck();
      if (stale) return stale;
      return !manual && (await backend.attemptedSince(key, now - ATTEMPT_WINDOW_MS))
        ? "recently-tried"
        : undefined;
    },
    beforeSend: (now: number) => backend.recordAttempt(key, now, now - ATTEMPT_WINDOW_MS),
  };
}

/** Whether two route recipes are the same apart from their revision, absent ones included. */
export const sameRoute = (left: LoginRecipe | undefined, right: LoginRecipe | undefined) =>
  left === right ||
  (left !== undefined &&
    right !== undefined &&
    JSON.stringify({ ...left, revision: 0 }) === JSON.stringify({ ...right, revision: 0 }));

/**
 * Why a recipe head read again once the request holds a call slot can no longer be judged
 * at the revision that ran: revoked, gone or replaced meanwhile.
 */
export function staleHead(
  latest: SyncRecipeChange | null,
  revision: number,
): "recipe-revoked" | "recipe-conflict" | undefined {
  if (latest?.state === "revoked") return "recipe-revoked";
  return latest?.state === "active" && latest.revision === revision ? undefined : "recipe-conflict";
}
