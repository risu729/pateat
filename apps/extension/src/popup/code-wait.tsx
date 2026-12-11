import type { TFunction } from "i18next";
import { useEffect, useState } from "react";
import type { CodeNotice, CodeNoticeReason, CodeWaitShown } from "../login/code-wait-wire";

// The popup's lines about a code sent to the person (ADR 0092, delivery 7): what the
// tab's login waits for and how long it still waits, and, once, that a code came for the
// site and was not typed. Neither ever shows the code, its sender or its recipient.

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

/** "Waiting for the code sent by email — 9 minutes left", in the popup's language. */
export function codeWaitText(wait: CodeWaitShown, now: number, t: TFunction): string {
  return t(WAITING[wait.channel], { count: codeWaitMinutes(wait.expires, now) });
}

/** The notice's sentence, by the code's channel. */
const NOTICE = {
  email: "A code arrived by email but Pateat did not type it: {{why}}.",
  sms: "A code arrived by SMS but Pateat did not type it: {{why}}.",
  any: "A code arrived by email or SMS but Pateat did not type it: {{why}}.",
} as const;

/** Why the code was not typed, in plain words that name neither its sender nor recipient. */
const NOTICE_REASONS = {
  "recipient-differs": "it was sent to another address than this account's",
  unreadable: "it could not be read as a code for this login",
  spoiled: "more than one code arrived for this login",
  ambiguous: "it matched more than one login waiting for a code",
  typed: "you typed in the code field",
  "not-sent": "the page no longer asked for a code sent to you",
  unwatched: "the page changed before Pateat could type it",
  stopped: "you stopped waiting for it",
  ended: "the login ended before Pateat could type it, as when its tab was closed",
} as const satisfies Record<CodeNoticeReason, string>;

/** "A code arrived by email but Pateat did not type it: …", in the popup's language. */
export function codeNoticeText(notice: CodeNotice, t: TFunction): string {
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
