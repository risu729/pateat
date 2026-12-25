import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SentCodeWait } from "./sent-code";
import type { Runtime } from "./state";
import type { Execution } from "./types";

const page = vi.hoisted(() => ({
  send: vi.fn<(rt: unknown, live: unknown, message: { type: string }) => Promise<unknown>>(),
  current: vi.fn<() => boolean>(),
}));
vi.mock("./attempt", () => page);
const { fromOperator, operatorOf, readOperator } = await import("./site-operator");

// Which domain a page's terms and privacy links name as the site's operator (ADR 0092 amendment
// of 2026-12-25). Synthetic hosts, beside real shared mail domains.
describe("operatorOf", () => {
  it.each<[string, string[], string | undefined]>([
    ["one other domain", ["www.operator.example", "operator.example"], "operator.example"],
    ["its hosts in any case", ["WWW.Operator.Example"], "operator.example"],
    ["no link", [], undefined],
    ["the site itself", ["www.site.example"], undefined],
    ["the site and another", ["site.example", "www.operator.example"], undefined],
    ["two others", ["one.example", "two.example"], undefined],
    ["a host without a registrable domain", ["co.jp"], undefined],
    ["one beside such a host", ["co.jp", "www.operator.example"], undefined],
    // reCAPTCHA's notice alone, and beside the operator's own links.
    ["Google's alone", ["policies.google.com"], undefined],
    [
      "Google's beside the operator's",
      ["policies.google.com", "www.operator.example"],
      "operator.example",
    ],
    // Yahoo! JAPAN runs sites and gives everyone a mailbox at its own domain.
    ["a mailbox provider", ["about.yahoo.co.jp"], undefined],
    ["a page anyone may host", ["www.notion.so"], undefined],
  ])("reads %s", (_, hosts, operator) => {
    expect(operatorOf({ hosts, doubted: [] }, "site.example")).toBe(operator);
  });

  it.each<[string, string[], string | undefined]>([
    ["to the operator", ["legal.operator.example"], "operator.example"],
    ["to a shared mail domain", ["policies.google.com"], "operator.example"],
    ["to the site", ["www.site.example"], undefined],
    ["to a third domain", ["evil.example"], undefined],
  ])("reads a doubted link %s", (_, doubted, operator) => {
    expect(operatorOf({ hosts: ["www.operator.example"], doubted }, "site.example")).toBe(operator);
  });
});

// A site whose own domain is one anyone can have mail sent from still speaks for itself.
describe("operatorOf on a site of a shared mail domain", () => {
  it.each<[string, { hosts: string[]; doubted: string[] }, string | undefined]>([
    ["its own link", { hosts: ["policy.medium.com", "evil.example"], doubted: [] }, undefined],
    ["its doubted link", { hosts: ["evil.example"], doubted: ["medium.com"] }, undefined],
    ["no link of its own", { hosts: ["www.operator.example"], doubted: [] }, "operator.example"],
  ])("reads %s", (_, links, operator) => {
    expect(operatorOf(links, "medium.com")).toBe(operator);
  });
});

describe("readOperator", () => {
  const rt = {} as Runtime;
  const run = ({ route = "sent", frameId = 0, origin = "https://app.site.example" } = {}) =>
    ({
      // Its password route types a password.
      recipe: { origin: "https://app.site.example", steps: [] },
      metadata: { route },
      live: { document: { frameId, origin } },
    }) as unknown as Execution;
  const waitOf = (over: Partial<SentCodeWait> = {}) =>
    ({ kind: "link", ...over }) as unknown as SentCodeWait;
  beforeEach(() => {
    page.current.mockReset().mockReturnValue(true);
    page.send
      .mockReset()
      .mockResolvedValue({ ok: true, hosts: ["www.operator.example"], doubted: [] });
  });

  it.each(["link", "any"] as const)("keeps it on a wait for %s", async (kind) => {
    const wait = waitOf({ kind });
    await readOperator(rt, run(), wait);
    expect(wait.operator).toBe("operator.example");
    expect(fromOperator(wait, "mail.operator.example")).toBe(true);
    expect(fromOperator(wait, "operator.example.evil.test")).toBe(false);
  });

  it.each<[string, Parameters<typeof run>[0], SentCodeWait]>([
    ["a wait for a code", {}, waitOf({ kind: "code" })],
    ["another route", { route: "password" }, waitOf()],
    ["a frame", { frameId: 3 }, waitOf()],
    ["another site's document", { origin: "https://other.example" }, waitOf()],
  ])("asks no page for %s", async (_, where, wait) => {
    await readOperator(rt, run(where), wait);
    expect(page.send).not.toHaveBeenCalled();
    expect(wait.operator).toBeUndefined();
    expect(fromOperator(wait, "mail.operator.example")).toBe(false);
  });

  it("forgets the one of an earlier press when the page names none, fails or is gone", async () => {
    const answers = [
      () => page.send.mockResolvedValueOnce({ ok: true, hosts: [], doubted: [] }),
      () => page.send.mockResolvedValueOnce({ ok: false }),
      () => page.send.mockRejectedValueOnce(new Error("synthetic")),
      () => page.current.mockReturnValueOnce(false),
    ];
    for (const answer of answers) {
      answer();
      const wait = waitOf({ operator: "operator.example" });
      // eslint-disable-next-line no-await-in-loop
      await readOperator(rt, run(), wait);
      expect(wait.operator).toBeUndefined();
    }
  });
});
