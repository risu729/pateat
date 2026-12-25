import { beforeEach, describe, expect, it, vi } from "vitest";
import { createCodePages, MAX_CODE_PAGES, type CodePage } from "./code-pages";

// The pages that led to a code page after a login (ADR 0035 amendment of 2026-12-25).
let stored: unknown;
const record = {
  read: vi.fn(async () => stored as CodePage[] | undefined),
  write: vi.fn(async (value: CodePage[]) => {
    stored = value;
  }),
};
const origin = "https://login.example";
beforeEach(() => {
  stored = undefined;
  vi.clearAllMocks();
});
const open = () => createCodePages(record as never);

describe("the pages that led to a code page", () => {
  it("knows a page by its origin and path", async () => {
    const pages = open();
    await pages.rememberCodePage({ origin, path: "/account" });
    expect(await pages.leadsToCode({ origin, path: "/account" })).toBe(true);
    expect(await pages.leadsToCode({ origin, path: "/other" })).toBe(false);
    expect(await pages.leadsToCode({ origin: "https://other.example", path: "/account" })).toBe(
      false,
    );
    expect(stored).toEqual([{ origin, path: "/account" }]);
  });

  it("keeps a bounded number, the one seen longest ago going first", async () => {
    const pages = open();
    // At once: the changes run one after another.
    await Promise.all(
      Array.from({ length: MAX_CODE_PAGES }, (_, index) =>
        pages.rememberCodePage({ origin, path: `/page${index}` }),
      ),
    );
    await pages.rememberCodePage({ origin, path: "/page0" });
    await pages.rememberCodePage({ origin, path: "/newest" });
    expect(stored).toHaveLength(MAX_CODE_PAGES);
    expect(await pages.leadsToCode({ origin, path: "/page0" })).toBe(true);
    expect(await pages.leadsToCode({ origin, path: "/page1" })).toBe(false);
  });

  it("knows none when the record cannot be read, and writes nothing twice", async () => {
    stored = [{ origin, path: "/account", text: "extra" }];
    expect(await open().leadsToCode({ origin, path: "/account" })).toBe(false);
    const pages = open();
    await pages.rememberCodePage({ origin, path: "/account" });
    await pages.rememberCodePage({ origin, path: "/account" });
    expect(record.write).toHaveBeenCalledOnce();
  });
});
