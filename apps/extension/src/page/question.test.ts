import { afterEach, describe, expect, it, vi } from "vitest";
import { askedQuestion, questionText } from "./question";

vi.mock("wxt/browser", () => ({
  browser: { dom: { openOrClosedShadowRoot: (element: HTMLElement) => element.shadowRoot } },
}));

afterEach(() => {
  document.body.innerHTML = "";
});

const input = (html: string, id = "answer") => {
  document.body.innerHTML = html;
  return document.getElementById(id) as HTMLInputElement;
};

describe("questionText", () => {
  it("compares without case, width, curly apostrophes, extra spaces or a trailing mark", () => {
    expect(questionText("  Mother\u2019s   Maiden Name? ")).toBe("mother's maiden name");
    expect(questionText("母親の旧姓は？")).toBe("母親の旧姓は");
    expect(questionText("ＰＥＴ　ＮＡＭＥ：")).toBe("pet name");
  });
});

const names = (...values: string[]) => values.map((name) => ({ name }));

describe("askedQuestion", () => {
  it("finds the field named as the question shown with the input", () => {
    const answer = input(
      `<form><p>秘密の質問：母親の旧姓は？</p><input id="answer" type="text"><button>次へ</button></form>`,
    );
    expect(askedQuestion(answer, names("好きな食べ物は？", "母親の旧姓は?"))).toBe(1);
  });

  it("finds none when no name is shown", () => {
    const answer = input(`<form><label>Answer <input id="answer"></label></form>`);
    expect(askedQuestion(answer, names("What was your first pet's name?"))).toBeUndefined();
  });

  it("reads only the question beside its own input when a form asks several", () => {
    document.body.innerHTML = `<form>
      <div><label>First pet's name?</label><input id="one"></div>
      <div><label>City you were born in?</label><input id="two"></div>
    </form>`;
    const asked = names("City you were born in", "First pet's name");
    expect(askedQuestion(document.getElementById("one") as HTMLInputElement, asked)).toBe(1);
    expect(askedQuestion(document.getElementById("two") as HTMLInputElement, asked)).toBe(0);
  });

  it("prefers the longest name shown and refuses a tie", () => {
    const answer = input(
      `<form><p>Name of your first school teacher</p><input id="answer"></form>`,
    );
    expect(askedQuestion(answer, names("first school", "first school teacher"))).toBe(1);
    expect(askedQuestion(answer, names("first school", "your first s"))).toBeUndefined();
  });

  it("ignores names too short to stand for a question", () => {
    const answer = input(`<form><p>回答</p><input id="answer"></form>`);
    expect(askedQuestion(answer, names("回答"))).toBeUndefined();
  });

  it("matches a field by the question the owner confirmed for it, as one whole question", () => {
    const answer = input(
      `<form><p>秘密の質問：母親の旧姓は？</p><input id="answer" type="text"><button>次へ</button></form>`,
    );
    // The field's name is not shown; the question stored with its link is, after its label.
    expect(askedQuestion(answer, [{ question: "母親の旧姓は" }])).toBe(0);
    expect(askedQuestion(answer, [{ question: "秘密の質問:母親の旧姓は" }])).toBe(0);
    expect(
      askedQuestion(answer, [...names("好きな食べ物は？"), { question: "母親の旧姓は" }]),
    ).toBe(1);
    // Nothing fuzzy: a question worded otherwise matches no stored one.
    expect(askedQuestion(answer, [{ question: "母の旧姓は" }])).toBeUndefined();
    // Two entries that match at the same length tie.
    expect(
      askedQuestion(answer, [{ question: "母親の旧姓は" }, { question: "母親の旧姓は？" }]),
    ).toBeUndefined();
  });

  it("never takes a question's label or a part of it for the confirmed question", () => {
    const answer = input(
      `<form><p>Security question: What is your mother's maiden name?</p><input id="answer"></form>`,
    );
    expect(askedQuestion(answer, [{ question: "what is your mother's maiden name" }])).toBe(0);
    // A label before the question, a fragment of it, or a word in it is no question.
    for (const question of ["Security question", "your mother's maiden name", "your", "What is"])
      expect(askedQuestion(answer, [{ question }]), question).toBeUndefined();
    // A field named after a part of the question still counts by its name, as before.
    expect(askedQuestion(answer, names("mother's maiden name"))).toBe(0);
  });

  it("reads a label of its own as a label, and each block as its own question", () => {
    const answer = input(
      `<form><div><label for="answer">Security question:</label></div>
        <div><span>What was the name of </span><b>your first pet</b>?</div>
        <input id="answer"></form>`,
    );
    expect(askedQuestion(answer, [{ question: "Security question" }])).toBeUndefined();
    // Inline elements read as one block with the text around them.
    expect(askedQuestion(answer, [{ question: "what was the name of your first pet" }])).toBe(0);
    expect(askedQuestion(answer, [{ question: "your first pet" }])).toBeUndefined();
  });

  it("ignores text that is not shown", () => {
    const answer = input(
      `<form><p hidden>母親の旧姓は？</p><p>好きな色は？</p><input id="answer"></form>`,
    );
    expect(askedQuestion(answer, names("母親の旧姓は？"))).toBeUndefined();
    expect(askedQuestion(answer, names("好きな色は？"))).toBe(0);
    expect(askedQuestion(answer, [{ question: "母親の旧姓は" }])).toBeUndefined();
  });

  // moppy's page (https://github.com/risu729/pateat/issues/2371) and the field named after it.
  it.each([
    ["初めて飼ったペットの名前", "はじめて飼ったペットの名前"],
    ["一番好きな食べ物は？", "いちばん好きな食べ物"],
    ["始めて買った車は？", "初めて買った車"],
    ["子供の頃のあだ名は何ですか？", "子どもの頃のあだ名"],
  ])("takes %s and %s for the same question", (question, name) => {
    const answer = input(
      `<form><dl><dt>秘密の質問</dt><dd>${question}</dd><dt>秘密のこたえ</dt>
        <dd><input id="answer"></dd></dl></form>`,
    );
    expect(askedQuestion(answer, [{ whole: name }])).toBe(0);
    // Two fields of one question stay a tie.
    expect(askedQuestion(answer, [{ whole: name }, { whole: question }])).toBeUndefined();
  });

  it("still tells questions apart that differ in more than the spelling", () => {
    const answer = input(`<form><p>初めて飼ったペットの名前は？</p><input id="answer"></form>`);
    for (const whole of ["今飼っているペットの名前", "はじめて飼った犬の名前", "ペットの名前"])
      expect(askedQuestion(answer, [{ whole }]), whole).toBeUndefined();
    // A confirmed question, or a name anywhere in the text, is compared as it is written: a part
    // of a longer word or number could read alike otherwise.
    expect(askedQuestion(answer, names("はじめて飼ったペットの名前"))).toBeUndefined();
    expect(askedQuestion(answer, [{ question: "はじめて飼ったペットの名前は" }])).toBeUndefined();
  });

  // A field named as another text of the page, as its heading, is no answer to the question.
  it.each([
    ["a heading", `<h1>メールアドレス</h1><p>母親の旧姓は？</p><input id="answer">`],
    [
      "a heading, before the answer's own label",
      `<h1>メールアドレス</h1><dl><dt>秘密の質問</dt><dd>母親の旧姓は？</dd>
        <dt>秘密のこたえ</dt><dd><input id="answer"></dd></dl>`,
    ],
    [
      "a label of its own line",
      `<p>メールアドレス</p><p>taro@example.com</p><label for="answer">母親の旧姓は？</label>
        <input id="answer">`,
    ],
    ["a text after it", `<p>母親の旧姓は？</p><input id="answer"><p>メールアドレス</p>`],
    [
      "a heading inside the label",
      `<label><b style="display: block">メールアドレス</b><i style="display: block">母親の旧姓は？</i>
        <input id="answer"></label>`,
    ],
  ])("takes the question beside the input, not %s", (_name, html) => {
    const answer = input(`<form>${html}<button>次へ</button></form>`);
    expect(askedQuestion(answer, [{ whole: "メールアドレス" }])).toBeUndefined();
    expect(askedQuestion(answer, [{ whole: "メールアドレス" }, { whole: "母親の旧姓" }])).toBe(1);
  });

  it.each([
    ["the page words it otherwise", `<p>お母さまのご旧姓</p><input id="answer">`],
    ["it ends as a label", `<p>母親の旧姓：</p><input id="answer">`],
    ["a text parts it from the input", `<p>taro@example.com</p><input id="answer">`],
  ])("reads no heading in place of the question when %s", (_name, html) => {
    const answer = input(`<form><h1>メールアドレス</h1>${html}</form>`);
    expect(askedQuestion(answer, [{ whole: "メールアドレス" }])).toBeUndefined();
  });

  it.each([
    ["the answer's label", `<h2>母親の旧姓は？</h2><label>回答<input id="answer"></label>`],
    [
      "the answer's label and its marks",
      `<p>母親の旧姓は？</p><label for="answer">回答（全角） 必須</label><input id="answer">`,
    ],
    [
      "a note",
      `<p>母親の旧姓は？</p><p>（全角）</p><p>答えを入力してください。</p><input id="answer">`,
    ],
    ["a link", `<p>母親の旧姓は？</p><a href="#">質問を変更</a><input id="answer">`],
    ["nothing, as its name", `<p>秘密の質問</p><input id="answer" aria-label="母親の旧姓は？">`],
    [
      "nothing, as its example",
      `<p>秘密の質問</p><input id="answer" placeholder="母親の旧姓は？">`,
    ],
    [
      "another element that names it",
      `<p id="asked">母親の旧姓は？</p><p>登録情報の確認</p>
        <input id="answer" aria-labelledby="asked">`,
    ],
  ])("reads the question past %s", (_name, html) => {
    const answer = input(`<form>${html}</form>`);
    expect(askedQuestion(answer, [{ whole: "登録情報の確認" }])).toBeUndefined();
    expect(askedQuestion(answer, [{ whole: "登録情報の確認" }, { whole: "母親の旧姓" }])).toBe(1);
  });

  it.each([
    "全角20文字以内",
    "（全角20文字以内）",
    "全角カタカナで入力",
    "ひらがな・カタカナ・漢字",
    "半角英数字 4〜20文字",
    "全角10文字まで、スペース不可",
    "※20文字以内",
    "Up to 20 characters",
    "Letters and numbers only",
    "「-」は入力できません",
  ])("passes over a hint on what to type: %s", (hint) => {
    const answer = input(
      `<form><h1>メールアドレス</h1><p>母親の旧姓は？</p><p>${hint}</p><input id="answer"></form>`,
    );
    expect(askedQuestion(answer, [{ whole: "メールアドレス" }, { whole: "母親の旧姓" }])).toBe(1);
  });

  // A text that asks for something is the question, whatever characters it speaks of.
  it.each([
    "好きな数字は",
    "カタカナの氏名",
    "4桁の暗証番号",
    "20文字以内の合図",
    "好きな漢字1文字",
    "Lucky number",
    "Name in katakana",
    "「好きな色」を入力してください",
  ])("passes over no question that speaks of characters: %s", (text) => {
    const answer = input(`<form><p>母親の旧姓は？</p><p>${text}</p><input id="answer"></form>`);
    expect(askedQuestion(answer, [{ whole: "母親の旧姓" }])).toBeUndefined();
  });

  it("passes over a note that quotes the button or the answer's label", () => {
    for (const note of ["「次へ」を押してください。", "「秘密のこたえ」を入力してください。"]) {
      const answer = input(`<form><p>母親の旧姓は？</p><p>${note}</p><input id="answer"></form>`);
      expect(askedQuestion(answer, [{ whole: "母親の旧姓" }]), note).toBe(0);
    }
  });

  it.each([
    "「母親の旧姓は？」",
    "『母親の旧姓』",
    "「母親の旧姓」は？",
    "秘密の質問：「母親の旧姓は？」",
    "「母親の旧姓は？」（全角）",
  ])("reads a question in brackets: %s", (question) => {
    const answer = input(
      `<form><h1>メールアドレス</h1><p>${question}</p><p>全角20文字以内</p><input id="answer"></form>`,
    );
    expect(askedQuestion(answer, [{ whole: "メールアドレス" }, { whole: "母親の旧姓" }])).toBe(1);
    // As is a field's name; a part of the question is still none.
    expect(askedQuestion(answer, [{ whole: "「母親の旧姓」" }])).toBe(0);
    expect(askedQuestion(answer, [{ whole: "「母親」" }, { whole: "母親の旧" }])).toBeUndefined();
  });

  it("measures and compares a name as a whole, not a part of a number", () => {
    const answer = input(`<form><p>二十一番の数字</p><p>一番</p><input id="answer"></form>`);
    for (const whole of ["一番", "いちばんの数字", "一番の数字"])
      expect(askedQuestion(answer, [{ whole }]), whole).toBeUndefined();
  });
});
