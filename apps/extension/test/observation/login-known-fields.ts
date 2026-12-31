import { expect, it } from "vitest";
import { extractLoginObservation } from "../../src/observation/extract";
import type { ObservationTestContext } from "./context";

export function registerLoginKnownFields({
  page,
  observe,
  summary,
}: Pick<ObservationTestContext, "page" | "observe" | "summary">) {
  it("describes a read-only field beside a software keyboard with the keypad's locator and leaves its keys out (ADR 0067)", () => {
    const keys = (characters: string) =>
      [...characters].map((character) => `<input type="button" value="${character}">`).join("");
    page(
      `<form id="f"><label>暗証番号<input id="pin" type="password" readonly></label>
      <div id="soft-keys" hidden><div>${keys("７３９１０２８４６５")}</div><button type="button">クリア</button></div>
      <button id="go" type="button">ログイン</button></form>`,
    );
    const observation = observe();
    expect(observation.complete).toBe(true);
    expect(summary(observation)).toEqual([
      {
        role: "password",
        target: { by: "id", value: "pin" },
        label: "暗証番号",
        keypad: { by: "id", value: "soft-keys" },
        group: "f1",
      },
      { role: "button", target: { by: "id", value: "go" }, label: "ログイン", group: "f1" },
    ]);
    // A shown keypad's keys are left out too, and its locator may be an ancestor's test ID.
    page(
      `<form id="f"><input id="pin" type="password" readonly>
      <section data-testid="pad"><div>${keys("0123456789")}</div></section>
      <button id="go" type="button">Log in</button></form>`,
    );
    expect(
      summary(observe()).map((candidate) => [candidate.target.value, candidate.keypad]),
    ).toEqual([
      ["pin", { by: "test-id", value: "pad" }],
      ["go", undefined],
    ]);
    // Without a keypad, a read-only field is still unfillable. So is a read-only text input,
    // as a search box beside an A-Z filter bar of buttons, and a keypad with neither every
    // digit nor 26 letters is no keypad.
    for (const html of [
      `<input id="q" type="text" readonly><div id="pad">${keys("ABCDEFGHIJKLMNOPQRSTUVWXYZ")}</div>`,
      `<input id="pin" type="password" readonly><div id="pad">${keys("012345678")}</div>`,
      `<input id="pin" type="password" readonly><div id="pad">${keys("ABCDEFGHIJKLMNOPQRSTUVWXY")}</div>`,
      `<input id="pin" type="password" readonly disabled><div id="pad">${keys("0123456789")}</div>`,
      // A read-only field that holds a value beside a keypad is no keypad field, and its
      // value may be the keys' doing, so it is not left out as a shown value (#1676).
      `<input id="day" readonly value="2026-10-23"><input id="pin" type="password" readonly><div id="pad">${keys("0123456789")}</div>`,
    ]) {
      page(`<form>${html}<button id="go" type="button">Log in</button></form>`);
      const result = extractLoginObservation();
      expect(result.ok && result.observation.complete, html).toBe(false);
    }
    // A keypad laid over the page, outside every box of the field but the body, is the
    // field's too when the page has no other (amendment of 2026-12-31).
    page(
      `<form><input id="pin" type="password" readonly><button id="go" type="button">Log in</button></form>
      <div id="pad">${keys("0123456789")}</div>`,
    );
    expect(
      summary(observe()).map((candidate) => [candidate.target.value, candidate.keypad]),
    ).toEqual([
      ["pin", undefined],
      ["go", undefined],
    ]);
  });

  it("never sends a software keyboard's key labels or their order, in a label, description or anywhere else (ADR 0067)", () => {
    // A shuffled letters-only keyboard of links, and a shuffled digit pad.
    const order = "QWERTYUIOPASDFGHJKLZXCVBNM";
    const digits = "7391028465";
    const links = (characters: string) =>
      [...characters].map((character) => `<a href="#">${character}</a>`).join(" ");
    const sent = (keys: string) => {
      const result = extractLoginObservation();
      if (!result.ok) throw new Error(result.reason);
      const text = JSON.stringify(result.observation).replaceAll(/\s/gu, "");
      // No three keys in their order, with or without the spaces between them.
      return [...keys].slice(0, -2).flatMap((_, at) => {
        const run = keys.slice(at, at + 3);
        return text.includes(run) ? [run] : [];
      });
    };
    for (const [keys, html] of [
      // The keys before the field in its row, where a label by layout would be read.
      [
        order,
        `<form id="f"><div id="pad">${links(order)}</div><div><input id="pin" type="password" readonly></div><button id="go" type="button">Log in</button></form>`,
      ],
      [
        digits,
        `<form id="f"><table><tr><td id="pad">${links(digits)}</td><td><input id="pin" type="password" readonly></td></tr></table><button id="go" type="button">Log in</button></form>`,
      ],
      // The keys inside the field's label.
      [
        order,
        `<form id="f"><label>Password <input id="pin" type="password" readonly><span id="pad">${links(order)}</span></label><button id="go" type="button">Log in</button></form>`,
      ],
      // The keypad named as the field's label or description.
      [
        digits,
        `<form id="f"><input id="pin" type="password" readonly aria-labelledby="pad"><div id="pad">${links(digits)}</div><button id="go" type="button">Log in</button></form>`,
      ],
      [
        digits,
        `<form id="f"><label for="pin">PIN</label><input id="pin" type="password" readonly aria-describedby="pad"><div id="pad">${links(digits)}</div><button id="go" type="button">Log in</button></form>`,
      ],
    ] as const) {
      page(html);
      expect(
        summary(observe()).map((candidate) => [candidate.target.value, candidate.keypad]),
        html,
      ).toEqual([
        ["pin", { by: "id", value: "pad" }],
        ["go", undefined],
      ]);
      expect(sent(keys), html).toEqual([]);
    }
  });

  it("never sends the keys of an optional keyboard beside a writable field, or of a keypad for each of two fields (ADR 0067)", () => {
    const order = "QWERTYUIOPASDFGHJKLZXCVBNM";
    const digits = "7391028465";
    const runs = (keys: string) => {
      const result = extractLoginObservation();
      if (!result.ok) throw new Error(result.reason);
      const text = JSON.stringify(result.observation).replaceAll(/\s/gu, "");
      return {
        observation: result.observation,
        runs: [...keys].slice(0, -2).flatMap((_, at) => {
          const run = keys.slice(at, at + 3);
          return text.includes(run) ? [run] : [];
        }),
      };
    };
    // A writable password field with an optional keyboard: full-width input buttons in a
    // shuffled order, as SMBC Direct's, and links in a list, as MUFG's.
    const full = (character: string) =>
      /\d/u.test(character) ? String.fromCodePoint(character.codePointAt(0)! + 0xfee0) : character;
    for (const [keys, pad] of [
      [
        digits + order,
        `<div id="soft">${[...(digits + order)].map((key) => `<input type="button" value="${full(key)}">`).join("")}</div>`,
      ],
      [
        order,
        `<ul id="soft">${[...order].map((key) => `<li><a href="#">${key}</a></li>`).join("")}</ul>`,
      ],
    ] as const) {
      page(
        `<form id="f">${pad}<div><input id="pw" type="password"></div><button id="go" type="button">Log in</button></form>`,
      );
      const { observation, runs: found } = runs(keys);
      expect(found, pad).toEqual([]);
      expect(
        observation.candidates.map((candidate) => [candidate.target.value, candidate.label]),
        pad,
      ).toEqual([
        ["pw", undefined],
        ["go", "Log in"],
      ]);
    }
    // Two read-only fields, each beside its own keypad: each field names its own.
    page(
      `<form id="f"><label>PIN<input id="pin" type="password" readonly></label><div id="digits">${[...digits].map((key) => `<a href="#">${key}</a>`).join("")}</div>
      <label>Word<input id="word" type="password" readonly></label><div id="letters">${[...order].map((key) => `<a href="#">${key}</a>`).join("")}</div>
      <button id="go" type="button">Log in</button></form>`,
    );
    expect(runs(digits).runs).toEqual([]);
    expect(runs(order).runs).toEqual([]);
    expect(
      summary(observe()).map((candidate) => [
        candidate.target.value,
        candidate.label,
        candidate.keypad,
      ]),
    ).toEqual([
      ["pin", "PIN", { by: "id", value: "digits" }],
      ["word", "Word", { by: "id", value: "letters" }],
      ["go", "Log in", undefined],
    ]);
  });

  it("keeps the other labels of a form whose keys sit in the form itself (ADR 0067)", () => {
    const keys = [..."7391028465"].map((key) => `<a href="#">${key}</a>`).join("");
    page(
      `<form id="f"><label>Customer number <input id="customer" inputmode="numeric"></label><label>PIN <input id="pin" type="password" readonly></label>${keys}<button id="go" type="button">Log in</button></form>`,
    );
    expect(
      summary(observe()).map((candidate) => [
        candidate.target.value,
        candidate.label,
        candidate.keypad,
      ]),
    ).toEqual([
      ["customer", "Customer number", undefined],
      ["pin", "PIN", expect.anything()],
      ["go", "Log in", undefined],
    ]);
    expect(JSON.stringify(observe())).not.toMatch(/7\s*3\s*9/u);
  });

  it("names a keypad without an id or test ID by a class only it has, else by its position from the field (ADR 0067)", () => {
    const keys = (characters: string) =>
      [...characters].map((character) => `<input type="button" value="${character}">`).join("");
    const keypadOf = () =>
      summary(observe()).map((candidate) => [candidate.target.value, candidate.keypad]);
    // A class only the keypad's box has, even a letters-only keyboard's (owner's choice,
    // 2026-10-23 13:01 UTC).
    page(
      `<form><input id="pin" type="password" readonly><div class="soft-keys"><div>${keys("ABCDEFGHIJKLMNOPQRSTUVWXYZ")}</div></div>
      <button id="go" type="button">Log in</button></form>`,
    );
    expect(keypadOf()).toEqual([
      ["pin", { by: "class", value: "soft-keys" }],
      ["go", undefined],
    ]);
    // A class two elements share, or one that looks generated, does not name it; the
    // keypad's place from each field does.
    page(
      `<form><div><input id="pin" type="password" readonly></div><div class="row"><div class="css-1q2w3e4r5t">${keys("0123456789")}</div></div>
      <div class="row"><button id="go" type="button">Log in</button></div></form>`,
    );
    expect(keypadOf()).toEqual([
      ["pin", { by: "position", value: "2:1.0" }],
      ["go", undefined],
    ]);
  });

  it("names a keypad by no hash, which may change at each load (ADR 0037)", () => {
    const hash = "d41d8cd98f00b204e9800998ecf8427e";
    const keys = [..."0123456789"].map((key) => `<input type="button" value="${key}">`).join("");
    for (const box of [`id="${hash}"`, `data-testid="k-${hash}"`, `class="${hash}"`]) {
      page(
        `<form><input id="pin" type="password" readonly><div ${box}>${keys}</div>
        <button id="go" type="button">Log in</button></form>`,
      );
      expect(observe().candidates[0], box).toMatchObject({
        target: { by: "id", value: "pin" },
        keypad: { by: "position" },
      });
    }
  });

  it("leaves out a field the continued recipe already fills when it is read-only or disabled", () => {
    // An email address shown again, read-only, beside the password (ADR 0018).
    const email = { by: "id" as const, value: "email" };
    for (const state of ["readonly", "disabled"]) {
      page(
        `<form id="f"><input id="email" type="email" ${state} autocomplete="username"><input id="p" type="password"><button id="go">Log in</button></form>`,
      );
      expect(observe().complete, state).toBe(false);
      const result = extractLoginObservation(document, [email]);
      if (!result.ok) throw new Error(result.reason);
      expect(result.observation.complete, state).toBe(true);
      expect(result.observation.candidates.map((candidate) => candidate.target.value)).toEqual([
        "p",
        "go",
      ]);
    }
    // Another read-only field, a known field under another locator, or a known locator that
    // names two elements still makes the page incomplete.
    for (const html of [
      `<input id="email" readonly><input id="branch" readonly><input id="p" type="password">`,
      `<input name="email" readonly><input id="p" type="password">`,
      `<input id="email" readonly><input id="email" readonly><input id="p" type="password">`,
    ]) {
      page(`<form id="f">${html}<button id="go">Log in</button></form>`);
      const result = extractLoginObservation(document, [email]);
      expect(result.ok && result.observation.complete, html).toBe(false);
    }
    // A known field the page still lets the person edit is described as any field is.
    page(
      `<form id="f"><input id="email" type="email"><input id="p" type="password"><button id="go">Log in</button></form>`,
    );
    const editable = extractLoginObservation(document, [email]);
    if (!editable.ok) throw new Error(editable.reason);
    expect(editable.observation.candidates.map((candidate) => candidate.target.value)).toEqual([
      "email",
      "p",
      "go",
    ]);
  });

  it("leaves out a read-only email a password page on another path keeps (#831)", () => {
    // A WorkOS AuthKit sign-in (2026-10-22): the email step at `/` filled `name="email"`;
    // `/password` keeps the address read-only under the same name and a useId ID.
    page(
      `<form><label for="radix-_r_1_">Email</label>
        <input type="text" name="email" readonly tabindex="-1" id="radix-_r_1_">
        <label for="radix-_r_2_">Password</label>
        <input type="password" name="password" autocomplete="current-password" id="radix-_r_2_">
        <button type="submit">Sign in</button></form>`,
    );
    expect(observe().complete).toBe(false);
    for (const known of [
      { by: "name" as const, value: "email" },
      { by: "label" as const, value: "Email" },
    ]) {
      const result = extractLoginObservation(document, [known]);
      if (!result.ok) throw new Error(result.reason);
      expect(result.observation.complete, known.by).toBe(true);
      expect(result.observation.candidates.map((candidate) => candidate.target)).toEqual([
        { by: "name", value: "password" },
        { by: "text", value: "Sign in" },
      ]);
    }
  });

  it("leaves out a read-only field that only shows the page's own value, and never sends it (#1676)", () => {
    // JAL's member re-login (2026-11-17), reached while signed in: the member number shown
    // read-only above an empty password field, in the password pane beside a passkey pane.
    const number = "1234567890";
    page(
      `<main><h1>会員ログイン</h1>
      <section><h2>パスワードでログインする</h2>
        <form id="LB_form-password" action="/contents/login" method="post">
          <label for="LB_input-jmbnumber-2">JMB会員番号</label>
          <input type="text" id="LB_input-jmbnumber-2" name="memberNo" autocomplete="username" readonly value="${number}">
          <label for="LB_input-password">パスワード</label>
          <input type="password" name="password" id="LB_input-password" autocomplete="current-password">
          <input type="checkbox" name="checkPassword" id="checkPassword"><label for="checkPassword">パスワードを表示する</label>
          <button type="submit" id="LB_button-password">ログイン</button>
        </form></section>
      <section><h2>パスキーでログインする</h2>
        <button type="button" id="LB_button-passkey">パスキーで会員ログイン</button></section></main>`,
      "会員ログイン",
    );
    const result = extractLoginObservation();
    if (!result.ok) throw new Error(result.reason);
    expect(result.gap).toBeUndefined();
    expect(result.observation.complete).toBe(true);
    expect(summary(result.observation)).toEqual([
      {
        role: "password",
        target: { by: "id", value: "LB_input-password" },
        label: "パスワード",
        autocomplete: "current-password",
        group: "f1",
      },
      {
        role: "checkbox",
        target: { by: "id", value: "checkPassword" },
        label: "パスワードを表示する",
        group: "f1",
      },
      {
        role: "button",
        target: { by: "id", value: "LB_button-password" },
        label: "ログイン",
        group: "f1",
      },
      // The passkey pane's button beside the form (`besideDepth`).
      {
        role: "button",
        target: { by: "id", value: "LB_button-passkey" },
        label: "パスキーで会員ログイン",
      },
    ]);
    expect(JSON.stringify(result.observation)).not.toContain(number);
    expect(JSON.stringify(result.observation)).not.toContain("jmbnumber");
    // A read-only field that shows nothing yet, one disabled or faint, a password, or one a
    // picker sets still cannot be filled, and still makes the page incomplete.
    for (const field of [
      `<input type="text" id="member" autocomplete="username" readonly>`,
      `<input type="text" id="member" autocomplete="username" disabled value="${number}">`,
      `<input type="text" id="member" autocomplete="username" readonly value="${number}" style="opacity: 0">`,
      `<input type="password" id="member" readonly value="${number}">`,
      `<input type="text" id="member" role="combobox" readonly value="2026-11-17">`,
      `<input type="text" id="member" aria-haspopup="dialog" readonly value="2026-11-17">`,
    ]) {
      page(
        `<form id="f">${field}<input type="password" id="p" autocomplete="current-password"><button id="go">ログイン</button></form>`,
      );
      const flawed = extractLoginObservation();
      expect(flawed.ok && flawed.observation.complete, field).toBe(false);
      expect(flawed.ok && flawed.gap, field).toBe("unfillable-field");
    }
    // An email shown read-only and a field the person can still edit: the editable one is
    // described as any field is, the shown one left out.
    page(
      `<form id="f"><input type="email" id="shown" readonly value="me@example.com"><input type="text" id="code" autocomplete="one-time-code"><button id="go">Verify</button></form>`,
    );
    expect(summary(observe()).map((candidate) => candidate.target.value)).toEqual(["code", "go"]);
  });

  it("never leaves out a secret's read-only field that holds a value (#1676)", () => {
    const keys = [..."0123456789"].map((key) => `<input type="button" value="${key}">`).join("");
    // A PIN typed on the page's keypad into a read-only text field marked for a password,
    // or into one beside its own keypad with no mark, or a code shown in a field marked
    // for one: the value may be the secret itself, so the page stays incomplete.
    const marked = [
      `<input id="pin" type="text" autocomplete="current-password" readonly value="12">`,
      `<input id="pin" type="text" autocomplete="new-password" readonly value="12">`,
      `<input id="pin" type="tel" autocomplete="one-time-code" readonly value="123456">`,
    ];
    for (const field of [
      ...marked.map((entry) => `${entry}<div id="pad">${keys}</div>`),
      // The mark alone, with no keypad on the page.
      ...marked,
      `<input id="pin" type="text" readonly value="12"><div id="pad">${keys}</div>`,
    ]) {
      page(
        `<form id="f"><input id="u">${field}<button id="go" type="button">Log in</button></form>`,
      );
      const result = extractLoginObservation();
      expect(result.ok && result.observation.complete, field).toBe(false);
      expect(result.ok && result.gap, field).toBe("unfillable-field");
    }
  });

  it("leaves out an email the person typed that the page then made read-only (#1676)", () => {
    // An identifier-first form that keeps the typed email read-only above the password it
    // shows next, on the same path: only whether the field is empty is read.
    page(
      `<form id="f"><label for="email">Email</label><input type="email" id="email" autocomplete="username">
      <button id="next" type="button">Next</button></form>`,
    );
    const email = document.getElementById("email") as HTMLInputElement;
    email.value = "typed@example.com";
    email.readOnly = true;
    document
      .getElementById("next")!
      .insertAdjacentHTML(
        "beforebegin",
        `<label for="pw">Password</label><input type="password" id="pw" autocomplete="current-password">`,
      );
    const result = extractLoginObservation();
    if (!result.ok) throw new Error(result.reason);
    expect(result.observation.complete).toBe(true);
    expect(result.observation.candidates.map((candidate) => candidate.target.value)).toEqual([
      "pw",
      "next",
    ]);
    expect(JSON.stringify(result.observation)).not.toContain("typed@example.com");
  });

  it("finds nothing to describe in a form whose only field shows a value (#1676)", () => {
    page(
      `<form id="f"><input type="text" id="member" autocomplete="username" readonly value="1234567890">
      <button id="go">Continue</button></form>`,
    );
    expect(extractLoginObservation()).toEqual({ ok: false, reason: "no-candidates" });
  });

  it("matches a known field by its name or test ID locator too, exactly (ADR 0018)", () => {
    const form = (field: string) =>
      page(
        `<form id="f">${field}<input id="p" type="password"><button id="go">Log in</button></form>`,
      );
    const complete = (known: { by: "id" | "name" | "test-id"; value: string }[]) => {
      const result = extractLoginObservation(document, known);
      return result.ok && result.observation.complete;
    };
    form(`<input name="login" readonly>`);
    expect(complete([{ by: "name", value: "login" }])).toBe(true);
    expect(complete([{ by: "id", value: "login" }])).toBe(false);
    form(`<input data-testid="login" disabled>`);
    expect(complete([{ by: "test-id", value: "login" }])).toBe(true);
    expect(complete([{ by: "name", value: "login" }])).toBe(false);
    // Values compare exactly.
    form(`<input id="Email" readonly>`);
    expect(complete([{ by: "id", value: "email" }])).toBe(false);
  });

  it("leaves out every known read-only field, but keeps the page's other forms whole", () => {
    page(
      `<form id="f"><input id="email" readonly><input id="member" disabled><input id="p" type="password"><button id="go">Log in</button></form>`,
    );
    const result = extractLoginObservation(document, [
      { by: "id", value: "email" },
      { by: "id", value: "member" },
    ]);
    if (!result.ok) throw new Error(result.reason);
    expect(result.observation.complete).toBe(true);
    expect(result.observation.candidates.map((candidate) => candidate.target.value)).toEqual([
      "p",
      "go",
    ]);
    // With the known field the only field, the page has nothing to describe.
    page(`<form id="f"><input id="email" readonly><button id="go">Next</button></form>`);
    expect(extractLoginObservation(document, [{ by: "id", value: "email" }])).toEqual({
      ok: false,
      reason: "no-candidates",
    });
  });

  it("keeps a disabled submit input as a button", () => {
    page(
      `<form id="f"><input id="u"><input id="go" type="submit" value="ログイン" disabled></form>`,
    );
    expect(summary(observe())).toContainEqual({
      role: "button",
      target: { by: "id", value: "go" },
      label: "ログイン",
      group: "f1",
    });
  });
}
