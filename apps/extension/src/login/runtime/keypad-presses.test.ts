import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { LoginOperation } from "@pateat/contracts";
import { RELOGIN_WINDOW_MS } from "./constants";
import type { Runtime } from "./state";

vi.mock("wxt/browser", () => ({ browser: {} }));
const { mayPressKeys } = await import("./keypad-presses");

// Which fills may press the keys a page draws once they, or another fill, pressed them for the
// same fields (ADR 0067 amendment of 2026-12-31).
describe("mayPressKeys", () => {
  let rt: Runtime;
  beforeEach(() => {
    vi.useFakeTimers();
    rt = { pressedFields: new Map() } as unknown as Runtime;
  });
  afterEach(() => vi.useRealTimers());
  const target = { by: "id", value: "synthetic" };
  const may = (
    operationId: string,
    passive: boolean,
    { tabId = 1, origin = "https://login.example", path = "/signin", slot = "password" } = {},
  ) =>
    mayPressKeys(
      rt,
      tabId,
      {
        operationId,
        document: { origin },
        step: { kind: "fill", effect: "prepare", path, fields: [{ slot, target }] },
      } as unknown as LoginOperation,
      passive,
    );

  it("lets a fill press them for each of its fields", () => {
    expect([may("first", true), may("first", true)]).toEqual([true, true]);
  });

  it.each([true, false])("refuses the same fields to the next passive fill", (passive) => {
    expect(may("first", passive)).toBe(true);
    expect([may("second", true), may("third", true)]).toEqual([false, false]);
    vi.advanceTimersByTime(RELOGIN_WINDOW_MS);
    expect(may("fourth", true)).toBe(true);
  });

  it("leaves a login to its own guard", () => {
    expect([may("first", true), may("second", false)]).toEqual([true, true]);
  });

  it.each([
    { tabId: 2 },
    { origin: "https://other.example" },
    { path: "/pin" },
    { slot: "username" },
  ])("lets a passive fill of %o", (other) => {
    expect([may("first", true), may("second", true, other)]).toEqual([true, true]);
  });

  it("refuses a click", () => {
    const click = { operationId: "first", document: {}, step: { kind: "click" } };
    expect(mayPressKeys(rt, 1, click as unknown as LoginOperation, false)).toBe(false);
  });
});
