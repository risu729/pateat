// The person has a page of the site send a code (ADR 0092 amendment of 2026-12-25) while an SSO
// flow of the tab runs: the flow presses no such button, and alone keeps its record (ADR 0085).
import { expect, it, vi } from "vitest";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
const io = vi.hoisted(() => ({
  getItem: vi.fn(),
  setItem: vi.fn(),
  getItems: vi.fn(),
  setItems: vi.fn(),
}));
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.mock("wxt/utils/storage", () => ({ storage: io }));
const { ssoReturnFixture } = await import("./sso-return-fixture");
const { personAskedCode } = await import("../runtime/code-asked");
const { recordFor } = await import("../runtime/hold");
const { rp, harness } = ssoReturnFixture(fake, io);

it("stores no record of the running flow", async () => {
  const h = await harness();
  const { document } = h.page(rp, "rp-code", "/code").live;
  const { parent } = h.work;
  expect(recordFor(h.rt, document.tabId, rp)).toBe(parent);
  const before = [...h.rt.persisted.values()];
  await personAskedCode(h.rt, document);
  expect([...h.rt.persisted.values()]).toEqual(before);
  expect(h.rt.attemptRecords.write).not.toHaveBeenCalled();
  expect(h.work.parent).toBe(parent);
});
