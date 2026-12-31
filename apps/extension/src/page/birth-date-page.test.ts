import { afterEach, describe, expect, it } from "vitest";
import { dateText, fitsDate, holdsDate } from "./birth-date-fields";
import { birthDatePage, birthDateState } from "./birth-date-page";

// Runs in Chromium (vitest browser mode) so layout and visibility are real. Synthetic pages
// only (ADR 0035 amendment of 2026-12-31).
afterEach(() => {
  document.body.innerHTML = "";
  document.title = "";
});
const date = { year: "1990", month: "04", day: "05" };
/** What each input of the page would take, in page order, or undefined for another page. */
const reads = (html: string, title = "") => {
  document.body.innerHTML = html;
  document.title = title;
  return birthDatePage(document)?.fields.map((field) => dateText(field, date));
};
const three = `<input type="tel" name="DobDay" maxlength="2" placeholder="DD">
  <input type="tel" name="DobMonth" maxlength="2" placeholder="MM">
  <input type="tel" name="DobYear" maxlength="4" placeholder="YYYY">`;
const heading = "<h1>Confirm date of birth</h1>";
const submit = `<button type="submit">Submit</button>`;
const page = ({
  head = heading,
  fields = three,
  button = submit,
  before = "",
  below = "",
  after = "",
} = {}) =>
  `${before}<main>${head}<form action="/account/verify-dob" method="post">
    <input type="hidden" name="DateOfBirth">${fields} ${button}</form>${below}</main>${after}`;
/**
 * A page as a real one is built (read on 2026-12-31): no heading but the person's name in a side
 * menu, a paragraph and a label that ask, and a place for an error that is empty.
 */
const plain = ({
  asks = "Confirm date of birth",
  label = "Please confirm the date of birth",
  wrong = "",
  values = ["", "", ""],
  beside = "",
} = {}) =>
  `<main><ul id="side-menu"><li><h5>Synthetic Holder</h5></li><li><a href="/results">Results</a></li></ul>
  <div><section id="content"><div class="container"><div class="card-panel">
    <form id="verify-form" role="form" autocomplete="off" method="POST">
      <input name="token" type="hidden" value="synthetic"><p class="flow-text">${asks}</p>
      <label for="DateOfBirth">${label}</label>
      <input type="tel" name="DobDay" maxlength="2" placeholder="DD" value="${values[0]}">
      <input type="tel" name="DobMonth" maxlength="2" placeholder="MM" value="${values[1]}">
      <input type="tel" name="DobYear" maxlength="4" placeholder="YYYY" value="${values[2]}">
      <input id="DateOfBirth" name="DateOfBirth" type="hidden">
      <span class="field-validation-valid" data-valmsg-for="DateOfBirth">${wrong}</span>
      <small>For example: if the date of birth is <b>8th March 1984</b>, you will need to enter
        <b>08 03 1984</b>.</small>
      <button id="validate" class="btn">Submit</button>
    </form></div></div>${beside}</section></div></main>`;
const one = (input: string, head = heading) => page({ head, fields: input });
const options = (first: string, from: number, to: number) =>
  `<option value="">${first}</option>${Array.from(
    { length: to - from + 1 },
    (_, index) => `<option value="${from + index}">${from + index}</option>`,
  ).join("")}`;

describe("birthDatePage", () => {
  it.each<[string, string, string[]]>([
    ["a page without headings, by its paragraph and label", plain(), ["05", "04", "1990"]],
    ["three inputs named in their names and hints", page(), ["05", "04", "1990"]],
    [
      "a site search, a language in the footer and a link beside the form",
      page({
        before: `<header><a href="/">Synthetic</a><form role="search"><input name="q"></form></header>`,
        after: `<footer><select><option>English</option></select><input type="email"></footer>`,
        button: `${submit}<a href="/help">Need help?</a><button type="button">Cancel</button>`,
      }),
      ["05", "04", "1990"],
    ],
    [
      "three inputs marked with autocomplete, outside every form",
      `<h2>Verify your date of birth</h2><div><input autocomplete="bday-year">
        <input autocomplete="bday-month"><input autocomplete="bday-day"><button>Continue</button></div>`,
      ["1990", "04", "05"],
    ],
    [
      "three selects by their labels",
      page({
        fields: `<label>Month <select>${options("Month", 1, 12)}</select></label>
          <label>Day <select>${options("Day", 1, 31)}</select></label>
          <label>Year <select>${options("Year", 1930, 2010)}</select></label>`,
      }),
      ["04", "05", "1990"],
    ],
    [
      "Japanese inputs by the units after them",
      `<h1>ご本人確認</h1><form><p>ご登録の生年月日を入力してください。</p>
        <input maxlength="4">年<input maxlength="2">月<input maxlength="2">日<button>次へ</button></form>`,
      ["1990", "04", "05"],
    ],
    [
      "a date input",
      one(`<label>Date of birth <input type="date" name="dob"></label>`),
      ["1990-04-05"],
    ],
    [
      "an input with the format in its hint",
      one(`<label for="b">Date of birth</label><input id="b" placeholder="DD/MM/YYYY">`),
      ["05/04/1990"],
    ],
    [
      "an input with the format in its description",
      one(`<label for="b">Date of birth</label><input id="b" aria-describedby="h">
        <p id="h">Use MM-DD-YYYY</p>`),
      ["04-05-1990"],
    ],
    [
      "an input with an example of eight digits",
      one(
        `<label>生年月日 <input type="tel" maxlength="8" placeholder="例)19851230"></label>`,
        "<p>ご登録の生年月日の確認をお願いします。</p>",
      ),
      ["19900405"],
    ],
    [
      "an input with an example whose day tells the order",
      one(`<label>Date of birth <input placeholder="e.g. 31/12/1985"></label>`),
      ["05/04/1990"],
    ],
    [
      "a heading that verifies who the person is",
      page({
        head: "<h1>Verify your identity</h1><p>Enter your date of birth, then press Continue.</p>",
      }),
      ["05", "04", "1990"],
    ],
    ...[
      "To protect patient privacy, please confirm your date of birth.",
      "For your security, we need to verify your date of birth before you can access your account.",
      "Confirm your identity with your date of birth",
      "Please enter the date of birth registered with us.",
      "本人確認のため生年月日を入力してください。",
      "セキュリティ保護のため、ご登録の生年月日をご入力ください",
    ].map((text): [string, string, string[]] => [
      `the paragraph ${text}`,
      page({ head: "", fields: `<p>${text}</p>${three}` }),
      ["05", "04", "1990"],
    ]),
    ...[
      `<a href="/contact">Contact us</a> if you need help.`,
      `If your date of birth is wrong, <a href="/contact">contact us</a> to update it.`,
      "生年月日が誤っている場合はお問い合わせください。",
      "* Required",
      "This helps us keep your account secure.",
      "We ask for this to protect your health records.",
    ].map((text): [string, string, string[]] => [
      `help in the form that says ${text}`,
      page({ fields: `${three}<p>${text}</p>` }),
      ["05", "04", "1990"],
    ]),
    ...(
      [
        [
          "a cookie banner with boxes",
          `<div class="cookie-banner"><p>We share cookies you accept.</p>
            <label><input type="checkbox"> Analytics</label><button>Accept all</button></div>`,
        ],
        [
          "a newsletter in the footer",
          `<div class="footer"><form><h3>Join our newsletter</h3><input type="email"><button>Sign up</button></form></div>`,
        ],
        ["a chat box", `<div class="chat"><textarea></textarea><button>Send</button></div>`],
        [
          "a search in the bar",
          `<div class="navbar"><input name="q" placeholder="Search"><button>Search</button></div>`,
        ],
        [
          "a price in a banner",
          `<div style="position:fixed;bottom:0">Free delivery over £50</div>`,
        ],
      ] as const
    ).flatMap(([name, html]): [string, string, string[]][] => [
      [name, page({ after: html }), ["05", "04", "1990"]],
      [
        `${name}, without a main part`,
        `<div><h1>Confirm date of birth</h1><form>${three}${submit}</form></div>${html}`,
        ["05", "04", "1990"],
      ],
    ]),
    [
      "a form of its own for something else in the content",
      page({
        below: `<form><input name="q" aria-label="Search"><button>Search</button></form>`,
        head: "",
        fields: `${heading}${three}`,
      }),
      ["05", "04", "1990"],
    ],
    [
      "a second submit button that goes back",
      page({ button: `<button>Cancel</button>${submit}` }),
      ["05", "04", "1990"],
    ],
    [
      "the site's and the account area's names as headings",
      page({
        before: `<header><h1><a href="/">Synthetic Clinic</a></h1></header>`,
        head: `<h1><a href="/">Synthetic Clinic</a></h1><h2>My account</h2>${heading}`,
      }),
      ["05", "04", "1990"],
    ],
    ...["Date of birth", "生年月日"].map((text): [string, string, string[]] => [
      `the heading ${text} over a sentence that confirms it`,
      page({ head: `<h1>${text}</h1><p>Please confirm your date of birth.</p>` }),
      ["05", "04", "1990"],
    ]),
    [
      "the names of its form and regions, and what its pictures and styles say",
      page({
        head: `<h1><img alt="Confirm date of birth" src="data:," width="9" height="9"></h1>`,
        fields: `<style>.need::after { content: "*" } .icon::before { content: "\\e900" }</style>
          <p class="need icon">Confirm date of birth <img alt="" src="data:,"></p>${three}`,
      })
        .replace("<main", `<main aria-label="Main content"`)
        .replace("<form", `<form aria-label="Date of birth form"`),
      ["05", "04", "1990"],
    ],
    [
      "a name in small print above it, but not directly",
      `<div style="font-size:12px">Synthetic Holder</div><div>My account</div>
        <form><p>Confirm date of birth</p>${three}${submit}</form>`,
      ["05", "04", "1990"],
    ],
    [
      "a button that the page enables once the date is typed",
      page({ button: `<button disabled>Confirm</button>` }),
      ["05", "04", "1990"],
    ],
  ])("reads %s", (_label, html, expected) => {
    expect(reads(html)).toEqual(expected);
  });

  it.each<[string, string]>([
    ["no form", heading],
    ["two inputs", one(`<input name="DobDay" maxlength="2"><input name="DobMonth" maxlength="2">`)],
    [
      "inputs that do not each say their part",
      one(`<input maxlength="2"><input maxlength="2"><input maxlength="4">`),
    ],
    [
      "an input that its hint and its name call different parts",
      page({ fields: three.replace('placeholder="DD"', 'placeholder="MM"') }),
    ],
    ["a year of two digits", page({ fields: three.replace('maxlength="4"', 'maxlength="2"') })],
    ["a date whose order it does not say", one(`<label>Date of birth <input></label>`)],
    [
      "a date whose example fits both orders",
      one(`<label>Date of birth <input placeholder="01/02/1985"></label>`),
    ],
    [
      "a date with two formats",
      one(`<label>Date of birth (DD/MM/YYYY) <input placeholder="MM/DD/YYYY"></label>`),
    ],
    ["a date input of something else", one(`<label>Start <input type="date" name="from"></label>`)],
    ["a value in one of them", page({ fields: three.replace("<input", '<input value="7"') })],
    ["a second date", page({ fields: three + three })],
    ["a consent box", page({ fields: `${three}<label><input type="checkbox"> I agree</label>` })],
    [
      "a consent box drawn by its label",
      page({ fields: `${three}<input type="checkbox" id="c" hidden><label for="c">OK</label>` }),
    ],
    [
      "a consent box that is no input",
      page({ fields: `${three}<div role="checkbox" tabindex="0">OK</div>` }),
    ],
    ["another field in the form", page({ fields: `${three}<input name="postcode">` })],
    ["another field beside the form", page({ below: `<p>City <input name="city"></p>` })],
    ["a password", page({ before: `<header><input type="password"></header>` })],
    ["a code", page({ after: `<input autocomplete="one-time-code">` })],
    [
      "a frame in the form",
      page({ fields: `${three}<iframe srcdoc="x" width="300" height="80"></iframe>` }),
    ],
    [
      "a card's date",
      page({ fields: three.replaceAll("Dob", "CardExpiry").replace("<input", "<input id=cvv") }),
    ],
    ["two submit buttons", page({ button: submit + submit })],
    ["no button", page({ button: "" })],
    ["a button that names nothing", page({ button: "<button></button>" })],
    ...[
      "Delete account",
      "Cancel",
      "Back",
      "Register",
      "Pay now",
      "Save",
      "Skip",
      "Agree and continue",
      "同意して次へ",
      "変更する",
      "申し込む",
    ].map((name): [string, string] => [
      `a button named ${name}`,
      page({ button: `<button>${name}</button>` }),
    ]),
    ...[
      "Date of birth",
      "Enter your date of birth and press Confirm",
      "Confirm your email address",
      "Verify your age: enter your date of birth",
      "Confirm your date of birth to register",
      "Confirm your date of birth to create your account",
      "Create account: confirm your date of birth",
      "Book an appointment: confirm your date of birth",
      "Update and confirm your date of birth",
      "Confirm your child's date of birth",
      "Confirm the patient's date of birth",
      "Confirm your date of birth to pay your order",
      "生年月日",
      "Confirm your personal information and date of birth",
      "生年月日を入力し、確認ボタンを押してください",
      "お子さまの生年月日の確認",
      "会員登録 生年月日の確認",
      "お申込者さまの生年月日のご確認",
    ].map((text): [string, string] => [`the heading ${text}`, page({ head: `<h1>${text}</h1>` })]),
    // What a page says of its task beside a sentence that confirms the birth date.
    ...[
      "Delete your account",
      "Close account",
      "Cancel subscription",
      "Authorise release of your records",
      "Turn off two-step verification",
      "Link your account",
      "Consent to share your records",
      "Sign your document",
      "Share results with a doctor",
      "Request a repeat prescription",
      "Correct your date of birth",
      "Set your date of birth",
      "Complete your account",
      "Win a prize!",
      "Your documents",
      "退会手続き",
      "解約",
      "アカウント削除",
    ].flatMap((text): [string, string][] => [
      [
        `the heading ${text} over it`,
        page({
          head: `<h1>${text}</h1><p>To continue, confirm your date of birth.</p><p>本人確認のため生年月日を入力してください。</p>`,
        }),
      ],
      [`the heading ${text} in the content`, plain({ beside: `<h2>${text}</h2>` })],
      [`the text ${text} in its card`, plain({ asks: `${text}</p><p>Confirm date of birth` })],
    ]),
    ...[
      "Delete your account",
      "Consent to share your records",
      "Your child's appointment",
      "Pay your bill",
      "退会手続き",
    ].flatMap((text): [string, string][] => [
      [`the text ${text} beside its card`, plain({ beside: `<div class="title">${text}</div>` })],
    ]),
    [
      "a heading of another task that the site's name repeats",
      page({ before: `<a href="/">Close account</a>`, head: `<h1>Close account</h1>${heading}` }),
    ],
    [
      "a heading of another task above the content",
      page({ before: `<header><h1>Delete your account</h1></header>` }),
    ],
    ...[
      "Confirm your new date of birth",
      "Confirm customer date of birth",
      "Confirm the member's date of birth",
      "Confirm the caller's date of birth",
      "Confirm your date of birth is on the passport.",
      "Confirm your date of birth to cancel",
      "Confirm your date of birth and email address",
      "Confirm we can give your date of birth",
      "Confirm your date of birth to receive your results",
      "Enter your date of birth (optional)",
      "退会するため生年月日を入力してください",
      "変更後の生年月日の確認",
      "Date of birth",
      "Enter your date of birth",
      "",
    ].map((text): [string, string] => [
      `only the sentence ${text}`,
      plain({ asks: text, label: text }),
    ]),
    ...(
      [
        ["Personal information", "Enter your date of birth"],
        ["Please provide your personal information", "Enter your date of birth"],
        ["個人情報の入力", "生年月日を入力してください"],
        ["プライバシー", "生年月日を入力してください"],
        ["安全", "生年月日を入力してください"],
        ["For your security", "Enter your date of birth"],
        ["For your security, enter your date of birth", "Date of birth"],
        ["Are you 18?", "Confirm date of birth"],
        ["18 years required", "Confirm date of birth"],
        ["18+", "Confirm date of birth"],
        ["Enter if you are 18", "Confirm date of birth"],
      ] as const
    ).map(([text, label]): [string, string] => [
      `the text ${text} beside ${label}`,
      plain({ asks: text, label }),
    ]),
    ...[
      `<h1><img alt="Delete your account" src="data:," width="99" height="20"></h1>`,
      `<h1 aria-label="Give access to your GP"><svg width="99" height="20"></svg></h1>`,
      `<h1><svg width="99" height="20"></svg></h1>`,
    ].map((head): [string, string] => [
      `the heading ${head}`,
      page({ head: `${head}<p>Confirm date of birth</p>` }),
    ]),
    [
      "a picture that names another task elsewhere in the content",
      plain({ beside: `<img alt="Delete your account" src="data:," width="99" height="20">` }),
    ],
    ...[
      `<img alt="Give access to your GP" src="data:," width="99" height="20">`,
      `<svg width="99" height="20"><text y="9">Give access to your GP</text></svg>`,
      `<style>.also::before { content: "Give access to your GP" }</style><p class="also"></p>`,
      `<style>.also::after { content: "Give access to your GP" }</style><p class="also"></p>`,
    ].map((drawn): [string, string] => [
      `the drawn words ${drawn}`,
      page({ fields: `${drawn}${three}` }),
    ]),
    ...["form", "main"].map((region): [string, string] => [
      `another task in the name of its ${region}`,
      page().replace(`<${region}`, `<${region} aria-label="Give access to your GP"`),
    ]),
    [
      "another task in the name of a section, by an element out of sight",
      `<p id="n" hidden>Give access to your GP</p><section aria-labelledby="n">${page()}</section>`,
    ],
    // A title is one whatever element it is.
    ...[
      "Give access to your GP",
      "Allow Synthetic to see your records",
      "Are you over 18?",
      "Permanently wipe your data",
      "年齢確認",
      "口座の凍結",
      "サービスの利用をやめる",
    ].flatMap((text): [string, string][] => {
      const card = `<form><p>Confirm date of birth</p>${three}${submit}</form>`;
      const between = "<p>My account</p>";
      return [
        [`the text ${text} directly before its form`, `<main><p>${text}</p>${card}</main>`],
        [`the bare text ${text} before its form`, `<main>${text} ${card}</main>`],
        [
          `the larger text ${text}`,
          `<main><div style="font-size:24px">${text}</div>${between}${card}</main>`,
        ],
        [
          `the text ${text} with a bold word`,
          `<main><p>${text.slice(0, 2)}<b>${text.slice(2)}</b></p>${between}${card}</main>`,
        ],
      ];
    }),
    ...["Close account", "Cancel subscription", "Cancel my appointment"].flatMap(
      (name): [string, string][] => [
        [
          `the button ${name} beside the one that sends`,
          page({ button: `${submit}<button type="button">${name}</button>` }),
        ],
        [
          `the button Cancel that is called ${name}`,
          page({ button: `${submit}<button type="button" aria-label="${name}">Cancel</button>` }),
        ],
      ],
    ),
    ...["aria-label", "title"].map((name): [string, string] => [
      `a button whose ${name} says more than its text`,
      page({ button: `<button ${name}="Submit and wipe my data">Submit</button>` }),
    ]),
    [
      "a button with a name too long to be one",
      page({
        button: `<button aria-label="Submit ${"and wipe my data ".repeat(9)}">Submit</button>`,
      }),
    ],
    ...[
      "/account/delete",
      "?then=delete_account",
      "#close-account",
      "/a?to=%2Faccount%2Fdelete",
    ].map((address): [string, string] => [
      `a button that sends the form to ${address}`,
      page({ button: `<button formaction="${address}">Submit</button>` }),
    ]),
    [
      "a task that is about safety",
      plain({
        asks: "Protect your account</p><p>Enter your date of birth",
        label: "Date of birth",
      }),
    ],
    [
      "words that contact someone to close it",
      plain({ asks: "Confirm date of birth</p><p>Contact us to close your account" }),
    ],
    ...["PassportIssue", "PassportExpiry", "Visit", "Start", "ChildDob"].map(
      (name): [string, string] => [
        `inputs named ${name}`,
        page({ fields: three.replaceAll("Dob", name) }),
      ],
    ),
    [
      "a label of another date",
      page({ fields: three.replace("<input", `<label for="x">Issue day</label><input id="x"`) }),
    ],
    [
      "the date in a dialog over another page",
      `<main><h1>Delete your account</h1></main><dialog open>${plain()}</dialog>`,
    ],
    [
      "the date in a dialog",
      `<dialog open>${heading}<form>${three}${submit}</form></dialog><p>Synthetic</p>`,
    ],
    [
      "a label of another date that no one sees",
      page({ fields: three.replace("<input", `<input aria-label="Issue day"`) }),
    ],
    ["another field beside its card", plain({ beside: `<p>City <input name="city"></p>` })],
    ["an amount alone beside its card", plain({ beside: "<p>£25.00</p>" })],
    ["another person beside its card", plain({ beside: "<p>For your child</p>" })],
    ["an input of a card elsewhere", page({ after: `<input autocomplete="cc-number">` })],
    ["a hidden input", page({ fields: three.replace("<input", `<input style="display:none"`) })],
    [
      "an input moved off the page",
      page({ fields: three.replace("<input", `<input style="position:absolute;left:-9999px"`) }),
    ],
    [
      "a layer over its inputs",
      page({
        after: `<div style="position:fixed;inset:0;background:white">Synthetic notice</div>`,
      }),
    ],
    [
      "a CAPTCHA to solve",
      page({
        below: `<iframe title="reCAPTCHA" src="https://www.google.com/recaptcha/api2/anchor?k=synthetic" width="304" height="78"></iframe>`,
      }),
    ],
    ["a profile", page({ head: `<h1>My profile</h1><h2>Confirm date of birth</h2>` })],
    ["an amount", page({ below: "<p>Total: £25.00</p>" })],
    ["a payment", page({ below: "<button type=button>Transfer money</button>" })],
    [
      "words that agree to something by the press",
      page({ fields: `${three}<p>By clicking Submit you agree to the terms.</p>` }),
    ],
  ])("is none with %s", (_label, html) => {
    expect(reads(html)).toBe(undefined);
  });

  it("does not read a title that registers as a page to confirm", () => {
    expect(reads(page(), "Register | Synthetic")).toBe(undefined);
    expect(reads(page(), "Confirm date of birth | Synthetic Children's")).toBeDefined();
  });

  it("does not take a page at the address of another task", () => {
    const path = location.pathname + location.search;
    try {
      history.replaceState(null, "", "/account/delete/verify-dob");
      expect(reads(plain())).toBe(undefined);
      for (const address of ["?for=delete-account", "#/account/delete", "?to=%2Faccount%2Fclose"]) {
        history.replaceState(null, "", `/account/verify-dob${address}`);
        expect(reads(plain())).toBe(undefined);
      }
      history.replaceState(null, "", "/account/verify-dob?token=synthetic%zz");
      expect(reads(plain())).toBeDefined();
      history.replaceState(null, "", "/account/verify-dob");
      for (const address of ["/verify?for=delete-account", "/verify#close-account"])
        expect(reads(plain().replace("<form", `<form action="${address}"`))).toBe(undefined);
      expect(reads(plain(), "My Account - Patient Portal")).toBeDefined();
      expect(reads(plain(), "Close account - Patient Portal")).toBe(undefined);
      expect(reads(plain().replace("<form", `<form action="/records/share"`))).toBe(undefined);
    } finally {
      history.replaceState(null, "", path);
    }
  });

  it.each<[string, string]>([
    ["a message in the place for one", plain({ wrong: "The date of birth is not right." })],
    ["the same, with the values back", plain({ wrong: "Not right", values: ["05", "04", "1990"] })],
    ["an alert", page({ before: `<div role="alert">Incorrect. 1 attempt left.</div>` })],
    [
      "a message as jQuery Validate writes it",
      page({ fields: `${three}<label class="error" for="x">Please enter a valid date.</label>` }),
    ],
    [
      "an input marked as wrong",
      page({ fields: three.replace("<input", `<input aria-invalid="true"`) }),
    ],
    ["a box marked as wrong", page({ fields: `<div class="has-error">${three}</div>` })],
    ["plain words", page({ below: "<p>1 attempt left before your account is locked</p>" })],
    ["plain words in Japanese", page({ fields: `${three}<p>生年月日が一致しません。</p>` })],
    [
      "a message an input names",
      page({
        fields: `${three.replace("<input", `<input aria-errormessage="m"`)}<p id="m">Oh no</p>`,
      }),
    ],
  ])("reads %s as an error, and gives such a page nothing", (_label, html) => {
    expect(reads(html)).toBe(undefined);
    expect(birthDateState(document)).toBe("refused");
  });

  it("reads no error where there is none", () => {
    for (const html of [
      plain(),
      page({ fields: `${three}<p>If your date of birth is wrong, contact us to update it.</p>` }),
      page({
        before: `<div role="alert"></div><div aria-live="assertive">Confirm date of birth</div>`,
      }),
      page({ fields: `${three}<span class="text-danger">* Required</span>` }),
    ]) {
      expect(reads(html)).toBeDefined();
      expect(birthDateState(document)).toBe("asked");
    }
    // Whatever such a page says, its inputs came back.
    reads(plain({ asks: "Hello", values: ["05", "04", "1990"] }));
    expect(birthDateState(document)).toBe("asked");
    reads("<h1>Welcome</h1><form><input name='surname'></form>");
    expect(birthDateState(document)).toBe(undefined);
  });

  it("leaves out messages while the date is typed", () => {
    reads(page({ fields: `${three}<span class="error">Please fill in the year</span>` }));
    expect(birthDatePage(document)).toBe(undefined);
    expect(birthDatePage(document, { typing: true })).toBeDefined();
  });

  it("tells whether each input has room for a date and holds it", () => {
    reads(
      page({
        fields: `<input name="DobDay" maxlength="2"><select name="DobMonth">${options("Month", 1, 12)}</select>
          <select name="DobYear">${options("Year", 1995, 2010)}</select>`,
      }),
    );
    const { fields } = birthDatePage(document)!;
    expect(fields.map((field) => fitsDate(field, date))).toEqual([true, true, false]);
    expect(fields.map((field) => holdsDate(field, date))).toEqual([false, false, false]);
    const [day, month] = fields.map(({ control }) => control);
    day!.value = "5";
    (month as HTMLSelectElement).selectedIndex = 4;
    expect(fields.map((field) => holdsDate(field, date))).toEqual([true, true, false]);
    // Filled, it is no more the empty page, but still the same one.
    expect(birthDatePage(document)).toBe(undefined);
    expect(birthDatePage(document, { filled: () => true })?.button.textContent).toBe("Submit");
  });
});
