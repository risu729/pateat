import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const getPlatformInfo = vi.hoisted(() => vi.fn(async () => ({})));
vi.mock("wxt/browser", () => ({ browser: { runtime: { getPlatformInfo } } }));

import { DEVICE_GENERATION_ORIGIN } from "./device-generation";
import { createGenerationRequests } from "./generation-requests";
import { createKeepAwake } from "./keep-alive";

// Synthetic origins and answers; nothing leaves the test.
const routes = [
  "generateSso",
  "generateRecipe",
  "generateEntry",
  "generateLogout",
  "judgeCompletion",
  "judgeCardForm",
  "judgeCardChoice",
] as const;
type To = Parameters<typeof createGenerationRequests>[0];
const answering = (by: string) =>
  Object.fromEntries(routes.map((route) => [route, vi.fn(async () => `${by} ${route}`)]));
const setup = () => {
  const [device, service] = [answering("device"), answering("service")];
  const samplePage = vi.fn(async () => "sampled");
  const requests = createGenerationRequests({
    device,
    service,
    samplePage,
  } as unknown as To) as unknown as Record<string, (...args: unknown[]) => Promise<unknown>>;
  return { device, service, samplePage, requests };
};

describe("this device's generation requests", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    getPlatformInfo.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it.each(routes)(
    "sends `%s` to the device's own routes or the service by its origin",
    async (route) => {
      const { device, service, requests } = setup();
      expect(await requests[route]!(DEVICE_GENERATION_ORIGIN, "", "a", "b")).toBe(
        `device ${route}`,
      );
      expect(service[route]).not.toHaveBeenCalled();
      const origin = "https://service.example.test";
      expect(await requests[route]!(origin, "credential", "a")).toBe(`service ${route}`);
      expect(device[route]).toHaveBeenCalledOnce();
      expect(service[route]!.mock.calls).toEqual([[origin, "credential", "a"]]);
    },
  );

  it("answers an SSO generation no route takes as a failure", async () => {
    const { device, requests } = setup();
    delete device["generateSso"];
    expect(await requests["generateSso"]!(DEVICE_GENERATION_ORIGIN, "", {})).toEqual({
      kind: "failed",
      error: "unexpected-response",
    });
  });

  it.each([...routes, "samplePage"])(
    "keeps the worker up until `%s` is answered, also when it rejects",
    async (route) => {
      const { service, samplePage, requests } = setup();
      let fail!: (error: Error) => void;
      const answered = route === "samplePage" ? samplePage : service[route]!;
      answered.mockReturnValue(
        new Promise((_resolve, reject) => {
          fail = reject;
        }),
      );
      const request = ["https://service.example.test", "credential", { synthetic: true }];
      const answer = requests[route]!(...request);
      expect(answered.mock.calls).toEqual([request]);
      await vi.advanceTimersByTimeAsync(60_000);
      expect(getPlatformInfo).toHaveBeenCalledTimes(3);
      fail(new Error("synthetic"));
      await expect(answer).rejects.toThrow("synthetic");
      await vi.advanceTimersByTimeAsync(60_000);
      expect(getPlatformInfo).toHaveBeenCalledTimes(3);
    },
  );

  it("keeps the worker up from the first `true` to `false`", async () => {
    const keepAwake = createKeepAwake();
    keepAwake(true);
    keepAwake(true);
    await vi.advanceTimersByTimeAsync(40_000);
    expect(getPlatformInfo).toHaveBeenCalledTimes(2);
    keepAwake(false);
    keepAwake(false);
    await vi.advanceTimersByTimeAsync(40_000);
    expect(getPlatformInfo).toHaveBeenCalledTimes(2);
    keepAwake(true);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(getPlatformInfo).toHaveBeenCalledTimes(3);
    keepAwake(false);
  });
});
