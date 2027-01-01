import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { userEvent } from "vitest/browser";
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
async function ask(
  usernames = accounts,
  waitMs = 6_000,
  list = false,
  beside: "beside" | "codes" = "beside",
  more: Record<string, unknown> = {},
): Promise<unknown> {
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
        ...(list
          ? { targets: [], list }
          : { targets, [beside]: [{ by: "id", value: "i0118" }], ...more }),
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

/** Microsoft's page that asks for the authenticator app's code again (#2665). */
const codePage = (shown: string, extra = "") => `<form method="post">
  <div id="displayName">${shown}</div><div role="heading" aria-level="1">Enter code</div>
  <p>Enter the code displayed in the authenticator app on your mobile device</p>
  <input type="tel" id="i0118" name="otc" maxlength="6" inputmode="numeric"
    autocomplete="one-time-code" aria-label="Enter code">${extra}
  <a href="#another">Sign in another way</a><button id="verify">Verify</button></form>`;

describe("the address a page shows beside its code (ADR 0028 amendment of 2027-01-01)", () => {
  const askCode = () => ask(accounts, 6_000, false, "codes");

  it("picks the one item whose username it equals", async () => {
    document.body.innerHTML = codePage("b@example.com");
    expect(await askCode()).toEqual({ ok: true, index: 1 });
  });

  it("does not take the inputs of a code split into digits for a field to type in", async () => {
    document.body.innerHTML = codePage(
      "b@example.com",
      `<input maxlength="1" inputmode="numeric" aria-label="Digit">`.repeat(5),
    ).replace('type="tel" id="i0118" name="otc" maxlength="6"', 'id="i0118" maxlength="1"');
    expect(await askCode()).toEqual({ ok: true, index: 1 });
  });

  it("picks none where the code was mailed to it, or the page does not say where it comes from", async () => {
    const said = "Enter the code displayed in the authenticator app on your mobile device";
    document.body.innerHTML = codePage("b@example.com").replace(
      said,
      "We sent a code to your email.",
    );
    expect(await askCode()).toEqual({ ok: false, spent: true });
    leave();
    document.body.innerHTML = codePage("b@example.com").replace(said, "");
    expect(await askCode()).toEqual({ ok: false, spent: true });
  });

  it.each([
    ["another field to type in", "a@example.com", `<input type="text" name="nickname">`],
    ["two addresses", "a@example.com or b@example.com", ""],
    ["no address", "", ""],
  ])("picks none where it shows %s", async (_name, shown, extra) => {
    document.body.innerHTML = codePage(shown, extra);
    expect(await askCode()).toEqual({ ok: false, spent: true });
  });
});

describe("a password whose form has a code input too", () => {
  const askBoth = () =>
    ask(accounts, 6_000, false, "beside", { codes: [{ by: "id", value: "code" }] });

  it("reads the address where the code input is hidden", async () => {
    document.body.innerHTML = page("b@example.com", '<input id="code" style="display:none">');
    expect(await askBoth()).toEqual({ ok: true, index: 1 });
  });

  it("picks none where the code it shows was mailed to the address", async () => {
    document.body.innerHTML = page(
      "",
      `<p>We sent a code to b@example.com</p><input id="code" autocomplete="one-time-code">`,
    );
    expect(await askBoth()).toEqual({ ok: false, spent: true });
  });
});

/** Microsoft's list: a row for each remembered account, then the one for another account. */
const list = (...shown: string[]) =>
  `<h1>Pick an account</h1>${[...shown, "Use another account"]
    .map((text) => `<div role="button" tabindex="0"><div>${text}</div></div>`)
    .join("")}`;

describe("the only account a list shows (ADR 0028 amendment of 2026-12-25)", () => {
  const askList = (waitMs?: number) => ask(accounts, waitMs, true);

  it("picks the one item whose username it equals, once per document", async () => {
    document.body.innerHTML = list("Synthetic Name<br>B@Example.com<br>Signed in");
    expect(await askList()).toEqual({ ok: true, index: 1 });
    document.body.innerHTML = list("a@example.com");
    expect(await askList()).toEqual({ ok: false, spent: true });
  });

  it.each([
    ["two accounts", ["a@example.com", "b@example.com"]],
    ["another account the vault lacks", ["a@example.com", "c@example.com"]],
    ["another, masked one", ["a@example.com", "c***@example.com"]],
    ["one address twice", ["a@example.com", "a@example.com"]],
    ["a masked one", ["a***@example.com"]],
    ["one the vault lacks", ["c@example.com"]],
    ["none", []],
  ])("picks none where it lists %s", async (_name, shown) => {
    document.body.innerHTML = list(...shown);
    expect(await askList()).toEqual({ ok: false, spent: true });
  });

  const row = (text: string, attributes = "") =>
    `<div role="button" tabindex="0" ${attributes}><div>${text}</div></div>`;

  it.each([
    ["a phone number", row("+1 555 0100")],
    ["a plain username", row("synthetic-user")],
    ["a name and a kind of account", row("Synthetic Name<br>Personal account")],
    ["an account signed out by the site", row("c@example.com", 'aria-disabled="true"')],
    ["words of an action and a phone number", row("New User<br>+1 555 010 100")],
    ["a display name of such words", row("管理ユーザー")],
    ["an action beside its phone number", row("+1 555 010 100 <a>Remove account</a>")],
    ["an action and its address", row("c@example.com<br>Switch account", 'aria-disabled="true"')],
    [
      "an address in a disabled button",
      "<ul><li><button disabled>c@example.com</button></li></ul>",
    ],
    [
      "an address in a link elsewhere",
      '<p><a href="https://other.example/x">c@example.com</a></p>',
    ],
    [
      "a name directly before its address",
      "<ul><li><button disabled><span>山田太郎</span><span>c@example.com</span></button></li></ul>",
    ],
    ["an address of other letters", "<ul><li><button disabled>jörg@example.com</button></li></ul>"],
    [
      "an address laid out in two parts",
      `<ul><li><button disabled style="display:flex"><span>c</span><span>@example.com</span></button></li></ul>`,
    ],
    ["an address read in part", "<ul><li><button disabled>o'a@example.com</button></li></ul>"],
    ["an address split over elements", row("c<b>@</b>example<i>.com</i>")],
  ])("picks none where another row shows %s", async (_name, other) => {
    document.body.innerHTML = list("a@example.com") + other;
    expect(await askList()).toEqual({ ok: false, spent: true });
  });

  it("counts no action, heading or link of the page as an account", async () => {
    document.body.innerHTML = `<div role="heading">Pick an account</div>
      ${row("a@example.com")}${row("Remove an account")}${row("別のアカウントを使用する")}
      ${row("c@example.com", "hidden")}<div>Choose the account to go on with</div>
      <a href="#terms">Terms of use</a>
      <a href="mailto:help@example.com" tabindex="0">help@example.com</a> <a href="#x">@example</a>`;
    document.body.innerHTML = `<div tabindex="0">${document.body.innerHTML}</div>`;
    expect(await askList()).toEqual({ ok: true, index: 0 });
  });

  it("picks none where the person clicks while it waits", async () => {
    document.body.innerHTML = `${list("a@example.com")}<p id="spot">Synthetic text</p>`;
    expect(await askList(100)).toBeUndefined();
    await userEvent.click(document.querySelector("#spot")!);
    expect(await askList()).toEqual({ ok: false, spent: true });
  });

  it("picks none where its own address is read in part", async () => {
    document.body.innerHTML = list("o'a@example.com");
    expect(await askList()).toEqual({ ok: false, spent: true });
  });

  it("waits for a row that comes later", async () => {
    document.body.innerHTML = list("a@example.com");
    setTimeout(() => {
      document.body.innerHTML = list("a@example.com", "b@example.com");
    }, 700);
    expect(await askList()).toEqual({ ok: false, spent: true });
  });

  it("picks none on a page that keeps changing", async () => {
    document.body.innerHTML = list("a@example.com");
    const ticks = setInterval(() => document.body.append(document.createElement("i")), 300);
    expect(await askList(2_100)).toEqual({ ok: false, spent: true });
    clearInterval(ticks);
  });

  it.each([
    ["shows a sign-in form", () => document.body.insertAdjacentHTML("beforeend", page(""))],
    ["moves to another path", () => history.pushState(null, "", "/next")],
  ])("picks none where the page %s while it waits", async (_name, change) => {
    const { href } = location;
    document.body.innerHTML = list("a@example.com");
    expect(await askList(100)).toBeUndefined();
    change();
    expect(await askList()).toMatchObject({ ok: false });
    history.replaceState(null, "", href);
  });

  it("picks none once anyone acted in the page", async () => {
    document.body.innerHTML = list("a@example.com");
    stopSiteValues(window);
    expect(await askList()).toEqual({ ok: false, spent: true });
  });
});
