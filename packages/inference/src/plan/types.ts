import type { LoginStep, LoginTarget } from "@pateat/contracts";
import type { AccountListRejection } from "../account-list";
import type { CardFormRejection } from "../card-form";

/**
 * A role's proposal for the observed page, expressed in observation-local candidate
 * IDs. It becomes executable steps only after {@link validatePagePlan}.
 */
export type PagePlan = {
  fields: { slot: string; candidate: string }[];
  /**
   * The button that advances or submits, or the last field of a form that shows no button,
   * whose form is then submitted as pressing Enter in that field does (ADR 0064).
   */
  action: { candidate: string; purpose: "advance" | "submit" };
  /** The button or link that switches to another account, when the page offers one. */
  accountSwitch?: string | undefined;
};

export type PlanRejection =
  | "empty-plan"
  | "unknown-slot"
  | "unknown-candidate"
  | "duplicate-slot"
  | "duplicate-candidate"
  | "incompatible-role"
  | "mixed-groups"
  /**
   * A secret went into a sign-in form's lone `new-password` field, but the plan fills no
   * identifier of that form ({@link loneNewPassword}), nor is the page one that follows the
   * account's username and reads as a sign-in page ({@link signsInAlone}).
   */
  | "lone-new-password";

/**
 * A plan whose steps fill each field under its recipe slot: for a custom-field slot the
 * `name` {@link customSlotNames} gave it, otherwise the requested slot ID. `fields[].slot`
 * stays the requested ID.
 */
export type ValidatedPagePlan = Omit<PagePlan, "fields"> & {
  fields: { slot: string; candidate: string; name?: string }[];
  steps: LoginStep[];
  switchTarget?: LoginTarget;
};

/**
 * One more identifier set the page shows for the same sign-in (ADR 0027), such as a
 * contract number beside a branch and account number: its own fields and action.
 */
export type PageAlternative = Pick<PagePlan, "fields" | "action">;
/**
 * The generation role's page plan: the primary set, any other sets as alternatives, and
 * the button that signs in with a passkey instead (ADR 0027).
 */
export type GeneratedPagePlan = PagePlan & {
  alternatives?: PageAlternative[] | undefined;
  passkeyButton?: string | undefined;
  /** The button that sends a sign-in code or link, the `sent` route's (ADR 0092). */
  sendButton?: string | undefined;
};
/**
 * A validated page plan whose alternatives become the password route's other variants and
 * whose passkey button, kept only when it passes {@link validateGeneratedPage}'s checks,
 * becomes the `passkey` route.
 */
export type ValidatedGeneratedPage = ValidatedPagePlan & {
  alternatives?: ValidatedPagePlan[];
  passkeyButton?: string;
  passkeyTarget?: LoginTarget;
  passkeyOnly?: true;
  /** Kept by `sendButtonOf` (ADR 0092, delivery 8). */
  sendButton?: string;
  sendTarget?: LoginTarget;
};
export type GeneratedPageRejection =
  | PlanRejection
  /** One element is filled under different recipe slots in different sets. */
  | "inconsistent-candidate"
  /**
   * Two sets fill the same slots or the same elements, or one set's slots are a subset of
   * another's.
   */
  | "duplicate-variant"
  /** More alternatives than {@link MAX_PAGE_ALTERNATIVES}. */
  | "too-many-variants"
  /** A page with several sets has a set whose action advances instead of submitting. */
  | "variant-advance"
  /** An account-list answer that failed {@link validateAccountList} (ADR 0028). */
  | AccountListRejection
  /** A request with slots was answered with a sign-in entry (ADR 0031). */
  | "unexpected-entry"
  /** A logout answer's control logs out elsewhere or ends the account (ADR 0063). */
  | "unsafe-control"
  /** A card judgement the local checks refused (ADR 0035 amendment of 2026-12-11). */
  | CardFormRejection
  /** A card choice that names no card of the request (ADR 0035 amendment of 2026-12-25). */
  | "unknown-card"
  /**
   * A `confirm` or `unclear` plan fills a form that also sets a new password anywhere but
   * its current password input, or with anything but the password
   * (`verificationPlanRejection`, ADR 0035).
   */
  | "password-change-field"
  /**
   * A `sign-in` plan fills a form that reads as changing the password, whose button would
   * save the account's changes (`signInPlanRejection`, ADR 0035).
   */
  | "password-change-form";
