import { expect, it } from "vitest";
import { click, fill, walk } from "./__fixtures__/login-orders";

// A passkey button kept disabled until the account identifier is typed (ADR 0027 amendment
// of 2026-12-11): the `passkey` login types the identifier with its recipe's leading
// fills, then clicks the button, whose page's request is answered as before.

const facts = { password: true, totp: false, passkey: true, discoverablePasskey: true };

const recipe = {
  id: "synthetic-identifier-first",
  slots: ["username"],
  steps: [fill("username"), click("password-choice", "advance")],
  passkey: { path: "/login", target: { by: "id" as const, value: "passkey" } },
  maxSubmissions: 1,
};

it(
  "keeps an attempt's limits in every order of events: a passkey button after the identifier",
  { timeout: 120_000 },
  () => {
    const { states, types, failures } = walk(recipe, {
      choice: { route: "passkey" },
      facts,
      focused: true,
    });
    expect(failures).toEqual([]);
    expect(states).toBeGreaterThan(100);
    for (const type of ["IDENTIFIER_FIRST", "OPERATION_OK", "SUBMITTED"])
      expect(types).toContain(type);
  },
);
