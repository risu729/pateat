import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { parseLoginRecipe } from "./login/account";
import { handlerTargets, loginRecipeSchema, ownCodeHandler } from "./login/route-schema";
import { handlerStartSteps, handlerSteps } from "./login/routes";

// The two handlers of a page that takes a one-time code itself and sends it only once its own
// button is pressed (ADR 0092 amendment of 2026-12-25): `code-destination` names the input too,
// and `sent-code` types the code there. Synthetic recipes only.
const id = (value: string) => ({ by: "id", value }) as const;
const recipe = {
  version: 1,
  id: "synthetic",
  revision: 1,
  origin: "https://login.example.test",
  pageKind: "sign-in",
  slots: ["password"],
  steps: [
    {
      kind: "fill",
      path: "/login",
      fields: [{ slot: "password", target: id("password") }],
      effect: "prepare",
    },
    { kind: "click", path: "/login", target: id("login"), purpose: "submit" },
  ],
  maxSubmissions: 1,
};
const field = id("otp");
const sends = {
  kind: "code-destination",
  path: "/code",
  field,
  target: id("send"),
  channel: "sms",
} as const;
const types = {
  kind: "sent-code",
  path: "/code",
  field,
  target: id("verify"),
  channel: "sms",
} as const;
const parses = (handlers: unknown[]) =>
  v.safeParse(loginRecipeSchema, { ...recipe, handlers }).success;

describe("the code's own field in a code-destination handler", () => {
  it("keeps both handlers of the page, each pressing its own button", () => {
    const { handlers } = parseLoginRecipe({ ...recipe, handlers: [types, sends] });
    expect(handlers).toEqual([types, sends]);
    expect(handlerTargets(sends)).toEqual([field, id("send")]);
    expect(handlerSteps(sends)).toEqual([
      {
        kind: "click",
        path: "/code",
        target: id("send"),
        purpose: "advance",
        sendsCode: true,
        codeField: field,
      },
    ]);
    expect(ownCodeHandler(handlers, types, "code-destination")).toEqual(sends);
    expect(ownCodeHandler(handlers, sends, "sent-code")).toEqual(types);
    // The handler of a page before the code's names no field, and so has no such pair.
    const { field: _field, ...before } = sends;
    expect(ownCodeHandler([types, before], types, "code-destination")).toBeUndefined();
  });

  it.each<[string, unknown[]]>([
    ["alone", [sends]],
    ["beside a handler of another input", [sends, { ...types, field: id("other") }]],
    ["beside a handler on another path", [sends, { ...types, path: "/other" }]],
    ["beside one that presses nothing", [sends, { ...types, target: undefined }]],
    ["beside one that submits with the same button", [sends, { ...types, target: id("send") }]],
    [
      "as its own button",
      [
        { ...sends, field: sends.target },
        { ...types, field: sends.target },
      ],
    ],
  ])("is refused %s", (_, handlers) => {
    expect(parses(handlers)).toBe(false);
  });

  it("starts no login at the input, whose code is not sent yet", () => {
    const starts = (handlers: unknown[]) =>
      handlerStartSteps(parseLoginRecipe({ ...recipe, handlers })).map(({ kind }) => kind);
    expect(starts([types])).toEqual(["sent-code"]);
    expect(starts([types, sends])).toEqual([]);
  });
});
