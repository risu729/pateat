import { sameLoginTarget, type LoginTarget } from "@pateat/contracts";
import { afterEach, describe, expect, it } from "vitest";
import { findTargets } from "../page/targets";
import { extractLoginObservation, extractSignedInObservation } from "./extract";

// A reduced copy of Saison Asset Management's sign-in page (2027-01-01, #2364): no form, two
// inputs whose only name is a `<label>` tied to nothing, and a nameless `<button>` that shows
// the password.
const row = (label: string, input: string) =>
  `<div><div>${label}</div><div><div><div>${input}</div></div></div><span></span></div>`;
const number = (digits: number) =>
  `<input inputmode="numeric" placeholder="数字${digits}桁でご入力ください" type="text">`;
const eye = `<button><svg width="16" height="16"></svg></button>`;
const submit = `<button disabled><span>ログイン</span></button>`;
const passkey = `<button><span>パスキーでログイン</span></button>`;
const secret = `<input id="_r_0_" placeholder="記号を用いて8文字以上" type="password">`;
const signIn = ({ toggle = eye, buttons = `<div>${submit}</div><div>${passkey}</div>` } = {}) =>
  `<div>
    <div>${row("<label><span>部店</span></label>", number(3))}
      <div><span>通知に記載されている「部店」をご入力ください。</span>
        <a href="https://faq.example/" target="_blank">よくあるご質問</a></div>
      ${row("<label><span>口座番号</span></label>", number(6))}
      <div><div><label for="_r_0_"><span>ログインパスワード</span></label></div>
        <div><div>${secret}${toggle}</div></div><span></span></div>
      <div><a href="/resetPassword">ログインパスワードをお忘れの方はこちら</a></div></div>
    ${buttons}
  </div>`;

afterEach(() => {
  document.body.innerHTML = "";
});

const observe = (html: string, known: LoginTarget[] = []) => {
  document.body.innerHTML = html;
  return extractLoginObservation(document, known);
};
const targets = (result: ReturnType<typeof extractLoginObservation>) =>
  result.ok ? result.observation.candidates.map(({ target }) => target) : [];
const label = (value: string) => ({ by: "label" as const, value });
const untied = (value: string) => ({ ...label(value), untied: true as const });
const text = (value: string) => ({ by: "text" as const, value });

describe("a sign-in page whose labels are tied to no field", () => {
  it("describes every field and button, and finds each again", () => {
    const result = observe(signIn());
    expect(result).toMatchObject({ observation: { complete: true } });
    expect(targets(result)).toEqual([
      untied("部店"),
      untied("口座番号"),
      label("ログインパスワード"),
      text("ログイン"),
      text("パスキーでログイン"),
    ]);
    const inputs = document.querySelectorAll("input");
    targets(result)
      .slice(0, 3)
      .forEach((target, at) => expect(findTargets(document, target)).toEqual([inputs[at]]));
  });

  it("leaves out a field such a label names once it is filled and locked", () => {
    const html = `<form>${signIn({ toggle: "" }).replace("<input ", "<input readonly ")}</form>`;
    expect(observe(html)).toMatchObject({ gap: "unfillable-field" });
    const result = observe(html, [untied("部店")]);
    expect(result).toMatchObject({ observation: { complete: true } });
    expect(targets(result)).toContainEqual(untied("口座番号"));
    expect(targets(result)).not.toContainEqual(untied("部店"));
  });

  it("keeps the page incomplete when the nameless button may be the submit", () => {
    const gap = { gap: "unlocated-button" };
    // No other button just says "Log in".
    for (const buttons of ["", passkey, `<button>別のアカウントを使う</button>`])
      expect(observe(signIn({ buttons })), buttons).toMatchObject(gap);
    // Nor one after the password: a header's or a tab's leads elsewhere.
    for (const above of [
      `<header>${submit}</header>`,
      `<div>${submit}<button>新規登録</button></div>`,
    ])
      expect(observe(above + signIn({ buttons: "" })), above).toMatchObject(gap);
    expect(
      observe(`${signIn({ buttons: "" })}<footer>${submit}</footer>`),
      "a footer's",
    ).toMatchObject(gap);
    // One that says something, submits by its type, or is not alone with the password.
    for (const toggle of [
      `<button type="submit"><svg width="16" height="16"></svg></button>`,
      `<button><svg width="16" height="16"><title>ログイン</title></svg></button>`,
      `<button><svg width="16" height="16" role="img" aria-label="ログイン"></svg></button>`,
      `<button>${"長".repeat(121)}</button>`,
      `<button title="ログイン"><svg width="16" height="16"></svg></button>`,
      `<input type="submit">`,
      `<input type="image" width="16" height="16">`,
      `${eye}${eye}`,
    ])
      expect(observe(signIn({ toggle })), toggle).toMatchObject(gap);
  });
});

describe("a label tied to no field", () => {
  const first = (html: string) =>
    observe(`<section>${html}<input name="pw" type="password"><button>Go</button></section>`);

  it("names a field that the page names by nothing else", () => {
    for (const [html, target] of [
      [`<label>店番</label><input>`, untied("店番")],
      [`<h2>ログイン</h2><label>店番</label><span> </span><input>`, untied("店番")],
      [`<div><label>店番</label></div><div><input placeholder="●●●"></div>`, untied("店番")],
      [`<label>メール</label><input placeholder="taro@example.com">`, untied("メール")],
      // A name that a locator can take comes first.
      [`<label>店番</label><input placeholder="支店の番号">`, label("支店の番号")],
      [`<label>店番</label><input placeholder="1234-5678">`, label("[number]-[number]")],
      [`<label>店番</label><input aria-label="支店">`, label("支店")],
    ] as const) {
      const result = first(html);
      expect(result, html).toMatchObject({ observation: { complete: true } });
      expect(targets(result)[0], html).toEqual(target);
    }
  });

  it("names none where something else may be meant", () => {
    for (const html of [
      // Another element's label, also one the page may still add.
      `<label for="later">店番</label><input>`,
      `<label>店番 <input type="checkbox" name="c"></label><input>`,
      `<label>店番</label><button type="button">?</button><input>`,
      `<label>店番</label><div><input><input name="b"></div>`,
      // Perhaps the label of the field before it.
      `<input name="a"><label>店番</label><input>`,
      // Text that is no label, or more than the label.
      `<p>店番</p><input>`,
      `<label>ログイン情報</label>店番 <input>`,
      `<label>店番</label><p>3桁</p><input>`,
      `<div><label>店番</label> 3桁</div><input>`,
      `<div><label>店番</label><label>口座</label></div><input>`,
      // A name that may change while the person types, or that shows an address.
      `<label>店番 0/3</label><input>`,
      `<label>taro@example.com</label><input>`,
      // Too far from the field.
      `<label>店番</label><div><div><div><div><input></div></div></div></div>`,
      // A field that has a name of its own.
      `<label>店番</label><input id=":r1:">`,
    ])
      expect(targets(first(html)), html).not.toContainEqual(
        expect.objectContaining({ by: "label" }),
      );
    expect(
      targets(
        observe(`<label>店番</label><form><input><input name="pw" type="password">
          <button>Go</button></form>`),
      ),
    ).not.toContainEqual(label("店番"));
  });

  it("is found only by a locator that asks for such a label", () => {
    document.body.innerHTML = `<aside><div><label>Email</label><input></div></aside>
      <form><input placeholder="Email"><input type="password"></form>`;
    const [other, own] = document.querySelectorAll("input");
    expect(findTargets(document, label("Email"))).toEqual([own]);
    expect(findTargets(document, untied("Email"))).toEqual([other]);
    // While the sign-in form is not shown, its field is waited for.
    own!.hidden = true;
    expect(findTargets(document, label("Email"))).toEqual([]);
    expect(sameLoginTarget(label("Email"), untied("Email"))).toBe(false);
    expect(sameLoginTarget(untied("Email"), untied("Email"))).toBe(true);
  });

  it("leaves a code split into one input per digit as it was described", () => {
    const boxes = (attributes: string, each = (input: string) => input) =>
      Array.from({ length: 6 }, () => each(`<input inputmode="numeric" ${attributes}>`)).join("");
    for (const inputs of [
      boxes(`autocomplete="one-time-code"`),
      boxes(`autocomplete="one-time-code" maxlength="1"`),
      boxes(`autocomplete="one-time-code"`, (input) => `<div>${input}</div>`),
    ]) {
      const described = (heading: string) => {
        document.body.innerHTML = `<form>${heading}${inputs}<button>確認</button></form>`;
        return extractSignedInObservation(document);
      };
      const result = described("<label>認証コード</label>");
      expect(result, inputs).toMatchObject({
        observation: {
          complete: true,
          candidates: [{ target: { by: "code-boxes", value: "6" }, digits: 6 }, {}],
        },
      });
    }
  });
});
