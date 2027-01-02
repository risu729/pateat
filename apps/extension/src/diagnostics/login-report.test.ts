import { problemEntrySchema } from "@pateat/contracts";
import * as v from "valibot";
import { describe, expect, it, vi } from "vitest";
import type { LoginReport } from "../login/runtime/report";
import { problemLine, sentToService } from "./log-format";
import { createLoginReporter } from "./login-report";

describe("a login's login.start line", () => {
  it("says why an SSO method had no account", () => {
    const log = vi.fn(async () => undefined);
    createLoginReporter({ log })({
      type: "start",
      tabId: 7,
      origin: "https://member.example",
      recipeId: "gen-0123",
      recipeRevision: 2,
      route: "password",
      ssoMiss: "items-2",
    } satisfies LoginReport);
    expect(log).toHaveBeenCalledWith(
      "login.start",
      expect.objectContaining({ route: "password", ssoMiss: "items-2" }),
      expect.anything(),
    );
  });
});

describe("a login's login.attempt line", () => {
  // As Qantas's login on 2026-11-18 at 11:17 UTC: its end said neither how it stopped nor
  // that the item's passkey signed it in.
  it("names the stop and the sign-in methods of a login that ended", () => {
    const log = vi.fn(async () => undefined);
    createLoginReporter({ log })({
      type: "attempt",
      tabId: 7,
      origin: "https://member.example",
      recipeId: "gen-0123",
      recipeRevision: 2,
      branch: "1794922960578",
      route: "password",
      variant: 0,
      state: "authenticated",
      stepIndex: 2,
      stepCount: 2,
      outcome: "authenticated",
      stop: "passkey-button",
      times: {
        totalMs: 9000,
        serviceMs: 0,
        networkMs: 0,
        personMs: 0,
        pageMs: 5000,
        otherMs: 4000,
      },
      methods: { route: "password", used: "passkey", held: "passkey.password" },
    } satisfies LoginReport);
    expect(log).toHaveBeenCalledWith(
      "login.attempt",
      expect.objectContaining({
        route: "password",
        stop: "passkey-button",
        used: "passkey",
        held: "passkey.password",
        why: undefined,
        totalMs: 9000,
      }),
      expect.anything(),
    );
  });

  it.each([
    ["warn", { state: "reconciling", outcome: "unknown-submit", settled: true, watched: true }],
    ["warn", { state: "watching", outcome: "unknown-submit" }],
    // The person finished the sign-in, or the login enters a handler on a later page.
    ["info", { state: "authenticated", outcome: "authenticated" }],
    ["debug", { state: "executing" }],
  ] as const)("logs a failure shown at %s for %o", (level, result) => {
    const log = vi.fn(async () => undefined);
    createLoginReporter({ log })({
      type: "attempt",
      tabId: 7,
      origin: "https://member.example",
      recipeId: "gen-0123",
      recipeRevision: 2,
      route: "password",
      stepIndex: 1,
      stepCount: 2,
      cause: "failure-shown",
      ...result,
    } satisfies LoginReport);
    expect(log).toHaveBeenCalledWith(
      "login.attempt",
      expect.objectContaining({ cause: "failure-shown" }),
      expect.objectContaining({ level }),
    );
  });

  // The form the `sent` route's press left shown waits for the person (ADR 0029 amendment of
  // 2026-12-25): kept in the log, as a click left to them under a CAPTCHA is.
  it.each([
    ["info", { state: "awaiting-result" }],
    ["warn", { state: "reconciling", outcome: "unknown-submit", settled: true }],
  ] as const)("logs `sign-in-shown` at %s for %o", (level, result) => {
    const log = vi.fn(async () => undefined);
    createLoginReporter({ log })({
      type: "attempt",
      tabId: 7,
      origin: "https://member.example",
      recipeId: "gen-0123",
      recipeRevision: 2,
      route: "sent",
      stepIndex: 1,
      stepCount: 2,
      cause: "sign-in-shown",
      ...result,
    } satisfies LoginReport);
    expect(log).toHaveBeenCalledWith(
      "login.attempt",
      expect.objectContaining({ cause: "sign-in-shown" }),
      expect.objectContaining({ level }),
    );
  });

  // An ended login's page that a restarted worker admits again, as every few minutes for
  // hours on an ANA tab (2026-12-10): one debug line per document (ADR 0019).
  it("logs a resumed ended login's repeat once per document", () => {
    const log = vi.fn(async () => undefined);
    const report = {
      type: "attempt",
      tabId: 7,
      origin: "https://member.example",
      recipeId: "gen-0123",
      recipeRevision: 2,
      route: "password",
      state: "blocked",
      stepIndex: 2,
      stepCount: 2,
      outcome: "unknown-submit",
      repeat: true,
    } satisfies LoginReport;
    const reporter = createLoginReporter({ log });
    reporter(report);
    reporter({ ...report, logged: true });
    expect(log).toHaveBeenCalledTimes(1);
    expect(log).toHaveBeenCalledWith(
      "login.attempt",
      expect.objectContaining({ state: "blocked", outcome: "unknown-submit" }),
      expect.objectContaining({ level: "debug" }),
    );
  });

  // A service deployed before this build refuses a line with a field it does not know
  // (`problemEntrySchema`), and the server may deploy after the build reaches a device.
  it("keeps the methods on the device, so a failed login's line passes any service", () => {
    const line = problemLine({
      time: 1_795_000_000_000,
      level: "warn",
      event: "login.attempt",
      fields: {
        origin: "https://member.example",
        route: "password",
        state: "blocked",
        outcome: "challenge",
        stop: "passkey-button",
        used: "none",
        held: "passkey.password",
        why: "not-answered",
      },
    });
    expect(line?.fields).toEqual({
      origin: "https://member.example",
      route: "password",
      state: "blocked",
      outcome: "challenge",
      stop: "passkey-button",
    });
    expect(v.is(problemEntrySchema, { seq: 1, ...line })).toBe(true);
  });
});

describe("a login's recipe.judge line", () => {
  // As ANA's sign-in on 2026-12-10: the service was sent `rejudge`, but the device's line
  // left it out, so the closed-dialog rule could not be told from the logs.
  it("says when the page was judged afresh with rejudge", () => {
    const log = vi.fn(async () => undefined);
    createLoginReporter({ log })({
      type: "judge",
      tabId: 7,
      origin: "https://member.example",
      recipeId: "gen-0123",
      recipeRevision: 2,
      route: "password",
      verdict: "signed-in",
      rejudge: true,
    } satisfies LoginReport);
    expect(log).toHaveBeenCalledWith(
      "recipe.judge",
      expect.objectContaining({ verdict: "signed-in", rejudge: true }),
      expect.anything(),
    );
  });

  it("says when only the address was submitted (ADR 0029 amendment of 2026-12-24)", () => {
    const log = vi.fn(async () => undefined);
    createLoginReporter({ log })({
      type: "judge",
      tabId: 7,
      origin: "https://member.example",
      recipeId: "gen-0123",
      recipeRevision: 2,
      route: "sent",
      verdict: "signed-in",
      addressOnly: true,
    } satisfies LoginReport);
    expect(log).toHaveBeenCalledWith(
      "recipe.judge",
      expect.objectContaining({ verdict: "signed-in", addressOnly: true }),
      expect.anything(),
    );
  });

  it("says when no login ran on the code page (ADR 0049 amendment of 2026-12-25)", () => {
    const log = vi.fn(async () => undefined);
    createLoginReporter({ log })({
      type: "judge",
      tabId: 7,
      origin: "https://member.example",
      recipeId: "gen-0123",
      recipeRevision: 2,
      route: "password",
      verdict: "challenge",
      codePage: true,
    } satisfies LoginReport);
    expect(log).toHaveBeenCalledWith(
      "recipe.judge",
      expect.objectContaining({ verdict: "challenge", codePage: true }),
      expect.anything(),
    );
  });

  // The problems contract knows none of these flags; a service refuses a line with one.
  it("keeps rejudge, addressOnly and codePage on the device, so a judge problem line passes any service", () => {
    const line = problemLine({
      time: 1_795_000_000_000,
      level: "warn",
      event: "recipe.judge",
      fields: {
        origin: "https://member.example",
        route: "password",
        verdict: "unclear",
        reason: "timeout",
        rejudge: true,
        addressOnly: true,
        codePage: true,
      },
    });
    expect(line?.fields).not.toHaveProperty("rejudge");
    expect(line?.fields).not.toHaveProperty("addressOnly");
    expect(line?.fields).not.toHaveProperty("codePage");
    expect(v.is(problemEntrySchema, { seq: 1, ...line })).toBe(true);
  });
  it("keeps registrationPage on the device too", () => {
    const line = problemLine({
      time: 1_795_000_000_000,
      level: "warn",
      event: "recipe.generate",
      fields: {
        origin: "https://member.example",
        outcome: "failed",
        reason: "invalid-output",
        registrationPage: true,
      },
    });
    expect(line?.fields).toMatchObject({ reason: "invalid-output" });
    expect(line?.fields).not.toHaveProperty("registrationPage");
    expect(v.is(problemEntrySchema, { seq: 1, ...line })).toBe(true);
  });
});

describe("a registration page's fill", () => {
  it("is logged on the device and never sent", () => {
    const log = vi.fn(async () => undefined);
    createLoginReporter({ log })({
      type: "refused",
      tabId: 7,
      origin: "https://member.example",
      reason: "not-started",
      detail: "registration-filled",
      registrationFill: true,
    });
    const fields = {
      origin: "https://member.example",
      reason: "not-started",
      detail: "registration-filled",
      registrationFill: true,
    };
    expect(log).toHaveBeenCalledExactlyOnceWith(
      "login.refused",
      expect.objectContaining(fields),
      expect.objectContaining({ level: "info" }),
    );
    expect(sentToService({ level: "info", event: "login.refused", fields })).toBe(false);
  });
});

describe("a login's login.refused line", () => {
  // As on `direct.smbc.co.jp` (#2546): the line that reached the service did not say why.
  it("tells the service why a page without a recipe on its path was not sent", () => {
    const log = vi.fn(async (..._line: unknown[]) => undefined);
    createLoginReporter({ log })({
      type: "refused",
      tabId: 7,
      origin: "https://member.example",
      reason: "not-started",
      detail: "no-recipe-on-path",
      unsent: "no-vault-match:no-item",
    } satisfies LoginReport);
    const [event, fields, { level }] = log.mock.calls[0] as [
      "login.refused",
      Record<string, string>,
      { level: "info" },
    ];
    const line = problemLine({ time: 1_798_276_000_000, level, event, fields });
    expect(line?.fields).toMatchObject({
      detail: "no-recipe-on-path",
      unsent: "no-vault-match:no-item",
    });
    expect(v.is(problemEntrySchema, { seq: 1, ...line })).toBe(true);
  });
});

describe("a login's login.windows line", () => {
  const report = {
    type: "windows",
    tabId: 7,
    origin: "https://member.example",
    url: "https://member.example/login",
  } as const;
  it.each([
    [{ outcome: "allowed" }, "info"],
    [{ outcome: "restored", reason: "timed-out" }, "info"],
    [{ outcome: "failed", reason: "timed-out" }, "warn"],
  ] as const)("says what Chrome was asked for: %o", (said, level) => {
    const log = vi.fn(async () => undefined);
    createLoginReporter({ log })({ ...report, ...said });
    const { origin, url } = report;
    expect(log).toHaveBeenCalledExactlyOnceWith(
      "login.windows",
      { origin, url, reason: undefined, ...said },
      expect.objectContaining({ level }),
    );
  });

  it("stays on the device, also as a warning", () => {
    expect(
      problemLine({
        time: 1_798_276_000_000,
        level: "warn",
        event: "login.windows",
        fields: { origin: report.origin, outcome: "failed", reason: "allow" },
      }),
    ).toBeUndefined();
  });
});

describe("a login.opened-tab line", () => {
  it("says why the page did not complete the login, and stays on the device", () => {
    const log = vi.fn(async () => undefined);
    const origin = "https://member.example";
    const url = `${origin}/app/home`;
    createLoginReporter({ log })({
      type: "opened-tab",
      tabId: 7,
      origin,
      url,
      reason: "no-username",
    });
    expect(log).toHaveBeenCalledExactlyOnceWith(
      "login.opened-tab",
      { origin, url, reason: "no-username" },
      expect.anything(),
    );
    const fields = { origin, reason: "no-username" };
    expect(
      problemLine({ time: 1_798_900_000_000, level: "warn", event: "login.opened-tab", fields }),
    ).toBeUndefined();
  });
});
