import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { recordSiteValues, stopSiteValues } from "../page/site-values";
import { installLoginContent } from "./content";
import { pagePath } from "./content-dom";

type Listener = (
  message: unknown,
  sender: { id: string },
  respond: (value: unknown) => void,
) => boolean | undefined;
const { sent, listeners } = vi.hoisted(() => ({
  sent: [] as Record<string, unknown>[],
  listeners: [] as Listener[],
}));
vi.mock("wxt/browser", () => ({
  browser: {
    runtime: {
      id: "synthetic-extension",
      onMessage: {
        addListener: (listener: Listener) => listeners.push(listener),
        removeListener: () => undefined,
      },
    },
  },
}));
vi.mock("../messaging/protocol", () => ({
  sendMessage: async (_channel: string, message: Record<string, unknown>) => {
    sent.push(message);
    return { ok: false, reason: "stale-document" };
  },
}));

let uninstall: (() => void) | undefined;
/** Ends the content script, so the next `ask` finds a new document's. */
function leave() {
  uninstall?.();
  uninstall = undefined;
  listeners.length = 0;
  sent.length = 0;
}
beforeEach(() => {
  vi.useFakeTimers();
  Reflect.deleteProperty(window, Symbol.for("pateat.siteValues"));
  recordSiteValues(document, window);
});
afterEach(() => {
  leave();
  stopSiteValues(window);
  vi.useRealTimers();
  document.body.innerHTML = "";
});

/** Microsoft's password page: its email input stays, transparent and of no size. */
const page = (shown: string, extra = "") => `<form method="post">
  <div style="position:fixed;bottom:0;right:0;width:0;height:0;overflow:hidden;opacity:0">
    <input type="email" name="loginfmt" id="i0116"></div>
  <div id="displayName">${shown}</div><div role="heading" aria-level="1">Enter password</div>
  <input type="password" id="i0118" name="passwd">${extra}<button id="next">Sign in</button></form>`;

const accounts = ["a@example.com", "b@example.com"];
/** Asks the page as the background does; `usernames` are the matching items' own. */
async function ask(usernames = accounts, waitMs = 6_000): Promise<unknown> {
  if (!uninstall) {
    uninstall = installLoginContent();
    await vi.advanceTimersByTimeAsync(200);
  }
  let answer: unknown;
  // The email input Microsoft keeps names none, as it is empty.
  const targets = [{ by: "name", value: "loginfmt" }];
  for (const listener of listeners)
    listener(
      {
        version: 1,
        type: "login.site.account",
        token: sent.find((entry) => typeof entry["token"] === "string")?.["token"],
        path: pagePath(),
        targets,
        beside: [{ by: "id", value: "i0118" }],
        usernames,
      },
      { id: "synthetic-extension" },
      (value) => {
        answer = value;
      },
    );
  await vi.advanceTimersByTimeAsync(waitMs);
  return answer;
}

describe("the address a page shows beside its password (ADR 0028 amendment of 2026-12-25)", () => {
  it("picks the one item whose username it equals, once per document", async () => {
    document.body.innerHTML = page("B@Example.com");
    expect(await ask()).toEqual({ ok: true, index: 1 });
    document.querySelector("#displayName")!.textContent = "a@example.com";
    expect(await ask()).toEqual({ ok: false, spent: true });
  });

  it("picks none for an address of no item, or of two", async () => {
    document.body.innerHTML = page("c@example.com");
    expect(await ask()).toEqual({ ok: false, spent: true });
    leave();
    document.body.innerHTML = page("a@example.com");
    expect(await ask(["a@example.com", "A@example.com"])).toEqual({ ok: false, spent: true });
  });

  it.each([
    ["no address", ""],
    ["a masked one", "a***@example.com"],
    ["two", "a@example.com or b@example.com"],
  ])("picks none where the page shows %s", async (_name, shown) => {
    document.body.innerHTML = page(shown);
    expect(await ask()).toEqual({ ok: false, spent: true });
    document.querySelector("#displayName")!.textContent = "a@example.com";
    expect(await ask()).toEqual({ ok: false, spent: true });
  });

  it("waits for an address the page shows after its password, for every ask meanwhile", async () => {
    document.body.innerHTML = page("");
    const asks = [ask(accounts), ask(["b@example.com", "a@example.com"])];
    setTimeout(() => {
      document.querySelector("#displayName")!.textContent = "a@example.com";
    }, 700);
    expect(await Promise.all(asks)).toEqual([
      { ok: true, index: 0 },
      { ok: true, index: 1 },
    ]);
  });

  it("waits at most 2 seconds for a page that keeps changing", async () => {
    document.body.innerHTML = page("");
    const ticks = setInterval(() => document.body.append(document.createElement("i")), 300);
    expect(await ask(accounts, 2_100)).toEqual({ ok: false, spent: true });
    clearInterval(ticks);
  });

  it("takes a value the page sets in its account input during the wait", async () => {
    document.body.innerHTML = page("");
    setTimeout(() => {
      document.querySelector("#i0116")!.setAttribute("value", "b@example.com");
    }, 300);
    expect(await ask()).toEqual({ ok: true, index: 1 });
  });

  it("picks none where someone typed during the wait", async () => {
    document.body.innerHTML = page("");
    setTimeout(() => {
      stopSiteValues(window);
      document.querySelector("#displayName")!.textContent = "a@example.com";
    }, 300);
    expect(await ask()).toEqual({ ok: false, spent: true });
  });

  it("answers an address already shown without a wait", async () => {
    document.body.innerHTML = page("a@example.com");
    expect(await ask(accounts, 0)).toEqual({ ok: true, index: 0 });
  });

  it("takes the value the page set in its account input before any text", async () => {
    document.body.innerHTML = page("a@example.com").replace(
      'id="i0116"',
      'id="i0116" readonly value="b@example.com"',
    );
    expect(await ask()).toEqual({ ok: true, index: 1 });
  });

  it("picks none where a field to type an identifier shows", async () => {
    document.body.innerHTML = page("a@example.com", `<input type="email" id="other">`);
    expect(await ask()).toEqual({ ok: false, spent: true });
  });

  it("compares nothing without the password input", async () => {
    document.body.innerHTML = page("a@example.com")
      .replace("i0118", "other")
      .replace("loginfmt", "mail");
    expect(await ask()).toEqual({ ok: false });
  });

  it("compares nothing once someone typed there or Pateat acted, nor where neither is known", async () => {
    document.body.innerHTML = page("a@example.com");
    stopSiteValues(window);
    expect(await ask()).toEqual({ ok: false, spent: true });
    leave();
    Reflect.deleteProperty(window, Symbol.for("pateat.siteValues"));
    expect(await ask()).toEqual({ ok: false, spent: true });
  });
});
