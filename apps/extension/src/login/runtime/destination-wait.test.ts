import { describe, expect, it, vi } from "vitest";
vi.mock("wxt/browser", () => ({ browser: {} }));
const { createConfirmCodeState } = await import("./confirm-code-wait");
const { destinationWait } = await import("./sent-code-register");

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
      attempts: new Map([["attempt", run]]),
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
    return { ready, registerCodeWait, removeCodeWait };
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
});
