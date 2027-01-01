import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import * as v from "valibot";
import { createPageReachWatch } from "./content-page-reach";
import { pageReachSchema } from "./wire";

// When a top document tells how its pages are reached, and that it tells the kind alone (ADR 0035
// amendment of 2026-12-31): no text, link or address. Synthetic pages only.
const { sent } = vi.hoisted(() => ({ sent: [] as Record<string, unknown>[] }));
vi.mock("../messaging/protocol", () => ({
  sendMessage: async (_channel: string, message: Record<string, unknown>) => {
    sent.push(message);
    // A worker that is gone changes nothing for the page.
    throw new Error("synthetic");
  },
}));
const path = location.pathname;
let watch: ReturnType<typeof createPageReachWatch> | undefined;
afterEach(() => {
  watch?.stop();
  document.body.innerHTML = "";
  sent.length = 0;
  history.replaceState(null, "", path);
});
const said = () => sent.map(({ version: _version, type: _type, path: _path, ...what }) => what);
const presses = () => sent.flatMap(({ press }) => press ?? []);

describe("a document that was not asked", () => {
  it("tells nothing, whatever is pressed", async () => {
    watch = createPageReachWatch(true);
    document.body.innerHTML = `<button id="p">退会する</button>`;
    await userEvent.click(document.querySelector("#p")!);
    watch.answered(undefined);
    await userEvent.click(document.querySelector("#p")!);
    expect(sent).toEqual([]);
  });
  it("tells nothing in a frame, also when it is asked", async () => {
    watch = createPageReachWatch(false);
    watch.answered(true);
    await watch.told();
    document.body.innerHTML = `<button id="p">退会する</button>`;
    await userEvent.click(document.querySelector("#p")!);
    expect(sent).toEqual([]);
  });
});

describe("a document that was asked", () => {
  it("says once that it is shown", async () => {
    watch = createPageReachWatch(true);
    watch.answered(true);
    watch.answered(true);
    await watch.told();
    expect(said()).toEqual([{ shown: "navigate", followed: true }]);
  });
  it("says it again once the worker asks, which kept nothing of it before", async () => {
    watch = createPageReachWatch(true);
    await watch.told();
    watch.answered(undefined);
    watch.answered(true);
    watch.answered(true);
    expect(said()).toEqual([{ shown: "navigate" }, { shown: "navigate", followed: true }]);
    // The browser shows it again after a page that had the record forgotten.
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    watch.answered(true);
    expect(said().slice(2)).toEqual([
      { shown: "back", followed: true },
      { shown: "navigate", followed: true },
    ]);
    // One that it no longer asks for says so, as it has to forget that page.
    watch.answered(undefined);
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    expect(said().slice(4)).toEqual([{ shown: "back" }]);
  });
  it("says that the browser showed it again", async () => {
    watch = createPageReachWatch(true);
    await watch.told();
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: false }));
    expect(said()).toEqual([{ shown: "navigate" }, { shown: "back" }]);
  });
  it("says that it shows another path in place, but not another query", async () => {
    watch = createPageReachWatch(true);
    await watch.told();
    history.pushState(null, "", `${path}?page=/account/delete`);
    history.pushState(null, "", "/moved");
    await vi.waitFor(() => expect(said().slice(1)).toEqual([{ moved: "on" }]));
    history.back();
    await vi.waitFor(() => expect(said().slice(1)).toEqual([{ moved: "on" }, { moved: "back" }]));
  });
  it("tells the kind of a press alone", async () => {
    document.addEventListener("click", (event) => event.preventDefault());
    watch = createPageReachWatch(true);
    await watch.told();
    document.body.innerHTML = `<h1>退会</h1><button>退会する</button>
      <a href="/account/secret-path?token=synthetic">登録情報変更</a><input value="synthetic-value">
      <form action="/synthetic-form"><button type="button">編集</button></form>`;
    for (const at of ["h1", "button", "a", "input", "form button"])
      // eslint-disable-next-line no-await-in-loop -- one after another
      await userEvent.click(document.querySelector(at)!);
    expect(presses()).toEqual(["other", "ending", "ending", "other", "button"]);
    for (const message of sent) {
      expect(Object.keys(message).sort()).toEqual(
        ["path", "shown" in message ? "shown" : "press", "type", "version"].sort(),
      );
      expect(v.safeParse(pageReachSchema, message).success).toBe(true);
      expect(message["path"]).toBe(path);
    }
    expect(JSON.stringify(sent)).not.toMatch(/退会|編集|変更|secret-path|synthetic/u);
  });
  it("hears a form that a script sends, but no press of a script", async () => {
    watch = createPageReachWatch(true);
    await watch.told();
    document.body.innerHTML = `<form><button type="button">編集</button></form>`;
    document.addEventListener("submit", (event) => event.preventDefault(), { once: true });
    document.querySelector("button")!.click();
    expect(presses()).toEqual([]);
    document.querySelector("form")!.requestSubmit();
    expect(presses()).toEqual(["form"]);
  });
  it("tells nothing once it is stopped", async () => {
    watch = createPageReachWatch(true);
    await watch.told();
    watch.stop();
    document.body.innerHTML = `<button id="p">退会する</button>`;
    await userEvent.click(document.querySelector("#p")!);
    window.dispatchEvent(new PageTransitionEvent("pageshow", { persisted: true }));
    expect(said()).toEqual([{ shown: "navigate" }]);
  });
});
