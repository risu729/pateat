import { describe, expect, it, vi } from "vitest";
import type { ServiceConnection } from "./runtime";
import { createSignInReports, signInReportsOf, type SignInReportSent } from "./sign-in-reports";
import type { OutcomeResult, ServiceTransport } from "./transport";

// Synthetic sites and service only; nothing leaves the test.

const CONNECTION: ServiceConnection = {
  origin: "https://pateat.example.com",
  deviceId: "6f1d3c1e-5d0b-4a52-9d55-3d7a8f0e2b41",
  credential: `pateat_device_${"C".repeat(43)}`,
  rejected: false,
};
const BANK = "https://login.bank.example";
const SHOP = "https://shop.example";
const LOGIN = "0198a1c2-0000-7000-8000-000000000001";

describe("signInReportsOf", () => {
  it("names each origin of the login once, with its ID", () => {
    expect(signInReportsOf(LOGIN, [BANK, "https://www.bank.example", BANK])).toEqual([
      { version: 1, login: LOGIN, origin: BANK },
      { version: 1, login: LOGIN, origin: "https://www.bank.example" },
    ]);
  });

  it("leaves out what is no exact origin, and a login without an ID", () => {
    expect(
      signInReportsOf(LOGIN, ["null", "", "https://bank.example/login", "https://bank.example"]),
    ).toEqual([{ version: 1, login: LOGIN, origin: "https://bank.example" }]);
    expect(signInReportsOf(LOGIN, [])).toEqual([]);
    expect(signInReportsOf("not-an-id", [BANK])).toEqual([]);
  });
});

type Options = {
  connection?: () => Promise<ServiceConnection | undefined>;
  enabled?: () => Promise<boolean>;
  answer?: (origin: string) => Promise<OutcomeResult>;
  report?: (sent: SignInReportSent) => void;
};
function setup({ connection, enabled, answer, report }: Options = {}) {
  const reportSignIn = vi.fn<ServiceTransport["reportSignIn"]>(async (_origin, _credential, sent) =>
    answer ? answer(sent.origin) : { kind: "kept" },
  );
  const logged: SignInReportSent[] = [];
  const reports = createSignInReports({
    service: { connection: connection ?? (async () => CONNECTION) },
    transport: { reportSignIn },
    enabled: enabled ?? (async () => true),
    report: report ?? ((sent) => void logged.push(sent)),
  });
  return { reports, reportSignIn, logged };
}
/** Lets every send started so far settle. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 10));

describe("createSignInReports", () => {
  it("sends each site's origin alone to the paired service with its credential", async () => {
    const { reports, reportSignIn, logged } = setup();
    reports.signIn(LOGIN, [BANK, SHOP]);
    await vi.waitFor(() => expect(logged).toHaveLength(2));
    expect(reportSignIn.mock.calls).toEqual([
      [CONNECTION.origin, CONNECTION.credential, { version: 1, login: LOGIN, origin: BANK }],
      [CONNECTION.origin, CONNECTION.credential, { version: 1, login: LOGIN, origin: SHOP }],
    ]);
    expect(logged).toEqual([
      { origin: BANK, result: "kept" },
      { origin: SHOP, result: "kept" },
    ]);
  });

  it("sends every report of a login, which the service counts as one", async () => {
    const { reports, reportSignIn } = setup();
    reports.signIn(LOGIN, [BANK]);
    reports.signIn(LOGIN, [BANK]);
    await vi.waitFor(() => expect(reportSignIn).toHaveBeenCalledTimes(2));
  });

  it("sends nothing while the profile's reports are off, and reads the setting each time", async () => {
    let on = false;
    const { reports, reportSignIn, logged } = setup({ enabled: async () => on });
    reports.signIn(LOGIN, [BANK]);
    await settle();
    expect(reportSignIn).not.toHaveBeenCalled();
    expect(logged).toEqual([]);
    on = true;
    reports.signIn(LOGIN, [BANK]);
    await vi.waitFor(() => expect(reportSignIn).toHaveBeenCalledTimes(1));
  });

  it.each<[string, ServiceConnection | undefined]>([
    ["without a paired service", undefined],
    ["with a device the service rejected", { ...CONNECTION, rejected: true }],
  ])("sends nothing %s", async (_, connection) => {
    const { reports, reportSignIn, logged } = setup({ connection: async () => connection });
    reports.signIn(LOGIN, [BANK]);
    await settle();
    expect(reportSignIn).not.toHaveBeenCalled();
    expect(logged).toEqual([]);
  });

  it("sends nothing without an exact origin", async () => {
    const { reports, reportSignIn, logged } = setup();
    reports.signIn(LOGIN, ["null", "https://bank.example/login"]);
    reports.signIn(LOGIN, []);
    await settle();
    expect(reportSignIn).not.toHaveBeenCalled();
    expect(logged).toEqual([]);
  });

  it.each<[OutcomeResult, string]>([
    [{ kind: "refused" }, "refused"],
    [{ kind: "rejected" }, "rejected"],
    [{ kind: "failed", error: "unreachable" }, "failed:unreachable"],
    [{ kind: "failed", error: "rate-limited" }, "failed:rate-limited"],
  ])("tells the result %o as %s and never sends it again", async (answer, result) => {
    const { reports, reportSignIn, logged } = setup({ answer: async () => answer });
    reports.signIn(LOGIN, [BANK]);
    await vi.waitFor(() => expect(logged).toEqual([{ origin: BANK, result }]));
    await settle();
    expect(reportSignIn).toHaveBeenCalledTimes(1);
  });

  it("tells a send that threw as failed:threw, and still sends the other site's", async () => {
    const { reports, logged } = setup({
      answer: async (origin) => {
        if (origin === BANK) throw new Error("synthetic");
        return { kind: "kept" };
      },
    });
    reports.signIn(LOGIN, [BANK, SHOP]);
    await vi.waitFor(() => expect(logged).toHaveLength(2));
    expect(logged.toSorted((a, b) => a.origin.localeCompare(b.origin))).toEqual([
      { origin: BANK, result: "failed:threw" },
      { origin: SHOP, result: "kept" },
    ]);
  });

  it("never throws into the login when the setting, service or log throws", async () => {
    const fail = () => {
      throw new Error("synthetic");
    };
    for (const options of [
      { enabled: fail },
      { enabled: async () => fail() },
      { connection: fail },
      { connection: async () => fail() },
      { report: fail },
    ] satisfies Options[]) {
      const { reports } = setup(options);
      expect(() => reports.signIn(LOGIN, [BANK])).not.toThrow();
    }
    // A rejection nothing handled would fail the run.
    await settle();
  });
});
