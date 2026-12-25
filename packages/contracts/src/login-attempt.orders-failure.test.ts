import { expect, it } from "vitest";
import { click, fill, walk } from "./__fixtures__/login-orders";

// A failure the site shows after a submission (ADR 0029 amendment of 2026-12-25) leaves the
// login watched and marked: it may enter a handler for a later page, but never runs a step
// of its own plan again. The unfocused walks send it too; these walk it with a handler and
// with a stop before a missing password (ADR 0036), whose focused walks leave it out.

it(
  "keeps an attempt's limits in every order of events: a failure shown before a code handler",
  { timeout: 120_000 },
  () => {
    const { states, types, failures } = walk(
      {
        id: "synthetic-failure",
        slots: ["password"],
        steps: [click("login", "submit")],
        maxSubmissions: 1,
        handlers: [{ kind: "totp", path: "/verify", field: { by: "id", value: "code" } }],
      },
      {
        facts: { password: true, totp: true, passkey: false, discoverablePasskey: false },
        focused: true,
        failure: true,
      },
    );
    expect(failures).toEqual([]);
    // A guard against events that no longer reach most states, which would pass trivially.
    expect(states).toBeGreaterThan(18_000);
    expect(types).toContain("HANDLER");
  },
);

it(
  "keeps an attempt's limits in every order of events: a failure shown before a stop",
  { timeout: 120_000 },
  () => {
    const { states, failures } = walk(
      {
        id: "synthetic-failure-stop",
        slots: ["username", "password"],
        steps: [
          fill("username"),
          click("next", "advance"),
          fill("password"),
          click("login", "submit"),
        ],
        maxSubmissions: 2,
      },
      {
        facts: { password: false, totp: false, passkey: false, discoverablePasskey: false },
        stopAt: 2,
        focused: true,
        failure: true,
      },
    );
    expect(failures).toEqual([]);
    expect(states).toBeGreaterThan(5000);
  },
);
