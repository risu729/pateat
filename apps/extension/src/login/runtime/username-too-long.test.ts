import { describe, expect, it } from "vitest";
import {
  builtInLoginSlots,
  valueShapeOf,
  type LoginObservation,
  type ObservedCandidate,
  type SemanticSlot,
} from "@pateat/contracts";
import { usernameTooLong } from "./steps";

const candidate = (id: string, fields: Partial<ObservedCandidate>): ObservedCandidate => ({
  id,
  role: "text",
  target: { by: "id", value: id },
  group: "f1",
  ...fields,
});
const observation = (...candidates: ObservedCandidate[]): LoginObservation => ({
  version: 1,
  origin: "https://login.example",
  path: "/signin",
  language: "ja",
  complete: true,
  candidates,
});
const password = candidate("password", { role: "password", maxLength: 14 });
const id = candidate("user", { label: "ID", maxLength: 8 });
const slotsFor = (value: string): SemanticSlot[] => [
  { ...builtInLoginSlots.username, valueShape: valueShapeOf({ source: "username", value })! },
  builtInLoginSlots.password,
];
const email = slotsFor("user@mail.test");

describe("a saved username too long for the page", () => {
  it("gives both lengths when no account field takes the username", () => {
    expect(usernameTooLong(observation(id, password), email)).toEqual({ length: 14, maxLength: 8 });
    const longer = candidate("other", { maxLength: 10 });
    expect(usernameTooLong(observation(id, longer, password), email)).toEqual({
      length: 14,
      maxLength: 10,
    });
  });

  it("gives nothing for a username that fits, or whose shape is not known", () => {
    expect(usernameTooLong(observation(id, password), slotsFor("00001234"))).toBeUndefined();
    const { username, password: secret } = builtInLoginSlots;
    expect(usernameTooLong(observation(id, password), [username, secret])).toBeUndefined();
  });

  it("gives nothing when a field may take the username", () => {
    const open = candidate("open", {});
    expect(usernameTooLong(observation(id, open, password), email)).toBeUndefined();
    const part = (n: number) =>
      candidate(`part${n}`, { maxLength: 4, split: { group: "s1", part: n, of: 2 } });
    expect(usernameTooLong(observation(part(1), part(2), password), email)).toBeUndefined();
  });

  it("gives nothing when a custom field may fit instead", () => {
    const custom = (value?: string): SemanticSlot => ({
      id: "custom-1",
      kind: "identifier",
      description: "vault field",
      fieldName: "ID",
      ...(value ? { valueShape: valueShapeOf({ source: "text", value })! } : {}),
    });
    const page = observation(id, password);
    expect(usernameTooLong(page, [...email, custom("00001234")])).toBeUndefined();
    expect(usernameTooLong(page, [...email, custom()])).toBeUndefined();
    expect(usernameTooLong(page, [...email, custom("0000-1234-5678")])).toEqual({
      length: 14,
      maxLength: 8,
    });
  });

  it("gives nothing on a page with only a code or chosen characters beside the password", () => {
    const code = candidate("code", { label: "認証コード", inputMode: "numeric", maxLength: 6 });
    expect(usernameTooLong(observation(code, password), email)).toBeUndefined();
    const captcha = candidate("captcha", { maxLength: 6 });
    expect(usernameTooLong(observation(password, captcha), email)).toBeUndefined();
    const member = (n: number) =>
      candidate(`member${n}`, {
        role: "tel",
        maxLength: 1,
        characters: { group: "g1", member: n, of: 3 },
      });
    expect(
      usernameTooLong(observation(member(1), member(2), member(3), password), email),
    ).toBeUndefined();
  });

  it("does not count another form's field, a code field or a page without a password", () => {
    const search = candidate("search", { group: "f2", maxLength: 8 });
    expect(usernameTooLong(observation(search, password), email)).toBeUndefined();
    const code = candidate("code", { autocomplete: "one-time-code", maxLength: 6 });
    expect(usernameTooLong(observation(code, password), email)).toBeUndefined();
    expect(usernameTooLong(observation(id), email)).toBeUndefined();
  });
});
