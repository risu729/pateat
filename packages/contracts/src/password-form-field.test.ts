import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { loginSsoRoutesSchema } from "./login/document-schema";
import { loginRecipeSchema, type LoginRecipe } from "./login/route-schema";
import { laterStartSteps, passwordOnly } from "./login/routes";
import {
  loginTargetSchema,
  sameLoginTarget,
  targetValues,
  type LoginTarget,
} from "./login/targets";

// Where a recipe names a field by the sign-in form it was learned in (`password-form-field`,
// ADR 0037 amendment of 2026-12-25).

const button = "ログインする";
const account = {
  by: "password-form-field",
  value: "account",
  button,
  text: "メールアドレス",
} as const;
const password = { by: "password-form-field", value: "password", button } as const;
const id = (value: string) => ({ by: "id", value }) as const;
const parses = (value: unknown) => v.safeParse(loginRecipeSchema, value).success;
const fill = (path: string, fields: Record<string, LoginTarget>) => ({
  kind: "fill" as const,
  path,
  effect: "prepare" as const,
  fields: Object.entries(fields).map(([slot, target]) => ({ slot, target })),
});
const click = (path: string, target: LoginTarget, purpose: "submit" | "advance" = "submit") => ({
  kind: "click" as const,
  path,
  target,
  purpose,
});
const both = fill("/login", { username: account, password });
const route = {
  version: 1,
  id: "synthetic-form",
  revision: 1,
  origin: "https://shop.example.test",
  pageKind: "sign-in" as const,
  slots: ["username", "password"],
  steps: [both, click("/login", id("go"))],
  maxSubmissions: 1,
};
const recipe = (value: unknown): LoginRecipe => v.parse(loginRecipeSchema, value);

describe("a field named by its place in the sign-in form", () => {
  it("holds the button's text and at most the field's, each bounded page text", () => {
    const valid = (target: object) => v.safeParse(loginTargetSchema, target).success;
    for (const target of [
      account,
      password,
      { ...password, text: "半角英数字8文字以上" },
      { ...password, alone: true },
    ])
      expect(valid(target), JSON.stringify(target)).toBe(true);
    const { button: _, ...unnamed } = account;
    for (const target of [
      unnamed,
      { ...account, value: "email" },
      { ...account, button: "" },
      { ...account, button: "a".repeat(121) },
      { ...account, text: "" },
      { ...account, text: "a".repeat(121) },
      { ...account, text: "two  spaces" },
      { ...account, text: "a\nb" },
      { ...account, within: [{ by: "id", value: "a" }] },
      { ...account, heading: "ログイン" },
      { ...password, alone: false },
    ])
      expect(valid(target), JSON.stringify(target)).toBe(false);
  });

  it("is the same only with the same texts, and holds as page text the field's alone", () => {
    expect(sameLoginTarget(account, { ...account })).toBe(true);
    for (const other of [
      { ...account, button: "登録する" },
      { ...account, text: "新しいメールアドレス" },
      { ...account, value: "password" as const },
      { by: "password-form-field", value: "account", button } as const,
    ])
      expect(sameLoginTarget(account, other), JSON.stringify(other)).toBe(false);
    expect(sameLoginTarget(password, { ...password, alone: true })).toBe(false);
    expect([targetValues(account), targetValues(password)]).toEqual([["メールアドレス"], []]);
  });

  it("is a route's own field: a fill, a check, a marker's absent element", () => {
    expect(parses(route)).toBe(true);
    for (const target of [account, password])
      expect(
        parses({ ...route, completion: [{ target: id("out"), absent: [account, password] }] }),
        target.value,
      ).toBe(true);
    const wait = { kind: "wait", path: "/login", target: password, present: true, timeoutMs: 1000 };
    expect(parses({ ...route, steps: [both, wait, click("/login", id("go"))] })).toBe(true);
  });

  it("is nothing else, though each accepts another locator", () => {
    const others = (target: LoginTarget) => [
      { ...route, steps: [both, click("/login", target)] },
      { ...route, passkey: { path: "/login", target } },
      // The `sent` route's button; its own fill may name the account's field so.
      { ...route, sent: { path: "/login", target } },
      { ...route, completion: [{ target }] },
      { ...route, rejection: target },
      { ...route, accountSwitch: target },
      { ...route, handlers: [{ kind: "totp", path: "/code", field: target }] },
      {
        ...route,
        handlers: [{ kind: "sent-code", path: "/code", field: target, channel: "email" }],
      },
      { ...route, handlers: [{ kind: "password", path: "/other", target }] },
      {
        ...route,
        handlers: [
          {
            kind: "detail",
            path: "/card",
            fields: [{ detail: "card-code", target }],
            target: id("next"),
          },
        ],
      },
    ];
    // The `sent` route types the account alone, so its fill may stand apart.
    for (const value of others(id("other")))
      expect(parses(value), JSON.stringify(value)).toBe(true);
    for (const target of [account, password])
      for (const value of others(target)) expect(parses(value), JSON.stringify(value)).toBe(false);
  });

  it("is no field Enter is pressed in, which is for a form that shows no button (ADR 0064)", () => {
    const entered = (secret: LoginTarget) => ({
      ...route,
      steps: [
        fill("/login", { username: account, password: secret }),
        { ...click("/login", secret), press: "enter" },
      ],
    });
    expect(parses(entered(id("pw")))).toBe(true);
    expect(parses(entered(password))).toBe(false);
  });

  it("never names an SSO entry or marker", () => {
    const sso = (entry: LoginTarget, marker: LoginTarget) =>
      v.safeParse(loginSsoRoutesSchema, {
        path: "/login",
        layouts: [
          {
            key: "1000",
            createdAt: 1000,
            entries: [{ label: "Synthetic provider", target: entry }],
            completion: [{ target: marker }],
          },
        ],
      });
    expect(sso(id("provider"), id("menu")).success).toBe(true);
    for (const target of [account, password]) {
      expect(sso(target, id("menu")).issues?.map((issue) => issue.message)).toEqual([
        "An SSO entry is never a field: a split code's boxes or a sign-in form's",
      ]);
      expect(sso(id("provider"), target).issues?.map((issue) => issue.message)).toEqual([
        "An SSO completion marker is never a field: a split code's boxes or a sign-in form's",
      ]);
    }
  });
});

describe("such a password input alone", () => {
  const twoPages = (secret: LoginTarget, last: Record<string, LoginTarget> = {}) =>
    recipe({
      ...route,
      slots: ["username", "password", ...Object.keys(last)],
      steps: [
        fill("/login", { username: id("user") }),
        click("/login", id("next"), "advance"),
        fill("/password", { password: secret, ...last }),
        click("/password", id("go")),
      ],
      maxSubmissions: 2,
    });

  it("never starts a login, whole or without the account's field", () => {
    expect(passwordOnly(both)).toBeUndefined();
    expect(laterStartSteps(recipe(route))).toEqual([]);
    expect(laterStartSteps(twoPages(password))).toEqual([]);
    expect(laterStartSteps(twoPages(password, { totp: id("code") }))).toEqual([]);
    // Any other locator of the password starts one as before, and the account's field it
    // drops must not show.
    expect(laterStartSteps(twoPages(id("pw")))).toMatchObject([{ index: 2 }]);
    const named = fill("/login", { username: account, password: id("pw") });
    expect(
      laterStartSteps(recipe({ ...route, steps: [named, click("/login", id("go"))] })),
    ).toMatchObject([{ index: 0, partial: true, absent: [account] }]);
  });

  it("starts no route, though the route may go on to it", () => {
    const start = (secret: LoginTarget) => ({
      ...route,
      slots: ["password"],
      steps: [fill("/login", { password: secret }), click("/login", id("go"))],
    });
    expect(parses(start(id("pw")))).toBe(true);
    expect(parses(start(password))).toBe(false);
    const { slots, steps } = start(password);
    const alternative = (secret: LoginTarget) => ({
      ...route,
      slots: ["member"],
      steps: [fill("/login", { member: id("member") }), click("/login", id("go"))],
      alternatives: [{ slots, steps: [fill("/login", { password: secret }), steps[1]] }],
    });
    expect(parses(alternative(id("pw")))).toBe(true);
    expect(parses(alternative(password))).toBe(false);
  });
});
