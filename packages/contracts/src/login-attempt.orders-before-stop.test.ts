import { expect, it } from "vitest";
import { click, fill, walk } from "./__fixtures__/login-orders";

// An item without a password before its stop (ADR 0036 amendment of 2026-12-30): its login
// may press a passkey button instead of typing the identifier, and has a page judged for
// one there apart from its stop's.

const noPassword = { password: false, totp: false, passkey: true, discoverablePasskey: true };

it(
  "keeps an attempt's limits in every order of events: a passkey pressed before a stop",
  { timeout: 300_000 },
  () => {
    const { states, types, failures } = walk(
      {
        id: "synthetic-before-stop",
        slots: ["username", "password"],
        // The identifier's fill and the last submit would take the walk past its bound.
        steps: [click("next", "advance"), fill("password")],
        maxSubmissions: 1,
        handlers: [{ kind: "passkey", path: "/login", target: { by: "id", value: "key" } }],
      },
      { facts: noPassword, stopAt: 1, focused: true },
    );
    expect(failures).toEqual([]);
    expect(states).toBeGreaterThan(15000);
    for (const type of ["STOP_ANSWERED", "STOP_JUDGING", "HANDLER"]) expect(types).toContain(type);
  },
);
