import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { createPasskeyPageWatch } from "./content-passkey-page";

// A page after the login that only confirms the person by their passkey (ADR 0035 amendment of
// 2026-12-31 on passkey pages), as the document sees it: it asks the worker once, and presses only
// while the page stays what it was. Synthetic pages only.
const { sent, worker } = vi.hoisted(() => ({
  sent: [] as Record<string, unknown>[],
  worker: { answers: (): unknown => true },
}));
vi.mock("../messaging/protocol", () => ({
  sendMessage: async (_channel: string, message: Record<string, unknown>) => {
    sent.push(message);
    return worker.answers();
  },
}));
// The page's quiet is waited for as ever, but a short one, so that each press takes no second.
vi.mock("./content-dom", async (importActual) => ({
  ...(await importActual<typeof import("./content-dom")>()),
  offerQuietMs: 60,
}));

const address = location.href;
const context = { token: "synthetic-token", cancelled: false };
let clicks = 0;
let ticking: ReturnType<typeof setInterval> | undefined;
let watch: ReturnType<typeof createPasskeyPageWatch>;
const $ = <Of extends HTMLElement = HTMLButtonElement>(selector: string) =>
  document.querySelector<Of>(selector)!;
const html = (button = `<button type="button" id="verify">VERIFY</button>`) =>
  `<main><h3>Verify it&rsquo;s you with your Passkey</h3><p id="note"></p>
    <p>You have <span id="left">59</span> seconds remaining.</p>${button}
    <p>Try another way? <span role="button" tabindex="0">See options</span></p></main>`;
function show(body = html()) {
  document.body.innerHTML = body;
  $("#verify").addEventListener("click", () => (clicks += 1));
}
beforeEach(() => {
  clicks = 0;
  context.cancelled = false;
  worker.answers = () => true;
  watch = createPasskeyPageWatch(context, async () => undefined, true);
});
afterEach(() => {
  clearInterval(ticking);
  watch.stop();
  sent.length = 0;
  document.body.innerHTML = "";
  history.replaceState(null, "", address);
});
/** Long enough for a page that would be asked about, or pressed, once more. */
const later = () => new Promise((resolve) => setTimeout(resolve, 500));
const asked = (times = 1) => vi.waitFor(() => expect(sent).toHaveLength(times), 3000);

describe("a page that only confirms the person by their passkey", () => {
  it("is asked about and pressed once, though its time counts down", async () => {
    show();
    ticking = setInterval(() => {
      $("#left").textContent = String(Number($("#left").textContent) - 1);
    }, 20);
    watch.look();
    await vi.waitFor(() => expect(clicks).toBe(1), 3000);
    watch.look();
    await later();
    expect(clicks).toBe(1);
    expect(sent).toEqual([
      {
        version: 1,
        type: "login.document.passkey-page",
        token: "synthetic-token",
        path: location.pathname,
        signs: expect.any(Object),
      },
    ]);
  });
  it("is pressed when it shows later in place", async () => {
    document.body.innerHTML = "<main><h1>Profile</h1></main>";
    watch.look();
    await later();
    expect(sent).toEqual([]);
    show();
    await vi.waitFor(() => expect(clicks).toBe(1), 3000);
  });
  it("is not looked at before a login signed in, nor in a frame", async () => {
    show();
    await later();
    const framed = createPasskeyPageWatch(context, async () => undefined, false);
    framed.look();
    await later();
    expect(sent).toEqual([]);
  });
  it("is asked about again only when the worker says that something changed", async () => {
    show();
    worker.answers = () => false;
    watch.look();
    await asked();
    $("#left").textContent = "9";
    await later();
    expect(sent).toHaveLength(1);
    worker.answers = () => true;
    watch.look();
    await vi.waitFor(() => expect(clicks).toBe(1), 3000);
    expect(sent).toHaveLength(2);
  });
  it("is asked about again when the worker stopped before it answered", async () => {
    show();
    worker.answers = () => {
      throw new Error("synthetic");
    };
    watch.look();
    await asked();
    await later();
    expect(sent).toHaveLength(1);
    worker.answers = () => true;
    watch.look();
    await vi.waitFor(() => expect(clicks).toBe(1), 3000);
  });
  it.each<[string, () => unknown]>([
    ["the worker says nothing", () => undefined],
    ["the page says something else by then", () => (($("#note").textContent = "Wait."), true)],
    ["the button went", () => ($("#verify").remove(), true)],
    ["another path shows", () => (history.replaceState(null, "", "/other"), true)],
    ["the login was cancelled", () => ((context.cancelled = true), true)],
    ["the watch stopped", () => (watch.stop(), true)],
  ])("is not pressed when %s", async (_, answers) => {
    show();
    // The worker allows one press only.
    worker.answers = () => {
      worker.answers = () => undefined;
      return answers();
    };
    watch.look();
    await asked();
    await later();
    expect(clicks).toBe(0);
  });
  it("leaves the button to the person who presses it meanwhile", async () => {
    show();
    const answer = Promise.withResolvers<boolean>();
    worker.answers = () => answer.promise;
    watch.look();
    await asked();
    await userEvent.click($("#verify"));
    answer.resolve(true);
    await later();
    expect(clicks).toBe(1);
  });
  it("leaves a form that is sent to another origin to the person", async () => {
    show(
      html(`<form action="https://other.example/confirm" method="post">
        <button id="verify">VERIFY</button></form>`),
    );
    watch.look();
    await later();
    expect(sent).toEqual([]);
    expect(clicks).toBe(0);
  });
});
