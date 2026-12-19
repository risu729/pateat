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
        message: {
          version: 1,
          type: "card.frame",
          nonce: parsed.frames[0]!.nonce,
          origin: location.origin,
        },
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
      {
        channel: "card",
        message: { version: 1, type: "card.frame", nonce: answer.nonce, origin: location.origin },
      },
    ]);
    // An ID the last description did not name answers no; another sender, nothing.
    expect(vouch("frame:9")).toEqual({ ok: false });
    expect(
      ask({ version: 1, type: "card.fill.frame", frame: frame!.id }, { id: "other-extension" }),
    ).toBeUndefined();
    // A document vouches only for the frame elements it last described.
    const element = document.querySelector("iframe")!;
    const known = new Map([[frame!.id, new WeakRef(element)]]);
    expect(vouchForFrame(window, new Map(), frame!.id)).toEqual({ ok: false });
    expect(vouchForFrame(window, known, frame!.id)).toMatchObject({ ok: true });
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
      // The test page is itself a frame of the runner's page: its depth names it.
      expect(vouch(frame!.id), style).toEqual({
        ok: false,
        check: "frame-hidden",
        around: expect.stringMatching(/^(?:top|frame-\d+)$/u),
      });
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
    expect(vouch(nested.id)).toMatchObject({ ok: false, check: "frame-hidden" });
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
    expect(sent).toEqual([
      {
        channel: "card",
        message: { version: 1, type: "card.frame", nonce, origin: location.origin },
      },
    ]);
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

  it("reports from a frame nested in another what a window around it posts", async () => {
    const outer = await frameWith(`<iframe title="Inner" srcdoc="<p>Inner</p>"></iframe>`, null);
    const inner = outer.contentDocument!.querySelector("iframe")!;
    await new Promise((resolve) =>
      inner.contentDocument?.readyState === "complete"
        ? resolve(undefined)
        : inner.addEventListener("load", resolve, { once: true }),
    );
    cleanups.push(installCardFormContent(inner.contentWindow!, { top: window }));
    // The frame around it posts as itself: reported with its origin, which the worker
    // matches with the document that posted the nonce (ADR 0035 amendment of 2026-12-18).
    const view = outer.contentWindow! as Window & { eval(code: string): unknown };
    view.eval(
      `document.querySelector("iframe").contentWindow.postMessage({ pateat: "card-frame", nonce: "${nonce}" }, "*")`,
    );
    await posted();
    expect(sent).toEqual([
      {
        channel: "card",
        message: { version: 1, type: "card.frame", nonce, origin: location.origin },
      },
    ]);
    // The top page posts it directly, as into a frame nested in a frame of its origin.
    const other = "7a2b3c4d-5e6f-4a1b-8c9d-0e1f2a3b4c5d";
    inner.contentWindow!.postMessage({ pateat: "card-frame", nonce: other }, "*");
    await posted();
    expect(sent.at(-1)).toEqual({
      channel: "card",
      message: { version: 1, type: "card.frame", nonce: other, origin: location.origin },
    });
    // A window not around it, as the frame's own child's, is not heard.
    sent.length = 0;
    inner.contentDocument!.body.insertAdjacentHTML("beforeend", "<iframe></iframe>");
    const child = inner.contentDocument!.querySelector("iframe")!;
    (child.contentWindow as Window & { eval(code: string): unknown }).eval(
      `parent.postMessage({ pateat: "card-frame", nonce: "${nonce.replace("6f", "5f")}" }, "*")`,
    );
    await posted();
    expect(sent).toEqual([]);
  });
});

describe("a frame of the page's site describes its frames (ADR 0035 amendment of 2026-12-18)", () => {
  /**
   * This page standing for a frame of the page's site (its top window is another, hidden
   * one), holding a card frame; both run the content script, this page's installed last.
   */
  async function asFrameOfSite(body: string, card = true) {
    const hidden = document.createElement("iframe");
    hidden.style.display = "none";
    document.body.append(hidden);
    document.body.insertAdjacentHTML("afterbegin", body);
    if (card) await frameWith(`<input autocomplete="cc-number" id="number">`, hidden.contentWindow);
    cleanups.push(installCardFormContent(window, { top: hidden.contentWindow }));
  }

  it("describes its frame elements only when the worker asks, and posts each a nonce", async () => {
    await asFrameOfSite(`<h2>Payment</h2><p>Enter your card details</p>`);
    expect(ask(describeMessage)).toEqual({ ok: false, reason: "nothing" });
    await posted();
    expect(sent).toEqual([]);
    const parsed = v.parse(cardDescribedSchema, ask({ ...describeMessage, frames: 4 }));
    if (!parsed.ok || !parsed.frames) throw new Error("no description");
    expect(parsed.document).toBe("frame");
    expect(parsed.frames).toEqual([
      expect.objectContaining({
        id: "frame:1",
        title: "Card details",
        headings: ["Payment"],
      }),
    ]);
    await posted();
    // The card frame reports the nonce its parent posted, with its parent's origin.
    expect(sent).toEqual([
      {
        channel: "card",
        message: {
          version: 1,
          type: "card.frame",
          nonce: parsed.frames[0]!.nonce,
          origin: location.origin,
        },
      },
    ]);
    sent.length = 0;
    // It vouches for the frame element it described, as the top document does for its own.
    const answer = ask({ version: 1, type: "card.fill.frame", frame: "frame:1" }) as {
      ok: boolean;
      nonce: string;
    };
    expect(answer).toEqual({ ok: true, nonce: expect.any(String) });
    await posted();
    expect(sent).toEqual([
      {
        channel: "card",
        message: { version: 1, type: "card.frame", nonce: answer.nonce, origin: location.origin },
      },
    ]);
  });

  it("posts a frame inside its frame of its own origin directly, which reports it", async () => {
    // As a frame of the site holding a frame of its own origin, and the card frame in that:
    // the card frame's parent is the middle frame, but the describing document posts it.
    const hidden = document.createElement("iframe");
    hidden.style.display = "none";
    document.body.append(hidden);
    const top = hidden.contentWindow;
    const middle = document.createElement("iframe");
    middle.style.cssText = "width: 420px; height: 120px";
    middle.title = "Checkout";
    const loaded = new Promise((resolve) =>
      middle.addEventListener("load", resolve, { once: true }),
    );
    middle.srcdoc = `<iframe title="Card details" style="width: 400px; height: 80px"
      srcdoc="<input autocomplete=cc-number>"></iframe>`;
    document.body.append(middle);
    await loaded;
    const card = middle.contentDocument!.querySelector("iframe")!;
    await new Promise((resolve) =>
      card.contentDocument?.readyState === "complete"
        ? resolve(undefined)
        : card.addEventListener("load", resolve, { once: true }),
    );
    cleanups.push(installCardFormContent(card.contentWindow!, { top }));
    // This page's content script, installed last, answers the worker.
    cleanups.push(installCardFormContent(window, { top }));
    const parsed = v.parse(cardDescribedSchema, ask({ ...describeMessage, frames: 4 }));
    if (!parsed.ok || !parsed.frames) throw new Error("no description");
    expect(parsed.frames).toEqual([
      expect.objectContaining({ id: "frame:1", title: "Checkout" }),
      expect.objectContaining({ id: "frame:2", title: "Card details", parent: "frame:1" }),
    ]);
    await posted();
    // The card frame reports the nonce of its element, posted from this window, its
    // parent's parent; the middle frame runs no content script here.
    expect(sent).toEqual([
      {
        channel: "card",
        message: {
          version: 1,
          type: "card.frame",
          nonce: parsed.frames[1]!.nonce,
          origin: location.origin,
        },
      },
    ]);
  });

  it("describes no more frame elements than the worker asks for", async () => {
    await asFrameOfSite(
      `<iframe title="One" style="width: 100px; height: 40px"></iframe>
        <iframe title="Two" style="width: 100px; height: 40px"></iframe>`,
      false,
    );
    const parsed = v.parse(cardDescribedSchema, ask({ ...describeMessage, frames: 1 }));
    expect(parsed.ok && parsed.frames?.map((frame) => frame.title)).toEqual(["One"]);
  });

  it("reports a nonce a frame of another origin posted on with that origin, in Chromium", async () => {
    // A frame of another origin (a `data:` document, of an opaque origin) that posts on to
    // the frame inside it what is posted to it, as an advertisement could with a nonce.
    const forwarder = document.createElement("iframe");
    forwarder.style.cssText = "width: 300px; height: 120px";
    forwarder.src = `data:text/html,${encodeURIComponent(
      `<iframe src="${location.origin}/pateat-card-frame-test"></iframe><script>
        addEventListener("message", (event) => frames[0].postMessage(event.data, "*"));
      </script>`,
    )}`;
    document.body.append(forwarder);
    // The frame inside it is of this page's origin, so the test reaches it to install the
    // content script.
    const inner = await vi.waitFor(
      () => {
        const view = forwarder.contentWindow?.frames[0] as Window | undefined;
        if (view?.document.readyState !== "complete") throw new Error("not loaded");
        return view;
      },
      { timeout: 5_000 },
    );
    cleanups.push(installCardFormContent(inner, { top: window }));
    const nonce = "3c2b1a09-8f7e-4d6c-9b5a-4f3e2d1c0b9a";
    forwarder.contentWindow!.postMessage({ pateat: "card-frame", nonce }, "*");
    await vi.waitFor(() => expect(sent).toHaveLength(1));
    // The browser gives the frame the forwarder's opaque origin, never the top page's: the
    // worker, which matches it with the top page's, binds nothing to this report.
    expect(sent).toEqual([
      { channel: "card", message: { version: 1, type: "card.frame", nonce, origin: "null" } },
    ]);
  });
});
