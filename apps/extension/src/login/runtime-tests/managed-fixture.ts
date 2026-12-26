import { vi } from "vitest";
import type { LocalSettings, SettingsResponse } from "@pateat/contracts";
import { login as managedItem } from "../../vault/__fixtures__/recludat";
import type { AgentAccounts } from "../../vault/managed-accounts";
import type { RecludatItem } from "../../vault/recludat";
import type { createRecludatLogin } from "../../vault/recludat-login";
import type { LoginGeneration } from "../runtime/deps";
import type { LoginReport } from "../runtime/report";
import type { createBrowserFake } from "./browser-fake";
import type { createRuntimeTestHarness } from "./harness";
import { keyGeneration, registered } from "./managed-host";

const attempts = "pateat.login-attempts.v5";
export const other = {
  connectionId: "other-connection",
  userId: "70000000-0000-4000-8000-000000000003",
};

/** A login runtime over two managed connections, for a test file with its own browser fake. */
export function createManagedFixture(
  fake: ReturnType<typeof createBrowserFake>,
  {
    harness,
    origin,
    connectionId,
    itemId,
    userId,
    liveAccountPolicy,
  }: ReturnType<typeof createRuntimeTestHarness>,
  createLogin: typeof createRecludatLogin,
) {
  const loginItem = (changes: Partial<RecludatItem> = {}) =>
    managedItem({
      id: itemId,
      uris: [{ uri: `${origin}/`, match: null }],
      fields: [],
      credentials: [],
      ...changes,
    });

  function fixture(
    overrides: Partial<LocalSettings> = {},
    [left, right]: [RecludatItem[], RecludatItem[]] = [[loginItem()], [loginItem()]],
    generation?: LoginGeneration,
    agentAccounts?: AgentAccounts,
  ) {
    const mine = registered({ connectionId, userId }, left);
    const theirs = registered(other, right);
    const launch = {
      ready: true,
      connections: [mine, theirs].map(({ host }) => ({
        connectionId: host.connectionId,
        server: host.server,
        userId: host.userId,
        keyGeneration,
      })),
    };
    const report = vi.fn<(report: LoginReport) => void>();
    const h = harness(
      {
        accountPolicies: [liveAccountPolicy(), liveAccountPolicy({ userId: other.userId })],
        ...overrides,
      },
      {
        report,
        uris: (...args) => managed.uris(...args),
        usernames: (...args) => managed.usernames(...args),
        ...(generation ? { generation } : {}),
        ...(agentAccounts ? { agentAccounts } : {}),
      },
    );
    const settings = vi.fn(async () => structuredClone(h.settings.settings));
    const managed = createLogin({
      hosts: [mine.host, theirs.host],
      launch: async () => structuredClone(launch),
      settings,
      regex: { run: async () => new Map() },
    });
    h.store.handle.mockImplementation(async (): Promise<SettingsResponse> => ({
      version: 1,
      ok: true,
      snapshot: structuredClone(h.settings),
      catalog: await managed.metadata.catalog(structuredClone(h.settings)),
    }));
    h.fields.mockImplementation(managed.fields);
    return { ...h, managed, mine, theirs, launch, report, readSettings: settings };
  }
  const recorded = () => (fake.state.storage[attempts] ?? []) as Record<string, unknown>[];
  const typed = () =>
    fake.state.messages
      .filter((message) => message.type === "login.execute")
      .flatMap((message) => message.values?.map((entry) => entry.value) ?? []);

  function reset() {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.messages = [];
  }
  /** Closes the test's tab, so nothing left waiting answers a later test. */
  function closeTab() {
    for (const listener of fake.state.removed.splice(0)) listener(1);
  }
  return { fixture, loginItem, recorded, typed, reset, closeTab };
}
