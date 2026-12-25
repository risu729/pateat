import { describe, expect, it, vi } from "vitest";
import type { AdmitStartContext } from "./admit-context";
import type { PickedAccount } from "./session-schemas";
import type { Runtime } from "./state";

vi.mock("wxt/browser", () => ({ browser: {} }));
const { dropSitePick } = await import("./admit-unfit");

describe("dropping the account a page named (ADR 0028)", () => {
  const own: PickedAccount = {
    tabId: 1,
    origin: "https://login.example",
    documentId: "list",
    connectionId: "connection",
    itemId: "item",
    makeDefault: false,
    waitedMs: 0,
    site: true,
  };
  const { site: _site, ...person } = own;

  it.each<[string, PickedAccount, boolean]>([
    ["drops the one this document named", own, true],
    // As after the site was asked to use another account (ADR 0021): its login still presses
    // the list's button for another account.
    ["keeps the one of a login that started", { ...own, attemptId: "attempt" }, false],
    ["keeps the one another document named", { ...own, documentId: "earlier" }, false],
    ["keeps the person's own", person, false],
  ])("%s", (_name, pick, dropped) => {
    const picked = new Map([[1, pick]]);
    const rt = { picked } as unknown as Runtime;
    const ctx = { document: { tabId: 1, documentId: "list" } } as unknown as AdmitStartContext;
    dropSitePick(rt, ctx);
    expect(picked.has(1)).toBe(!dropped);
  });
});
