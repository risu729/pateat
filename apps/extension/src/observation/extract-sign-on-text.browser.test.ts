import { afterEach, describe, expect, it } from "vitest";
import { extractLoginObservation } from "./extract-login";

const read = (body: string, signOn = true) => {
  document.body.innerHTML = body;
  const result = extractLoginObservation(document, [], signOn);
  if (!result.ok) throw new Error(result.reason);
  return result.observation;
};
const form = `<form>
  <label>Username <input name="username" autocomplete="username"></label>
  <label>Password <input type="password" name="password"></label>
  <button type="button">Login</button>
  <h3>Login with your campus ID:</h3><button type="button">Student Login</button></form>`;
afterEach(() => {
  document.body.innerHTML = "";
});

describe("what a login page says of its buttons (ADR 0085, amended 2026-12-25)", () => {
  // The housing portal of a university, whose text stands in a notice above the form.
  const portal = `<main><div class="alert"><h3> </h3><div>
      <p>Click on <strong>Student Login</strong> at the bottom of the page to log in using Campus single sign-on (SSO)</p>
      <p>Not registered? Please enter your portal email and password below</p></div></div>
    ${form}</main>
    <footer><p>Campus single sign-on help: 0123456789</p></footer>`;
  it("is read from the whole page but its header, navigation and footer", () => {
    expect(read(portal).nearButtons).toEqual([
      "Click on Student Login at the bottom of the page to log in using Campus single sign-on (SSO)",
    ]);
  });
  it("is left out of every other description of the page", () => {
    expect(read(portal, false).nearButtons).toBeUndefined();
  });
  it("hides numbers and addresses, and never reads a field, a live region or hidden text", () => {
    const { nearButtons } = read(`<p>SSO for student 12 (taro@example.test)</p>
      <p role="alert">SSO of taro failed</p><p hidden>SSO hidden</p>
      <textarea>SSO typed</textarea>${form}`);
    expect(nearButtons).toEqual(["SSO for student [number] ([email])"]);
  });
  it("holds at most three such texts", () => {
    const { nearButtons } = read(
      ["one", "two", "three", "four"].map((name) => `<p>SSO ${name}</p>`).join("") + form,
    );
    expect(nearButtons).toHaveLength(3);
  });
});
