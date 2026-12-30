import type { LoginObservation } from "@pateat/contracts";
import { describe, expect, it } from "vitest";
import { findTargets } from "../../src/page/targets";
import { targetState } from "../../src/page/target-state";
import { extractLoginObservation, presence } from "../../src/observation/extract";
import type { ObservationTestContext } from "./context";

export function registerLoginVisibility({
  page,
  shadow,
  observe,
  summary,
}: Pick<ObservationTestContext, "page" | "shadow" | "observe" | "summary">) {
  describe("a form fading in from opacity 0 (Microsoft Entra, 2026-10-17)", () => {
    const keyframes = `<style>
      @keyframes in { from { opacity: 0 } }
      @keyframes out { to { opacity: 0 } }
      @keyframes hold { from, to { opacity: 0 } }
      @keyframes show { from { opacity: 0 } to { opacity: 1 } }
      @keyframes outhold { 0% { opacity: 1 } 5%, 100% { opacity: 0 } }
      @keyframes slide { 0%, 30% { opacity: 1 } 33%, 100% { opacity: 0 } }
    </style>`;
    const fields = `<input id="u" type="email"><input id="p" type="password">
      <button id="go">Next</button>`;
    const ids = (observation: LoginObservation) =>
      observation.candidates.map((candidate) => candidate.target.value);
    const container = () => document.querySelector<HTMLElement>("#fade")!;
    /** A container whose opacity transitions from 0 to 1 over 5 seconds. */
    const transition = () => {
      page(`<div id="fade" style="opacity:0"><form id="f">${fields}</form></div>`);
      const fade = container();
      // Read the style so the change below starts a transition.
      expect(getComputedStyle(fade).opacity).toBe("0");
      fade.style.transition = "opacity 5s";
      fade.style.opacity = "1";
      return fade;
    };

    it("is complete while a CSS animation or transition is still at opacity 0", () => {
      for (const animation of [
        "in 5s",
        // Held at its start, as an animation stays while the tab is not rendered.
        "in 5s 1000s both",
        "in 5s paused",
      ]) {
        page(
          `${keyframes}<div id="fade" style="animation:${animation}"><form id="f">${fields}</form></div>`,
        );
        expect(getComputedStyle(container()).opacity, animation).toBe("0");
        const observation = observe();
        expect(observation.complete, animation).toBe(true);
        expect(ids(observation), animation).toEqual(["u", "p", "go"]);
        expect(observation.candidates.at(-1), animation).toMatchObject({ label: "Next" });
      }
      transition();
      expect(getComputedStyle(container()).opacity).toBe("0");
      expect(observe().complete).toBe(true);
      // Transparent by its own style until a delayed animation without a fill starts.
      page(`${keyframes}<div id="fade" style="opacity:0;animation:show 5s 1000s">
        <form id="f">${fields}</form></div>`);
      expect(getComputedStyle(container()).opacity).toBe("0");
      expect(observe().complete).toBe(true);
      // Paused at its start by a script.
      const fade = transition();
      const [running] = fade.getAnimations();
      running!.pause();
      running!.currentTime = 0;
      expect(running!.playState).toBe("paused");
      expect(getComputedStyle(fade).opacity).toBe("0");
      expect(ids(observe())).toEqual(["u", "p", "go"]);
    });

    it("counts an animation on an ancestor further up and in a script's animate()", () => {
      page(`<main id="fade"><div><form id="f">${fields}</form></div></main>`);
      container()
        .animate([{ opacity: 0 }, { opacity: 1 }], { duration: 5000 })
        .pause();
      expect(getComputedStyle(container()).opacity).toBe("0");
      expect(observe().complete).toBe(true);
    });

    it("keeps transparent inputs that are not fading in unfillable", () => {
      const outcome = (html: string) => {
        page(`${keyframes}${html}`);
        for (const animation of container().getAnimations())
          if (animation.effect?.getTiming().fill === "forwards") animation.finish();
        const result = extractLoginObservation();
        return result.ok ? [result.observation.complete, result.gap] : result.reason;
      };
      // A trap at opacity 0 of its own inside a form that fades in.
      expect(
        outcome(`<div id="fade" style="animation:in 5s paused"><form id="f">${fields}
          <input id="trap" style="opacity:0"></form></div>`),
      ).toEqual([false, "unfillable-field"]);
      // A form at opacity 0 is refused alike with no animation, with one that holds the
      // opacity at 0, after a fade-out finished, halfway through a fade-out that then
      // holds for 100 seconds, and as a carousel's slide hidden until its next cycle.
      const still = outcome(`<div id="fade" style="opacity:0"><form id="f">${fields}</form></div>`);
      expect(still).toBe("no-candidates");
      for (const animation of [
        "hold 5s infinite",
        "out 5s forwards",
        "outhold 100s -50s",
        "slide 10s -5s infinite",
      ]) {
        const html = `<div id="fade" style="animation:${animation}"><form id="f">${fields}</form></div>`;
        expect(outcome(html), animation).toEqual(still);
        expect(getComputedStyle(container()).opacity, animation).toBe("0");
      }
    });
  });
  it("reads an input transparent only under its own shown label as visible (Airbnb, 2026-10-23)", () => {
    // A floating label: the label's text shows, its input appears once focused.
    const field = (label: string, input = "") =>
      `<label for="email" style="display:block;position:relative">${label}
        <div style="opacity:0"><input id="email" type="email" ${input}></div></label>`;
    const rest = `<input id="p" type="password"><button id="go">Log in</button>`;
    page(`<form id="f">${field("<div style='position:absolute'>Email</div>")}${rest}</form>`);
    let observation = observe();
    expect(observation.complete).toBe(true);
    expect(observation.candidates.map((candidate) => candidate.target.value)).toEqual([
      "email",
      "p",
      "go",
    ]);
    // A label whose text is transparent too, an input at opacity 0 itself, or a
    // transparent input outside its label is still faint, as a trap.
    for (const html of [
      `<div style="opacity:0">${field("Email")}</div>`,
      field("Email", `style="opacity:0"`),
      field("<span style='opacity:0'>Email</span>"),
      `<label for="email">Email</label><div style="opacity:0"><input id="email" type="email"></div>`,
      field(" "),
      // A label clipped to one pixel, as a screen-reader-only one.
      `<label for="email" style="position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0)">
        Email<div style="opacity:0"><input id="email" type="email"></div></label>`,
      // A label naming another field holds no label of this one.
      `<label for="other">Email<div style="opacity:0"><input id="email" type="email"></div></label>
        <input id="other">`,
    ]) {
      page(`<form id="f">${html}${rest}</form>`);
      observation = observe();
      expect(observation.complete, html).toBe(false);
    }
  });

  it("reads a code input at opacity 0 over its own digit boxes as visible (Luma, 2026-11-17)", () => {
    // Luma's two-factor page: one input at opacity 0 laid over six `aria-hidden` boxes.
    const boxes =
      `<div aria-hidden="true" style="width:40px;height:44px;border:1px solid"></div>`.repeat(6);
    const widget = (input: string, container = "", inside = "", drawn = boxes) =>
      `<h3>Two-Factor Authentication</h3>
      <div style="position:relative;display:flex;gap:8px;width:320px;height:44px${container}">
        ${drawn}<input id="code" type="text" inputmode="numeric" autocomplete="one-time-code"
          aria-label="Verification code" style="position:absolute;inset:0;opacity:0${input}">
        ${inside}</div><button type="button" id="paste">Paste Code</button>`;
    page(widget(""));
    const observation = observe();
    expect(observation.complete).toBe(true);
    expect(observation.candidates[0]).toMatchObject({
      role: "text",
      target: { by: "id", value: "code" },
      autocomplete: "one-time-code",
    });
    const state = () => targetState(document, { by: "id", value: "code" }, "described-writable");
    expect(state()).toBe("unique");
    const input = () => document.querySelector<HTMLInputElement>("#code")!;
    expect(presence(input())).toBe("visible");
    // A transparent input under a transparent parent, under another element at its
    // centre, beside its boxes rather than over them, over other controls or its own
    // label, disabled, read-only, out of the tab order, or with nothing drawn under it is
    // still faint, as a trap.
    for (const html of [
      widget("", ";opacity:0"),
      widget("", "", `<div style="position:absolute;inset:0;background:white"></div>`),
      widget(";inset:auto;left:0;top:60px;width:320px;height:44px"),
      widget("", "", "", `<input id="a" style="width:150px"><input id="b" style="width:150px">`),
      widget("", "", "", `<div style="width:320px"><input id="a"></div>`),
      widget(`" disabled x="`),
      widget(`" readonly x="`),
      widget(`" tabindex="-1" x="`),
      widget("", "", "", `<label for="code" style="width:320px">Leave this blank</label>`),
      widget("", "", "", ""),
    ]) {
      page(html);
      expect(presence(input()), html).toBe("faint");
      const result = extractLoginObservation();
      expect(result.ok && result.observation.complete, html).toBe(false);
      expect(state(), html).toBe("unusable");
    }
    // A widget whose shadow root holds the input beside its boxes.
    page(`<div id="host" style="display:block;width:320px;height:44px"></div>`);
    const root = shadow(
      "#host",
      `<style>:host{position:relative;display:flex;gap:8px}</style>${boxes}
      <input id="code" type="text" style="position:absolute;inset:0;opacity:0">`,
    );
    expect(presence(root.querySelector<HTMLInputElement>("#code")!)).toBe("visible");
  });
  it("leaves out an input that an element of no size around it cuts off (Money Forward ID, 2026-12-24)", () => {
    // Its email page keeps a password input for password managers in a 0 by 0 box.
    const password = `<input id="p" type="password" autocomplete="current-password">`;
    const form = (kept: string) =>
      `<form id="f"><label for="u">Email</label><input id="u" type="email" autocomplete="username">
        ${kept}<button id="go">Sign in</button></form>`;
    const ids = (html: string) => {
      page(html);
      const observation = observe();
      expect(observation.complete, html).toBe(true);
      return observation.candidates.map((candidate) => candidate.target.value);
    };
    const box = (style: string, inside = password) =>
      `<div id="box" style="${style}">${inside}</div>`;
    for (const kept of [
      box("width:0;height:0;overflow:hidden"),
      box("height:0;overflow:hidden"),
      box("width:0;overflow:clip"),
      box("height:1px;overflow:auto"),
      box("height:0;overflow:hidden", `<div><span>${password}</span></div>`),
      box(
        "position:relative;height:0;overflow:hidden",
        `<div style="position:absolute">${password}</div>`,
      ),
    ]) {
      expect(ids(form(kept)), kept).toEqual(["u", "go"]);
      expect(presence(document.querySelector<HTMLInputElement>("#p")!), kept).toBe("absent");
    }
    for (const kept of [
      password,
      // Nothing is cut off: no `overflow`, an inline box, or a box with room.
      box("width:0;height:0"),
      `<span style="overflow:hidden">${password}</span>`,
      box("height:60px;overflow:hidden"),
      // Placed outside the box that cuts off its own content.
      box("height:0;overflow:hidden", `<div style="position:absolute">${password}</div>`),
    ])
      expect(ids(form(kept)), kept).toEqual(["u", "p", "go"]);
    // `overflow` does not apply to a table's row.
    page(`<form id="f"><input id="u" type="email"><table><tr id="box"
        style="position:relative;height:0;overflow:hidden"><td style="padding:0"><div
          style="position:absolute">${password}</div></td></tr></table>
      <button id="go">Sign in</button></form>`);
    expect(document.querySelector("#box")!.getBoundingClientRect().height).toBeLessThan(2);
    expect(presence(document.querySelector<HTMLInputElement>("#p")!)).toBe("visible");
    // The body's `overflow` is the viewport's, as while a dialog keeps the page from scrolling.
    document.body.style.cssText = "height:0;overflow:hidden";
    try {
      expect(ids(form(password))).toEqual(["u", "p", "go"]);
    } finally {
      document.body.style.cssText = "";
    }
    // A button in such a box is still pressed, so it stays.
    page(
      `<form id="f"><input id="u" type="email">${box("height:0;overflow:hidden", `<button id="go">Sign in</button>`)}</form>`,
    );
    expect(observe().candidates.map((candidate) => candidate.target.value)).toEqual(["u", "go"]);
  });

  it("keeps an input whose box is opening from no height", () => {
    page(`<form id="f"><input id="u" type="email">
      <div id="box" style="height:0;overflow:hidden"><input id="p" type="password"></div>
      <button id="go">Sign in</button></form>`);
    const input = document.querySelector<HTMLInputElement>("#p")!;
    const opening = document.querySelector("#box")!;
    expect(presence(input)).toBe("absent");
    const animation = opening.animate([{ height: "0px" }, { height: "60px" }], { duration: 5000 });
    animation.pause();
    expect(opening.getBoundingClientRect().height).toBe(0);
    expect(presence(input)).toBe("visible");
    animation.cancel();
    expect(presence(input)).toBe("absent");
  });

  it("keeps an input in a grid's row that is opening, and reads shadow trees and dialogs", () => {
    page(`<div id="grid" style="display:grid;grid-template-rows:0fr">
      <div style="display:contents"><div id="box" style="overflow:hidden;min-height:0">
        <input id="p" type="password"></div></div></div>`);
    const input = () => document.querySelector<HTMLInputElement>("#p")!;
    expect(presence(input())).toBe("absent");
    const animation = document
      .querySelector("#grid")!
      .animate([{ gridTemplateRows: "0fr" }, { gridTemplateRows: "1fr" }], { duration: 5000 });
    animation.pause();
    expect(document.querySelector("#box")!.getBoundingClientRect().height).toBe(0);
    expect(presence(input())).toBe("visible");
    animation.cancel();
    // The slot's box in the shadow tree cuts off what the host holds.
    page(`<div id="host"><input id="p" type="password"></div>`);
    shadow("#host", `<div style="height:0;overflow:hidden"><slot></slot></div>`);
    expect(presence(input())).toBe("absent");
    // A modal dialog is in the top layer, which the elements around it do not cut.
    page(
      `<div style="height:0;overflow:hidden"><dialog><input id="p" type="password"></dialog></div>`,
    );
    document.querySelector("dialog")!.showModal();
    expect(presence(input())).toBe("visible");
  });

  it("names the first cause of an incomplete observation, without page text (ADR 0019)", () => {
    const gap = (html: string, inShadow?: string) => {
      page(html);
      if (inShadow !== undefined) shadow("#host", inShadow);
      const result = extractLoginObservation();
      if (!result.ok) throw new Error(`no observation: ${result.reason}`);
      return [result.observation.complete, result.gap];
    };
    const form = (extra: string, button = `<button id="go">Log in</button>`) =>
      `<form id="f"><input id="u"><input id="p" type="password">${extra}${button}</form>`;
    expect(gap(form(""))).toEqual([true, undefined]);
    for (const [html, inShadow, expected] of [
      // A shadow tree's controls count as the page's own (ADR 0070): a second password
      // field outside every form, and a select in the login form.
      [`${form("")}<div id="host"></div>`, `<input type="password">`, "unlocated-field"],
      [form(`<div id="host"></div>`), `<select><option>A</option></select>`, "unsupported-control"],
      // On a page without a form, a banner's required check box joins the login's fields
      // wherever its markup sits, as one in the document's own tree does.
      [
        `<input id="u"><input id="p" type="password"><button id="go">Log in</button><div id="host"></div>`,
        `<input type="checkbox" required>`,
        "unlocated-checkbox",
      ],
      [
        `<input id="u"><input id="p" type="password"><button id="go">Log in</button><div><input type="checkbox" required></div>`,
        undefined,
        "unlocated-checkbox",
      ],
      [form(`<input id="pin" type="password" readonly>`), undefined, "unfillable-field"],
      [form(`<input id="pin" type="password" disabled>`), undefined, "unfillable-field"],
      [form(`<input id="pin" style="opacity:0">`), undefined, "unfillable-field"],
      [form(`<select id="kind"><option>A</option></select>`), undefined, "unsupported-control"],
      [form(`<input type="radio" id="kind">`), undefined, "unsupported-control"],
      [form(`<input>`), undefined, "unlocated-field"],
      [form(`<input type="checkbox" required>`), undefined, "unlocated-checkbox"],
      [form("", `<button>Log in</button><button>Log in</button>`), undefined, "unlocated-button"],
      // An icon button may be the form's only, script-run submit.
      [
        form(
          "",
          `<button type="button" aria-label="Show"><svg width="16" height="16"></svg></button>`,
        ),
        undefined,
        "unlocated-button",
      ],
      [
        `<form id="f">${Array.from({ length: 50 }, (_, at) => `<input id="i${at}">`).join("")}</form>`,
        undefined,
        "too-many-candidates",
      ],
      // The first cause in a fixed order, whatever the document order.
      [
        form(`<input>${"<select id='k'><option>A</option></select>"}`),
        undefined,
        "unsupported-control",
      ],
      [
        form(`<input type="checkbox" required><input id="r" readonly>`),
        undefined,
        "unfillable-field",
      ],
      // A field outside the login form leaves its causes.
      [
        `${form("<select id='k'></select>")}<div id="host"></div>`,
        `<input>`,
        "unsupported-control",
      ],
    ] as const)
      expect(gap(html, inShadow), html).toEqual([false, expected]);
  });

  it("leaves out a choice the page has already made (ADR 0016 amendment of 2026-12-30)", () => {
    const read = (html: string) => {
      page(html);
      const result = extractLoginObservation();
      if (!result.ok) throw new Error(`no observation: ${result.reason}`);
      return [
        result.gap,
        ...result.observation.candidates.map(({ role, target }) => [role, target.value]),
      ];
    };
    const fields = `<input id="u"><input id="p" type="password"><button id="go">Log in</button>`;
    const radio = (label: string, rest = "") =>
      `<label><input type="radio" name="loginType" ${rest}>${label}</label>`;
    const sent = [undefined, ["text", "u"], ["password", "p"], ["button", "go"]];
    const flawed = "unsupported-control";
    const member = radio("会員", "checked");
    // As Yodobashi's login page (#2595): each answer is in the cell after its button, the
    // member's is chosen, and the other one shows a field of its own.
    const row = (rest: string, answer: string, cell: string) =>
      `<div><table><tbody><tr><td><input type="radio" name="loginType" ${rest}></td>
        <td><strong>${answer}</strong></td><td><table><tbody>${cell}</tbody></table></td></tr></tbody></table></div>`;
    const cell = (name: string, input: string) =>
      `<tr><th><strong>${name}：</strong></th><td>${input}</td></tr>`;
    const rows = (first: string, second: string) =>
      `<form>${row(
        first,
        "ヨドバシ・ドット・コム会員",
        `${cell("会員ID", `<input id="u" autocomplete="username">`)}${cell(
          "パスワード",
          `<input id="p" type="password"><a href="/reset">パスワードを忘れた方はこちら</a>`,
        )}`,
      )}${row(second, "新規会員登録", cell("メールアドレス", `<input id="mail">`))}
      <div><a href="javascript:void(0)" id="go"><strong>ログイン</strong></a></div></form>`;
    expect(read(rows("checked", "")).filter((entry) => entry?.[0] !== "link")).toEqual(sent);
    expect(read(rows("", "checked"))[0]).toBe(flawed);
    for (const settled of [
      `<form>${member}${fields}${radio("新規会員登録")}</form>`,
      `<form>${member}${radio("新規会員登録")}${fields}</form>`,
      // Outside every form too, beside the fields.
      `<div>${member}${fields}${radio("新規会員登録")}</div>`,
      // The answer as bare text or an element after its button.
      `<form><input type="radio" name="t" checked> Member <input type="radio" name="t"> New customer ${fields}</form>`,
      `<form><input type="radio" name="t"><span>New customer</span><input type="radio" name="t" checked><span>Member</span>${fields}</form>`,
      `<form>${radio("会員登録がお済みの方", "checked")}${radio("初めての方")}${fields}</form>`,
      `<form>${radio("すでに会員の方", "checked")}${radio("ゲスト")}${fields}</form>`,
      ...[
        ["I have an account", "Guest"],
        ["Returning customer", "I\u2019m a new customer"],
        ["Sign in", "Create an account"],
        ["アカウントをお持ちの方", "アカウントをお持ちでない方"],
        ["会員ログイン", "会員登録がお済みでない方はこちら"],
        ["会員の方", "会員以外の方"],
        ["登録済みの方", "ゲストとして購入する方"],
        ["ログインする", "会員登録する"],
        ["会員 の方", "はじめてご利用の方"],
      ].map(
        ([chosen, other]) => `<form>${radio(chosen!, "checked")}${radio(other!)}${fields}</form>`,
      ),
      // All that is in the part of another answer goes with it.
      `<form><div>${member}</div><div>${radio("新規")}<input id="mail"><input type="checkbox" required><button id="new">Register</button></div>${fields}</form>`,
    ])
      expect(read(settled), settled).toEqual(sent);
    const go = `<button id="go">Log in</button>`;
    for (const open of [
      // Nothing is chosen, so the person or the site's script must still choose.
      `${radio("会員")}${fields}${radio("新規会員登録")}`,
      // The chosen answer names a new account, which the fields are then for, or none, or
      // cannot be told to be of a person who has one.
      ...[
        "新規会員登録",
        "新規のお客様",
        "初めての方",
        "はじめてご利用の方",
        "会員登録がお済みでない方",
        "会員IDをお持ちでない方",
        "非会員の方",
        "未登録の方",
        "New customer",
        "I don't have an account",
        "I'm not registered",
        "Not a member",
        "Guest",
        "個人",
        "Mr.",
        "会員以外の方",
        "ログインせずに購入",
        "アカウントを持たずに購入",
        "会員になりたい方",
        "新会員",
        "Become a member",
        "I need an account",
        "アカウント無し",
        "会員では無い方",
        "会員になって購入",
        "会員希望",
        "会員登録してログイン",
        "アカウントを作成してログイン",
        "入会希望会員",
        "招待IDをお持ちの方",
        "メルマガ登録済みの方",
        "Apply for an account",
      ].map((answer) => `${radio("新規登録")}${radio(answer, "checked")}${fields}`),
      // Another answer has an account too: which one, or which identifier the field takes.
      ...[
        ["会員番号", "メールアドレス"],
        ["Member ID", "Email"],
        ["個人会員", "法人会員"],
        ["Personal account", "Business account"],
        // One that only denies something may still be a person who signs in.
        ["会員番号をお持ちの方", "会員番号をお持ちでない方"],
        ["会員番号でログイン", "会員番号以外でログイン"],
        ["本会員", "非常勤会員"],
        ["Account", "Non-business account"],
        ["ログイン", "ログイン状態を保持しない"],
        ["会員", "初めての方（会員番号をお持ちの方）"],
        ["会員", "初回パスワードをお持ちの方"],
        ["会員", "ゲストIDをお持ちの方"],
        ["会員", "新規・既存のお客様"],
        ["会員", "初めてではない方"],
      ].map(([chosen, other]) => `${radio(chosen!, "checked")}${radio(other!)}${fields}`),
      `${member}${radio("新規")}${radio("法人会員")}${fields}`,
      // The only answer there is.
      `${member}${fields}`,
      // The answers stand before their buttons.
      `新規会員登録 <input type="radio" name="t" checked> 会員 <input type="radio" name="t">${fields}`,
      `新規会員登録 <input type="radio" name="t" checked> 会員 <input type="radio" name="t"> <p>初めての方はこちら</p>${fields}`,
      `<table><tbody><tr><td>新規会員登録</td><td><input type="radio" name="t" checked></td><td>会員</td>
        <td><input type="radio" name="t"></td><td>初めての方</td></tr></tbody></table>${fields}`,
      `<input type="radio" name="t"> Member <input type="radio" name="t" checked> New customer ${fields}`,
      // The chosen answer cannot be read, or stands before its button.
      `<input type="radio" name="t" checked>${fields}<input type="radio" name="t">`,
      `<label><input type="radio" name="t" checked><img alt="新規会員登録"></label> 会員 ${fields}<input type="radio" name="t">`,
      `<table><tbody><tr><th>新規会員登録</th><td><input type="radio" name="t" checked></td></tr>
        <tr><th>会員</th><td><input type="radio" name="t"></td></tr></tbody></table>${fields}`,
      // A radio without a name is in no group, and one of another name is in another.
      `<input type="radio" checked> Member ${fields}`,
      `${member}${fields}<input type="radio" name="other">`,
      // The password goes with an answer that is not chosen.
      `${radio("Log in by code", "checked")}<input id="u">${radio("Password")}<input id="p" type="password">${go}`,
      `<div>${member}</div><div>${radio("Password")}<input id="u"><input id="p" type="password"></div>${go}`,
      // A field goes with another answer that has no part of its own, and the only button
      // is in the part of one.
      `${member}<input id="u">${radio("新規")}<input id="corp"><input id="p" type="password">${go}`,
      `<div>${member}<input id="u"><input id="p" type="password"></div><div>${radio("新規")}${go}</div>`,
      // The button that signs in, or the only field but the password, is in that part.
      `<div>${member}<input id="u"><input id="p" type="password"><button id="back" type="button">戻る</button></div><div>${radio("新規")}${go}</div>`,
      `<div>${member}</div><div>${radio("新規")}<input id="u"></div><input id="p" type="password">${go}`,
    ])
      expect(read(`<form>${open}</form>`)[0], open).toBe(flawed);
    // A choice beside a search box, outside every form as the sign-in is.
    expect(
      read(`<header role="search"><label><input type="radio" name="in" checked>会員向け</label>
        <input id="q" name="search"><label><input type="radio" name="in">非会員向け</label></header>
        <main><input id="u" autocomplete="username">${go}</main>`).slice(-2),
    ).toEqual([
      ["text", "u"],
      ["button", "go"],
    ]);
    // The same name in another form is another group.
    expect(read(`<form>${member}</form><form>${radio("新規会員登録")}${fields}</form>`)[0]).toBe(
      flawed,
    );
  });

  it("names a login form's button by its accessible name when nothing else does (ADR 0048 amendment of 2026-10-23)", () => {
    // A submit input without a value, laid over the text that labels it (Amazon.co.jp,
    // 2026-10-23).
    const submit = (label: string, extra = "") =>
      `<form id="f"><input id="email" type="email" autocomplete="username">
        <span style="position:relative;display:inline-block">
          <input type="submit" aria-labelledby="say" style="position:absolute;inset:0;opacity:0.01">
          <span id="say" aria-hidden="true">${label}</span>
        </span>${extra}</form>`;
    page(submit("次に進む"));
    const named = { by: "accessible-name", value: "次に進む" } as const;
    const observation = observe();
    expect(observation.complete).toBe(true);
    expect(summary(observation).find((candidate) => candidate.role === "button")).toMatchObject({
      role: "button",
      target: named,
    });
    expect(findTargets(document, named)).toEqual([document.querySelector("input[type=submit]")]);
    const gap = (html: string) => {
      page(html);
      const result = extractLoginObservation();
      return result.ok ? [result.observation.complete, result.gap] : result.reason;
    };
    // Never a name holding a number, one another control shares, or one redaction changes.
    for (const html of [
      submit("Step 2 next"),
      submit("次に進む", `<button type="button" aria-label="次に進む">›</button>`),
      submit("taro@example.com"),
    ])
      expect(gap(html), html).toEqual([false, "unlocated-button"]);
    // A unique text or ID names it first.
    page(submit("次に進む").replace(`type="submit"`, `type="submit" id="continue"`));
    expect(summary(observe()).find((candidate) => candidate.role === "button")?.target).toEqual({
      by: "id",
      value: "continue",
    });
    // It comes before an ID another load may change, as a field's visible name does.
    page(submit("次に進む").replace(`type="submit"`, `type="submit" id="mantine-4p5f7ku4o"`));
    expect(summary(observe()).find((candidate) => candidate.role === "button")?.target).toEqual(
      named,
    );
    // A script button or an icon button that nothing else names is still left out or flaws
    // its form as before.
    expect(
      gap(`<form id="f"><input id="u"><input id="p" type="password">
        <button type="button" aria-label="Log in"><svg width="16" height="16"></svg></button></form>`),
    ).toEqual([false, "unlocated-button"]);
  });

  it("counts a control outside every form only near the sign-in fields outside one", () => {
    const outcome = (html: string) => {
      page(html);
      const result = extractLoginObservation();
      if (!result.ok) throw new Error(`no observation: ${result.reason}`);
      return [result.observation.complete, result.gap];
    };
    const login = `<div><div><dl><dt>ID</dt><dd><input id="u" autocomplete="username"></dd></dl>
      <div><button id="next">Next</button></div></div></div>`;
    const picker = `<select id="lang"><option>日本語</option></select>`;
    // A language picker in the page's footer, without footer markup, as on dアカウント's
    // login page (2026-10-23).
    expect(
      outcome(`<div><div>${login}</div><div><ul><li><div>${picker}</div></li></ul></div></div>`),
    ).toEqual([true, undefined]);
    // Beside the fields, the same select is one the sign-in may need.
    expect(
      outcome(`<div><div><dl><dd><input id="u" autocomplete="username"></dd>
        <dd>${picker}</dd></dl><button id="next">Next</button></div></div>`),
    ).toEqual([false, "unsupported-control"]);
    // When the fields' area would take the whole page, every control outside a form counts.
    expect(
      outcome(`<input id="u" autocomplete="username">${picker}<button id="n">Next</button>`),
    ).toEqual([false, "unsupported-control"]);
    // Rows of a grid layout: the select's row sits beside the fields' rows.
    const row = (cell: string) => `<div class="row"><div class="col">${cell}</div></div>`;
    expect(
      outcome(`<div><main><div class="container">${row(`<input id="u" autocomplete="username">`)}
        ${row(`<input id="p" type="password">`)}${row(picker)}${row(`<button id="go">Log in</button>`)}
        </div></main></div>`),
    ).toEqual([false, "unsupported-control"]);
    expect(
      outcome(`<div><main><div class="container">${row(`<input id="u" autocomplete="username">`)}
        ${row(`<input type="radio" id="kind">`)}${row(`<button id="go">Log in</button>`)}</div></main></div>`),
    ).toEqual([false, "unsupported-control"]);
    // A text area far from two fields, such as a feedback box at the page's foot.
    expect(
      outcome(`<div><div><div><div><div><div><input id="u"><input id="p" type="password">
        <button id="go">Log in</button></div></div></div></div></div>
        <div><div><div><textarea id="feedback"></textarea></div></div></div></div>`),
    ).toEqual([true, undefined]);
    // A field that cannot be filled counts anywhere outside a form.
    expect(
      outcome(
        `<div><div>${login}</div><div><div><div><input id="r" readonly></div></div></div></div>`,
      ),
    ).toEqual([false, "unfillable-field"]);
  });
}
