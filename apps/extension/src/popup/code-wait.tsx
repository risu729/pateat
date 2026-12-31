import type { TFunction } from "i18next";
import { useEffect, useState } from "react";
import type {
  CodeFillShown,
  CodeNotice,
  CodeNoticeReason,
  CodeWaitShown,
} from "../login/code-wait-wire";

// The popup's lines about a code or sign-in link sent to the person (ADR 0092, deliveries 7
// and 8): what the tab waits for and how long it still waits, and, once, that a
// code came for the site and was not typed, or a link and was not opened. Neither ever
// shows the code, its sender or its recipient; the question about a link from another domain
// does name its sender (`link-offer.tsx`).

const MINUTE_MS = 60_000;

/** The wait's line, by its channel; `count` is the minutes left. */
const WAITING = {
  email: "popupCodeWaitEmail",
  sms: "popupCodeWaitSms",
  any: "popupCodeWaitAny",
} as const;

/**
 * The whole minutes the wait has left at `now`, rounded up so the last minute shows as
 * one; a wait past its end, which the login is about to end, shows one too.
 */
export function codeWaitMinutes(expires: number, now: number): number {
  return Math.max(1, Math.ceil((expires - now) / MINUTE_MS));
}

/** The line of a wait for a sign-in link, or for either (ADR 0092, delivery 8). */
const WAITING_LINK = { link: "popupLinkWait", any: "popupCodeOrLinkWait" } as const;

/** "Waiting for the code sent by email — 9 minutes left", in the popup's language. */
export function codeWaitText(wait: CodeWaitShown, now: number, t: TFunction): string {
  return t(wait.kind ? WAITING_LINK[wait.kind] : WAITING[wait.channel], {
    count: codeWaitMinutes(wait.expires, now),
  });
}

/**
 * What the popup says of a page after the login that may move money, whose code Pateat fills in
 * only on the person's press (ADR 0035 amendment of 2026-12-25), before and after it came.
 */
export const codeFillText = (fill: CodeFillShown, t: TFunction): string =>
  fill.arrived
    ? t(
        "The code arrived. This page may move money, so Pateat fills it in only if you press Fill the code.",
      )
    : t("This page may move money. Pateat fills in the code only if you press Fill the code.");

/** The notice's sentence, by the code's channel. */
const NOTICE = {
  email: "A code arrived by email but Pateat did not type it: {{why}}.",
  sms: "A code arrived by SMS but Pateat did not type it: {{why}}.",
  any: "A code arrived by email or SMS but Pateat did not type it: {{why}}.",
} as const;

/**
 * Why the code was not typed, in plain words that name neither its sender nor recipient; the
 * reasons only a link has, `recipient-unknown` and `sender-removed`, read as a link's.
 */
const NOTICE_REASONS = {
  "recipient-differs": "it was sent to another address than this account's",
  "recipient-unread": "Pateat could not read this account's address to compare",
  "recipient-unknown": "Pateat could not tell whether it was sent to this account's address",
  "sender-removed": "its sender is no longer one whose links always open",
  unreadable: "it could not be read as a code for this page",
  spoiled: "more than one code arrived while Pateat waited",
  ambiguous: "it matched more than one page waiting for a code",
  typed: "you typed in the code field",
  "not-sent": "the page no longer asked for a code sent to you",
  unwatched: "the page changed before Pateat could type it",
  letters: "it has letters but the page's code field takes digits only",
  page: "its page asked for more than a sign-in code",
  "not-filled": "its page may move money and you did not press Fill the code",
  stopped: "you stopped waiting for it",
  closed: "its tab was closed before Pateat could type it",
  left: "Pateat had already left the code's page to you",
  ended: "Pateat had stopped waiting before it could type it",
} as const satisfies Record<CodeNoticeReason, string>;

/**
 * Why a sign-in link was not opened (ADR 0092, delivery 8); the reasons a link never has,
 * as typing, read as a code's.
 */
const LINK_NOTICE_REASONS = {
  ...NOTICE_REASONS,
  unreadable: "it could not be read as a sign-in link for this site",
  spoiled: "more than one code or link arrived for this login",
  ambiguous: "it matched more than one login waiting for a code or link",
  unwatched: "the page changed before Pateat could open it",
  closed: "its tab was closed before Pateat could open it",
  left: "Pateat had already left the page to you",
  ended: "the login had ended before Pateat could open it",
} as const satisfies Record<CodeNoticeReason, string>;

/** Why pictures or checkboxes the mail names were not chosen; other reasons read as a code's. */
const CHOICE_NOTICE_REASONS = {
  ...NOTICE_REASONS,
  typed: "you chose on the page",
  unwatched: "the page changed before Pateat could choose them",
  closed: "its tab was closed before Pateat could choose them",
  ended: "Pateat had stopped waiting before it could choose them",
} as const satisfies Record<CodeNoticeReason, string>;

/** "A code arrived by email but Pateat did not type it: …", in the popup's language. */
export function codeNoticeText(notice: CodeNotice, t: TFunction): string {
  if (notice.kind === "link")
    return t("A sign-in link arrived by email but Pateat did not open it: {{why}}.", {
      why: t(LINK_NOTICE_REASONS[notice.reason]),
    });
  if (notice.kind === "choice")
    return t("An email named what to choose here but Pateat did not choose it: {{why}}.", {
      why: t(CHOICE_NOTICE_REASONS[notice.reason]),
    });
  return t(NOTICE[notice.channel], { why: t(NOTICE_REASONS[notice.reason]) });
}

/**
 * The time the wait's line is drawn at, moved on each time its minutes left change: one
 * timer to the next change, a display refresh and never a wait for the code, which the
 * worker holds. A wait that shows after the popup opened is drawn at once at the time then.
 */
export function useCodeWaitClock(expires: number | undefined): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (expires === undefined) return undefined;
    const real = Date.now();
    const left = expires - real;
    if (codeWaitMinutes(expires, now) === codeWaitMinutes(expires, real) && left <= MINUTE_MS)
      return undefined;
    // Just past the next whole minute left, where the rounded-up count drops by one; at
    // once when the time drawn reads another count than the clock.
    const delay =
      codeWaitMinutes(expires, now) === codeWaitMinutes(expires, real)
        ? (left % MINUTE_MS || MINUTE_MS) + 1
        : 0;
    const timer = setTimeout(() => setNow(Date.now()), delay);
    return () => clearTimeout(timer);
  }, [expires, now]);
  return now;
}

/**
 * The notice of a code that came and was not typed, kept while the popup is open on a page
 * of the same site: the worker gives it to one status read only, so it shows once (ADR
 * 0092). `site` is the registrable site of the page the popup shows; on another, the kept
 * notice is dropped.
 */
export function useKeptCodeNotice(
  notice: CodeNotice | undefined,
  site: string | undefined,
): CodeNotice | undefined {
  const [kept, setKept] = useState<{ site: string; notice: CodeNotice }>();
  // Kept as it is read, so the next read without it still shows it.
  if (notice && site && (kept?.notice !== notice || kept.site !== site)) setKept({ site, notice });
  else if (!notice && kept && kept.site !== site) setKept(undefined);
  if (notice) return notice;
  return kept && kept.site === site ? kept.notice : undefined;
}
