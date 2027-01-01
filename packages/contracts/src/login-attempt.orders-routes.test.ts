import { expect, it } from "vitest";
import { click, fill, walk } from "./__fixtures__/login-orders";

// The passkey route (ADR 0034): a login that starts on it, answering the start page's own
// request and falling back to the password once, and a recipe with a passkey button.

const facts = { password: true, totp: false, passkey: true, discoverablePasskey: true };
const recipe = {
  id: "synthetic-routes",
  slots: ["username", "password"],
  steps: [fill("username", "password"), click("login", "submit")],
  maxSubmissions: 1,
};

it(
  "keeps an attempt's limits in every order of events: a login on the passkey route",
  { timeout: 300_000 },
  () => {
    const { states, types, failures } = walk(recipe, {
      choice: { route: "passkey" },
      fallback: 0,
      facts,
      routes: true,
      focused: true,
    });
    expect(failures).toEqual([]);
    expect(states).toBeGreaterThan(6500);
    expect(types).toContain("ROUTE");
  },
);

it(
  "keeps an attempt's limits in every order of events: a recipe with a passkey button",
  { timeout: 300_000 },
  () => {
    const { states, types, failures } = walk(
      { ...recipe, passkey: { path: "/login", target: { by: "id", value: "passkey" } } },
      // Its button may wait for the identifier that the first step fills beside the password
      // (ADR 0027 amendment of 2027-01-01), on either route: 123,606 states.
      { facts, routes: true, focused: true, maxStates: 150_000 },
    );
    expect(failures).toEqual([]);
    expect(states).toBeGreaterThan(60_000);
    for (const type of ["ROUTE", "IDENTIFIER_FIRST"]) expect(types).toContain(type);
  },
);
