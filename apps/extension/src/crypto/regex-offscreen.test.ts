import { beforeEach, describe, expect, it, vi } from "vitest";
import type { RegexRunner } from "./regex";

type Listener = (message: { data: unknown; sender: object }) => unknown;
const chrome = vi.hoisted(() => ({
  listener: undefined as Listener | undefined,
  contexts: [] as object[],
  createDocument: vi.fn(),
  sendMessage: vi.fn(),
}));
vi.mock("wxt/browser", () => ({
  browser: {
    runtime: { id: "extension", getContexts: async () => chrome.contexts },
    offscreen: { createDocument: chrome.createDocument },
  },
}));
vi.mock("../messaging/protocol", () => ({
  onMessage: (_: "regex", listener: Listener) => {
    chrome.listener = listener;
  },
  sendMessage: chrome.sendMessage,
}));
const { createOffscreenRegexRunner, startRegexOffscreen } = await import("./regex-offscreen");

const background = { id: "extension" };
const url = "https://synthetic.example.test/login";
const run = vi.fn<RegexRunner["run"]>(async (patterns) => new Map(patterns.map((p) => [p, true])));

const deliver = async (data: unknown, sender: object = background) =>
  chrome.listener?.({ data: structuredClone(data), sender });

describe("Regex URIs in the managed build", () => {
  beforeEach(() => {
    chrome.listener = undefined;
    chrome.contexts = [];
    vi.clearAllMocks();
    chrome.createDocument.mockImplementation(async () => {
      chrome.contexts.push({});
    });
    chrome.sendMessage.mockImplementation((_, data) => deliver(data));
    startRegexOffscreen({ run });
  });

  it("opens one document and answers from its Worker", async () => {
    const regex = createOffscreenRegexRunner();
    expect(await regex.run(["a", "b"], url)).toEqual(
      new Map([
        ["a", true],
        ["b", true],
      ]),
    );
    await regex.run(["a"], url);
    expect(run).toHaveBeenCalledWith(["a", "b"], url);
    expect(chrome.createDocument).toHaveBeenCalledTimes(1);
  });

  it("starts nothing without a pattern", async () => {
    expect(await createOffscreenRegexRunner().run([], url)).toEqual(new Map());
    expect(chrome.createDocument).not.toHaveBeenCalled();
  });

  it("leaves the patterns unevaluated after a failure", async () => {
    const regex = createOffscreenRegexRunner();
    chrome.createDocument.mockRejectedValueOnce(new Error("synthetic"));
    expect(await regex.run(["a"], url)).toEqual(new Map());
    chrome.sendMessage.mockResolvedValueOnce({ a: true });
    expect(await regex.run(["a"], url)).toEqual(new Map());
    run.mockRejectedValueOnce(new Error("synthetic"));
    expect(await regex.run(["a"], url)).toEqual(new Map());
  });

  it("answers neither a page's content script nor another message", async () => {
    const message = { patterns: ["a"], url };
    expect(await deliver(message, { ...background, tab: { id: 1 } })).toBeUndefined();
    expect(await deliver(message, { id: "other" })).toBeUndefined();
    expect(await deliver({ ...message, extra: true })).toBeUndefined();
    expect(await deliver({ type: "settings.get" })).toBeUndefined();
    expect(run).not.toHaveBeenCalled();
  });
});
