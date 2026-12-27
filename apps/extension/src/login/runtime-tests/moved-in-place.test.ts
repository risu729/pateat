import { beforeEach, expect, it, vi } from "vitest";
import { handlerSteps, type LoginHandler } from "@pateat/contracts";
import type { TargetCheck } from "../wire/primitives";
import type { Runtime } from "../runtime/state";
import type { Execution } from "../runtime/types";

// Whether a page that still shows the button of a handler's press is the next one, in place
// (ADR 0027 amendment of 2026-12-27, #1670).

const page = vi.hoisted(() => ({
  path: "/next",
  checks: {} as Record<string, string>,
  code: false,
}));
vi.mock("../runtime/reconcile", () => ({
  observe: vi.fn(async (_rt: unknown, _run: unknown, targets: { value: string }[]) => ({
    path: page.path,
    checks: targets.map(({ value }) => page.checks[value] ?? "missing"),
  })),
}));
vi.mock("../runtime/sign-in", () => ({
  readSignInState: vi.fn(async () => ({ path: page.path, signs: { s3: page.code } })),
}));
const { movedInPlace } = await import("../runtime/moved-in-place");

const target = (value: string) => ({ by: "id" as const, value });
const sent = {
  kind: "sent-code",
  path: "/code",
  field: target("code"),
  target: target("go"),
  channel: "email",
} as LoginHandler;
const detail = {
  kind: "detail",
  path: "/code",
  fields: [
    { label: "Birth date", target: target("born") },
    { label: "Phone", target: target("phone") },
  ],
  target: target("go"),
} as unknown as LoginHandler;
const pressed = (kind: string, more = {}) =>
  ({ kind, path: "/code", target: target("go"), ...more }) as LoginHandler;

const execution = (handler: LoginHandler, more = {}) =>
  ({ recipe: { handlers: [handler] }, ...more }) as unknown as Execution;
const moved = (handler: LoginHandler, run = execution(handler), field?: number) =>
  movedInPlace({} as Runtime, run, 0, handlerSteps(handler, field));

beforeEach(() => {
  page.path = "/next";
  page.checks = {};
  page.code = false;
});

it.each<[TargetCheck, boolean]>([
  ["ok", true],
  ["missing", true],
  ["hidden-attr", true],
  ["not-rendered", true],
  ["code-sent", true],
  ["code-typed", false],
  ["code-refused", false],
  // Disabled while the page checks what it holds.
  ["not-writable", false],
  ["matches-2", false],
])("reads an input that is `%s` at another path as the next page: %s", async (check, next) => {
  page.checks = { code: check };
  expect(await moved(sent)).toBe(next);
});

it("stays with the handler on its own path", async () => {
  page.path = "/code";
  page.checks = { code: "ok" };
  expect(await moved(sent)).toBe(false);
});

it("remembers a refusal once its message closed, for that path alone", async () => {
  const run = execution(sent);
  page.checks = { code: "code-refused" };
  expect(await moved(sent, run)).toBe(false);
  page.checks = { code: "ok" };
  expect(await moved(sent, run)).toBe(false);
  page.path = "/after";
  expect(await moved(sent, run)).toBe(true);
});

it("reads the detail the login filled, not another of the page's", async () => {
  page.checks = { phone: "code-typed" };
  expect(await moved(detail, execution(detail), 1)).toBe(false);
  page.checks = { born: "code-typed" };
  expect(await moved(detail, execution(detail), 1)).toBe(true);
});

it.each([
  ["authenticator", {}, true],
  ["email-code", {}, true],
  ["code-destination", {}, true],
  // Its own page takes the code, so an input for one says nothing.
  ["code-destination", { field: target("code") }, false],
  // Its page is continued where it asks for the password (ADR 0048).
  ["password", {}, false],
  ["passkey", {}, false],
])("after a %s press %o waits for a page that asks for a code: %s", async (kind, more, next) => {
  const handler = pressed(kind, more);
  expect(await moved(handler)).toBe(false);
  page.code = true;
  expect(await moved(handler)).toBe(next);
  page.path = "/code";
  expect(await moved(handler)).toBe(false);
});

it("never leaves a press left to the person under a CAPTCHA", async () => {
  page.checks = { code: "ok" };
  expect(await moved(sent, execution(sent, { heldForCaptcha: true }))).toBe(false);
});
