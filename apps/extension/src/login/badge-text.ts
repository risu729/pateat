import type { TFunction } from "i18next";
import type { PauseState } from "./pause";
import { i18n } from "../i18n";
import type { AskReason } from "./choice-wire";
import type { SiteCount, SiteCountState, UncheckedReason } from "./site-count";
import type { BadgeResult } from "./badge-result";

// The texts, colours and tooltips of the toolbar badge (ADR 0038); `badge.ts` says which shows.

export type BadgeDetails = {
  tabId: number;
  text?: string;
  color?: string;
  textColor?: string;
  title?: string;
};

/**
 * What the card keyboard shortcut's last press in the tab did (ADR 0035): a card it filled
 * (`filled`), a fill that filled nothing (`failed`), or a popup it could not open
 * (`choose`), with its tooltip, translated when drawn, until `until` at the latest.
 */
export type BadgeCardNotice = {
  mark: "filled" | "failed" | "choose";
  until: number;
  title(t: TFunction): string;
};

export type Shown = Required<Omit<BadgeDetails, "tabId">>;

/**
 * A waiting account choice: how many accounts match, why the tab asks (ADR 0021 D, ADR
 * 0062, ADR 0063), and whether its site is paused (ADR 0062).
 */
export type Choice = { count: number; ask?: AskReason; paused?: true };

export const STYLES = {
  choice: { color: "#8a5a00", textColor: "#ffffff" },
  busy: { color: "#4f46e5", textColor: "#ffffff" },
  failed: { color: "#b91c1c", textColor: "#ffffff" },
  succeeded: { color: "#15803d", textColor: "#ffffff" },
  unsettled: { color: "#facc15", textColor: "#1e293b" },
  paused: { color: "#6b7280", textColor: "#ffffff" },
  waiting: { color: "#0369a1", textColor: "#ffffff" },
  usable: { color: "#115e59", textColor: "#ffffff" },
  excluded: { color: "#cbd5e1", textColor: "#1e293b" },
} as const;

/** The badge text of a tab whose site has automatic login paused (ADR 0062). */
export const PAUSED_TEXT = "II";

export const RESULT_TEXT = { failed: "!", succeeded: "✓", unsettled: "!" } as const;

/** The card shortcut's marks: a card filled, nothing filled, a popup to open by hand. */
export const CARD_MARKS = {
  filled: { text: "✓", ...STYLES.succeeded },
  failed: { text: "!", ...STYLES.failed },
  choose: { text: "?", ...STYLES.choice },
} as const;

export function resultTitle(result: BadgeResult, t: TFunction): string {
  if (result.kind === "succeeded") return t("Pateat: logged in.");
  if (result.reason === "registration-page")
    return t("Pateat: this looks like a registration page, so nothing was filled in.");
  if (result.reason === "registration-filled")
    return t(
      "Pateat: this looks like a registration page, so only the saved password was filled in. Check it and go on yourself.",
    );
  if (result.reason === "registration-fill-stopped")
    return t(
      "Pateat: this looks like a registration page, and filling in the saved password stopped. Check the page.",
    );
  if (result.kind === "unsettled")
    return t("Pateat: the result of the login is not known ({{reason}}). Click for details.", {
      reason: result.reason,
    });
  return t("Pateat: the login did not succeed ({{reason}}). Click for details.", {
    reason: result.reason,
  });
}

/**
 * The tooltip of a tab whose login waits for an account choice (ADR 0021): the popup's
 * reason line (`choiceReason`), then what a click does. The badge never knows whether
 * another tab's login was rejected, so `other-tab` keeps the sentence that covers both.
 */
export function choiceTitle(
  { count, ask, paused }: Choice,
  pause: PauseState | undefined,
  t: TFunction,
): string {
  // In a private window the pause is the private-window setting, not the site's (ADR 0062).
  if (paused && pause && "private" in pause)
    return t("Pateat: automatic login is off in private windows. Click to choose an account.");
  if (paused)
    return t("Pateat: automatic login is paused on this site. Click to choose an account.");
  return ask
    ? t(
        {
          rejected:
            "Pateat: the last login in this tab did not go through. Click to choose an account.",
          "rejected-elsewhere":
            "Pateat: a login in another tab did not go through. Click to choose an account.",
          "stopped-login":
            "Pateat: the last login on this site stopped in this tab. Click to choose an account.",
          "password-refused":
            "Pateat: this site did not accept this item's password before, so it is only filled. Click to log in with it.",
          "relogin-limit":
            "Pateat logged in to this site twice in 10 minutes. Click to choose an account.",
          "one-time-pick":
            "Pateat: you chose an account here without making it the default, so Pateat asks until an account is made the default. Click to choose an account.",
        }[ask],
      )
    : t("Pateat: {{count}} accounts match this page. Click to choose one.", { count });
}

// Tooltip keys with `count`; `_one` and `_other` forms in the catalogs.
const EXCLUDED_TITLES = {
  site: "badgeExcludedSite",
  "not-allowed": "badgeNotAllowedSite",
  items: "badgeExcludedItems",
  review: "badgeExcludedReview",
  "items-review": "badgeExcludedItemsReview",
} as const;

const MORE_TITLES = {
  site: "badgeMoreExcluded",
  "not-allowed": "badgeMoreExcluded",
  items: "badgeMoreExcluded",
  review: "badgeMoreReview",
  "items-review": "badgeMoreItemsReview",
} as const;

const UNCHECKED_TITLES = {
  locked: "Pateat: the vault is locked, so this site's accounts were not counted.",
  "not-opened":
    "Pateat: the vault has not been opened since Pateat restarted, so this site's accounts were not counted.",
  unreadable: "Pateat: the vault could not be read, so this site's accounts were not counted.",
  updating: "Pateat: the vault is being updated, so this site's accounts were not counted.",
  busy: "Pateat: a login or a page check was using the vault, so this site's accounts were not counted yet.",
  "settings-sync":
    "Pateat: this device has not finished its first settings sync with the sync service, so this site's accounts were not counted.",
  "account-ambiguous":
    "Pateat: saved settings name a vault's account on another server, so this site's accounts were not counted.",
} as const satisfies Record<UncheckedReason, string>;

/** The badge text, colours and title of a site count (ADR 0021); no text for none. */
export function countBadge(
  state: SiteCountState,
  t: TFunction = i18n.t.bind(i18n),
): Partial<Shown> & { title: string } {
  if (state.kind === "unchecked") return { title: t(UNCHECKED_TITLES[state.reason]) };
  const { usable, matching, unevaluated, excluded }: SiteCount = state.count;
  // Sentences follow one another as the language writes them (a space in English).
  const then = (first: string, next: string | false) =>
    next ? t("{{first}} {{next}}", { first, next }) : first;
  const unknown = unevaluated > 0 && t("badgeUnknown", { count: unevaluated });
  const text = (count: number) => (count > 99 ? "99+" : String(count));
  if (usable > 0) {
    const more = matching - usable;
    return {
      text: text(usable),
      ...STYLES.usable,
      title: then(
        then(
          t("badgeUsable", { count: usable }),
          more > 0 && t(MORE_TITLES[excluded ?? "items"], { count: more }),
        ),
        unknown,
      ),
    };
  }
  if (matching > 0)
    return {
      text: text(matching),
      ...STYLES.excluded,
      title: then(t(EXCLUDED_TITLES[excluded ?? "items"], { count: matching }), unknown),
    };
  return { title: then(t("Pateat: no account for this site."), unknown) };
}
