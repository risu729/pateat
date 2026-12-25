import { afterEach, describe, expect, it } from "vitest";
import { signInOffer } from "../login/sso-entry-label";
import { MAX_SSO_CONTROLS, ssoControlsResultSchema } from "../login/sso-operation-wire";
import * as v from "valibot";
import { extractSsoControls } from "./extract-sso-controls";

const form = `<form><label>Email <input name="email"></label>
  <label>Password <input type="password" name="password"></label>
  <button type="submit">Log in</button></form>`;
const read = (body: string) => {
  document.body.innerHTML = body;
  return v.parse(ssoControlsResultSchema, extractSsoControls(document));
};
const offered = (body: string, label: string) =>
  read(body).controls.some((control) =>
    [control.label, control.name, ...(control.hints ?? [])].some(
      (text) => text && signInOffer(text, label, undefined),
    ),
  );
afterEach(() => {
  document.body.innerHTML = "";
});

describe("the buttons and links a page shows", () => {
  it("holds links outside the login form, and more than four buttons beside it", () => {
    const providers = ["Google", "Apple", "GitHub", "Facebook", "Microsoft", "Steam"];
    const body = `${providers.map((name) => `<button type="button">Continue with ${name}</button>`).join("")}
      ${form}<nav><a href="/auth/line">LINEでログイン</a></nav>`;
    for (const name of [...providers, "LINE"]) expect(offered(body, name)).toBe(true);
    expect(offered(body, "Yahoo")).toBe(false);
  });
  it("holds a button far from the login form", () => {
    expect(
      offered(
        `<main>${form}</main><div style="height:3000px"></div><footer><section><div><div role="button" tabindex="0">Sign in with Steam</div></div></section></footer>`,
        "Steam",
      ),
    ).toBe(true);
  });
  it.each([
    `<a href="/auth/1"><img alt="Google" src="data:," width="20" height="20"></a>`,
    `<button type="button" aria-label="Sign in with Google"><svg width="20" height="20"></svg></button>`,
    `<button type="button" class="btn-google"><svg width="20" height="20"></svg></button>`,
  ])("names a control shown as a picture: %s", (control) => {
    expect(offered(form + control, "Google")).toBe(true);
  });
  it("takes no provider from the class of a control with a text", () => {
    const body = `<form><input type="password"><button class="login-button flex space-x-2 line-clamp-1">Log in</button></form>`;
    expect(offered(body, "X")).toBe(false);
    expect(offered(body, "LINE")).toBe(false);
  });
  it.each([
    [`<a href="#" role="button">Sign in with a passkey</a>`, "button"],
    [`<a href="javascript:;">Sign in with a passkey</a>`, "button"],
    [`<a href="/passkey">Sign in with a passkey</a>`, "link"],
  ])("gives a script link the role the login description does: %s", (control, role) => {
    expect(read(form + control).controls.at(-1)).toMatchObject({ role });
  });
  it("leaves out a control the page does not show", () => {
    expect(
      offered(`${form}<button hidden type="button">Continue with Google</button>`, "Google"),
    ).toBe(false);
  });
  it("reads a control in an open shadow root", () => {
    document.body.innerHTML = `${form}<div id="host"></div>`;
    document.querySelector("#host")!.attachShadow({ mode: "open" }).innerHTML =
      "<button>Continue with Google</button>";
    expect(extractSsoControls(document).controls.map(({ label }) => label)).toContain(
      "Continue with Google",
    );
  });
  it("says when the page shows more than it reads", () => {
    const links = (count: number) =>
      Array.from({ length: count }, (_, at) => `<a href="/${at}">Page ${at}</a>`).join("");
    expect(read(links(MAX_SSO_CONTROLS)).complete).toBe(true);
    const more = read(links(MAX_SSO_CONTROLS + 1));
    expect(more.complete).toBe(false);
    expect(more.controls).toHaveLength(MAX_SSO_CONTROLS);
  });
});
