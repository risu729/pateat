import { describe, expect, it, vi } from "vitest";
vi.mock("wxt/browser", () => ({ browser: {} }));
const { createConfirmCodeState } = await import("./confirm-code-wait");
const { awaitsSentCode, destinationWait, freshDestinationWait } =
  await import("./sent-code-register");

// The wait a login needs before it has a site send a code (ADR 0092 amendment of
// 2026-12-24): one that takes a code of the channel the site sends it by.
describe("the wait for a code whose destination a login chooses", () => {
  const target = (value: string) => ({ by: "id" as const, value });
  const recipe = {
    origin: "https://login.example",
    steps: [],
    handlers: [
      { kind: "code-destination", path: "/address", target: target("next"), channel: "sms" },
    ],
  };
  const setup = (channel: "email" | "sms" | "any", more: object = {}) => {
    const controller = new AbortController();
    const removeCodeWait = vi.fn(async () => true);
    const registerCodeWait = vi.fn(async () => ({ kind: "rejected" }));
    const wait = {
      handle: { id: "synthetic-wait", expires: Date.now() + 600_000 },
      channel,
      kind: "code",
      tabId: 1,
      controller,
      registeredAt: Date.now(),
      ...more,
    };
    const run = {
      recipe,
      metadata: { id: "attempt", route: "password", handlers: [] },
      live: { document: { tabId: 1 } },
    };
    const rt = {
      attempts: new Map([[1, run]]),
      documents: { get: () => run.live },
      persisted: new Map(),
      sentCodes: new Map([["attempt", wait]]),
      firstCodes: new Map(),
      confirmCodes: createConfirmCodeState(),
      codeWaits: { removeCodeWait, registerCodeWait },
      badge: {},
      settings: { handle: async () => ({ ok: false }) },
      log: () => undefined,
      report: () => undefined,
    };
    const ready = () => destinationWait(rt as never, run as never, "sms");
    const fresh = () => freshDestinationWait(rt as never, run as never, "sms");
    return { ready, fresh, rt, run, wait, registerCodeWait, removeCodeWait };
  };

  it.each(["sms", "any"] as const)("keeps a wait on channel %s", async (channel) => {
    const { ready, registerCodeWait, removeCodeWait } = setup(channel);
    expect(await ready()).toBe(true);
    expect(registerCodeWait).not.toHaveBeenCalled();
    expect(removeCodeWait).not.toHaveBeenCalled();
  });

  it("replaces a wait on the other channel, and has none when that is refused", async () => {
    const { ready, registerCodeWait, removeCodeWait } = setup("email");
    expect(await ready()).toBe(false);
    expect(registerCodeWait).toHaveBeenCalledWith(expect.objectContaining({ channel: "sms" }));
    expect(removeCodeWait).toHaveBeenCalledOnce();
  });

  it("starts none again after the person stopped it", async () => {
    const { ready, registerCodeWait } = setup("sms", { stopped: true, ended: true });
    expect(await ready()).toBe(false);
    expect(registerCodeWait).not.toHaveBeenCalled();
  });

  // The page takes the code itself (amendment of 2026-12-25).
  it("replaces a wait that may hold an earlier code before the page's own button is pressed", async () => {
    const { fresh, rt, wait, registerCodeWait, removeCodeWait } = setup("sms");
    registerCodeWait.mockImplementation(async () => {
      // Nothing takes a code of the earlier wait any more once the new one is asked for.
      expect(rt.sentCodes.has("attempt")).toBe(false);
      return { kind: "registered", handle: { ...wait.handle, id: "fresh-wait" } } as never;
    });
    expect(await fresh()).toBe(true);
    expect(removeCodeWait).toHaveBeenCalledWith(wait.handle);
    expect(rt.sentCodes.get("attempt")?.handle.id).toBe("fresh-wait");
  });

  it("has none for that button once the person stopped it", async () => {
    const { fresh, registerCodeWait } = setup("sms", { stopped: true, ended: true });
    expect(await fresh()).toBe(false);
    expect(registerCodeWait).not.toHaveBeenCalled();
  });

  it.each([
    ["waits for its code", {}, false],
    ["was stopped by the person", { stopped: true, ended: true }, true],
    ["knows no code page yet", { first: true }, true],
    ["signs in elsewhere", { site: "other.example" }, true],
    // That of a page after the login gives way (ADR 0035 amendment of 2026-12-25).
    ["is over", { confirm: { id: "other", document: { tabId: 2 } } }, true],
  ])("has one for that button beside another login that %s: %o", async (_, more, ready) => {
    const { fresh, rt, run, wait, registerCodeWait } = setup("sms", { site: "login.example" });
    const other = { ...run, metadata: { ...run.metadata, id: "other" } };
    rt.attempts.set(2, other);
    rt.sentCodes.set("other", { ...wait, controller: new AbortController(), ...more });
    registerCodeWait.mockResolvedValue({ kind: "registered", handle: wait.handle } as never);
    expect(await fresh()).toBe(ready);
    expect(registerCodeWait).toHaveBeenCalledTimes(ready ? 1 : 0);
  });

  it("has a press wait for a live wait alone", () => {
    const awaits = (more?: object) => {
      const { rt, run } = setup("sms", more);
      if (!more) rt.sentCodes.clear();
      return awaitsSentCode(rt as never, run as never);
    };
    // A worker that restarted since holds none.
    expect([awaits(), awaits({}), awaits({ ended: true }), awaits({ stopped: true })]).toEqual([
      false,
      true,
      false,
      false,
    ]);
  });

  it("has a press wait for nothing once the person pressed the button themselves", () => {
    const { rt, run } = setup("sms", {});
    const asked = { ...run, metadata: { ...run.metadata, codeAsked: true } };
    expect(awaitsSentCode(rt as never, asked as never)).toBe(false);
  });
});
