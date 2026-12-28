import { signInReportSchema, type SignInReport } from "@pateat/contracts";
import * as v from "valibot";
import type { ServiceConnection } from "./runtime";
import type { OutcomeResult, ServiceTransport } from "./transport";

// Each sign-in Pateat makes tells the service its site, as it is made, so the site's notice
// of that sign-in can be closed (ADR 0095). A login's record (ADR 0055) comes too late for
// it: the notice usually arrives before the login ends. Sending is best-effort; it never
// waits on, throws into or changes a login, and a failed send is neither retried nor stored:
// the notice then reaches the person as before.

/** One sign-in report that left the device, for the local log (ADR 0019). */
export type SignInReportSent = {
  origin: string;
  /** `kept`, `refused`, `rejected`, or `failed:<code>`. */
  result: string;
};

/** The reports of a login's origins, as of a frame and of its page, each once. */
export function signInReportsOf(login: string, origins: readonly string[]): SignInReport[] {
  return [...new Set(origins)].flatMap((origin) => {
    const parsed = v.safeParse(signInReportSchema, { version: 1, login, origin });
    return parsed.success ? [parsed.output] : [];
  });
}

/** Tells the paired service of each sign-in, in the background. */
export function createSignInReports(options: {
  service: { connection(): Promise<ServiceConnection | undefined> };
  transport: Pick<ServiceTransport, "reportSignIn">;
  /** Whether the device sends reports now (the profile's `serviceReports`). */
  enabled: () => Promise<boolean>;
  /** Told of each request sent, for the local log; never changes the sending. */
  report?: (sent: SignInReportSent) => void;
}) {
  const { service, transport } = options;
  async function send(reports: SignInReport[]) {
    if (!(await options.enabled())) return;
    const connection = await service.connection();
    if (!connection || connection.rejected) return;
    await Promise.all(
      reports.map(async (report) => {
        const result: OutcomeResult | undefined = await transport
          .reportSignIn(connection.origin, connection.credential, report)
          .catch(() => undefined);
        options.report?.({
          origin: report.origin,
          result: !result
            ? "failed:threw"
            : result.kind === "failed"
              ? `failed:${result.error}`
              : result.kind,
        });
      }),
    );
  }
  return {
    /** Sends that `login` signs in at `origins`. Never throws. */
    signIn(login: string, origins: readonly string[]): void {
      void send(signInReportsOf(login, origins)).catch(() => undefined);
    },
  };
}
