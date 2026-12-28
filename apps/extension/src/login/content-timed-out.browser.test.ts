import { afterEach, describe, expect, it, vi } from "vitest";
import { lookTimedOut, pressTimedOut } from "./content-timed-out";

// A page that only says its session timed out (ADR 0031 amendment of 2026-12-28).
const notice = `<main><p>画面を操作することなく20分が経過しました。</p>
  <form action="" method="post"><input type="button" value="会員メニュートップへ"></form></main>`;
const linked = `<main><p>Your session has expired.</p><a href="#top">Back to sign in</a></main>`;
const going = () => false;
const look = (timeoutMs = 5000, cancelled = going) =>
  lookTimedOut(
    { version: 1, type: "login.timed-out.look", token: "synthetic-token", timeoutMs },
    cancelled,
  );
const press = (more: { url?: string; href?: string } = {}, cancelled = going) =>
  pressTimedOut(
    {
      version: 1,
      type: "login.timed-out.press",
      token: "synthetic-token",
      url: location.href,
      ...more,
    },
    cancelled,
  );
const url = location.href;
afterEach(() => {
  document.body.innerHTML = "";
  history.replaceState(null, "", url);
});

describe("lookTimedOut", () => {
  it("answers with the page's URL, and the link's own", async () => {
    document.body.innerHTML = notice;
    expect(await look()).toEqual({ ok: true, shows: true, url: location.href });
    document.body.innerHTML = linked;
    expect(await look()).toEqual({
      ok: true,
      shows: true,
      url: location.href,
      href: new URL("#top", location.href).href,
    });
  });

  it("waits for a page that still renders", async () => {
    document.body.innerHTML = notice;
    const answer = look();
    await new Promise((resolve) => setTimeout(resolve, 300));
    document.body.insertAdjacentHTML("beforeend", '<input type="password">');
    expect(await answer).toEqual({ ok: true, shows: false });
  });

  it("does not answer for a page that never is quiet, or once cancelled", async () => {
    document.body.innerHTML = notice;
    expect(await look(200)).toEqual({ ok: false });
    expect(await look(5000, () => true)).toEqual({ ok: false });
  });
});

describe("pressTimedOut", () => {
  it("presses the button once", async () => {
    document.body.innerHTML = notice;
    const clicked = vi.fn<() => void>();
    document.querySelector("[type=button]")!.addEventListener("click", clicked);
    expect(await press()).toEqual({ ok: true });
    expect(clicked).toHaveBeenCalledTimes(1);
  });

  it("presses nothing when the page is another one by now", async () => {
    document.body.innerHTML = notice;
    const clicked = vi.fn<() => void>();
    document.body.addEventListener("click", clicked);
    expect(await press({ url: "https://login.example/other" })).toEqual({ ok: false });
    expect(await press({ href: "https://login.example/" })).toEqual({ ok: false });
    expect(await press({}, () => true)).toEqual({ ok: false });
    document.body.insertAdjacentHTML("beforeend", '<button type="button">Close</button>');
    expect(await press()).toEqual({ ok: false });
    expect(clicked).not.toHaveBeenCalled();
  });
});
