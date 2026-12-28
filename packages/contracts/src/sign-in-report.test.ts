import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { signInReportSchema } from "./sign-in-report";

const accepts = (value: unknown) => v.safeParse(signInReportSchema, value).success;
const login = "0198a1c2-0000-7000-8000-000000000001";
const report = { version: 1, login, origin: "https://bank.example" };

describe("sign-in report contract (ADR 0095)", () => {
  it.each(["https://bank.example", "https://bank.example:8443", "http://localhost:8080"])(
    "accepts the version, the login and the exact origin %s",
    (origin) => {
      expect(v.parse(signInReportSchema, { ...report, origin })).toEqual({
        version: 1,
        login,
        origin,
      });
    },
  );

  it.each([
    ["another version", { version: 2 }],
    ["no version", { version: undefined }],
    ["no login", { login: undefined }],
    ["a login that is no UUID", { login: "someone@example.com" }],
    ["no origin", { origin: undefined }],
    ["a page's URL", { origin: "https://bank.example/login" }],
    ["a trailing slash", { origin: "https://bank.example/" }],
    ["a query", { origin: "https://bank.example?user=someone" }],
    ["a user", { origin: "https://someone@bank.example" }],
    ["another scheme", { origin: "javascript:alert(1)" }],
    ["an opaque origin", { origin: "null" }],
    ["a host alone", { origin: "bank.example" }],
    ["upper case", { origin: "https://Bank.example" }],
    ["an origin over 300 characters", { origin: `https://${"a.".repeat(150)}example` }],
  ])("refuses %s", (_, changed) => {
    expect(accepts({ ...report, ...changed })).toBe(false);
  });

  it.each([
    { url: "https://bank.example/login" },
    { username: "someone@example.com" },
    { itemId: "item-1" },
    { signedInAt: 1_792_731_845_123 },
    { deviceId: "device-1" },
  ])("refuses anything beside them: %o", (extra) => {
    expect(accepts({ ...report, ...extra })).toBe(false);
  });
});
