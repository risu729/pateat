import { afterEach, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { createPageReachWatch } from "./content-page-reach";

// What a top document of a tab with a login tells of what is pressed on it (ADR 0035 amendment of
// 2026-12-31): only the kind. Synthetic pages only.
const { sent } = vi.hoisted(() => ({ sent: [] as Record<string, unknown>[] }));
vi.mock("../messaging/protocol", () => ({
  sendMessage: async (_channel: string, message: Record<string, unknown>) =>
    void sent.push(message),
}));

let watch: ReturnType<typeof createPageReachWatch> | undefined;
afterEach(() => {
  watch?.stop();
  document.body.innerHTML = "";
  sent.length = 0;
});
async function install(html: string) {
  document.body.innerHTML = html;
  document.addEventListener("click", (event) => event.preventDefault(), { once: true });
  watch = createPageReachWatch(true);
  await watch.told();
  sent.length = 0;
}
const kinds = () => sent.flatMap(({ press }) => press ?? []);
const $ = (selector: string) => document.querySelector<HTMLElement>(selector)!;

it("tells of a press that a page takes in a frame", async () => {
  await install(`<iframe srcdoc="<button>退会する</button>"></iframe>`);
  await vi.waitFor(() =>
    expect(document.querySelector("iframe")!.contentDocument?.querySelector("button")).toBeTruthy(),
  );
  window.focus();
  document.querySelector("iframe")!.contentDocument!.querySelector("button")!.focus();
  await vi.waitFor(() => expect(kinds()).toContain("other"));
});

it.each([
  ["{Enter}", `<div id="p" tabindex="0" role="button">退会する</div>`, "ending"],
  [" ", `<div id="p" tabindex="0" role="button">編集</div>`, "button"],
  ["{Enter}", `<a id="p" href="/edit">登録情報変更</a>`, "link"],
  ["{Enter}", `<input id="p">`, "form"],
  [" ", `<button id="p">編集</button>`, "button"],
])("reads the key %j on %s as %s", async (key, html, kind) => {
  await install(html);
  $("#p").focus();
  await userEvent.keyboard(key);
  expect(new Set(kinds())).toEqual(new Set([kind]));
});

it("says nothing of the space key on a link, which only scrolls", async () => {
  await install(`<a id="p" href="/edit">登録情報変更</a>`);
  $("#p").focus();
  await userEvent.keyboard(" ");
  expect(kinds()).toEqual([]);
});

it("says nothing of the space key where a person types or scrolls", async () => {
  await install(`<input id="p"><textarea id="q"></textarea>`);
  for (const field of ["#p", "#q"]) {
    $(field).focus();
    // eslint-disable-next-line no-await-in-loop
    await userEvent.keyboard(" ");
  }
  $("#q").blur();
  await userEvent.keyboard(" ");
  expect(kinds()).toEqual([]);
});

it("tells of a list whose choice may lead to another page", async () => {
  await install(`<select id="p"><option>1</option><option>2</option></select>`);
  $("#p").focus();
  await userEvent.keyboard("2");
  await vi.waitFor(() => expect(kinds()).toContain("other"));
});
