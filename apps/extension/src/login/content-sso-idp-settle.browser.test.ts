import { afterEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { createSsoContent } from "./content-sso";
import type { SsoContentCommand } from "./sso-operation-wire";

// An IdP page as id.jreast.co.jp rendered on 2026-12-25: its footer's links and a bot
// check's frame showed about 700 ms before the page's script rendered anything else.
const footer =
  '<footer><a href="/terms">Terms and privacy</a> <a href="/faq">FAQ</a></footer><iframe title=check srcdoc="Protected" width=256 height=60></iframe>';
const form =
  "<h1>ログイン</h1><form><label>ID<input id=id autocomplete=username></label><label>Password<input id=password type=password></label><button>ログイン</button></form>";
const root = () => document.getElementById("root")!;

function read(settleMs?: number, cancelled = () => false) {
  const run = createSsoContent(document, { cancelled, authorize: async () => false });
  const command: SsoContentCommand = {
    version: 1,
    token: "token",
    type: "login.sso.idp",
    username: "synthetic.person@example.test",
    ...(settleMs === undefined ? {} : { settleMs }),
  };
  const done = vi.fn();
  const answer = (async () => {
    const value = await run(command);
    done();
    return value;
  })();
  return { answer, done };
}
const soon = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });
const unknown = { kind: "unknown", controls: true };

afterEach(() => {
  document.body.innerHTML = "";
});

describe("an IdP page that shows links before its sign-in form", () => {
  it("is read again once the form shows", async () => {
    document.body.innerHTML = "<div id=root></div>" + footer;
    const { answer, done } = read(10_000);
    await soon(300);
    expect(done).not.toHaveBeenCalled();
    root().innerHTML = form;
    const started = Date.now();
    expect(await answer).toEqual({ kind: "native" });
    expect(Date.now() - started).toBeLessThan(1500);
  });
  it("names an unsafe page as soon as it shows", async () => {
    document.body.innerHTML = "<div id=root></div>" + footer;
    const { answer } = read(10_000);
    await soon(100);
    root().innerHTML = "<h1>Create account</h1><button>Continue</button>";
    expect(await answer).toEqual({ kind: "unsafe", reason: "permission-or-account-creation" });
  });
  it("is read again past a moment that shows nothing", async () => {
    document.body.innerHTML = "<div id=root></div>" + footer;
    const { answer, done } = read(10_000);
    await soon(150);
    // The page's framework clears the page, then renders into it.
    document.body.innerHTML = "<div id=root><p>Loading</p></div>";
    await soon(300);
    expect(done).not.toHaveBeenCalled();
    root().innerHTML = form;
    expect(await answer).toEqual({ kind: "native" });
  });
  it("reads as unknown once the time ends without a form", async () => {
    document.body.innerHTML = "<div id=root></div>" + footer;
    const started = Date.now();
    expect(await read(400).answer).toEqual(unknown);
    expect(Date.now() - started).toBeGreaterThanOrEqual(400);
  });
  it("reads a page with no control as one that offers nothing once the time ends", async () => {
    document.body.innerHTML = "<p>One moment</p>";
    expect(await read(300).answer).toEqual({ kind: "unknown", controls: false });
  });
  it("answers at once without a time to wait", async () => {
    document.body.innerHTML = "<div id=root></div>" + footer;
    const started = Date.now();
    expect(await read().answer).toEqual(unknown);
    expect(Date.now() - started).toBeLessThan(1000);
  });
  it("ends the wait at the person's own press, not at a script's or a lone modifier key", async () => {
    document.body.innerHTML = "<button id=other type=button>Browser identity</button>" + footer;
    const { answer, done } = read(10_000);
    const other = document.getElementById("other")!;
    other.dispatchEvent(new PointerEvent("pointerdown", { bubbles: true }));
    // A modifier key alone chooses nothing.
    await userEvent.keyboard("{Control}");
    await soon(300);
    expect(done).not.toHaveBeenCalled();
    const started = Date.now();
    await userEvent.click(other);
    expect(await answer).toEqual(unknown);
    expect(Date.now() - started).toBeLessThan(5000);
  });
  it("ends the wait once the login in the document is cancelled", async () => {
    document.body.innerHTML = "<div id=root></div>" + footer;
    let gone = false;
    const { answer } = read(10_000, () => gone);
    await soon(50);
    gone = true;
    root().append("changed");
    expect(await answer).toEqual(unknown);
  });
});
