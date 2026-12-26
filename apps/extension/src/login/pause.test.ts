import { describe, expect, it } from "vitest";
import { localClock } from "../time";
import {
  createLoginPauses,
  PAUSE_LENGTHS,
  pausedByRule,
  pausingRule,
  pausedInPrivate,
  pauseSite,
} from "./pause";

function memory(initial?: unknown) {
  const box = { value: initial, writes: 0, fail: false, unreadable: 0 };
  return {
    box,
    store: {
      getValue: async () => {
        if (box.unreadable > 0) {
          box.unreadable -= 1;
          throw new Error("Synthetic read failure");
        }
        return box.value;
      },
      setValue: async (value: unknown) => {
        if (box.fail) throw new Error("Synthetic write failure");
        box.writes += 1;
        box.value = structuredClone(value);
      },
    },
  };
}

describe("pauseSite", () => {
  it("keys a page by its registrable domain", () => {
    expect(pauseSite("https://login.example.co.jp/signin")).toBe("example.co.jp");
    expect(pauseSite("https://www.example.co.jp")).toBe("example.co.jp");
    expect(pauseSite(new URL("http://127.0.0.1:8080/"))).toBe("127.0.0.1");
  });
  it("has no site for a page that is not HTTP(S) or not a URL", () => {
    expect(pauseSite("chrome://extensions/")).toBeUndefined();
    expect(pauseSite("not a url")).toBeUndefined();
  });
});

describe("pausedByRule", () => {
  it("pauses the pages an exclusion rule covers, until it is removed", () => {
    const settings = { excludedSites: [{ hostname: "example.com", includeSubdomains: true }] };
    expect(pausedByRule(settings, "https://login.example.com/")).toBe(true);
    expect(pausedByRule(settings, "http://example.com:8080/")).toBe(true);
    expect(pausedByRule(settings, "https://example.net/")).toBe(false);
    // A page Pateat does not run on is not a paused site.
    expect(pausedByRule(settings, "chrome://newtab/")).toBe(false);
  });

  it("pauses the pages the allowed sites leave out while they are on (ADR 0077)", () => {
    const allowed = [{ hostname: "example.com", includeSubdomains: true }];
    const settings = { excludedSites: [], allowedSites: allowed, allowedSitesEnabled: true };
    expect(pausingRule(settings, "https://login.example.com/")).toBeUndefined();
    expect(pausingRule(settings, "https://example.net/")).toBe("not-allowed");
    expect(pausedByRule(settings, "https://example.net/")).toBe(true);
    expect(pausingRule({ ...settings, allowedSitesEnabled: false }, "https://example.net/")).toBe(
      undefined,
    );
    // An exclusion names the pause first.
    const both = {
      ...settings,
      excludedSites: [{ hostname: "example.net", includeSubdomains: false }],
    };
    expect(pausingRule(both, "https://example.net/")).toBe("excluded");
    expect(pausingRule(settings, "chrome://newtab/")).toBeUndefined();
  });
});

describe("pausedInPrivate", () => {
  it("pauses private windows only, until automatic login is turned on there", () => {
    expect(pausedInPrivate({}, true)).toBe(true);
    expect(pausedInPrivate({}, false)).toBe(false);
    // A window whose kind is not known is not counted as private.
    expect(pausedInPrivate({}, undefined)).toBe(false);
    expect(pausedInPrivate({ loginInPrivateWindows: true }, true)).toBe(false);
  });
});

describe("localClock", () => {
  it("names the end on a 24-hour clock in the time zone", () => {
    const at = Date.UTC(2026, 9, 23, 3, 40);
    expect(localClock(at, "UTC")).toBe("03:40");
    expect(localClock(at, "Asia/Tokyo")).toBe("12:40");
    expect(localClock(8.64e15 + 1, "UTC")).toBe("--:--");
  });
});

const PAUSE_MS = PAUSE_LENGTHS["1h"];

describe("createLoginPauses", () => {
  it("pauses every origin of the site for an hour", async () => {
    let now = 1_000_000;
    const { store, box } = memory();
    const pauses = createLoginPauses(store, () => now);
    expect(await pauses.pause("https://login.example.co.jp/signin", false, "1h")).toBe(
      now + PAUSE_MS,
    );
    expect(await pauses.until(["https://www.example.co.jp/"], false)).toBe(now + PAUSE_MS);
    expect(await pauses.until(["https://example.com/"], false)).toBeUndefined();
    expect(box.value).toEqual([
      {
        site: "example.co.jp",
        incognito: false,
        length: "1h",
        until: new Date(now + PAUSE_MS).toISOString(),
      },
    ]);
    // Expiry needs no alarm: the check compares the time.
    now += PAUSE_MS - 1;
    expect(await pauses.until(["https://example.co.jp/"], false)).toBe(1_000_000 + PAUSE_MS);
    now += 1;
    expect(await pauses.until(["https://example.co.jp/"], false)).toBeUndefined();
  });
  it("pauses for the chosen length, and a new pause replaces a running one", async () => {
    let now = 0;
    const { store, box } = memory();
    const pauses = createLoginPauses(store, () => now);
    expect(await pauses.pause("https://example.com/", false, "10m")).toBe(10 * 60_000);
    expect(box.value).toEqual([
      {
        site: "example.com",
        incognito: false,
        length: "10m",
        until: new Date(10 * 60_000).toISOString(),
      },
    ]);
    now = 10 * 60_000 - 1;
    expect(await pauses.until(["https://example.com/"], false)).toBe(10 * 60_000);
    now = 10 * 60_000;
    expect(await pauses.until(["https://example.com/"], false)).toBeUndefined();
    // Pausing again counts from now, also for a shorter length.
    await pauses.pause("https://example.com/", false, "1h");
    now += 60_000;
    expect(await pauses.pause("https://example.com/", false, "10m")).toBe(now + 10 * 60_000);
    expect(box.value).toEqual([expect.objectContaining({ length: "10m" })]);
  });
  it("ignores a stored pause of an unknown length", async () => {
    const stored = [
      { site: "example.com", incognito: false, length: "1d", until: "1970-01-02T00:00:00.000Z" },
    ];
    const pauses = createLoginPauses(memory(stored).store, () => 0);
    expect(await pauses.until(["https://example.com/"], false)).toBeUndefined();
  });
  it("keeps normal and incognito windows apart", async () => {
    const pauses = createLoginPauses(memory().store, () => 0);
    await pauses.pause("https://example.com/", true, "1h");
    expect(await pauses.until(["https://example.com/"], true)).toBe(PAUSE_MS);
    expect(await pauses.until(["https://example.com/"], false)).toBeUndefined();
    expect(await pauses.resume("https://example.com/", false)).toBe(false);
    expect(await pauses.until(["https://example.com/"], true)).toBe(PAUSE_MS);
  });
  it("pauses a frame when the frame's site or its tab's site is paused", async () => {
    const pauses = createLoginPauses(memory().store, () => 0);
    await pauses.pause("https://top.example/", false, "1h");
    expect(await pauses.until(["https://idp.example.net/", "https://top.example/"], false)).toBe(
      PAUSE_MS,
    );
    expect(await pauses.until(["https://idp.example.net/", undefined], false)).toBeUndefined();
  });
  it("is read again by a restarted worker", async () => {
    const { store } = memory();
    await createLoginPauses(store, () => 0).pause("https://example.com/", false, "1h");
    const restarted = createLoginPauses(store, () => 10);
    expect(await restarted.until(["https://example.com/a"], false)).toBe(PAUSE_MS);
  });
  it("ignores damaged storage", async () => {
    const pauses = createLoginPauses(memory([{ site: "example.com" }]).store, () => 0);
    expect(await pauses.until(["https://example.com/"], false)).toBeUndefined();
  });
  it("resumes a running pause and drops ended ones when it writes", async () => {
    let now = 0;
    const { store, box } = memory();
    const pauses = createLoginPauses(store, () => now);
    await pauses.pause("https://old.example/", false, "1h");
    now = PAUSE_MS / 2;
    await pauses.pause("https://example.com/", false, "1h");
    expect(await pauses.resume("https://www.example.com/", false)).toBe(true);
    expect(await pauses.resume("https://example.com/", false)).toBe(false);
    expect(box.value).toEqual([
      {
        site: "old.example",
        incognito: false,
        length: "1h",
        until: new Date(PAUSE_MS).toISOString(),
      },
    ]);
    now = PAUSE_MS;
    // An ended pause has nothing to resume, and the next write drops it.
    expect(await pauses.resume("https://old.example/", false)).toBe(false);
    await pauses.pause("https://example.com/", false, "1h");
    expect(box.value).toEqual([
      {
        site: "example.com",
        incognito: false,
        length: "1h",
        until: new Date(2 * PAUSE_MS).toISOString(),
      },
    ]);
  });
  it("keeps the memory as it was when the write fails", async () => {
    const { store, box } = memory();
    const pauses = createLoginPauses(store, () => 0);
    box.fail = true;
    await expect(pauses.pause("https://example.com/", false, "1h")).rejects.toThrow();
    expect(await pauses.until(["https://example.com/"], false)).toBeUndefined();
    box.fail = false;
    expect(await pauses.pause("https://example.com/", false, "1h")).toBe(PAUSE_MS);
  });
  it("has nothing to pause on a page without a site", async () => {
    const { store, box } = memory();
    const pauses = createLoginPauses(store, () => 0);
    expect(await pauses.pause("chrome://newtab/", false, "1h")).toBeUndefined();
    expect(box.writes).toBe(0);
  });
  it("never drops stored pauses after a failed read", async () => {
    const other = {
      site: "other.example",
      incognito: false,
      length: "1h",
      until: new Date(PAUSE_MS).toISOString(),
    };
    const { store, box } = memory([other]);
    box.unreadable = 2;
    const pauses = createLoginPauses(store, () => 0);
    // The first read and the read again before the write both fail: nothing is written.
    await expect(pauses.pause("https://example.com/", false, "1h")).rejects.toThrow();
    expect(box.value).toEqual([other]);
    // A later read succeeds, and the write keeps the other site's pause.
    await pauses.pause("https://example.com/", false, "1h");
    expect(box.value).toEqual(
      expect.arrayContaining([other, expect.objectContaining({ site: "example.com" })]),
    );
    expect(await pauses.until(["https://other.example/"], false)).toBe(PAUSE_MS);
  });
  it("counts either window kind's pause when the kind is not known", async () => {
    const pauses = createLoginPauses(memory().store, () => 0);
    await pauses.pause("https://example.com/", true, "1h");
    expect(await pauses.until(["https://example.com/"], undefined)).toBe(PAUSE_MS);
    expect(await pauses.resume("https://example.com/", undefined)).toBe(true);
    expect(await pauses.until(["https://example.com/"], true)).toBeUndefined();
  });
  it("refuses to answer while the store cannot be read, so the caller counts it as paused", async () => {
    const { store, box } = memory();
    box.unreadable = 2;
    const pauses = createLoginPauses(store, () => 0);
    await expect(pauses.until(["https://example.com/"], false)).rejects.toThrow(
      "The paused sites could not be read",
    );
    // Read again on the next check.
    expect(await pauses.until(["https://example.com/"], false)).toBeUndefined();
  });
  it("forgets only the incognito pauses once the last incognito window closed", async () => {
    const { store, box } = memory();
    const pauses = createLoginPauses(store, () => 0);
    await pauses.pause("https://example.com/", false, "1h");
    await pauses.pause("https://example.com/", true, "1h");
    await pauses.pause("https://other.example/", true, "10m");
    await pauses.clearIncognito();
    expect(box.value).toEqual([expect.objectContaining({ site: "example.com", incognito: false })]);
    expect(await pauses.until(["https://example.com/"], true)).toBeUndefined();
    expect(await pauses.until(["https://example.com/"], false)).toBe(PAUSE_MS);
    // Nothing left to forget writes nothing.
    const writes = box.writes;
    await pauses.clearIncognito();
    expect(box.writes).toBe(writes);
  });
});

describe("a pause and the extension's reload (ADR 0062 amendment of 2026-12-26)", () => {
  /** The copy in local storage, which a reload leaves alone. */
  function local(initial?: unknown) {
    const box = { value: initial, unreadable: false, fail: false };
    return {
      box,
      copy: {
        read: async () => {
          if (box.unreadable) throw new Error("Synthetic read failure");
          return box.value;
        },
        write: async (value: unknown) => {
          if (box.fail) throw new Error("Synthetic write failure");
          box.value = structuredClone(value);
        },
        clear: async () => {
          box.value = undefined;
        },
      },
    };
  }
  const site = "https://example.com/";
  /** An extension that paused the site in both window kinds and was then reloaded. */
  async function reloaded(at = 10) {
    const { box, copy } = local();
    const before = createLoginPauses(memory().store, () => 0, copy);
    await before.pause(site, false, "1h");
    await before.pause("https://private.example/", true, "1h");
    const session = memory(null);
    return { box, copy, session, pauses: createLoginPauses(session.store, () => at, copy) };
  }

  it("goes on after the reload cleared the session storage, until its own end", async () => {
    const { pauses, session, box } = await reloaded();
    expect(await pauses.until([site], false)).toBe(PAUSE_MS);
    // The browser session's next worker finds it without the copy.
    box.value = undefined;
    const next = createLoginPauses(session.store, () => 20, local().copy);
    expect(await next.until([site], false)).toBe(PAUSE_MS);
    expect(await pauses.resume(site, false)).toBe(true);
    expect(await pauses.until([site], false)).toBeUndefined();
  });
  it("writes no incognito site to disk, whose pause the reload ends", async () => {
    const { pauses, box } = await reloaded();
    expect(JSON.stringify(box.value)).not.toContain("private.example");
    expect(await pauses.until(["https://private.example/"], true)).toBeUndefined();
  });
  it("does not come back once resumed or over", async () => {
    const { box, copy } = local();
    const before = createLoginPauses(memory().store, () => 0, copy);
    await before.pause(site, false, "1h");
    await before.resume(site, false);
    const after = createLoginPauses(memory(null).store, () => 10, copy);
    expect(await after.until([site], false)).toBeUndefined();
    const over = await reloaded(PAUSE_MS);
    expect(await over.pauses.until([site], false)).toBeUndefined();
    expect(over.box.value).toBeUndefined();
    expect(box.value).toBeUndefined();
  });
  it("ends with the browser, but for a pause set since the start", async () => {
    const { pauses, session, box } = await reloaded();
    await pauses.pause("https://new.example/", false, "10m");
    await pauses.browserStarted();
    expect(await pauses.until([site], false)).toBeUndefined();
    expect(await pauses.until(["https://new.example/"], false)).toBe(10 + 10 * 60_000);
    const left = [expect.objectContaining({ site: "new.example" })];
    expect(session.box.value).toEqual(left);
    expect(box.value).toEqual(left);
  });
  it("answers a check made while the browser's start ends the old pauses", async () => {
    const { pauses } = await reloaded();
    const started = pauses.browserStarted();
    expect(await pauses.until([site], false)).toBeUndefined();
    expect(await started).toEqual(["example.com"]);
    expect(await pauses.browserStarted()).toEqual([]);
  });
  it("forgets the copy when the browser starts and the pauses cannot be read", async () => {
    const { box, copy } = await reloaded();
    const session = memory(null);
    session.box.unreadable = 2;
    const pauses = createLoginPauses(session.store, () => 10, copy);
    expect(await pauses.browserStarted()).toEqual([]);
    expect(box.value).toBeUndefined();
  });
  it("does not come back when the copy could not be written on Resume", async () => {
    const { box, copy, pauses } = await reloaded();
    box.fail = true;
    expect(await pauses.resume(site, false)).toBe(true);
    const next = createLoginPauses(memory(null).store, () => 20, copy);
    expect(await next.until([site], false)).toBeUndefined();
  });
  it("reads the session storage alone while it holds a value", async () => {
    const { copy } = local([
      { site: "example.com", incognito: false, length: "1h", until: "1970-01-01T01:00:00.000Z" },
    ]);
    const pauses = createLoginPauses(memory([]).store, () => 0, copy);
    expect(await pauses.until([site], false)).toBeUndefined();
  });
  it("counts every site as paused while the copy cannot be read, and pauses without it", async () => {
    const { pauses, box } = await reloaded();
    const { copy, box: other } = local();
    other.unreadable = true;
    const unread = createLoginPauses(memory(null).store, () => 0, copy);
    await expect(unread.until([site], false)).rejects.toThrow("could not be read");
    other.unreadable = false;
    expect(await unread.until([site], false)).toBeUndefined();
    box.fail = true;
    expect(await pauses.pause("https://new.example/", false, "1h")).toBe(10 + PAUSE_MS);
    expect(await pauses.until(["https://new.example/"], false)).toBe(10 + PAUSE_MS);
  });
});
