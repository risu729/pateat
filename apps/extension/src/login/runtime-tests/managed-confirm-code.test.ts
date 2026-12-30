// A code a page asks for after the login, with a managed vault (ADR 0093 amendment of
// 2026-12-30): held metadata tells only whether the page watches for one.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SettingsResponse } from "@pateat/contracts";
import { login as managedItem } from "../../vault/__fixtures__/recludat";
import { keyGeneration, registered } from "./managed-host";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { heldSettings } = await import("../../vault/managed");
const { createRecludatLogin } = await import("../../vault/recludat-login");
const { code, confirmCodeFixture } = await import("./confirm-code-fixture");
const {
  origin,
  connectionId,
  itemId,
  userId,
  uris,
  harness,
  signedIn,
  service,
  page,
  status,
  typed,
  waitReports,
} = confirmCodeFixture(fake);

type Live = NonNullable<Parameters<typeof harness>[1]>;
const address = "holder@mail.example";

/** A login confirmed in tab 1, or no login at all, whose vault is a managed one from then on. */
async function managedPage(login: boolean) {
  const vault = registered({ connectionId, userId }, [
    managedItem({
      id: itemId,
      uris: [{ uri: `${origin}/`, match: null }],
      reprompt: false,
      fields: [],
      credentials: [],
    }),
  ]);
  vault.field.mockImplementation(async () => ({ kind: "text", value: address }));
  let managing = false;
  const live: Live = {
    uris: (id, url) => (managing ? managed.uris(id, url) : uris(id, url)),
    usernames: (...args) => managed.usernames(...args),
    bindingSnapshotCurrent: (id, snapshot) => !managing || managed.snapshotCurrent(id, snapshot),
    heldSettings: async (since) => (managing ? held.get(since) : undefined),
  };
  const { waits, come } = service();
  const reports: Parameters<NonNullable<Live["report"]>>[0][] = [];
  const setup = login
    ? await signedIn(live)
    : {
        h: harness({}, { ...live, codeWaits: waits, report: (entry) => reports.push(entry) }),
        waits,
        come,
        reports,
      };
  const { h } = setup;
  const { server } = vault.host;
  const managed = createRecludatLogin({
    hosts: [vault.host],
    launch: async () => ({
      ready: true,
      connections: [{ connectionId, server, userId, keyGeneration }],
    }),
    settings: async () => structuredClone(h.settings.settings),
    regex: { run: async () => new Map() },
  });
  const settings = {
    read: async () => structuredClone(h.settings),
    handle: async (): Promise<SettingsResponse> => ({
      version: 1,
      ok: true,
      snapshot: structuredClone(h.settings),
      catalog: await managed.metadata.catalog(structuredClone(h.settings)),
    }),
  };
  const held = heldSettings(settings, managed);
  h.store.handle.mockImplementation(settings.handle);
  h.fields.mockImplementation(managed.fields);
  managing = true;
  return { ...setup, vault, verify: page(h, "verify", "/verify") };
}

describe("a code a page asks for after the login, with a managed vault", () => {
  beforeEach(() => {
    vi.useFakeTimers({
      toFake: ["setTimeout", "clearTimeout", "setInterval", "clearInterval", "Date"],
    });
    vi.setTimerTickMode("nextTimerAsync");
  });
  const stays = { kind: "fill", path: "/verify", values: [`sent-code ${code}`], asked: "auto" };
  /** Time for an announcement to come after a read. */
  const later = () => new Promise((resolve) => setTimeout(resolve, 1_000));

  it.each([
    ["after a login", true],
    ["without one in its tab", false],
  ])("has a page %s watch for a code by one read, however often it asks", async (_n, login) => {
    const { vault, verify } = await managedPage(login);
    expect(await verify.announce()).toMatchObject({ codes: {} });
    expect(vault.scan).toHaveBeenCalledTimes(1);
    await later();
    expect(await verify.announce()).toMatchObject({ codes: {} });
    expect(vault.scan).toHaveBeenCalledTimes(1);
  });

  it("reads the vault anew for the field's wait and again to type the code", async () => {
    const { h, vault, verify, come, reports } = await managedPage(true);
    await verify.announce();
    vault.scan.mockClear();
    await later();
    await verify.field();
    expect((await status(h)).codeWait).toBeDefined();
    // The registration reads only the settings.
    expect(vault.scan).toHaveBeenCalledTimes(1);
    await come();
    await vi.waitFor(() => expect(waitReports(reports)).toContain("ended filled"));
    expect(typed()).toEqual([stays]);
    expect(vault.scan).toHaveBeenCalledTimes(2);
  });

  it("starts no wait once the item is gone, though the page was told to watch", async () => {
    const { vault, verify, waits } = await managedPage(true);
    await verify.announce();
    await later();
    vault.change([]);
    // Held metadata still answers this, which types nothing.
    expect(await verify.announce()).toMatchObject({ codes: {} });
    await verify.field();
    expect(waits.registerCodeWait).not.toHaveBeenCalled();
  });

  it("types no code once the item is gone while the page waits", async () => {
    const { h, vault, verify, come, reports } = await managedPage(true);
    await verify.announce();
    await verify.field();
    expect((await status(h)).codeWait).toBeDefined();
    vault.change([]);
    await come();
    await vi.waitFor(() => expect(waitReports(reports).at(-1)).toMatch(/^ended /u));
    expect(waitReports(reports)).not.toContain("ended filled");
    expect(typed()).toEqual([]);
  });

  it("tells a new document nothing once the vault lost its item since the last read", async () => {
    const { h, vault, verify } = await managedPage(false);
    await verify.announce();
    await later();
    vault.change([]);
    expect(await page(h, "next", "/verify").announce()).not.toHaveProperty("codes");
  });
});
