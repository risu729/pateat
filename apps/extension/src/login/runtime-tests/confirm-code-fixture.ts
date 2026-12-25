// The shared setup of the tests of codes that a page asks for after the login (ADR 0035
// amendment of 2026-12-25): a login confirmed in tab 1, a paired service whose code comes when
// the test says so, and pages that say what the content script does.
import { afterEach, beforeEach, expect, vi } from "vitest";
import type { LoginOperation } from "@pateat/contracts";
import type { CodeWaitResult, CodeWaits } from "../../service/code-waits";
import type { LoginReport } from "../runtime/report";
import type { createBrowserFake } from "./browser-fake";
import { confirmationFixture } from "./confirmation-fixture";

export const code = "482913";
export const codeSentTo = (recipient: string, channel: "email" | "sms" = "email") =>
  ({
    kind: "code",
    value: code,
    recipient,
    sender: "no-reply@login.example",
    channel,
    via: "site",
  }) satisfies CodeWaitResult;

export function confirmCodeFixture(fake: ReturnType<typeof createBrowserFake>) {
  const base = confirmationFixture(fake);
  const { origin, sender, target, popup, authenticated, uris, harness } = base;
  type H = ReturnType<typeof harness>;
  type Live = NonNullable<Parameters<typeof harness>[1]>;
  beforeEach(() => {
    fake.state.title = "Synthetic holder";
  });
  afterEach(() => {
    fake.state.title = undefined;
  });

  /** A paired service: each wait's code comes once `come` is called for it. */
  function service() {
    const given: { id: string; come: (result: CodeWaitResult) => void }[] = [];
    let count = 0;
    const waits = {
      registerCodeWait: vi.fn<CodeWaits["registerCodeWait"]>(async ({ origin: at, kind }) => ({
        kind: "registered",
        handle: {
          id: `synthetic-wait-${++count}`,
          expires: Date.now() + 10 * 60_000,
          site: new URL(at).hostname.split(".").slice(-2).join("."),
          channel: "any",
          kind: kind ?? "code",
        },
      })),
      awaitCodeWait: vi.fn<CodeWaits["awaitCodeWait"]>((handle, options) => {
        const { promise, resolve } = Promise.withResolvers<CodeWaitResult>();
        given.push({ id: handle.id, come: resolve });
        options?.signal?.addEventListener("abort", () => resolve({ status: "stopped" }));
        return promise;
      }),
      ackCodeWait: vi.fn<CodeWaits["ackCodeWait"]>(async () => undefined),
      removeCodeWait: vi.fn<CodeWaits["removeCodeWait"]>(async () => false),
      removeLeftoverCodeWaits: vi.fn<CodeWaits["removeLeftoverCodeWaits"]>(async () => []),
    } satisfies CodeWaits;
    /** Gives the latest wait its code. */
    const come = async (result: CodeWaitResult = codeSentTo("holder@mail.example")) => {
      await vi.waitFor(() => expect(given.at(-1)?.id).toBe(`synthetic-wait-${count}`));
      given.at(-1)!.come(result);
    };
    return { waits, come };
  }

  /** The tab, after its login, on a page of the site; its messages as the page sends them. */
  function page(h: H, documentId: string, path: string, at = origin, tabId = 1) {
    const show = (to: string) => {
      fake.state.tabUrls[tabId] = `${at}${to}`;
      if (tabId === 1) fake.state.pageUrl = `${at}${to}`;
      fake.state.observedPath = to;
      fake.state.present = new Set(["logout"]);
    };
    show(path);
    const from = (extra: Record<string, unknown> = {}) => ({
      documentId,
      url: fake.state.tabUrls[tabId],
      tab: { id: tabId, incognito: fake.state.incognito.has(tabId) },
      ...extra,
    });
    const say = (message: Record<string, unknown>, extra?: Record<string, unknown>) =>
      h.login.handle({ version: 1, token: "synthetic-token", ...message }, sender(from(extra)));
    return {
      show,
      announce: () => h.hello(from(), false),
      press: (known?: true, extra?: Record<string, unknown>) =>
        say(
          {
            type: "login.document.code-press",
            path: fake.state.observedPath,
            ...(known && { known }),
          },
          extra,
        ),
      field: (field: Record<string, unknown> = { sent: true }, extra?: Record<string, unknown>) =>
        say(
          {
            type: "login.document.code-field",
            path: fake.state.observedPath,
            field: { target: target("code"), ...field },
          },
          extra,
        ),
      settled: () =>
        say({
          type: "login.document.code-field",
          path: fake.state.observedPath,
          settled: true,
        }),
      gone: () => say({ type: "login.document.code-field", path: fake.state.observedPath }),
      typed: () => say({ type: "login.document.code-typed" }),
    };
  }

  /** A login confirmed in tab 1, whose document `from` names. */
  async function signedIn(live: Live = {}, from: Record<string, unknown> = {}) {
    const { waits, come } = service();
    const setup = await authenticated({ username: true, codeWaits: waits, uris, ...live }, from);
    const { h, reports } = setup;
    h.fields.mockImplementation(async (read) =>
      read.fieldId === "login.username" ? "holder@mail.example" : "synthetic-secret",
    );
    waits.registerCodeWait.mockClear();
    waits.removeCodeWait.mockClear();
    waits.ackCodeWait.mockClear();
    fake.state.messages = [];
    reports.length = 0;
    return { ...setup, waits, come };
  }

  const status = async (h: H, tabId = 1) =>
    (await h.login.handle(
      {
        version: 1,
        type: "login.status.get",
        tabId,
        pageOrigin: new URL(fake.state.tabUrls[tabId] ?? fake.state.pageUrl).origin,
      },
      popup,
    )) as {
      codeWait?: { fill?: { id: string; arrived?: true } };
      codeNotice?: { reason: string };
    };
  const fill = (h: H, id: string, tabId = 1) =>
    h.login.handle({ version: 1, type: "login.code-wait.fill", tabId, id }, popup);
  const stopWait = (h: H, tabId = 1) =>
    h.login.handle({ version: 1, type: "login.code-wait.stop", tabId }, popup);

  type Executed = {
    operation: LoginOperation;
    values: { slot: string; value: string }[];
    confirmCode?: string;
  };
  /** What the pages were told to do since the login: only ever a code's fill. */
  const executed = () =>
    fake.state.messages.filter((entry) => entry.type === "login.execute") as unknown as Executed[];
  const typed = () =>
    executed().map(({ operation: { step }, values, confirmCode }) => ({
      kind: step.kind,
      path: step.path,
      values: values.map(({ slot, value }) => `${slot} ${value}`),
      asked: confirmCode,
    }));
  const waitReports = (reports: LoginReport[]) =>
    reports.flatMap((entry) =>
      entry.type === "code-wait"
        ? [`${entry.outcome}${entry.reason === undefined ? "" : ` ${entry.reason}`}`]
        : [],
    );
  /** A page of the site that shows a code's field, whose wait the person sees. */
  async function waiting(
    { h }: { h: H },
    field: Record<string, unknown> = { sent: true },
    path = "/verify",
  ) {
    const verify = page(h, "verify", path);
    await verify.announce();
    await verify.field(field);
    await vi.waitFor(async () => expect((await status(h)).codeWait).toBeDefined());
    return verify;
  }
  /** The same, of a page that may move money, whose code came and waits for the press. */
  async function holding(setup: { h: H; come: () => Promise<void> }) {
    const pay = await waiting(setup, { sent: true, money: true, other: true });
    await setup.come();
    await vi.waitFor(async () =>
      expect((await status(setup.h)).codeWait).toMatchObject({ fill: { arrived: true } }),
    );
    return { pay, id: (await status(setup.h)).codeWait!.fill!.id };
  }
  /** Lets work that nothing awaits finish. */
  const quiet = async () => {
    for (let turn = 0; turn < 5; turn++)
      // eslint-disable-next-line no-await-in-loop
      await new Promise((resolve) => setTimeout(resolve, 0));
  };
  return {
    ...base,
    service,
    page,
    signedIn,
    status,
    fill,
    stopWait,
    executed,
    typed,
    waitReports,
    waiting,
    holding,
    quiet,
  };
}
