import type { LoginChooserRecipe, LoginEntryRecipe, LoginRecipe } from "@pateat/contracts";
import type { ServiceTiming } from "../../service/transport";

// What came of the pages a login offers to the service, and what else a login finds out before
// or after such a request; its report gives only codes of them (ADR 0019).

/**
 * What came of a repeat login's signed-in page sample (ADR 0029, owner 2026-10-18 08:05
 * UTC): `not-due` when none is due (this device sent one of the recipe and branch in the
 * last 30 days, or no service is paired), `not-sent` with why when one was due but the page
 * could not be described, the sample recorded, or the site was excluded before it left,
 * `kept`, `recent`, `gone` or `refused` for the service's answer (it logged the page, had a
 * sample already, no longer holds the recipe revision, or turned the page away), `failed`
 * with the transport's code.
 */
export type PageSampleOutcome =
  | { outcome: "not-due"; reason?: string }
  | { outcome: "not-sent"; reason: string }
  | { outcome: "kept" | "recent" | "gone" | "refused" }
  | { outcome: "failed"; reason: string };

/**
 * Whether a repair of a recipe the chosen item cannot run may be sent (ADR 0058 A, amended
 * by ADR 0041): `claimed`, with `release` to drop the claim for a request that never reached
 * the model; `not-due` when no service is paired (`not-connected`) or this device sent one
 * for the recipe and route in the last 3 days; `not-sent` when the claim could not be recorded first
 * (`storage-unavailable`).
 */
export type RecipeRepairClaim =
  | { outcome: "claimed"; release(): Promise<void> }
  | { outcome: "not-due" | "not-sent"; reason?: string };

/**
 * What came of one page offered for generation: the model's recipe, with the fields its
 * custom slots name remembered for `slotFields` and the recipe cache pulled once (a failed
 * pull is not reported, so the cache may not hold it yet: a continuation's login takes the
 * returned recipe itself), or its abstention, a failure or refusal with its code, or why
 * nothing was sent, for the local log. `retry` marks a page left free to send again: its
 * request did not reach the model, or it was not sent because no service is paired,
 * storage could not be written or a request for it is still in flight (ADR 0016); a
 * continuation's login then gives its request back for a later document to send (ADR
 * 0018). A continuation of a revoked or since-changed recipe is not marked.
 */
export type GenerationOutcome =
  /** A route recipe, or a chooser recipe for a list of accounts (ADR 0028). */
  (
    | { outcome: "recipe"; recipe: LoginRecipe | LoginChooserRecipe }
    | {
        outcome: "abstained" | "failed" | "unavailable" | "skipped";
        reason: string;
        retry?: true;
      }
    | {
        outcome: "failed";
        reason: "invalid-output";
        /** Which check refused the model's output (`json`, `schema` or `plan`). */
        check: "json" | "schema" | "plan";
        /** The plan check's code or the output format's issue. */
        detail?: string;
        /** For an output format issue: where in the output it was. */
        path?: string;
        /** Refused output came from a model call, so the page is never left free. */
        retry?: never;
      }
  ) &
    ServiceTimed;

/** What came of a page sent as a site's sign-in entry (ADR 0031): its entry recipe, or not. */
export type EntryGenerationOutcome =
  | ({ outcome: "recipe"; recipe: LoginEntryRecipe } & ServiceTimed)
  | Exclude<GenerationOutcome, { outcome: "recipe" }>;

/** A saved username's length and the most a page's account fields take, in UTF-16 units. */
export type UsernameTooLong = { length: number; maxLength: number };

/** How long a request that reached the service took, for the local log (ADR 0019). */
export type ServiceTimed = { timing?: ServiceTiming };
