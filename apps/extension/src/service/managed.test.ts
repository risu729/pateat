import { describe, expect, it, vi } from "vitest";
import { createManagedFetch, createManagedServiceStorage } from "./managed";
import { createServiceRuntime } from "./runtime";
import { createServiceTransport } from "./transport";

function session() {
  let stored: unknown = null;
  return {
    getValue: async () => stored,
    setValue: async (value: unknown) => {
      stored = value;
    },
  };
}
const runtime = (storage = session()) =>
  createServiceRuntime({
    storage: createManagedServiceStorage(storage),
    transport: { pair: vi.fn(), revoke: vi.fn() },
    hasSiteAccess: async () => true,
  });

describe("the service of a managed browser", () => {
  it("is connected from the start and waits for the settings of this browser start", async () => {
    const storage = session();
    const service = runtime(storage);
    const connection = (await service.connection())!;
    expect(connection).toMatchObject({ origin: "https://pateat.invalid", rejected: false });
    expect(await service.settingsSyncPending()).toBe(true);
    await service.recordSync(connection.deviceId, { settingsSynced: true });
    // A restarted worker keeps it; a new browser session does not.
    expect(await runtime(storage).settingsSyncPending()).toBe(false);
    expect(await runtime().settingsSyncPending()).toBe(true);
  });

  it("stops asking in this browser session after a revocation", async () => {
    const storage = session();
    const service = runtime(storage);
    await service.recordSync((await service.connection())!.deviceId, { rejected: true });
    expect((await runtime(storage).connection())?.rejected).toBe(true);
    expect((await runtime().connection())?.rejected).toBe(false);
  });

  it("sends every request as a POST that names its method and no credential", async () => {
    const send = vi.fn<typeof fetch>(async () => Response.json({ error: "not_found" }));
    const transport = createServiceTransport({ fetch: createManagedFetch(send) });
    const { origin, credential } = (await runtime().connection())!;
    await transport.recipeChanges(origin, credential, 7);
    await transport.reportOutcome(origin, credential, "synthetic", {
      version: 1,
      revision: 1,
      code: "authenticated",
    } as never);
    const sent = send.mock.calls.map(([url, init]) => [url, init?.method, init?.headers]);
    expect(sent).toEqual([
      [
        expect.stringMatching(/^http:\/\/pateat\.invalid\/v1\/recipes\?after=7&/u),
        "POST",
        { "Pateat-Method": "GET" },
      ],
      [
        "http://pateat.invalid/v1/recipes/synthetic/outcome",
        "POST",
        { "Pateat-Method": "POST", "Content-Type": "application/json" },
      ],
    ]);
    expect(send.mock.calls[0]![1]).toMatchObject({ credentials: "omit", redirect: "error" });
  });

  it("passes the answer on, also an empty one", async () => {
    const answers = [
      Response.json({ error: "device_revoked" }, { status: 401 }),
      new Response(null, { status: 204 }),
    ];
    const ask = createManagedFetch(async () => answers.shift()!);
    const refused = await ask("https://pateat.invalid/v1/device");
    expect([refused.status, refused.url]).toEqual([401, ""]);
    expect(await refused.json()).toEqual({ error: "device_revoked" });
    expect((await ask("https://pateat.invalid/v1/device")).status).toBe(204);
  });

  it("asks no other address", async () => {
    const send = vi.fn<typeof fetch>();
    await expect(createManagedFetch(send)("https://pateat.example/v1/device")).rejects.toThrow(
      "unavailable",
    );
    expect(send).not.toHaveBeenCalled();
  });
});
