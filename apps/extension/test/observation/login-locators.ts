import { describe, expect, it } from "vitest";
import type { LoginTarget } from "@pateat/contracts";
import { findTargets } from "../../src/page/targets";
import { extractLoginObservation } from "../../src/observation/extract";
import type { ObservationTestContext } from "./context";

export function registerLoginLocators({
  page,
  observe,
  summary,
}: Pick<ObservationTestContext, "page" | "observe" | "summary">) {
  it("locates a field by name when the ID is missing, duplicated or unusable, then by test ID", () => {
    page(
      `<form id="f"><input id="dup" name="user"><input id="dup" name="other" data-testid="t-other">
        <input id="has space" name="pin"><input id="has space" data-testid="t-code">
        <input data-testid="t-note">
        <button id="go">Go</button></form>`,
    );
    expect(summary(observe()).map((candidate) => candidate.target)).toEqual([
      { by: "name", value: "user" },
      { by: "name", value: "other" },
      { by: "name", value: "pin" },
      { by: "test-id", value: "t-code" },
      { by: "test-id", value: "t-note" },
      { by: "id", value: "go" },
    ]);
  });

  it("locates a field by a name a hidden copy of its form shares (ADR 0037 amendment of 2026-10-22)", () => {
    // A card site's login (2026-10-21, #832): a closed additional-check dialog copies the
    // form's fields under the same names, and the visible names hold numbers.
    page(
      `<form id="f"><dl><dt>ID</dt><dd><input type="text" name="webId" autocomplete="off"
          placeholder="ID（4～30桁）"></dd></dl>
        <dl><dt>パスワード</dt><dd><input type="password" name="webPassword" autocomplete="off"
          placeholder="パスワード（4～30桁）"></dd></dl>
        <input id="submit1" type="submit" value="ログイン"></form>
      <span style="display:none"><h2>追加確認項目の入力</h2><form>
        <dl style="display:none"><input id="webId2" name="webId"></dl>
        <dl style="display:none"><input id="webPassword2" type="password" name="webPassword"></dl>
        <input name="webPhoneNum" maxlength="4"><input id="submit" type="submit" value="ログイン">
      </form></span>`,
    );
    const observation = observe();
    expect(observation.complete).toBe(true);
    expect(summary(observation).map((candidate) => candidate.target)).toEqual([
      { by: "name", value: "webId" },
      { by: "name", value: "webPassword" },
      { by: "id", value: "submit1" },
    ]);
    const elements = [...document.querySelectorAll("#f input")];
    observation.candidates.forEach((candidate, at) =>
      expect(findTargets(document, candidate.target)).toEqual([elements[at]]),
    );
  });

  it("locates a password field by its first token when a hidden copy shares it", () => {
    // LinkedIn's remembered-account page (2026-10-12): both fields carry only useId IDs.
    page(
      `<form><label for="_r_0_">Password</label>
        <input id="_r_0_" type="password" autocomplete="current-password" hidden>
        <label for="_r_1_">Password</label>
        <input id="_r_1_" type="password" autocomplete="current-password webauthn">
        <button type="button">Show password</button><button type="button">Sign in</button></form>`,
    );
    const observation = observe();
    expect(observation.complete).toBe(true);
    expect(summary(observation).map((candidate) => candidate.target)).toEqual([
      { by: "autocomplete", value: "current-password" },
      { by: "text", value: "Show password" },
      { by: "text", value: "Sign in" },
    ]);
    expect(findTargets(document, { by: "autocomplete", value: "current-password" })).toEqual([
      document.getElementById("_r_1_"),
    ]);
    // The hint the model and the slots read still says it is the password field.
    expect(observation.candidates[0]).toMatchObject({ autocomplete: "current-password" });
  });

  it("never locates by an ID React's useId generated, which another page reuses", () => {
    page(
      `<form id="f"><input id="_r_3_" name="session_key"><input id=":r4:" name="password" type="password">
        <input id="«r5»" data-testid="pin"><input id="radix-:R1aH1:" name="code">
        <input id="_R_2H1_" name="otp">
        <input id="user_r_name"><button id="_r_6_">Sign in</button></form>`,
    );
    expect(summary(observe()).map((candidate) => candidate.target)).toEqual([
      { by: "name", value: "session_key" },
      { by: "name", value: "password" },
      { by: "test-id", value: "pin" },
      { by: "name", value: "code" },
      { by: "name", value: "otp" },
      { by: "id", value: "user_r_name" },
      { by: "text", value: "Sign in" },
    ]);
  });

  it("locates by an ID Mantine's useId made only when nothing else is unique", () => {
    // A Mantine-built site (2026-10-13): `mantine-ypxwydcwg` has no digit, so only the
    // library's prefix tells it apart; `mantine-r5` is React 18's `:r5:` without
    // colons.
    page(
      `<form><input id="mantine-ypxwydcwg" name="email">
        <input id="mantine-r5" name="password" type="password">
        <button id="mantine-ypxwydcwg-tab-login">Sign in</button></form>`,
    );
    expect(observe().candidates.map(({ target }) => target)).toEqual([
      { by: "name", value: "email" },
      { by: "name", value: "password" },
      { by: "text", value: "Sign in" },
    ]);
    // With no other locator the ID is still used, so the form stays complete; a button
    // named by its accessible name takes that name first (ADR 0048 amendment of
    // 2026-10-23).
    page(
      `<form><input id="mantine-ypxwydcwg"><input id="mantine-r5" type="password">
        <button id="mantine-qwhxkbtfz" aria-label="Sign in"></button></form>`,
    );
    const observation = observe();
    expect(observation.complete).toBe(true);
    expect(observation.candidates.map(({ target }) => target)).toEqual([
      ...["mantine-ypxwydcwg", "mantine-r5"].map((value) => ({ by: "id", value })),
      { by: "accessible-name", value: "Sign in" },
    ]);
    page(
      `<form><input id="mantine-ypxwydcwg"><input id="mantine-r5" type="password">
        <button id="mantine-qwhxkbtfz"></button></form>`,
    );
    expect(observe().candidates.at(-1)?.target).toEqual({ by: "id", value: "mantine-qwhxkbtfz" });
  });

  it("locates by an ID Ember made only when nothing else is unique", () => {
    // Shaped like HCP's portal (2026-11-21): Ember gives each component's element
    // `ember` and a counter, which the next load or route gives to another element, and
    // its components derive IDs from it.
    page(
      `<form><input id="ember21" name="email">
        <button id="toggle-button-ember74">Continue</button>
        <button id="ember12-trigger">Options</button>
        <button id="member1">Members</button></form>`,
    );
    expect(observe().candidates.map(({ target }) => target)).toEqual([
      { by: "name", value: "email" },
      { by: "text", value: "Continue" },
      { by: "text", value: "Options" },
      // `member1` is a site's own ID, not Ember's.
      { by: "id", value: "member1" },
    ]);
    // With no other locator the ID is still used, so the form stays complete.
    page(`<form><input id="ember21"><button id="ember22"></button></form>`);
    const observation = observe();
    expect(observation.complete).toBe(true);
    expect(observation.candidates.map(({ target }) => target)).toEqual([
      { by: "id", value: "ember21" },
      { by: "id", value: "ember22" },
    ]);
  });

  it("locates by an ID holding a random-looking run only when nothing else is unique", () => {
    // A Mantine-built site (2026-10-13): `useId` appends Math.random().toString(36).
    page(
      `<form><input id="mantine-4p5f7ku4o" name="email">
        <input id="mantine-7pri31duh" type="password" autocomplete="current-password">
        <button id="mantine-a1b2c3d4e">Sign in</button></form>`,
    );
    expect(observe().candidates.map(({ target }) => target)).toEqual([
      { by: "name", value: "email" },
      { by: "autocomplete", value: "current-password" },
      { by: "text", value: "Sign in" },
    ]);
    // With no other locator the ID is still used, so the form stays complete; a button
    // named by its accessible name takes that name first (ADR 0048 amendment of
    // 2026-10-23).
    page(
      `<form><input id="mantine-4p5f7ku4o"><input id="mantine-7pri31duh" type="password">
        <button id="mantine-a1b2c3d4e" aria-label="Sign in"></button></form>`,
    );
    const observation = observe();
    expect(observation.complete).toBe(true);
    expect(observation.candidates.map(({ target }) => target)).toEqual([
      ...["mantine-4p5f7ku4o", "mantine-7pri31duh"].map((value) => ({ by: "id", value })),
      { by: "accessible-name", value: "Sign in" },
    ]);
    page(
      `<form><input id="mantine-4p5f7ku4o"><input id="mantine-7pri31duh" type="password">
        <button id="mantine-a1b2c3d4e"></button></form>`,
    );
    expect(observe().candidates.at(-1)?.target).toEqual({ by: "id", value: "mantine-a1b2c3d4e" });
    // Only a run of eight or more lower-case letters and digits that no other letter or
    // digit touches looks random: not a shorter one, nor one beside an upper-case letter.
    page(
      `<form><input id="x-a1b2c3d" name="a"><input id="field-4P5f7ku4o" name="b">
        <input id="field4p5f7ku4o" name="c"></form>`,
    );
    expect(observe().candidates.map(({ target }) => target)).toEqual([
      { by: "id", value: "x-a1b2c3d" },
      { by: "id", value: "field-4P5f7ku4o" },
      { by: "name", value: "c" },
    ]);
    // Stable IDs, random-looking (`input2fa`) or not, are used when nothing else is unique.
    const stable = [
      "login-form",
      "username",
      "user_email",
      "input2fa",
      "password-field-1",
      "loginForm1",
      "email-address-2024",
      "j_username",
      "oauth2login",
      "web3wallet",
      "email2fa",
    ];
    page(
      `<form>${stable.map((id) => `<input id="${id}">`).join("")}
        <button id="signin-btn">Sign in</button></form>`,
    );
    expect(observe().candidates.map(({ target }) => target)).toEqual(
      [...stable, "signin-btn"].map((value) => ({ by: "id", value })),
    );
  });

  it("locates a field by its name or autocomplete token before a counter-shaped ID (#1161)", () => {
    // Discord (2026-11-02): `uid_7` and `uid_9` on its invite login page read `uid_13`
    // and `uid_15` on `/login`, for the same inputs.
    page(
      `<form><input id="uid_7" name="email" autocomplete="username webauthn">
        <input id="uid_9" name="password" type="password" autocomplete="current-password">
        <button type="submit">Log In</button></form>`,
    );
    expect(observe().candidates.map(({ target }) => target)).toEqual([
      { by: "name", value: "email" },
      { by: "name", value: "password" },
      { by: "text", value: "Log In" },
    ]);
    // Without a name, a login autocomplete token names the field before the ID.
    page(
      `<form><input id="uid_7" autocomplete="username"><input id="web-ui3" type="password">
        <button id="field-12">Log In</button></form>`,
    );
    expect(observe().candidates.map(({ target }) => target)).toEqual([
      { by: "autocomplete", value: "username" },
      { by: "id", value: "web-ui3" },
      { by: "id", value: "field-12" },
    ]);
    // A library's per-load ID of the same shape still gives way to the visible name.
    page(
      `<form><input id="mantine-r5" type="password" aria-label="Password">
        <button type="submit">Log In</button></form>`,
    );
    expect(observe().candidates[0]?.target).toEqual({ by: "label", value: "Password" });
    // An ID without a separator before its digits is no counter.
    page(`<form><input id="address1" name="line"><input id="address2" name="line2"></form>`);
    expect(observe().candidates.map(({ target }) => target)).toEqual([
      { by: "id", value: "address1" },
      { by: "id", value: "address2" },
    ]);
  });

  it("locates a field whose name is a hash by its place in the sign-in form (#2349)", () => {
    // Bic Camera (2026-12-25): both names are new on every load, of 40 or 64 digits, and
    // only the text beside a field names it.
    const load = (user: string, password: string) =>
      page(
        `<form><p>メールアドレス</p><p><input name="${user}" type="text" maxlength="100"></p>
          <p>パスワード</p><div><input name="${password}" type="password" autocomplete="off"></div>
          <button id="TMP-BTN-1">ログインする</button></form>`,
      );
    const targets = [
      {
        by: "password-form-field",
        value: "account",
        button: "ログインする",
        text: "メールアドレス パスワード",
      },
      { by: "password-form-field", value: "password", button: "ログインする", text: "パスワード" },
      { by: "id", value: "TMP-BTN-1" },
    ] as const;
    for (const times of [2.5, 4]) {
      const hash = (run: string) => run.repeat(4).slice(0, times * 16);
      load(hash("3916ff4d79dadc05"), hash("4f0ce5ff81b27a63"));
      expect(observe().complete).toBe(true);
      expect(observe().candidates.map(({ target }) => target)).toEqual(targets);
    }
    expect(targets.map((target) => findTargets(document, target))).toEqual(
      [...document.querySelectorAll("input, button")].map((element) => [element]),
    );
    // Where the form shows a second text field, neither has a place of its own and the hash
    // is the last resort, whatever its length.
    for (const value of ["3916ff4d79dadc05".repeat(4), "3916ff4d79dadc05".repeat(3)]) {
      page(
        `<form><input name="${value}"><input name="branch"><input name="pw" type="password">
          <button id="go">ログイン</button></form>`,
      );
      expect(observe().complete).toBe(true);
      expect(observe().candidates[0]!.target).toEqual({ by: "name", value });
    }
  });

  it("names no shadow host or field inside one by a hash (ADR 0070)", () => {
    const hash = "d41d8cd98f00b204e9800998ecf8427e";
    const inside = (host: string, field: string) => {
      page(
        `<form><x-one ${host}></x-one><x-two id="two"></x-two><button id="go">Go</button></form>`,
      );
      for (const name of ["x-one", "x-two"])
        document
          .querySelector(name)!
          .attachShadow({ mode: "open" }).innerHTML = `<input type="email" ${field}>`;
      return observe().candidates.map(({ target }) => target);
    };
    // A field two hosts share is named inside its host by lasting values alone.
    const within = (value: string) => [{ by: "id", value }];
    expect(inside(`id="one"`, `name="field"`).slice(0, 2)).toEqual([
      { by: "name", value: "field", within: within("one") },
      { by: "name", value: "field", within: within("two") },
    ]);
    for (const host of [`id="${hash}"`, `data-testid="${hash}"`])
      expect(inside(host, `name="field"`), host).toEqual([
        { by: "name", value: "field", within: within("two") },
        { by: "id", value: "go" },
      ]);
    expect(inside(`id="one"`, `name="${hash}"`)).toEqual([{ by: "id", value: "go" }]);
  });

  it("locates by a name or test ID holding a hash or a UUID only when nothing else does", () => {
    const uuid = "0f8fad5b-d9cb-469f-a165-70867728950e";
    const changing = [
      "d41d8cd98f00b204e9800998ecf8427e",
      "field_D41D8CD98F00B204E9800998ECF8427E",
      "da39a3ee5e6b4b0d3255bfef95601890afd80709",
      "da39a3ee5e6b4b0d3255bfef95601890".repeat(2),
      // At the boundary, 32 digits with at least one letter.
      `${"1234567890".repeat(3)}1a`,
      `fxb.${uuid}.Value`,
    ];
    for (const value of changing) {
      page(
        `<form><input name="${value}" autocomplete="username"><input data-testid="${value}"
          aria-label="Branch"><button id="go">Go</button></form>`,
      );
      expect(
        observe().candidates.map(({ target }) => target),
        value,
      ).toEqual([
        { by: "autocomplete", value: "username" },
        { by: "label", value: "Branch" },
        { by: "id", value: "go" },
      ]);
      // It may be the site's own key for the field, so it is still the last resort.
      page(`<form><input name="${value}"><button id="go">Go</button></form>`);
      expect(observe().candidates[0]!.target, value).toEqual({ by: "name", value });
    }
    // Stable names, with digits or not, come first as before.
    const stable = [
      "password-field-1",
      "oauth2login",
      "input2fa",
      "field-20261225",
      "12345678",
      "1234567890".repeat(4),
      `${"1234567890".repeat(3)}a`,
      "abcdefabcdef".repeat(3),
      "ctl00$ContentPlaceHolder1$LoginForm1$txtUserId",
      "a1b2c3d4e5f6",
    ];
    page(
      `<form>${stable.map((name, at) => `<input name="${name}" aria-label="Field ${"abcdefghij"[at]}">`).join("")}
        <button id="go">Go</button></form>`,
    );
    expect(
      observe()
        .candidates.slice(0, stable.length)
        .map(({ target }) => target),
    ).toEqual(stable.map((value) => ({ by: "name", value })));
  });

  it("locates a sign-in form's fields by their place when nothing else names them", () => {
    const form = (user: string, password: string, more = "") =>
      `<form><input ${user}><input type="password" ${password}>${more}<button id="go">Go</button></form>`;
    const targets = () => observe().candidates.map((candidate) => candidate.target);
    const [account, secret] = (["account", "password"] as const).map((value): LoginTarget => ({
      by: "password-form-field",
      value,
      button: "Go",
    }));
    // Without any attribute, or before a hash; a hidden copy does not count.
    for (const attributes of ["", `id="${"d41d8cd98f00b204".repeat(2)}"`]) {
      page(`${form(`name="user"`, attributes)}<form hidden><input><input type="password"></form>`);
      expect(targets()[1], attributes).toEqual(secret);
      page(form(attributes, `name="pw"`));
      expect(targets()[0], attributes).toEqual(account);
    }
    // Another ID that may change may as well be stable, so it still comes first.
    for (const id of ["mantine-r5", "x-4p5f7ku4o"]) {
      page(form(`id="${id}"`, `name="pw"`));
      expect(targets()[0]).toEqual({ by: "id", value: id });
    }
    // Nor where the button that acts is not among the form's: one after the form, or none
    // but an icon that shows the password.
    for (const buttons of [
      `</form><button id="go">Go</button>`,
      `<button type="button" id="eye" aria-label="Show"><svg></svg></button></form><button id="go">Go</button>`,
    ]) {
      page(`<div><form><input name="user"><input type="password">${buttons}</div>`);
      expect(targets()).not.toContainEqual(expect.objectContaining({ by: "password-form-field" }));
    }
    // Any other locator comes first, but a visible name that holds a number is none.
    for (const [attributes, named] of [
      [`name="pw"`, { by: "name", value: "pw" }],
      [`autocomplete="current-password"`, { by: "autocomplete", value: "current-password" }],
      [`placeholder="パスワード"`, { by: "label", value: "パスワード" }],
      [`placeholder="半角英数字8文字以上"`, { ...secret, text: "半角英数字8文字以上" }],
    ] as const) {
      page(form(`name="user"`, attributes));
      expect(targets()[1], attributes).toEqual(named);
    }
    // Neither a new password's field, one of two, nor one that has no field for the account
    // beside it on a page a login starts at.
    for (const [html, only] of [
      [form(`name="user"`, `autocomplete="new-password"`), secret],
      [form(`name="user"`, "", `<input type="password">`), secret],
      [form(`name="user"`, "", `<input type="password" name="confirm">`), secret],
      [form("", `name="pw"`, "<input>"), account],
      [form(`name="otp" autocomplete="one-time-code"`, ""), secret],
      [form(`name="otp" placeholder="認証コード"`, ""), secret],
      [form(`name="q" placeholder="Search"`, ""), secret],
      [`<form><input type="password"><button id="go">Go</button></form>`, secret],
    ] as const) {
      page(html);
      expect(extractLoginObservation(document), html).toMatchObject({ gap: "unlocated-field" });
      expect(targets(), html).not.toContainEqual(only);
    }
    // A page a recipe goes on to, after its account page, asks for the password alone.
    const next = extractLoginObservation(document, [{ by: "name", value: "user" }]);
    expect(next).toMatchObject({ observation: { complete: true } });
    expect(next.ok && next.observation.candidates[0]!.target).toEqual({ ...secret, alone: true });
    // Shown again there, locked, the account's field is left out as the recipe's own.
    page(form(`value="user@example.com" readonly`, ""));
    const again = extractLoginObservation(document, [account!]);
    expect(again).toMatchObject({ observation: { complete: true } });
    expect(again.ok && again.observation.candidates.map(({ target }) => target)).toEqual([
      secret,
      { by: "id", value: "go" },
    ]);
  });

  it("locates a field that only a per-load ID names by its visible name (ADR 0037)", () => {
    // 外資就活ドットコム (Mantine, 2026-10-13): random IDs, no name, autocomplete or label.
    page(
      `<form><input id="mantine-v0zmrhrmb" placeholder="メールアドレス">
        <input id="mantine-k2j4h6g8f" type="password" placeholder="パスワード">
        <input placeholder="メールアドレス" hidden>
        <button id="mantine-q1w2e3r4t" type="submit">ログインする</button></form>`,
    );
    const observation = observe();
    expect(observation.complete).toBe(true);
    expect(summary(observation)).toMatchObject([
      { role: "text", target: { by: "label", value: "メールアドレス" } },
      { role: "password", target: { by: "label", value: "パスワード" } },
      { role: "button", target: { by: "text", value: "ログインする" } },
    ]);
    for (const { target } of observation.candidates)
      expect(findTargets(document, target)).toHaveLength(1);
    // The next load gives the fields other IDs; the recipe's locators still find them.
    document.getElementById("mantine-v0zmrhrmb")!.id = "mantine-p9o8i7u6y";
    document.getElementById("mantine-k2j4h6g8f")!.id = "mantine-z5x4c3v2b";
    for (const { target } of observation.candidates)
      expect(findTargets(document, target)).toHaveLength(1);
  });

  it("uses a visible name only when no other locator names the field and it is unique", () => {
    // `name` and `autocomplete` come first.
    page(
      `<form><input id="mantine-v0zmrhrmb" name="email" placeholder="メールアドレス">
        <input id="mantine-k2j4h6g8f" type="password" autocomplete="current-password"
          placeholder="パスワード">
        <button type="submit">ログインする</button></form>`,
    );
    expect(observe().candidates.map(({ target }) => target)).toEqual([
      { by: "name", value: "email" },
      { by: "autocomplete", value: "current-password" },
      { by: "text", value: "ログインする" },
    ]);
    // Two shown fields with one name: the per-load ID is all that is left.
    page(
      `<form><input id="mantine-v0zmrhrmb" placeholder="番号">
        <input id="mantine-k2j4h6g8f" placeholder="番号">
        <button type="submit">ログインする</button></form>`,
    );
    expect(observe().candidates.map(({ target }) => target)).toEqual([
      { by: "id", value: "mantine-v0zmrhrmb" },
      { by: "id", value: "mantine-k2j4h6g8f" },
      { by: "text", value: "ログインする" },
    ]);
    // A name redaction would change, as an example address, is never used; a run of four
    // or more digits, as a sample number, is read as [number] (ADR 0092 amendment of
    // 2026-12-18).
    page(
      `<form><input id="mantine-v0zmrhrmb" type="email" placeholder="taro@example.com">
        <input id="mantine-k2j4h6g8f" placeholder="会員番号 12345678">
        <button type="submit">ログインする</button></form>`,
    );
    expect(observe().candidates.map(({ target }) => target)).toEqual([
      { by: "id", value: "mantine-v0zmrhrmb" },
      { by: "label", value: "会員番号 [number]" },
      { by: "text", value: "ログインする" },
    ]);
    // An address keeps its digits, so one with a number is never sent half redacted.
    page(
      `<form><input id="mantine-v0zmrhrmb" placeholder="taro1990@example.com">
        <input id="mantine-k2j4h6g8f" type="password" placeholder="1234●●●●">
        <button type="submit">ログインする</button></form>`,
    );
    expect(observe().candidates.map(({ target }) => target)).toEqual([
      { by: "id", value: "mantine-v0zmrhrmb" },
      { by: "id", value: "mantine-k2j4h6g8f" },
      { by: "text", value: "ログインする" },
    ]);
    // Nor one holding a number, as a counter that changes while the person types.
    page(
      `<form><label for="mantine-v0zmrhrmb">ID <span>0/20</span></label>
        <input id="mantine-v0zmrhrmb">
        <button type="submit">ログインする</button></form>`,
    );
    expect(observe().candidates[0]!.target).toEqual({ by: "id", value: "mantine-v0zmrhrmb" });
    // A label element's text comes before the placeholder.
    page(
      `<form><label for="mantine-v0zmrhrmb">ログインID</label>
        <input id="mantine-v0zmrhrmb" placeholder="taro@example.com">
        <button type="submit">ログインする</button></form>`,
    );
    expect(observe().candidates[0]!.target).toEqual({ by: "label", value: "ログインID" });
  });

  it("leaves out a known field shown read-only by its visible name, continuing a recipe", () => {
    page(
      `<form><input id="mantine-v0zmrhrmb" placeholder="メールアドレス" readonly>
        <input id="mantine-k2j4h6g8f" type="password" placeholder="パスワード">
        <button type="submit">ログインする</button></form>`,
    );
    expect(extractLoginObservation(document)).toMatchObject({ ok: true, gap: "unfillable-field" });
    const result = extractLoginObservation(document, [{ by: "label", value: "メールアドレス" }]);
    if (!result.ok) throw new Error(result.reason);
    expect(result.observation.complete).toBe(true);
    expect(result.observation.candidates.map(({ target }) => target)).toEqual([
      { by: "label", value: "パスワード" },
      { by: "text", value: "ログインする" },
    ]);
  });

  it("locates an input without id or name by its autocomplete token, as on pixiv's login page", () => {
    page(
      `<form><input type="text" autocomplete="username webauthn" placeholder="メールアドレスまたはpixiv ID">
        <input type="password" autocomplete="current-password webauthn" placeholder="パスワード">
        <button type="submit" disabled>ログイン</button></form>`,
    );
    const observation = observe();
    expect(observation.complete).toBe(true);
    expect(observation.candidates.map(({ target }) => target)).toEqual([
      { by: "autocomplete", value: "username" },
      { by: "autocomplete", value: "current-password" },
      { by: "text", value: "ログイン" },
    ]);
    for (const { target } of observation.candidates)
      expect(findTargets(document, target)).toHaveLength(1);
    // Case and repeats do not matter; a field whose id is shared falls back to its token.
    page(
      `<form><input id="dup" autocomplete="Username username"><input id="dup" type="password">
        <button id="go">Go</button></form>`,
    );
    expect(observe().candidates.map(({ target }) => target)).toEqual([
      { by: "autocomplete", value: "username" },
      { by: "password-form-field", value: "password", button: "Go" },
      { by: "id", value: "go" },
    ]);
    // A button carrying the token makes it ambiguous and is never named by it.
    page(
      `<form><input autocomplete="username"><input type="submit" value="Go" autocomplete="username"></form>`,
    );
    expect(observe().candidates.map(({ target }) => target)).toEqual([{ by: "text", value: "Go" }]);
    // A token two shown inputs carry names neither; nor does new-password.
    page(
      `<form><input autocomplete="username"><input autocomplete="username">
        <input type="password" autocomplete="new-password"><button>ログイン</button></form>`,
    );
    expect(observe().complete).toBe(false);
    expect(observe().candidates.map(({ target }) => target)).toEqual([
      { by: "text", value: "ログイン" },
    ]);
    // A hidden input's copy of the token does not count (ADR 0037 amendment of 2026-10-22).
    page(
      `<form><input autocomplete="username"><button>ログイン</button></form>
      <input autocomplete="username" hidden>`,
    );
    expect(observe().candidates.map(({ target }) => target)).toEqual([
      { by: "autocomplete", value: "username" },
      { by: "text", value: "ログイン" },
    ]);
  });

  it("marks the observation incomplete when a field or button cannot be targeted", () => {
    page(`<form><input id="user"><input type="email"><button id="go">ログイン</button></form>`);
    expect(observe().complete).toBe(false);
    expect(observe().candidates.map((candidate) => candidate.target.value)).toEqual(["user", "go"]);
    page(`<form><input id="user"><button>ログイン</button><button>ログイン</button></form>`);
    expect(observe().complete).toBe(false);
  });

  it("locates a button without attributes by its exact, unredacted text", () => {
    page(
      `<form><input id="user"><button class="btn"> <span>ログ</span><span>イン</span>
        <svg><text>icon</text></svg></button>
        <input type="submit" value="Sign  in"><input type="image" src="data:," alt="送信" width="40" height="20">
        <button>Call 0120123456</button><input type="button" value="${"x".repeat(121)}"></form>
      <button>ヘルプ</button><button>ヘルプ</button>`,
    );
    const observation = observe();
    expect(observation.complete).toBe(false);
    expect(summary(observation).map(({ role, target, label }) => [role, target, label])).toEqual([
      ["text", { by: "id", value: "user" }, undefined],
      ["button", { by: "text", value: "ログイン" }, "ログイン"],
      ["button", { by: "text", value: "Sign in" }, "Sign in"],
      ["button", { by: "text", value: "送信" }, "送信"],
    ]);
  });

  it("observes script buttons, and never lets one take a native button's text", () => {
    page(
      `<div role="button">ログイン</div>
      <form name="loginForm"><input id="userId"><input id="password" type="password">
        <a id="loginButtonAD" onclick="document.loginForm.submit()">ログイン</a>
        <span role="button" aria-label="Show password"></span><a class="plain">ヘルプ</a>
        <button>ログイン</button></form>`,
    );
    const observation = observe();
    // A script button without a locator is left out without making the page incomplete,
    // and a native button keeps its text locator: text names native buttons first.
    expect(observation.complete).toBe(true);
    expect(summary(observation).map(({ role, target, label }) => [role, target, label])).toEqual([
      ["text", { by: "id", value: "userId" }, undefined],
      ["password", { by: "id", value: "password" }, undefined],
      ["button", { by: "id", value: "loginButtonAD" }, "ログイン"],
      ["button", { by: "text", value: "ログイン" }, "ログイン"],
    ]);
  });

  it("names a role=button control of a sign-in, in a form or not, by its text, but not one elsewhere", () => {
    // Instagram's login form on 2026-10-13, reduced: its Log in control is a div with
    // role=button and no id, disabled until the fields are filled, beside an empty 0×0
    // submit input.
    page(
      `<div role="button">Menu</div>
      <form><input name="email" autocomplete="username"><input name="pass" type="password">
        <div role="button" aria-label="Log In" aria-disabled="true" tabindex="-1">Log in</div>
        <input type="submit" style="width: 0; height: 0; padding: 0; border: 0">
        <div role="button" tabindex="0">Help</div><button type="button">Help</button>
        <a href="/accounts/password/reset/">Forgot password?</a></form>`,
    );
    const observation = observe();
    expect(observation.complete).toBe(true);
    const texts = summary(observation).flatMap(({ target }) =>
      target.by === "text" ? [target.value] : [],
    );
    // The native button keeps its text, so the Help widget gets none; Menu is outside.
    expect(texts.toSorted()).toEqual(["Forgot password?", "Help", "Log in"]);
    expect(findTargets(document, { by: "text", value: "Log in" })).toHaveLength(1);
    // Beside sign-in fields outside any form it is named too, also with a native button there
    // (ADR 0018 amendment of 2026-12-24).
    page(
      `<input name="email"><input name="pass" type="password">
      <div role="button" tabindex="0">Log in</div><button id="go">Go</button>`,
    );
    expect(observe().candidates.map(({ target }) => target)).toEqual([
      { by: "name", value: "email" },
      { by: "name", value: "pass" },
      { by: "text", value: "Log in" },
      { by: "id", value: "go" },
    ]);
    // A form that is no login form, such as a search form beside one, names none either.
    page(
      `<form role="search"><input name="q"><div role="button" tabindex="0">Search</div></form>
      <form><input name="email" autocomplete="username"><input name="pass" type="password">
        <button>Log in</button></form>`,
    );
    expect(
      summary(observe()).some(({ target }) => target.by === "text" && target.value === "Search"),
    ).toBe(false);
  });

  it("describes a pointer tab stop as the button of a sign-in without a form (Logi ID, #2215)", () => {
    // Logi ID's sign-in page (2026-12-24), reduced.
    page(
      `<style>.button, .phone_link, .forgot_link, .nav_button_text, .show_hide { cursor: pointer }
        .show_hide { width: 20px; height: 20px }</style>
      <div class="form_container"><div><div class="field">
          <input id="電子メールアドレス" type="email" placeholder=" ">
          <label for="電子メールアドレス">電子メールアドレス</label></div>
          <div>または<a class="phone_link" tabindex="0">電話を使用</a></div></div>
        <div class="password_container"><div class="password_field">
          <input id="パスワード" type="password" placeholder=" ">
          <label for="パスワード">パスワード</label></div>
          <div class="show_hide" tabindex="0"></div></div>
        <a class="forgot_link" tabindex="0">パスワードを忘れた場合</a>
        <div class="submit"><div class="button" tabindex="0"><p>ログイン</p></div></div>
        <div role="button"><a class="nav_button_text" tabindex="0">🔑 パスキーを使用してログイン</a></div>
      </div>`,
    );
    const observation = observe();
    expect(observation.complete).toBe(true);
    expect(summary(observation).map(({ role, target }) => [role, target])).toEqual([
      ["email", { by: "label", value: "電子メールアドレス" }],
      ["button", { by: "text", value: "電話を使用" }],
      ["password", { by: "label", value: "パスワード" }],
      ["button", { by: "text", value: "パスワードを忘れた場合" }],
      ["button", { by: "text", value: "ログイン" }],
      ["button", { by: "text", value: "🔑 パスキーを使用してログイン" }],
    ]);
    expect(findTargets(document, { by: "text", value: "ログイン" })).toEqual([
      document.querySelector(".button"),
    ]);
  });

  describe("a role=button or pointer tab stop outside every form", () => {
    const texts = (html: string) => {
      page(html);
      return observe().candidates.flatMap(({ target }) =>
        target.by === "text" ? [target.value] : [],
      );
    };
    const fields = `<input id="u" type="email"><input id="p" type="password">`;
    const menu = `<div role="button" tabindex="0">Menu</div>`;
    const next = `<div tabindex="0" style="cursor:pointer">Next</div>`;

    it("is named beside an account field alone, but not beside a plain text input", () => {
      expect(texts(`<div><input id="u" type="email">${next}</div>`)).toEqual(["Next"]);
      expect(texts(`<div><input id="u" autocomplete="username">${next}</div>`)).toEqual(["Next"]);
      expect(texts(`<div><input id="u">${next}${menu}</div>`)).toEqual([]);
    });

    it.each(["header", "nav", "footer"])("is not named in the page's %s", (chrome) => {
      // The fields' area reaches the body, so only the landmark leaves the menu out.
      expect(texts(`<${chrome}>${menu}</${chrome}><div>${fields}${next}</div>`)).toEqual(["Next"]);
    });

    it("is named up to four levels above the fields' common ancestor, not farther", () => {
      const nested = (levels: number) =>
        `<div>${menu}${"<div>".repeat(levels)}${fields}${next}${"</div>".repeat(levels)}</div>`;
      // A wrapper around it all keeps the fields' area below the body.
      expect(texts(`<div>${nested(4)}</div>`).toSorted()).toEqual(["Menu", "Next"]);
      expect(texts(`<div>${nested(5)}</div>`)).toEqual(["Next"]);
    });

    it("is named in a header whose sign-in it is", () => {
      expect(texts(`<header><div role="dialog">${fields}${next}</div></header>`)).toEqual(["Next"]);
    });

    it("is named in a dialog's own footer beside the fields, but not in the page's", () => {
      const dialog = `<div role="dialog">${fields}<footer>${next}</footer></div>`;
      expect(texts(`<div>${dialog}</div><footer>${menu}</footer>`)).toEqual(["Next"]);
      // Nor is another control of the header that holds the sign-in.
      expect(
        texts(`<header><div><nav>${menu}</nav></div><div><div>${dialog}</div></div></header>`),
      ).toEqual(["Next"]);
    });

    it.each([
      [["3", "1", "2"]],
      [["7 PQRS", "2 ABC", "0", "4GHI"]],
      [["0 +", "10", "q", "あ", "*"]],
    ])("is not named by %j, which may be a software keyboard's keys (ADR 0067)", (labels) => {
      const keys = labels.map((key) => next.replace("Next", key)).join("");
      expect(texts(`<div>${fields}${keys}${next}</div>`)).toEqual(["Next"]);
    });

    it("stays beside the fields on a page with more such elements than are described", () => {
      const tiles = Array.from({ length: 60 }, (_, at) => menu.replace("Menu", `Tile ${at}`));
      page(`${tiles.join("")}<div>${fields}<div><div>${next}</div></div></div>
        <form><input type="password" id="old"><a href="/forgot">Forgot</a></form>`);
      const { candidates, complete } = observe();
      expect(complete).toBe(true);
      expect(candidates).toHaveLength(48);
      const named = candidates.flatMap(({ target }) => (target.by === "text" ? target.value : []));
      expect(named).toEqual(expect.arrayContaining(["Next", "Forgot", "Tile 0"]));
      expect(named).not.toContain("Tile 59");
    });

    it("goes to the worker as one that may be left out, unlike other buttons", () => {
      page(`<div>${next}${fields}<button>Go</button><a style="cursor:pointer">Help</a>
        <div id="chip" role="button" tabindex="0">Taro</div></div>`);
      const result = extractLoginObservation();
      expect(result.ok && [result.observation.candidates[0]!.target, result.aside]).toEqual([
        { by: "text", value: "Next" },
        ["c1"],
      ]);
      page(`<form>${fields}${next}</form>`);
      expect(extractLoginObservation()).not.toHaveProperty("aside");
    });

    it("never pushes a located icon button out of a long description", () => {
      const many = Array.from({ length: 60 }, (_, at) => next.replace("Next", `Item ${at} x`));
      page(`<div>${fields}${many.join("")}<button id="eye" type="button"></button></div>`);
      const { candidates } = observe();
      expect(candidates).toHaveLength(48);
      expect(candidates.map(({ target }) => target)).toContainEqual({ by: "id", value: "eye" });
    });

    it("is not named beside a site search box far from the sign-in's fields", () => {
      const search = `<div><input id="q" placeholder="Search">${menu}</div>`;
      const signIn = `${"<div>".repeat(5)}${fields}${next}${"</div>".repeat(5)}`;
      expect(texts(`<div>${search}${signIn}</div>`)).toEqual(["Next"]);
    });

    it.each([`<button>Next</button>`, `<a style="cursor:pointer">Next</a>`])(
      "leaves its text to %s",
      (other) => {
        expect(texts(`<div>${fields}${next}${other}</div>`)).toEqual(["Next"]);
        expect(findTargets(document, { by: "text", value: "Next" })).toEqual([
          document.querySelector("button, a"),
        ]);
      },
    );
  });

  it("observes links that run a script as buttons, such as MyJCB's and SMBC Direct's", () => {
    page(
      `<form name="loginForm"><input id="userId"><input id="password" type="password">
        <a id="loginButtonAD" name="loginButtonAD" href="#" onclick="document.loginForm.submit();return false;">ID・パスワードでログイン</a>
        <a href="javascript:;" class="js-login-submit" onclick="login()"><span>ログイン</span></a>
        <a href="/forgot">パスワードをお忘れの方</a><a href="#top">ページトップへ</a></form>`,
    );
    const observation = observe();
    expect(observation.complete).toBe(true);
    expect(summary(observation).map(({ role, target }) => [role, target])).toEqual([
      ["text", { by: "id", value: "userId" }],
      ["password", { by: "id", value: "password" }],
      ["button", { by: "id", value: "loginButtonAD" }],
      ["button", { by: "text", value: "ログイン" }],
      ["link", { by: "text", value: "パスワードをお忘れの方" }],
      ["link", { by: "text", value: "ページトップへ" }],
    ]);
    // The executor resolves the text locator to the script link alone.
    expect(findTargets(document, { by: "text", value: "ログイン" })).toEqual([
      document.querySelector(".js-login-submit"),
    ]);
  });

  it("names a script link by text only when no native button shows it", () => {
    page(
      `<a id="tab" href="#" onclick="activateLoginTab()">Login</a>
      <form><input name="email"><input name="password" type="password">
        <a href="javascript:;" onclick="help()">Help</a><a href="#" onclick="help()">Help</a>
        <a href="javascript:;" onclick="login()">Login</a><input type="submit" value="Login"></form>`,
    );
    const observation = observe();
    expect(observation.complete).toBe(true);
    expect(summary(observation).map(({ role, target }) => [role, target])).toEqual([
      ["text", { by: "name", value: "email" }],
      ["password", { by: "name", value: "password" }],
      ["button", { by: "text", value: "Login" }],
    ]);
    expect(findTargets(document, { by: "text", value: "Login" })).toEqual([
      document.querySelector("input[type=submit]"),
    ]);
  });

  it("gives a script link no text locator while a hidden native button carries its text", () => {
    page(
      `<form><input id="user"><input id="pass" type="password">
        <a href="javascript:;" onclick="login()">ログイン</a><button hidden>ログイン</button></form>`,
    );
    const observation = observe();
    expect(summary(observation).map(({ role }) => role)).toEqual(["text", "password"]);
  });

  it("gives a script link no text locator when a shown native button renders its text", () => {
    page(
      `<form><input id="user"><input id="pass" type="password">
        <a href="javascript:;" onclick="login()">Sign in</a><button id="go"><div>Sign</div><div>in</div></button></form>`,
    );
    const observation = observe();
    expect(summary(observation).map(({ role, target }) => [role, target])).toEqual([
      ["text", { by: "id", value: "user" }],
      ["password", { by: "id", value: "pass" }],
      ["button", { by: "id", value: "go" }],
    ]);
  });

  it("names an image-only button by its image's alt, as the executor resolves it", () => {
    page(
      `<form><input id="user"><button><img src="data:," alt="ログイン" width="40" height="20"></button></form>`,
    );
    const observation = observe();
    expect(observation.complete).toBe(true);
    expect(observation.candidates[1]!.target).toEqual({ by: "text", value: "ログイン" });
    expect(findTargets(document, observation.candidates[1]!.target)).toEqual([
      document.querySelector("button"),
    ]);
  });

  it("keeps only links inside a form with fields, without affecting completeness", () => {
    page(
      `<nav><a id="home" href="/">Home</a></nav>
      <form id="search"><button id="s">Search</button><a id="adv" href="/adv">Advanced</a></form>
      <form id="login"><input id="user"><a href="/help">Help</a><a id="reset" href="/reset">Forgot?</a>
        <button id="go">Sign in</button></form>`,
    );
    const observation = observe();
    expect(observation.complete).toBe(true);
    expect(
      observation.candidates.map((candidate) => [candidate.target.value, candidate.group]),
    ).toEqual([
      ["user", "f1"],
      ["Help", "f1"],
      ["reset", "f1"],
      ["go", "f1"],
    ]);
  });
}
