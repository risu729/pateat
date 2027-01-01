import { afterEach, expect, it, vi } from "vitest";
import { createPageWatches } from "./content-page-watches";

// What the worker's answer to a document asks it to tell (ADR 0035 amendments of 2026-12-30,
// 2026-12-31 and 2027-01-01): each for itself. Synthetic pages only.
const { sent } = vi.hoisted(() => ({ sent: [] as Record<string, unknown>[] }));
vi.mock("../messaging/protocol", () => ({
  sendMessage: async (_channel: string, message: Record<string, unknown>) =>
    void sent.push(message),
}));
let watches: ReturnType<typeof createPageWatches> | undefined;
afterEach(() => {
  watches?.stop();
  document.body.innerHTML = "";
  sent.length = 0;
});

it.each([
  ["a login ran", { pageMoney: true, pageReach: true }, ["page-money", "page-reach"]],
  ["only an item matches", { pageReach: true }, ["page-reach"]],
  ["neither", {}, []],
] as const)("in a tab where %s", async (_name, asks, kinds) => {
  document.body.innerHTML = "<h1>マイページ</h1><p>1,000円</p>";
  watches = createPageWatches({ token: "synthetic-token", cancelled: false }, { top: true });
  watches.answered({ ok: false, reason: "recipe-not-found", ...asks }, location.pathname);
  const types = () => new Set(sent.map(({ type }) => String(type).replace("login.document.", "")));
  await vi.waitFor(() => expect(types()).toEqual(new Set(kinds)));
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(types()).toEqual(new Set(kinds));
});

it("tells both at once when a command asks before that answer, and each once", async () => {
  document.body.innerHTML = "<h1>マイページ</h1><p>1,000円</p>";
  watches = createPageWatches({ token: "synthetic-token", cancelled: false }, { top: true });
  watches.watchPages();
  const types = () => sent.map(({ type }) => type).toSorted();
  const both = ["login.document.page-money", "login.document.page-reach"];
  await vi.waitFor(() => expect(types()).toEqual(both));
  watches.answered(
    { ok: false, reason: "recipe-not-found", pageMoney: true, pageReach: true },
    location.pathname,
  );
  await new Promise((resolve) => setTimeout(resolve, 300));
  expect(types()).toEqual(both);
});
