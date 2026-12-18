import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installCardHintWatch } from "./content-card-hint";

// ADR 0035 amendment of 2026-12-11: every document watches for a payment page's local hint
// at the page's own changes and tells the worker. Synthetic pages.

type Listener = (
  message: unknown,
  sender: { id: string; tab?: object },
  respond: (value: unknown) => void,
) => boolean | undefined;
const { sent, listeners } = vi.hoisted(() => ({
  sent: [] as { channel: string; message: Record<string, unknown> }[],
  listeners: [] as Listener[],
}));

vi.mock("wxt/browser", () => ({
  browser: {
    runtime: {
      id: "synthetic-extension",
      onMessage: {
        addListener: (listener: Listener) => listeners.push(listener),
        removeListener: (listener: Listener) => listeners.splice(listeners.indexOf(listener), 1),
      },
    },
  },
}));
vi.mock("../messaging/protocol", () => ({
  sendMessage: async (channel: string, message: Record<string, unknown>) => {
    sent.push({ channel, message });
    return undefined;
  },
}));

const cleanups: (() => void)[] = [];
beforeEach(() => {
  sent.length = 0;
  listeners.length = 0;
});
afterEach(() => {
  for (const cleanup of cleanups.splice(0)) cleanup();
  document.body.innerHTML = "";
  history.replaceState(null, "", "/");
});

const watch = (options: { top?: Window | null; secure?: boolean } = {}) =>
  cleanups.push(installCardHintWatch(window, { top: window, secure: true, ...options }));
/** The reports sent so far, once the page's change was looked at. */
async function reports(count?: number) {
  await expect.poll(() => sent.length, { timeout: 3000 }).toBeGreaterThanOrEqual(count ?? 0);
  return sent.map(({ channel, message }) => ({ channel, ...message }));
}
/** Waits past the next look, which reports nothing new. */
const looked = () => new Promise((resolve) => setTimeout(resolve, 700));
const ask = (sender: { id: string; tab?: object } = { id: "synthetic-extension" }) => {
  let answer: unknown;
  for (const listener of [...listeners])
    listener({ version: 1, type: "card.ask" }, sender, (value) => (answer = value));
  return answer;
};
const frame = () => {
  const element = document.createElement("iframe");
  element.style.cssText = "width: 300px; height: 80px";
  document.body.append(element);
  return element;
};

describe("card hints (ADR 0035 amendment of 2026-12-11)", () => {
  it("reports a hint shown when the watch starts, once", async () => {
    document.body.innerHTML = `<label>Card number <input id="number"></label>`;
    watch();
    expect(await reports(1)).toEqual([
      { channel: "card", version: 1, type: "card.page", hint: true },
    ]);
    // A change that shows no new hinted input reports nothing.
    document.body.append(document.createElement("p"));
    await looked();
    expect(sent).toHaveLength(1);
  });

  it("reports a hinted input shown later, at the page's change", async () => {
    document.body.innerHTML = `<label>Email <input id="email"></label>`;
    watch();
    await looked();
    expect(sent).toHaveLength(0);
    document.body.insertAdjacentHTML("beforeend", `<input autocomplete="cc-number">`);
    expect(await reports(1)).toEqual([expect.objectContaining({ type: "card.page", hint: true })]);
    // One that was hidden and shows now is new as well.
    document.body.insertAdjacentHTML(
      "beforeend",
      `<label id="later" hidden>Security code <input id="cvc"></label>`,
    );
    await looked();
    expect(sent).toHaveLength(1);
    document.querySelector("#later")!.removeAttribute("hidden");
    expect(await reports(2)).toHaveLength(2);
  });

  it("answers the worker's ask in the top document, and then reports new frames", async () => {
    document.body.innerHTML = `<p>Checkout</p>`;
    frame();
    watch();
    await looked();
    expect(sent).toHaveLength(0);
    // Only the extension itself may ask, never a page.
    expect(ask({ id: "synthetic-extension", tab: {} })).toBeUndefined();
    expect(ask()).toBe(true);
    expect(await reports(1)).toEqual([
      expect.objectContaining({ type: "card.page", hint: false, asked: true }),
    ]);
    // The frame shown at the ask is no new one; a frame added later is.
    document.body.append(document.createElement("p"));
    await looked();
    expect(sent).toHaveLength(1);
    frame();
    expect(await reports(2)).toEqual([
      expect.objectContaining({ asked: true }),
      { channel: "card", version: 1, type: "card.page", hint: false },
    ]);
    // A frame too small to show anything is none.
    const pixel = frame();
    pixel.style.cssText = "width: 1px; height: 1px";
    await looked();
    expect(sent).toHaveLength(2);
  });

  it("leaves the ask to the top document, and frames to the worker's ask", async () => {
    document.body.innerHTML = `<p>Embedded</p>`;
    watch({ top: null });
    expect(ask()).toBeUndefined();
    frame();
    await looked();
    expect(sent).toHaveLength(0);
  });

  it("reports a frame's new frames once the worker asked it to describe its own", async () => {
    // A frame of the page's site (ADR 0035 amendment of 2026-12-18), as Oracle's frame of
    // `shop.oracle.com` that shows the card frame after "Credit Card" is pressed.
    document.body.innerHTML = `<p>Payment</p>`;
    frame();
    watch({ top: null });
    const askDescribe = (frames?: number) => {
      for (const listener of [...listeners])
        listener(
          { version: 1, type: "card.describe", ...(frames ? { frames } : {}) },
          { id: "synthetic-extension" },
          () => undefined,
        );
    };
    // Asked only for its own inputs, it reports no frame.
    askDescribe();
    frame();
    await looked();
    expect(sent).toHaveLength(0);
    askDescribe(16);
    document.body.append(document.createElement("p"));
    await looked();
    expect(sent).toHaveLength(0);
    frame();
    expect(await reports(1)).toEqual([
      { channel: "card", version: 1, type: "card.page", hint: false },
    ]);
  });

  it("counts a same-document move to another path as a new page", async () => {
    document.body.innerHTML = `<label>Card number <input id="number"></label>`;
    watch();
    await reports(1);
    history.pushState(null, "", "/payment");
    document.body.append(document.createElement("p"));
    expect(await reports(2)).toHaveLength(2);
  });

  it("counts a document restored from the back/forward cache as a new page", async () => {
    document.body.innerHTML = `<label>Card number <input id="number"></label>`;
    watch();
    await reports(1);
    // A page shown again from the document's first load reports nothing new.
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: false }));
    await looked();
    expect(sent).toHaveLength(1);
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    expect(await reports(2)).toEqual([
      expect.objectContaining({ hint: true }),
      { channel: "card", version: 1, type: "card.page", hint: true },
    ]);
  });

  it("watches only an https document", async () => {
    document.body.innerHTML = `<label>Card number <input id="number"></label>`;
    watch({ secure: false });
    await looked();
    expect(sent).toHaveLength(0);
    expect(listeners).toHaveLength(0);
  });

  it("stops at its cleanup", async () => {
    document.body.innerHTML = `<p>Checkout</p>`;
    watch();
    for (const cleanup of cleanups.splice(0)) cleanup();
    document.body.insertAdjacentHTML("beforeend", `<input autocomplete="cc-number">`);
    await looked();
    expect(sent).toHaveLength(0);
    expect(listeners).toHaveLength(0);
  });
});
