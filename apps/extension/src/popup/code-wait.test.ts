import { describe, expect, it } from "vitest";
import { i18n } from "../i18n";
import { CODE_NOTICE_REASONS } from "../login/code-wait-wire";
import type { StatusResponse } from "../login/choice-wire";
import { codeNoticeText, codeWaitMinutes, codeWaitText } from "./code-wait";
import { pageStatusLines } from "./page-status";

// What the popup says of a code sent to the person (ADR 0092, delivery 7).
type Status = Extract<StatusResponse, { ok: true }>;
const now = Date.parse("2026-12-11T06:00:00Z");
const minutes = (count: number) => now + count * 60_000;
const en = i18n.getFixedT("en");
const ja = i18n.getFixedT("ja");

describe("the code wait's line", () => {
  it("counts the minutes left, rounded up, and never below one", () => {
    expect(codeWaitMinutes(minutes(10), now)).toBe(10);
    expect(codeWaitMinutes(minutes(9.5), now)).toBe(10);
    expect(codeWaitMinutes(minutes(9), now)).toBe(9);
    expect(codeWaitMinutes(minutes(0.2), now)).toBe(1);
    // Past the service's end, while the login is about to end.
    expect(codeWaitMinutes(minutes(-1), now)).toBe(1);
  });

  it("says the channel and the time left in English", () => {
    expect(codeWaitText({ channel: "email", expires: minutes(9) }, now, en)).toBe(
      "Waiting for the code sent by email — 9 minutes left",
    );
    expect(codeWaitText({ channel: "sms", expires: minutes(1) }, now, en)).toBe(
      "Waiting for the code sent by SMS — 1 minute left",
    );
    expect(codeWaitText({ channel: "any", expires: minutes(3) }, now, en)).toBe(
      "Waiting for the code sent by email or SMS — 3 minutes left",
    );
  });

  it("says the channel and the time left in Japanese", () => {
    expect(codeWaitText({ channel: "email", expires: minutes(9) }, now, ja)).toBe(
      "メールで届くコードを待っています（残り 9 分）",
    );
    expect(codeWaitText({ channel: "sms", expires: minutes(1) }, now, ja)).toBe(
      "SMS で届くコードを待っています（残り 1 分）",
    );
    expect(codeWaitText({ channel: "any", expires: minutes(3) }, now, ja)).toBe(
      "メールか SMS で届くコードを待っています（残り 3 分）",
    );
  });

  it("takes the place of the login's own line in the page section", () => {
    const status: Status = {
      ok: true,
      origin: "https://login.example",
      recipe: "page",
      login: { state: "executing" },
      codeWait: { channel: "email", expires: minutes(9) },
    };
    expect(pageStatusLines(status, en, false, now).map(({ id, tone }) => [id, tone])).toEqual([
      ["recipe", "idle"],
      ["code-wait", "busy"],
    ]);
    // The same status a minute later reads one minute less.
    expect(pageStatusLines(status, en, false, minutes(1))[1]?.text).toBe(
      "Waiting for the code sent by email — 8 minutes left",
    );
  });
});

describe("a wait for a sign-in link (ADR 0092, delivery 8)", () => {
  it("says it waits for the link, or for a code or link, in both languages", () => {
    const link = { channel: "email", kind: "link", expires: minutes(9) } as const;
    const any = { channel: "any", kind: "any", expires: minutes(1) } as const;
    expect(codeWaitText(link, now, en)).toBe(
      "Waiting for the sign-in link sent by email — 9 minutes left",
    );
    expect(codeWaitText(any, now, en)).toBe(
      "Waiting for the code or sign-in link sent to you — 1 minute left",
    );
    expect(codeWaitText(link, now, ja)).toBe(
      "メールで届くログイン用リンクを待っています（残り 9 分）",
    );
    expect(codeWaitText(any, now, ja)).toBe(
      "届くコードかログイン用リンクを待っています（残り 1 分）",
    );
  });

  it("says a link came and was not opened, and why, for every reason in both languages", () => {
    expect(codeNoticeText({ channel: "email", kind: "link", reason: "unwatched" }, en)).toBe(
      "A sign-in link arrived by email but Pateat did not open it: the page changed before Pateat could open it.",
    );
    for (const t of [en, ja]) {
      const texts = CODE_NOTICE_REASONS.map((reason) =>
        codeNoticeText({ channel: "email", kind: "link", reason }, t),
      );
      expect(new Set(texts).size).toBe(CODE_NOTICE_REASONS.length);
      for (const text of texts) {
        expect(text).not.toContain("{{");
        expect(text).not.toMatch(/\btype\b|入力しません/u);
      }
    }
  });
});

describe("the notice of pictures or checkboxes the mail named", () => {
  it("says they were not chosen, and why, for every reason in both languages", () => {
    const notice = (reason: (typeof CODE_NOTICE_REASONS)[number]) =>
      ({ channel: "email", kind: "choice", reason }) as const;
    expect(codeNoticeText(notice("typed"), en)).toBe(
      "An email named what to choose here but Pateat did not choose it: you chose on the page.",
    );
    expect(codeNoticeText(notice("unwatched"), ja)).toBe(
      "ここで選ぶものがメールで届きましたが、Pateat は選びませんでした：Pateat が選ぶ前にページが変わりました。",
    );
    for (const t of [en, ja]) {
      const texts = CODE_NOTICE_REASONS.map((reason) => codeNoticeText(notice(reason), t));
      expect(new Set(texts).size).toBe(CODE_NOTICE_REASONS.length);
      for (const text of texts) expect(text).not.toMatch(/\{\{|\btype\b|入力する前/u);
    }
  });
});

describe("the notice of a code that came and was not typed", () => {
  it("says the channel and why, never more", () => {
    expect(codeNoticeText({ channel: "email", reason: "recipient-differs" }, en)).toBe(
      "A code arrived by email but Pateat did not type it: it was sent to another address than this account's.",
    );
    expect(codeNoticeText({ channel: "sms", reason: "typed" }, en)).toBe(
      "A code arrived by SMS but Pateat did not type it: you typed in the code field.",
    );
    expect(codeNoticeText({ channel: "any", reason: "spoiled" }, en)).toBe(
      "A code arrived by email or SMS but Pateat did not type it: more than one code arrived while Pateat waited.",
    );
    expect(codeNoticeText({ channel: "email", reason: "recipient-differs" }, ja)).toBe(
      "メールでコードが届きましたが、Pateat は入力しませんでした：このアカウントとは別の宛先に送られていました。",
    );
  });

  it("has a plain sentence for every reason in both languages", () => {
    for (const t of [en, ja]) {
      const texts = CODE_NOTICE_REASONS.map((reason) =>
        codeNoticeText({ channel: "email", reason }, t),
      );
      // Each reason reads differently, none as its code or an untranslated placeholder.
      expect(new Set(texts).size).toBe(CODE_NOTICE_REASONS.length);
      for (const [index, text] of texts.entries()) {
        expect(text).not.toMatch(new RegExp(`: ${CODE_NOTICE_REASONS[index]}\\.$`, "u"));
        expect(text).not.toContain("{{");
      }
    }
    for (const reason of CODE_NOTICE_REASONS)
      expect(codeNoticeText({ channel: "email", reason }, ja)).not.toContain(reason);
  });

  it("shows after the login's line, as a warning", () => {
    const status: Status = {
      ok: true,
      origin: "https://login.example",
      recipe: "page",
      login: { state: "blocked", outcome: "challenge" },
      codeNotice: { channel: "email", reason: "ended" },
    };
    expect(pageStatusLines(status, en, false, now).map(({ id, tone }) => [id, tone])).toEqual([
      ["recipe", "idle"],
      ["login", "warn"],
      ["code-notice", "warn"],
    ]);
  });
});
