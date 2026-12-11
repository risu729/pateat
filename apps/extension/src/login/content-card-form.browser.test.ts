import { MAX_CARD_FRAMES } from "@pateat/contracts";
import * as v from "valibot";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { cardDescribedSchema } from "./card-form-wire";
import { installCardFormContent, vouchForFrame } from "./content-card-form";

// ADR 0035 amendment of 2026-12-11: a document describes itself for the card judgement, and
// a frame of the top page reports the nonce that page posted it. Synthetic pages.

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
});

/** The answer this document's listeners give to `message` from `sender`. */
function ask(
  message: unknown,
  sender: { id: string; tab?: object } = { id: "synthetic-extension" },
) {
  let answer: unknown;
  for (const listener of [...listeners]) listener(message, sender, (value) => (answer = value));
  return answer;
}
const describeMessage = { version: 1, type: "card.describe" };

/** A frame of this page, loaded, with the content script installed in it. */
async function frameWith(html: string, top: Window | null = window): Promise<HTMLIFrameElement> {
  const frame = document.createElement("iframe");
  frame.style.cssText = "width: 400px; height: 80px";
  frame.title = "Card details";
  const loaded = new Promise((resolve) => frame.addEventListener("load", resolve, { once: true }));
  frame.srcdoc = html;
  document.body.append(frame);
  await loaded;
  cleanups.push(installCardFormContent(frame.contentWindow!, { top }));
  return frame;
}

/** Waits until the frames' content scripts heard every posted message. */
const posted = () => new Promise((resolve) => setTimeout(resolve, 0));

describe("card.describe (ADR 0035 amendment of 2026-12-11)", () => {
  it("describes the top page with its frame elements and posts each frame a nonce", async () => {
    document.body.innerHTML = `<h2>Payment</h2><form><label>Name on card <input id="holder"></label></form>`;
    await frameWith(`<input name="cardnumber">`);
    cleanups.push(installCardFormContent(window, { top: window }));
    const answer = ask(describeMessage);
    const parsed = v.parse(cardDescribedSchema, answer);
    if (!parsed.ok || !parsed.frames) throw new Error("no description");
    expect(parsed.document).toBe("top");
    expect(parsed.observation.candidates.map((candidate) => candidate.target)).toEqual([
      { by: "id", value: "holder" },
    ]);
    expect(parsed.frames).toEqual([
      expect.objectContaining({ id: "frame:1", title: "Card details", headings: ["Payment"] }),
    ]);
    await posted();
    // The frame's content script reports the nonce, and only that, on the card channel.
    expect(sent).toEqual([
      {
        channel: "card",
        message: { version: 1, type: "card.frame", nonce: parsed.frames[0]!.nonce },
      },
    ]);
    // The nonce is new each time.
    const again = v.parse(cardDescribedSchema, ask(describeMessage));
    expect(again.ok && again.frames?.[0]?.nonce).not.toBe(parsed.frames[0]!.nonce);
  });

  it("describes and posts a frame inside a frame of the top page's origin", async () => {
    // As Oracle Cloud's "Add payment method": the top page, a frame of its own origin,
    // and in that frame the card frame (another origin of the same site on the real page).
    document.body.innerHTML = `<h1>Add payment method</h1>`;
    const outer = await frameWith(
      `<h2>Billing</h2><div><p>Enter your card details</p>
        <iframe id="opayifrm" title="Payment" style="width: 300px; height: 120px"
          srcdoc="<input autocomplete='cc-number' id='number'>"></iframe></div>`,
    );
    const inner = outer.contentDocument!.getElementById("opayifrm") as HTMLIFrameElement;
    await new Promise((resolve) =>
      inner.contentDocument?.readyState === "complete" &&
      inner.contentDocument.getElementById("number")
        ? resolve(undefined)
        : inner.addEventListener("load", resolve, { once: true }),
    );
    cleanups.push(installCardFormContent(inner.contentWindow!, { top: window }));
    cleanups.push(installCardFormContent(window, { top: window }));
    const parsed = v.parse(cardDescribedSchema, ask(describeMessage));
    if (!parsed.ok || !parsed.frames) throw new Error("no description");
    expect(parsed.frames).toEqual([
      expect.objectContaining({ id: "frame:1", title: "Card details" }),
      expect.objectContaining({
        id: "frame:2",
        parent: "frame:1",
        elementId: "opayifrm",
        title: "Payment",
        headings: ["Billing"],
        nearText: ["Enter your card details"],
      }),
    ]);
    await posted();
    // Both frames report the nonce the top page posted each.
    expect(sent.map(({ message }) => message["nonce"]).toSorted()).toEqual(
      parsed.frames.map((frame) => frame.nonce).toSorted(),
    );
  });

  it("describes a frame's own page by its inputs, and nothing without inputs", async () => {
    document.body.innerHTML = `<label>Card number <input id="n"></label>`;
    const other = document.createElement("iframe");
    document.body.append(other);
    cleanups.push(installCardFormContent(window, { top: other.contentWindow }));
    expect(ask(describeMessage)).toMatchObject({
      ok: true,
      document: "frame",
      observation: { candidates: [{ target: { by: "id", value: "n" } }] },
    });
    document.body.innerHTML = `<p>Nothing to fill</p>`;
    expect(ask(describeMessage)).toEqual({ ok: false, reason: "nothing" });
  });

  it("answers the worker only, and nothing but card.describe", () => {
    document.body.innerHTML = `<input autocomplete="cc-number" id="n">`;
    cleanups.push(installCardFormContent(window, { top: window }));
    expect(ask(describeMessage, { id: "synthetic-extension", tab: {} })).toBeUndefined();
    expect(ask(describeMessage, { id: "other-extension" })).toBeUndefined();
    expect(ask({ ...describeMessage, type: "card.fill" })).toBeUndefined();
    expect(ask(describeMessage)).toMatchObject({ ok: true, document: "top" });
  });
});

describe("card.fill.frame: the top page vouches for a frame element", () => {
  const vouch = (frame: string) => ask({ version: 1, type: "card.fill.frame", frame });
  /** Describes the page, then waits until its frames reported their nonces. */
  const described = async () => {
    const parsed = v.parse(cardDescribedSchema, ask(describeMessage));
    if (!parsed.ok || !parsed.frames) throw new Error("no description");
    await posted();
    sent.length = 0;
    return parsed.frames;
  };

  it("posts a frame that shows a new nonce, and answers it", async () => {
    document.body.innerHTML = `<h2>Payment</h2>`;
    await frameWith(`<input name="cardnumber">`);
    cleanups.push(installCardFormContent(window, { top: window }));
    const [frame] = await described();
    const answer = vouch(frame!.id) as { ok: boolean; nonce: string };
    expect(answer).toEqual({ ok: true, nonce: expect.any(String) });
    expect(answer.nonce).not.toBe(frame!.nonce);
    await posted();
    // The frame reports it, so the worker learns which document the element holds now.
    expect(sent).toEqual([
      { channel: "card", message: { version: 1, type: "card.frame", nonce: answer.nonce } },
    ]);
    // An ID the last description did not name answers no; another sender, nothing.
    expect(vouch("frame:9")).toEqual({ ok: false });
    expect(
      ask({ version: 1, type: "card.fill.frame", frame: frame!.id }, { id: "other-extension" }),
    ).toBeUndefined();
    // A frame's own document vouches for nothing.
    const element = document.querySelector("iframe")!;
    const known = new Map([[frame!.id, new WeakRef(element)]]);
    expect(vouchForFrame(window, element.contentWindow, known, frame!.id)).toEqual({ ok: false });
    expect(vouchForFrame(window, window, known, frame!.id)).toMatchObject({ ok: true });
  });

  it("answers no for a frame element masked, clipped to a shape or gone", async () => {
    document.body.innerHTML = `<h2>Payment</h2>`;
    const element = await frameWith(`<input name="cardnumber">`);
    cleanups.push(installCardFormContent(window, { top: window }));
    for (const style of [
      "mask-image: linear-gradient(black 80%, transparent 80%)",
      "clip-path: polygon(0 0, 100% 0, 100% 10%, 0 10%)",
      "opacity: 0.1",
    ]) {
      element.style.cssText = `width: 400px; height: 80px; ${style}`;
      // oxlint-disable-next-line no-await-in-loop -- one description at a time
      const [frame] = await described();
      expect(vouch(frame!.id), style).toEqual({ ok: false });
      // oxlint-disable-next-line no-await-in-loop -- nothing is posted
      await posted();
      expect(sent, style).toEqual([]);
    }
    element.style.cssText = "width: 400px; height: 80px";
    const [frame] = await described();
    element.remove();
    expect(vouch(frame!.id)).toEqual({ ok: false });
  });

  it("reads each frame element up to the top page for a nested frame", async () => {
    document.body.innerHTML = `<h1>Add payment method</h1>`;
    const outer = await frameWith(
      `<h2>Billing</h2><iframe title="Payment" style="width: 300px; height: 120px"
        srcdoc="<input autocomplete='cc-number' id='number'>"></iframe>`,
    );
    outer.style.cssText = "width: 400px; height: 200px";
    const inner = outer.contentDocument!.querySelector("iframe")!;
    await new Promise((resolve) =>
      inner.contentDocument?.readyState === "complete" &&
      inner.contentDocument.getElementById("number")
        ? resolve(undefined)
        : inner.addEventListener("load", resolve, { once: true }),
    );
    cleanups.push(installCardFormContent(inner.contentWindow!, { top: window }));
    cleanups.push(installCardFormContent(window, { top: window }));
    const frames = await described();
    const nested = frames.find((frame) => frame.parent !== undefined)!;
    expect(vouch(nested.id)).toMatchObject({ ok: true });
    // The page masks the frame of its own origin around the card frame.
    outer.style.setProperty("-webkit-mask-image", "linear-gradient(transparent, transparent)");
    expect(vouch(nested.id)).toEqual({ ok: false });
  });
});

describe("a frame's nonce report", () => {
  const nonce = "6f1c2a1e-8a64-4b38-9a3c-0d2f5a7e9b10";

  it("reports only a trusted message from the top page, once", async () => {
    const frame = await frameWith(`<p>Frame</p>`);
    const view = frame.contentWindow! as Window & { eval(code: string): unknown };
    // A script of the frame's page can neither post as the top page nor forge the event.
    view.eval(`postMessage({ pateat: "card-frame", nonce: "${nonce}" }, "*")`);
    view.dispatchEvent(
      new MessageEvent("message", { data: { pateat: "card-frame", nonce }, source: window }),
    );
    await posted();
    expect(sent).toEqual([]);
    // The top page's window posts what is no nonce.
    view.postMessage({ pateat: "card-frame", nonce: "not-a-nonce" }, "*");
    await posted();
    expect(sent).toEqual([]);
    // The top page's window posts it: reported once, however often posted.
    const fromTop = () => frame.contentWindow!.postMessage({ pateat: "card-frame", nonce }, "*");
    fromTop();
    fromTop();
    await posted();
    expect(sent).toEqual([{ channel: "card", message: { version: 1, type: "card.frame", nonce } }]);
  });

  it("reports no more nonces in a second than one description posts", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    try {
      const frame = await frameWith(`<p>Frame</p>`);
      const fromTop = (at: number) =>
        frame.contentWindow!.postMessage(
          {
            pateat: "card-frame",
            nonce: `00000000-0000-4000-8000-${String(at).padStart(12, "0")}`,
          },
          "*",
        );
      // The top page's own script posts nonces of its own, far more than one description.
      for (let at = 0; at < 100; at++) fromTop(at);
      await posted();
      expect(sent).toHaveLength(MAX_CARD_FRAMES);
      // The next second reports as many more, of the nonces not reported yet.
      vi.advanceTimersByTime(1_000);
      for (let at = 0; at < 100; at++) fromTop(at);
      await posted();
      expect(sent).toHaveLength(MAX_CARD_FRAMES * 2);
      vi.advanceTimersByTime(999);
      fromTop(500);
      await posted();
      expect(sent).toHaveLength(MAX_CARD_FRAMES * 2);
      vi.advanceTimersByTime(1);
      fromTop(500);
      await posted();
      expect(sent).toHaveLength(MAX_CARD_FRAMES * 2 + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports from a frame nested in another, only what the top page's window posts", async () => {
    const outer = await frameWith(`<iframe title="Inner" srcdoc="<p>Inner</p>"></iframe>`, null);
    const inner = outer.contentDocument!.querySelector("iframe")!;
    await new Promise((resolve) =>
      inner.contentDocument?.readyState === "complete"
        ? resolve(undefined)
        : inner.addEventListener("load", resolve, { once: true }),
    );
    cleanups.push(installCardFormContent(inner.contentWindow!, { top: window }));
    // The frame around it posts as itself, not as the top page.
    const view = outer.contentWindow! as Window & { eval(code: string): unknown };
    view.eval(
      `document.querySelector("iframe").contentWindow.postMessage({ pateat: "card-frame", nonce: "${nonce}" }, "*")`,
    );
    await posted();
    expect(sent).toEqual([]);
    inner.contentWindow!.postMessage({ pateat: "card-frame", nonce }, "*");
    await posted();
    expect(sent).toEqual([{ channel: "card", message: { version: 1, type: "card.frame", nonce } }]);
  });
});
