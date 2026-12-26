import { type LoginRecipeDocument, type LoginStep, type LoginTarget } from "@pateat/contracts";
import { passkeyHandlerWrite } from "@pateat/generation";
import { describe, expect, it } from "vitest";

// JAL's recipe of 2026-12-26: 「ログイン」 on the start path sends the member number.
const path = "/contents/login";
const button = { by: "text" as const, value: "ログイン" };
const id = (value: string) => ({ by: "id" as const, value });
const number = (at = path, keypad = false): LoginStep => ({
  kind: "fill",
  path: at,
  fields: [
    {
      slot: "username",
      target: id("LB_input-jmbnumber"),
      ...(keypad ? { keypad: { by: "id" as const, value: "keys" } } : {}),
    },
  ],
  effect: "prepare",
});
const press = (target: LoginTarget = button, at = path): LoginStep => ({
  kind: "click",
  path: at,
  target,
  purpose: "advance",
});
type Layout = LoginRecipeDocument["layouts"][number];
const layout = (steps: LoginStep[], more: Partial<Layout> = {}): Layout => ({
  key: "layout-1",
  createdAt: 1,
  pageKind: "sign-in",
  slots: ["username"],
  steps,
  maxSubmissions: 1,
  ...more,
});
const written = (layouts: Layout[], headed = true) =>
  passkeyHandlerWrite(
    { version: 1, id: "gen-synthetic", revision: 9, origin: "https://login.example", layouts },
    path,
    button,
    { headed },
  );

describe("a passkey page's button that the recipe already names (ADR 0049 amendment of 2026-12-26)", () => {
  it("is added to the layout whose own form presses it, which stays as it was", () => {
    const own = layout([number(), press()]);
    expect(written([own])).toEqual({
      kind: "added",
      recipe: expect.objectContaining({
        revision: 10,
        layouts: [{ ...own, handlers: [{ kind: "passkey", path, target: button }] }],
      }),
      units: [{ layout: "layout-1", handler: 0 }],
    });
  });

  it.each<[string, Layout]>([
    [
      "each page's own form presses it",
      layout([number(), press(), number("/contents/pin"), press(button, "/contents/pin")]),
    ],
    [
      "another variant's form presses it",
      layout([number(), press(id("other"))], {
        alternatives: [{ slots: ["username"], steps: [number(), press()] }],
      }),
    ],
    ["no step names it", layout([number(), press(id("other"))])],
  ])("is added where %s", (_name, own) => {
    expect(written([own]).kind).toBe("added");
  });

  it.each<[string, Layout]>([
    ["a step presses it alone", layout([press(), number("/contents/pin")])],
    [
      "a later page's step presses it alone",
      layout([number(), press(id("next")), press(button, path)]),
    ],
    ["its form's field may be read-only, on a keypad", layout([number(path, true), press()])],
    ["the field is on another path", layout([number("/contents/number"), press()])],
    [
      "another variant's step presses it alone",
      layout([number(), press()], { alternatives: [{ slots: ["username"], steps: [press()] }] }),
    ],
    [
      "another handler presses it too",
      layout([number(), press()], {
        handlers: [{ kind: "password", path: "/contents/pin", target: button }],
      }),
    ],
    ["the account switch is it", layout([number(), press()], { accountSwitch: button })],
    [
      "the path has a passkey handler",
      layout([number(), press()], { handlers: [{ kind: "passkey", path, target: id("key") }] }),
    ],
  ])("is not added where %s", (_name, own) => {
    expect(written([own])).toEqual({ kind: "same" });
  });

  it("is not added beside the form's own without a heading that names the passkey", () => {
    expect(written([layout([number(), press()])], false)).toEqual({ kind: "same" });
    expect(written([layout([number(), press(id("other"))])], false).kind).toBe("added");
  });
});
