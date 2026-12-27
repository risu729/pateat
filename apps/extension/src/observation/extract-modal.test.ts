import type { LoginObservation } from "@pateat/contracts";
import { afterEach, describe, expect, it, vi } from "vitest";
import { findTargets } from "../page/targets";
import { extractLoginObservation } from "./extract";

/** Closed shadow roots, which a content script reaches through `dom.openOrClosedShadowRoot`. */
const closedRoots = vi.hoisted(() => new WeakMap<Element, ShadowRoot>());
vi.mock("wxt/browser", () => ({
  browser: {
    dom: {
      openOrClosedShadowRoot: (element: HTMLElement) =>
        closedRoots.get(element) ?? element.shadowRoot,
    },
  },
}));

// Synthetic pages modelled on a password re-check over a signed-in settings page (#1666,
// 2026-12-09: a modal with "Verify your password", one password field, "Forgot
// password?", "Cancel", a "Continue" disabled until the field is typed in, and an X close
// icon; the site's markup could not be read, so each variant is a hypothesis of it).
const settings = `<main><h1>Account settings</h1>
  <button>Change</button><button>Change</button>
  <button>Email address</button><button>Phone Number</button>
  <button aria-label="More"><svg width="16" height="16"></svg></button></main>`;
const close = `<button aria-label="Close"><svg width="16" height="16"></svg></button>`;
const recheck = `<h2>Verify your password</h2>
  <label for="pw">Password *</label><input id="pw" type="password">
  <a href="/password">Forgot password?</a>
  <button type="button">Cancel</button><button type="button" disabled>Continue</button>`;

afterEach(() => {
  document.body.innerHTML = "";
});

const extract = () => {
  const result = extractLoginObservation();
  if (!result.ok) throw new Error(`no observation: ${result.reason}`);
  return result;
};
const controls = (observation: LoginObservation) =>
  observation.candidates.map(({ role, target }) => [role, target]);
/** A `<dialog>` of `html` opened with `showModal()`, in `root` or the document's body. */
const modal = (html: string, root: Document | ShadowRoot = document) => {
  const dialog = document.createElement("dialog");
  dialog.innerHTML = html;
  (root instanceof Document ? root.body : root).append(dialog);
  dialog.showModal();
  return dialog;
};
const recheckControls = (cancel = "text", go = "text") => [
  ["button", { by: "accessible-name", value: "Close" }],
  ["password", { by: "id", value: "pw" }],
  ["button", { by: cancel, value: "Cancel" }],
  ["button", { by: go, value: "Continue" }],
];

describe("a modal that asks for the password again over a signed-in page (#1666)", () => {
  it("describes the modal alone, so the page behind it never marks it incomplete", () => {
    // Without a modal, every control outside a form counts for the fields outside one,
    // and the settings page's repeated "Change" names no button alone.
    document.body.innerHTML = `${settings}<div>${close}${recheck}</div>`;
    expect(extract()).toMatchObject({
      observation: { complete: false },
      gap: "unlocated-button",
      gapDetail: "required.shared.formless",
    });
    for (const open of [
      () => modal(`${close}${recheck}`),
      () => {
        document.body.insertAdjacentHTML(
          "beforeend",
          `<div role="dialog" aria-modal="true">${close}${recheck}</div>`,
        );
      },
    ]) {
      document.body.innerHTML = settings;
      open();
      const result = extract();
      expect(result.gap).toBeUndefined();
      expect(result.observation.complete).toBe(true);
      expect(controls(result.observation)).toEqual(recheckControls());
    }
  });

  it("reads a dialog component's slotted content and shadow controls as the modal's", () => {
    for (const mode of ["open", "closed"] as const) {
      // Not right under the body, where a closed root on an undefined element would be
      // another extension's overlay (ADR 0070).
      document.body.innerHTML = `${settings}<div><x-modal><h2>Verify your password</h2>
        <x-input id="field"></x-input><x-button id="cancel">Cancel</x-button>
        <x-button id="go" disabled>Continue</x-button></x-modal></div>`;
      document.querySelector("#field")!.attachShadow({
        mode: "open",
      }).innerHTML = `<label for="pw">Password *</label><input id="pw" type="password">`;
      for (const host of document.querySelectorAll("x-button"))
        host.attachShadow({
          mode: "open",
        }).innerHTML = `<button ${host.hasAttribute("disabled") ? "disabled" : ""}><slot></slot></button>`;
      const component = document.querySelector("x-modal")!;
      const root = component.attachShadow({ mode });
      if (mode === "closed") closedRoots.set(component, root);
      modal(`<header>${close}</header><slot></slot>`, root);
      const result = extract();
      expect(result.observation.complete, mode).toBe(true);
      expect(controls(result.observation), mode).toEqual(recheckControls());
    }
  });

  it("names the modal's buttons within it when the page behind shows the same texts", () => {
    document.body.innerHTML = `${settings}<div><button>Cancel</button><button>Continue</button></div>`;
    const dialog = modal(`${close}${recheck}`);
    const result = extract();
    expect(result.observation.complete).toBe(true);
    expect(controls(result.observation)).toEqual(
      recheckControls("password-form-text", "password-form-text"),
    );
    const go = { by: "password-form-text", value: "Continue" } as const;
    expect(findTargets(document, go)).toEqual([dialog.querySelector("[disabled]")]);
    // Once the modal closes, the button behind never stands in for it.
    dialog.close();
    expect(findTargets(document, go)).toEqual([]);
  });

  it("leaves out a modal laid over the one that asks for the password", () => {
    document.body.innerHTML = settings;
    const dialog = modal(`${close}${recheck}`);
    dialog.insertAdjacentHTML(
      "beforeend",
      `<div role="dialog" aria-modal="true"><button>Help</button><button>Change</button></div>`,
    );
    const result = extract();
    expect(result.observation.complete).toBe(true);
    expect(controls(result.observation)).toEqual(recheckControls());
  });

  it("leaves the page as it is behind a modal that asks for no password", () => {
    document.body.innerHTML = `${settings}<div>${recheck}</div>`;
    modal(`<input id="email" type="email"><button>Subscribe</button>`);
    expect(extract()).toMatchObject({
      observation: { complete: false },
      gap: "unlocated-button",
      gapDetail: "required.shared.formless",
    });
  });
});

// Modelled on KrisFlyer's home page of 2026-12-27: no form, role or `aria-modal`, and the
// dialog inside the header, beside the button that opens it. Its radio buttons are drawn by
// the page over transparent inputs (their absence from the log as unsupported controls).
describe("a sign-in in a layer drawn over the whole page (ADR 0072 amendment of 2026-12-27)", () => {
  const cover = "position:fixed;left:0;top:0;width:100%;height:100%;z-index:80";
  const page = (style: string, more = "") => {
    document.body.innerHTML = `<div id="header"><nav>
      <button type="button" aria-label="Log in to access your account">LOG IN</button></nav>
      <light-box><div style="${style}"><div role="none" style="height:100%"><div>
        <label><input type="radio" style="opacity:0" name="login-type" checked>KrisFlyer</label>
        <label><input type="radio" style="opacity:0" name="login-type">HighFlyer</label>
        <input type="text" name="member"><input type="password" name="password">
        <label><input type="checkbox">Remember me</label><a href="/reset">Reset Password</a>
        <button type="submit">LOG IN</button></div></div></div></light-box></div>
      <main><button>Search</button><button>View all</button><button>View all</button></main>${more}`;
  };
  const go = { by: "password-form-text", value: "LOG IN" } as const;

  it("describes the layer alone, and names its button within it", () => {
    page(cover);
    const result = extract();
    expect(result.gap).toBeUndefined();
    expect(result.observation.complete).toBe(true);
    expect(controls(result.observation)).toEqual([
      ["text", { by: "name", value: "member" }],
      ["password", { by: "name", value: "password" }],
      ["button", go],
    ]);
    expect(findTargets(document, go)).toEqual([document.querySelector("[type=submit]")]);
  });

  it.each([
    ["is no fixed layer", cover.replace("fixed", "absolute")],
    ["leaves a part of the page free", cover.replace("height:100%", "height:60%")],
    ["lets clicks through to the page", `${cover};pointer-events:none`],
    ["is hidden", `${cover};visibility:hidden`],
  ])("names nothing within one that %s", (_name, style) => {
    page(style);
    expect(findTargets(document, go)).toEqual([]);
    const result = extractLoginObservation();
    expect(result.ok && result.observation.complete).toBe(false);
  });

  it("names nothing within one that another layer covers", () => {
    page(cover, `<div style="${cover.replace("80", "90")}">Cookies</div>`);
    expect(findTargets(document, go)).toEqual([]);
  });

  const fields = `<input type="text" name="member"><input type="password" name="password">`;
  const signIn = [
    ["text", { by: "name", value: "member" }],
    ["password", { by: "name", value: "password" }],
    ["button", { by: "text", value: "Log in" }],
  ];

  it("keeps a button drawn beside or over the layer, which a person can press", () => {
    document.body.innerHTML = `<button>Behind</button>
      <main style="position:fixed;inset:0">${fields}</main>
      <footer style="position:fixed;left:0;right:0;bottom:0"><button>Log in</button></footer>`;
    const result = extract();
    expect(result.observation.complete).toBe(true);
    expect(controls(result.observation)).toEqual(signIn);
  });

  it("reads an app whose whole page is one fixed element as any other page", () => {
    document.body.innerHTML = `<div style="position:fixed;inset:0;overflow:auto">
      <button>Help</button>${fields}<button>Log in</button></div>`;
    const result = extract();
    expect(result.observation.complete).toBe(true);
    expect(controls(result.observation)).toEqual([
      ["button", { by: "text", value: "Help" }],
      ...signIn,
    ]);
  });

  it("counts no layer while a modal dialog is open in or over it", () => {
    document.body.innerHTML = `<div style="position:fixed;inset:0">${fields}<button>Log in</button>
      <div role="dialog" aria-modal="true" style="position:fixed;inset:0">
        <input type="text" name="code"><button>Verify</button></div></div>`;
    expect(controls(extract().observation)).toEqual([
      ...signIn,
      ["text", { by: "name", value: "code" }],
      ["button", { by: "text", value: "Verify" }],
    ]);
  });

  it.each(["open", "closed"] as const)("finds a layer in an %s shadow tree", (mode) => {
    const attach = (host: Element, html: string) => {
      const root = host.attachShadow({ mode });
      if (mode === "closed") closedRoots.set(host, root);
      root.innerHTML = html;
      return root;
    };
    const header = `<header><button aria-label="Log in to your account">LOG IN</button></header>`;
    const inside = `${fields}<button type="submit">LOG IN</button>`;
    // The layer with its fields in the shadow tree, then the fields slotted into its layer.
    document.body.innerHTML = `${header}<div><x-login></x-login></div>`;
    const root = attach(
      document.querySelector("x-login")!,
      `<div style="${cover}">${inside}</div>`,
    );
    expect(extract().observation.complete).toBe(true);
    expect(findTargets(document, go)).toEqual([root.querySelector("[type=submit]")]);
    document.body.innerHTML = `${header}<div><x-login>${inside}</x-login></div>`;
    attach(document.querySelector("x-login")!, `<div style="${cover}"><slot></slot></div>`);
    expect(extract().observation.complete).toBe(true);
    expect(findTargets(document, go)).toEqual([document.querySelector("[type=submit]")]);
  });

  it("stays incomplete with two buttons of the text in one layer", () => {
    page(cover);
    document
      .querySelector("[type=submit]")!
      .insertAdjacentHTML("afterend", "<button>LOG IN</button>");
    expect(findTargets(document, go)).toHaveLength(2);
    expect(extract()).toMatchObject({
      observation: { complete: false },
      gapDetail: "required.shared.formless.modal",
    });
  });
});

describe("the log's detail of a login form's button without a locator (#1666)", () => {
  it.each([
    // An icon button may be the form's only, script-run submit.
    [
      `<form><input id="pw" type="password"><button type="button"><svg width="16" height="16"></svg></button></form>`,
      "icon.unnamed",
      false,
    ],
    // A button with text that a second one of the form repeats, with no submit before it.
    [
      `<form><input id="pw" type="password"><button type="button">Next</button><button type="button">Next</button></form>`,
      "plain.shared",
      false,
    ],
    // A submit whose text redaction would change, disabled until the field is typed in.
    [
      `<form><input id="pw" type="password"><button disabled>taro@example.com</button></form>`,
      "required.unread.disabled",
      false,
    ],
    // A textless submit beside the modal's located one, in the modal's form.
    [
      `<form><button><svg width="16" height="16"></svg></button><input id="pw" type="password"><button>Continue</button></form>`,
      "required.unnamed.modal",
      true,
    ],
  ] as const)("%s", (html, detail, inModal) => {
    if (inModal) modal(html);
    else document.body.innerHTML = html;
    expect(extract()).toMatchObject({ gap: "unlocated-button", gapDetail: detail });
  });

  it("marks a button inside a shadow tree, the first of its kind in the page's order", () => {
    document.body.innerHTML = `<x-button></x-button><input id="pw" type="password"><button>Next</button>`;
    document
      .querySelector("x-button")!
      .attachShadow({ mode: "open" }).innerHTML = `<button>Next</button>`;
    expect(extract()).toMatchObject({
      gap: "unlocated-button",
      gapDetail: "required.shared.shadow.formless",
    });
  });
});
