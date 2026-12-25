import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  entryElementRefusal,
  entryHosts,
  entryHref,
  entryRefusal,
  linkUrl,
  renderedControlText,
  showsSignUp,
} from "./entry";

// Runs in Chromium (vitest browser mode) so layout and visibility are real. Synthetic
// hosts only.
let path: string;
beforeEach(() => {
  path = location.pathname + location.search;
});
afterEach(() => {
  for (const base of document.querySelectorAll("base")) base.remove();
  history.replaceState(null, "", path);
  document.body.innerHTML = "";
});
const first = <T extends Element>(selector: string) => document.querySelector<T>(selector)!;

describe("linkUrl", () => {
  it("returns nothing for an invalid href and uses the browser's resolved relative href", () => {
    const link = document.createElement("a");
    link.href = "https://[";
    expect(linkUrl(link)).toBeUndefined();
    const base = document.createElement("base");
    base.href = "https://entry.example/account/";
    document.head.append(base);
    link.href = "signin";
    expect(linkUrl(link)?.href).toBe("https://entry.example/account/signin");
  });
});

describe("entryHosts", () => {
  it("lists the hosts the page's query and its navigating links name, once each", () => {
    history.replaceState(
      null,
      "",
      `${location.pathname}?return_to=%2Fbookmarks&ref=https%3A%2F%2Fref.example%2F`,
    );
    document.body.innerHTML = `
      <a href="https://accounts.synthetic.example/login?next=%2F%2Fevil.example%2F">Login</a>
      <a href="https://accounts.synthetic.example/signup">Create account</a>
      <a href="javascript:void 0">Script</a>
      <a>No href</a>
      <a href="https://other.example/">Other</a>`;
    expect(entryHosts(document)).toEqual([
      location.hostname,
      "ref.example",
      "accounts.synthetic.example",
      "evil.example",
      "other.example",
    ]);
  });
});

describe("entryElementRefusal", () => {
  it.each([
    [`<a id="t" href="https://accounts.synthetic.example/login">Login</a>`, undefined],
    [
      `<a id="t" href="https://accounts.synthetic.example/login" target="_self">Login</a>`,
      undefined,
    ],
    [
      `<a id="t" href="https://accounts.synthetic.example/login" target=" _SELF ">Login</a>`,
      undefined,
    ],
    [
      `<a id="t" href="https://accounts.synthetic.example/login" target="_blank">Login</a>`,
      "new-window",
    ],
    [
      `<a id="t" href="https://accounts.synthetic.example/login" target="_top">Login</a>`,
      "new-window",
    ],
    [`<button id="t">Login</button>`, "not-link"],
    [`<a id="t">Login</a>`, "not-link"],
    [`<a id="t" href="javascript:void 0">Login</a>`, "script-link"],
    [`<a id="t" href="#" onclick="return false">Login</a>`, "script-link"],
    [`<a id="t" href="https://accounts.synthetic.example/login" hidden>Login</a>`, "hidden"],
    [
      `<a id="t" href="https://accounts.synthetic.example/login" style="visibility: hidden">Login</a>`,
      "hidden",
    ],
    [
      `<a id="t" href="https://accounts.synthetic.example/login"><img alt="Login" src="data:," width="16" height="16"></a>`,
      "no-text",
    ],
    [`<a id="t" href="JavaScript:void 0">Login</a>`, "script-link"],
    [`<a id="t" href=" javascript:void 0">Login</a>`, "script-link"],
    [`<a id="t" href="java&#9;script:void 0">Login</a>`, "script-link"],
    [
      `<a id="t" href="https://accounts.synthetic.example/login" style="opacity: 0">Login</a>`,
      "hidden",
    ],
    [
      `<div style="display: none"><a id="t" href="https://accounts.synthetic.example/login">Login</a></div>`,
      "hidden",
    ],
    [
      `<div inert><a id="t" href="https://accounts.synthetic.example/login">Login</a></div>`,
      "hidden",
    ],
    [
      `<div aria-hidden="true"><a id="t" href="https://accounts.synthetic.example/login">Login</a></div>`,
      "hidden",
    ],
    [
      `<details><summary>Menu</summary><a id="t" href="https://accounts.synthetic.example/login">Login</a></details>`,
      "hidden",
    ],
    [
      `<a id="t" href="https://accounts.synthetic.example/login" aria-label="Login"><svg width="10" height="10"></svg></a>`,
      "no-text",
    ],
    [
      `<a id="t" href="https://accounts.synthetic.example/login"><span hidden>Login</span>&nbsp;</a>`,
      "no-text",
    ],
    // An empty target is refused too: only a missing one or `_self` keeps the press in the tab.
    [`<a id="t" href="https://accounts.synthetic.example/login" target="">Login</a>`, "new-window"],
    [
      `<a id="t" href="https://accounts.synthetic.example/login" target="_parent">Login</a>`,
      "new-window",
    ],
  ])("%s", (html, refusal) => {
    document.body.innerHTML = html;
    expect(entryElementRefusal(first("#t"))).toBe(refusal);
  });
});

describe("entryRefusal of a button (ADR 0031 amendment of 2026-12-25)", () => {
  it.each([
    [`<button id="t" type="button">Sign in</button>`, undefined],
    // Without a form to submit, the default `type="submit"` only runs the page's script.
    [`<button id="t">Sign in</button>`, undefined],
    [`<form><button id="t" type="button">Sign in</button></form>`, undefined],
    [`<input id="t" type="button" value="Sign in">`, undefined],
    [`<div id="t" role="button" tabindex="0">Sign in</div>`, undefined],
    [`<a id="t" href="javascript:void 0">Sign in</a>`, undefined],
    [`<a id="t" role="button">Sign in</a>`, undefined],
    [`<form><button id="t">Sign in</button></form>`, "submits"],
    [`<form id="f"></form><button id="t" form="f">Sign in</button>`, "submits"],
    [`<form><input id="t" type="submit" value="Sign in"></form>`, "submits"],
    [`<form><button id="t" type="reset">Sign in</button></form>`, "submits"],
    [`<form><div id="t" role="button" tabindex="0">Sign in</div></form>`, "submits"],
    [`<form><a id="t" href="javascript:void 0">Sign in</a></form>`, "submits"],
    [`<a href="https://other.example/"><button id="t">Sign in</button></a>`, "not-link"],
    [`<button id="t" disabled>Sign in</button>`, "disabled"],
    [`<fieldset disabled><button id="t">Sign in</button></fieldset>`, "disabled"],
    [`<button id="t" aria-disabled="true">Sign in</button>`, "disabled"],
    [`<button id="t" hidden>Sign in</button>`, "hidden"],
    [`<button id="t" style="opacity: 0">Sign in</button>`, "hidden"],
    [`<button id="t" aria-label="Sign in"><svg width="9" height="9"></svg></button>`, "no-text"],
    [`<a id="t" href="javascript:void 0" target="_blank">Sign in</a>`, "new-window"],
    [`<a id="t" href="javascript:void 0" download>Sign in</a>`, "download"],
    // A link that follows its `href` keeps the link's rules, and other elements are neither.
    [`<a id="t" href="https://a.example/login">Sign in</a>`, undefined],
    [`<a id="t" href="https://a.example/login" target="_blank">Sign in</a>`, "new-window"],
    [`<p id="t">Sign in</p>`, "not-link"],
  ])("%s", (html, refusal) => {
    document.body.innerHTML = html;
    expect(entryRefusal(first("#t"))).toBe(refusal);
  });

  it("refuses a submit button of a component inside a form", () => {
    document.body.innerHTML = `<form><div id="host"></div></form>`;
    const root = first("#host").attachShadow({ mode: "open" });
    root.innerHTML = `<button>Sign in</button><button type="button">Sign in</button>`;
    expect([...root.querySelectorAll("button")].map(entryRefusal)).toEqual(["submits", undefined]);
  });

  it("refuses a script link that the document's base leads elsewhere", () => {
    document.body.innerHTML = `<a id="t" href="#" role="button">Sign in</a>`;
    expect(entryRefusal(first("#t"))).toBeUndefined();
    const base = document.createElement("base");
    base.href = "https://other.example/";
    document.head.append(base);
    expect(entryRefusal(first("#t"))).toBe("script-link");
  });

  it("names a destination for a link only", () => {
    document.body.innerHTML = `<a id="l" href="https://a.example/login">A</a>
      <a id="s" href="javascript:void 0">B</a><button id="b">C</button>`;
    expect(["#l", "#s", "#b"].map((id) => entryHref(first(id)))).toEqual([
      "https://a.example/login",
      undefined,
      undefined,
    ]);
  });
});

describe("entryElementRefusal with a document's `<base target>`", () => {
  const withBase = (target: string) => {
    const base = document.createElement("base");
    base.target = target;
    document.head.append(base);
  };

  it.each([
    ["_blank", `<a id="t" href="https://accounts.synthetic.example/login">Login</a>`, "new-window"],
    ["_top", `<a id="t" href="https://accounts.synthetic.example/login">Login</a>`, "new-window"],
    ["", `<a id="t" href="https://accounts.synthetic.example/login">Login</a>`, "new-window"],
    ["_self", `<a id="t" href="https://accounts.synthetic.example/login">Login</a>`, undefined],
    [
      "_blank",
      `<a id="t" href="https://accounts.synthetic.example/login" target="_self">Login</a>`,
      undefined,
    ],
  ])("refuses by a base target of %j unless the link names its own", (target, html, refusal) => {
    withBase(target);
    document.body.innerHTML = html;
    expect(entryElementRefusal(first("#t"))).toBe(refusal);
  });

  it("reads only the first base element with a target", () => {
    const plain = document.createElement("base");
    document.head.append(plain);
    withBase("_blank");
    withBase("_self");
    document.body.innerHTML = `<a id="t" href="https://accounts.synthetic.example/login">Login</a>`;
    expect(entryElementRefusal(first("#t"))).toBe("new-window");
  });
});

describe("entryElementRefusal for a download or an empty box", () => {
  it("finds the link's own box empty when its only child floats or is positioned", () => {
    document.body.innerHTML = `<a id="f" href="/x"><span style="float: left">Login</span></a><div style="position: relative; height: 40px"><a id="p" href="/x"><span style="position: absolute">Login</span></a></div>`;
    for (const id of ["#f", "#p"]) {
      const box = first(id).getBoundingClientRect();
      expect(box.width * box.height).toBe(0);
    }
  });

  it.each([
    [`<a id="t" href="https://accounts.synthetic.example/login" download>Login</a>`, "download"],
    [
      `<a id="t" href="https://accounts.synthetic.example/login" download="login.html">Login</a>`,
      "download",
    ],
    [
      `<a id="t" href="https://accounts.synthetic.example/login" style="display: block; width: 0; height: 0; overflow: hidden">Login</a>`,
      "hidden",
    ],
    [
      `<a id="t" href="https://accounts.synthetic.example/login" style="display: inline-block; width: 0; overflow: hidden">Login</a>`,
      "hidden",
    ],
    // The link's own box is empty, but its only child shows and takes the click.
    [
      `<a id="t" href="https://accounts.synthetic.example/login"><span style="float: left">Login</span></a>`,
      undefined,
    ],
    [
      `<div style="position: relative; height: 40px"><a id="t" href="https://accounts.synthetic.example/login"><span style="position: absolute; top: 0; left: 0">Login</span></a></div>`,
      undefined,
    ],
  ])("%s", (html, refusal) => {
    document.body.innerHTML = html;
    expect(entryElementRefusal(first("#t"))).toBe(refusal);
  });
});

describe("renderedControlText", () => {
  it("reads rendered text, an input's value, and never an image's alt", () => {
    document.body.innerHTML = `
      <a id="a" href="/x">  Log
        in <img alt="icon" src="data:,"></a>
      <input id="b" type="submit" value="Sign in">
      <input id="c" type="image" alt="Sign in" src="data:,">
      <a id="d" href="/x"><img alt="Sign in" src="data:,"></a>`;
    expect(renderedControlText(first("#a"))).toBe("Log in");
    expect(renderedControlText(first("#b"))).toBe("Sign in");
    expect(renderedControlText(first("#c"))).toBeUndefined();
    expect(renderedControlText(first("#d"))).toBeUndefined();
  });
});

describe("showsSignUp", () => {
  it.each([
    [
      "a sign-in form",
      `<form><input autocomplete="username"><input type="password" autocomplete="current-password"></form>`,
      false,
    ],
    [
      "a lone new-password field",
      `<form><input autocomplete="username"><input type="password" autocomplete="new-password"></form>`,
      false,
    ],
    [
      "a new password beside its confirmation",
      `<form><input type="password" autocomplete="new-password"><input type="password"></form>`,
      true,
    ],
    [
      "two password fields in one form",
      `<form><input type="password"><input type="password"></form>`,
      true,
    ],
    [
      "two password fields outside any form",
      `<input type="password"><input type="password">`,
      true,
    ],
    [
      "one password field in each of two forms",
      `<form><input type="password"></form><form><input type="password"></form>`,
      false,
    ],
    [
      "a hidden confirmation field",
      `<form><input type="password" autocomplete="new-password"><input type="password" hidden></form>`,
      false,
    ],
    [
      "a new password shown as text, in capitals, beside a password field",
      `<form><input type="text" autocomplete="New-Password"><input type="password"></form>`,
      true,
    ],
    [
      "two password fields joined to one form by its `form` attribute",
      `<form id="f"></form><input type="password" form="f"><input type="password" form="f">`,
      true,
    ],
    [
      "a sectioned new password beside a confirmation not displayed",
      `<form><input type="password" autocomplete="section-a new-password"><input type="password" style="display: none"></form>`,
      false,
    ],
  ])("%s", (_label, html, expected) => {
    document.body.innerHTML = html;
    expect(showsSignUp(document)).toBe(expected);
  });
});
