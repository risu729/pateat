import * as v from "valibot";
import { describe, expect, it } from "vitest";
import { loginRecipeSchema } from "./login/route-schema";
import { laterStartSteps, recipeStartSteps } from "./login/routes";
import { advancesUsername, loginStepSchema, type LoginStep } from "./login/targets";
import {
  namesJoiningOffer,
  namesNewAccount,
  namesProgram,
  namesProgramOffer,
  namesSigningIn,
  namesSignInOnly,
  readsAsSignInPage,
  readsLanguage,
  titlesNewAccount,
  type SignInPageWords,
} from "./sign-in-page";

// A sign-in page whose only password input is marked `new-password` (ADR 0018 amendment of
// 2026-12-25).

describe("a button that signs in and does nothing else", () => {
  it.each([
    "ログイン",
    "ログインする",
    "サインイン",
    "ﾛｸﾞｲﾝ",
    "Log in",
    "LOGIN",
    "Log-in",
    "Sign in",
    " Sign  in ",
    "Log on",
    "Log in to your account",
  ])("takes %s", (text) => expect(namesSignInOnly(text)).toBe(true));
  it.each([
    "登録してログイン",
    "ログイン・新規登録",
    "ログインまたは登録",
    "Sign up and log in",
    "Sign in or create account",
    "Sign up",
    "Continue",
    "Next",
    "次へ",
    "送信",
    "登録する",
    "Google でログイン",
    "Log in with a passkey",
    "Se connecter",
    "Anmelden",
    "登录",
    "로그인",
    "",
  ])("refuses %s", (text) => expect(namesSignInOnly(text)).toBe(false));
});

describe("a button that was just pressed", () => {
  it.each([
    "ログイン",
    "ログイン中",
    "ログイン中です…",
    "Signing in…",
    "Logging in",
    "お待ちください",
    "",
  ])("may say %s", (text) => expect(namesSigningIn(text)).toBe(true));
  it.each(["登録中", "登録してログイン中", "Creating account", "Continue"])(
    "may not say %s",
    (text) => expect(namesSigningIn(text)).toBe(false),
  );
});

describe("what joining would bring", () => {
  it("is told from what the button does", () => {
    for (const text of [
      "登録すると特典があります",
      "ご入会いただくとポイント2倍",
      "If you join, you earn points",
    ])
      expect(namesJoiningOffer(text), text).toBe(true);
    for (const text of [
      "ログインすると会員登録が完了します",
      "登録が完了します",
      "続行すると登録されます",
      "By signing up you agree to the Terms",
      "When you log in you register",
      "登録するとアカウントが作成されます",
      "登録すると、このパスワードが設定されます",
      "When you register, a new account is created with this password.",
      "If you sign up, choose a password of at least 8 characters",
    ])
      expect(namesJoiningOffer(text), text).toBe(false);
  });
});

describe("what a reward scheme offers beside its box", () => {
  it("is told from what the page does", () => {
    for (const text of ["My Example Rewards", "Reward program", "MyExample リワード"])
      expect(namesProgram(text), text).toBe(true);
    for (const text of [
      "Stay signed in",
      "I agree to the terms",
      "ログイン状態を保持する",
      "Newsletter",
      "Send me offers",
      "Promotions",
      "メルマガを受け取る",
      "メールマガジン",
      "お得な情報",
      "キャンペーン",
    ])
      expect(namesProgram(text), text).toBe(false);
    for (const text of [
      "Join for Free",
      "Rewards Signup",
      "By joining, you agree to the terms",
      "リワードプログラムに参加（無料）",
    ])
      expect(namesProgramOffer(text), text).toBe(true);
    for (const text of [
      "Join and create an account",
      "By clicking Log in you join Example",
      "会員登録",
      "サインアップしてアカウントを作る",
      "At least 8 characters",
      "Subscribe to our newsletter",
      "メールマガジンを購読",
    ])
      expect(namesProgramOffer(text), text).toBe(false);
  });
});

describe("a language read here", () => {
  it.each(["ja", "ja-JP", "ja_JP", "jp", "en", "EN-us", "", " ", undefined, null])(
    "may be declared as %s",
    (lang) => expect(readsLanguage(lang)).toBe(true),
  );
  it.each(["de", "zh-CN", "ko", "fr-FR"])("is not %s", (lang) =>
    expect(readsLanguage(lang)).toBe(false),
  );
});

describe("words of a new account or a new password", () => {
  it.each([
    "Create a password",
    "Create account",
    "Create your free Example account",
    "Choose a strong password",
    "Set your password",
    "Set up a password",
    "Confirm password",
    "Re-enter password",
    "New password",
    "Sign up",
    "Register",
    "Registration",
    "Join Example",
    "At least 8 characters",
    "Must contain a number",
    "登録またはサインイン",
    "新規会員登録",
    "会員登録(無料)",
    "アカウントを作成",
    "パスワードを設定",
    "パスワードの設定",
    "パスワードを決めてください",
    "新しいパスワード",
    "パスワード(確認用)",
    "パスワードを再入力",
    "8文字以上で入力",
    "利用登録",
    "アカウントをつくる",
    "IDを作る",
    "お申し込み",
    "お申込み",
    "利用開始",
    "はじめてご利用の方",
    "初めてのご利用",
    "An account will be created for you",
    "サインアップ",
    "アカウント発行",
    "アカウントの発行",
    "Get your account",
    "Get your free Example account",
    "8〜20文字で入力してください",
    "８～２０文字",
    "8文字から20文字",
    "英字と数字を含めてください",
    "8+ characters",
    "8-20 characters",
    "このメールアドレスは登録されていません",
    "アカウントが見つかりません",
    "We couldn't find an account with that email",
    "We couldn't find your account",
    "No account found",
    "Account not found",
  ])("finds them in %s", (text) => expect(namesNewAccount(text)).toBe(true));
  it.each([
    "ログイン | Example Japan",
    "Sign in - Example",
    "パスワードを入力",
    "ご登録のパスワードを入力してください",
    "登録済みのメールアドレス",
    "パスワードを表示",
    "パスワードをお忘れですか?",
    "Forgot your password?",
    "Show password",
    "Welcome back",
    "Enter the password for your registered email",
    "ログイン状態を保持する",
    "登録情報",
    "登録されているメールアドレス",
    "認証コードを6桁で送信します",
    "Get help with your account",
    "Can't find what you need?",
  ])("finds none in %s", (text) => expect(namesNewAccount(text)).toBe(false));
  it.each(["登録中", "登録情報の入力", "ご登録内容の確認", "Example に参加", "プログラムにご参加"])(
    "finds them in %s only as a title or a heading",
    (text) => {
      expect(titlesNewAccount(text)).toBe(true);
      expect(namesNewAccount(text)).toBe(false);
    },
  );
  it.each(["ログイン", "ご登録のパスワードを入力してください", "Sign in - Example"])(
    "finds none in %s as a title",
    (text) => expect(titlesNewAccount(text)).toBe(false),
  );
});

describe("a page that reads as a sign-in page", () => {
  const page: SignInPageWords = {
    submit: "ログイン",
    title: "ログイン | Example Japan",
    headings: ["パスワードを入力"],
    names: ["パスワード"],
    described: [],
    near: [],
    buttons: ["ログイン", "パスワードを表示"],
  };
  it("takes the page after an identifier, and one in English", () => {
    expect(readsAsSignInPage(page)).toBe(true);
    for (const heading of [
      "パスワード",
      "パスワードを入力してください",
      "ご登録のパスワードを入力してください。",
      "パスワードを入力してログイン",
      "おかえりなさい",
      "Example ID パスワード",
      "Pokémon へようこそ",
    ])
      expect(readsAsSignInPage({ ...page, headings: [heading] }), heading).toBe(true);
    for (const heading of [
      "Password",
      "Enter your password",
      "Please enter your password to sign in",
      "Log in with your password",
      "Welcome back",
    ])
      expect(
        readsAsSignInPage({ ...page, submit: "Log in", headings: [heading], names: ["Password*"] }),
        heading,
      ).toBe(true);
    for (const button of ["パスワードを再設定", "パスワードをお忘れですか", "Reset your password"])
      expect(readsAsSignInPage({ ...page, buttons: ["ログイン", button] }), button).toBe(true);
    for (const near of [
      "New My Example Rewards members get 10% off",
      "New members save more",
      "New arrivals",
      "New offers by email",
      "新しい商品が入荷しました",
      "登録情報",
      "プログラムに参加します",
    ])
      expect(readsAsSignInPage({ ...page, near: [near] }), near).toBe(true);
    const { title: _, ...untitled } = page;
    expect(readsAsSignInPage({ ...untitled, headings: [], names: [] })).toBe(true);
  });
  it.each<[string, Partial<SignInPageWords>]>([
    ["the button also registers", { submit: "登録してログイン" }],
    ["the button only goes on", { submit: "Continue" }],
    ["the title creates an account", { title: "Create account - Example" }],
    ["the title registers", { title: "新規会員登録 | Example Japan" }],
    ["the heading creates a password", { headings: ["Create a password"] }],
    ["another heading creates an account", { headings: ["パスワードを入力", "Create account"] }],
    ["the heading names a password in unknown words", { headings: ["A password of your own"] }],
    ["the label names a password in unknown words", { names: ["Password for your membership"] }],
    ["the label sets a password", { names: ["パスワードを設定"] }],
    ["the text beside it says what a new one holds", { near: ["半角英数字8文字以上"] }],
    ["the text beside it names a new password", { near: ["Your new password"] }],
    ["the text beside it names a new account", { near: ["Your new Example account"] }],
    ["the text beside it names a new one in Japanese", { near: ["新しいアカウント"] }],
    ["the text beside it speaks to new members", { near: ["New members only"] }],
    ["the field is described as new", { described: ["Choose something new"] }],
    ["the title registers now", { title: "登録中 | Example Japan" }],
    ["the heading asks for the registration's details", { headings: ["登録情報の入力"] }],
    ["the heading joins", { headings: ["Example に参加"] }],
    ["the site's header creates an account", { banner: ["Create account"] }],
    ["another button registers", { buttons: ["ログイン", "新規登録"] }],
    ["the heading resets a password", { headings: ["パスワードを再設定"] }],
    ["the heading is in another language", { headings: ["Passwort für dein Konto wählen"] }],
    ["the label is in another script", { names: ["비밀번호"] }],
  ])("refuses one where %s", (_, change) =>
    expect(readsAsSignInPage({ ...page, ...change })).toBe(false),
  );
});

const id = (value: string) => ({ by: "id", value }) as const;
const fill = (slot: string, change: object = {}) => ({
  kind: "fill" as const,
  path: "/login",
  effect: "prepare" as const,
  fields: [{ slot, target: id(slot) }],
  ...change,
});
const click = (value: string, purpose: "advance" | "submit", change: object = {}) => ({
  kind: "click" as const,
  path: "/login",
  target: id(value),
  purpose,
  ...change,
});
const words = { title: "Log in", heading: "Password", field: "Password", button: "Log in" };
const mark = { signInPage: words };
const [name, next, password, go] = [
  fill("username"),
  click("next", "advance"),
  fill("password", mark),
  click("go", "submit", mark),
];
const route = (steps: unknown[], change: object = {}) =>
  v.safeParse(loginRecipeSchema, {
    version: 1,
    id: "synthetic-marked",
    revision: 1,
    origin: "https://shop.example.test",
    pageKind: "sign-in",
    slots: ["username", "password"],
    steps,
    maxSubmissions: 3,
    ...change,
  });

describe("a stored step marked `signInPage`", () => {
  it("follows the advance that took the username, on its path or another", () => {
    expect(route([name, next, password, go]).success).toBe(true);
    const later = { path: "/password" };
    expect(route([name, next, { ...password, ...later }, { ...go, ...later }]).success).toBe(true);
  });
  it.each<[string, unknown[]]>([
    ["starts a login", [password, go]],
    ["is on the username's own page", [name, password, go]],
    ["follows a submit", [name, click("next", "submit"), password, go]],
    ["follows a second advance", [name, next, click("more", "advance"), password, go]],
    ["follows an advance that took another value", [fill("branch"), next, password, go]],
    ["has no marked press", [name, next, password, click("go", "submit")]],
    ["has a press on another path", [name, next, password, { ...go, path: "/other" }]],
    ["is a press alone", [name, next, fill("password"), go]],
    [
      "has a press that says other words",
      [name, next, password, { ...go, signInPage: { ...words, title: "Example" } }],
    ],
    [
      "has a press that says fewer",
      [name, next, password, { ...go, signInPage: { button: "Log in" } }],
    ],
  ])("is refused where it %s", (_, steps) =>
    expect(
      route(steps, { slots: ["username", "password", "branch"] }).issues?.map(
        ({ message }) => message,
      ),
    ).toEqual(["A sign-in page's new-password field follows the page that took the username"]),
  );
  it("types the password alone, and presses a button that submits", () => {
    const parses = (step: unknown) => v.safeParse(loginStepSchema, step).success;
    expect(parses(password)).toBe(true);
    expect(parses(go)).toBe(true);
    for (const step of [
      fill("username", mark),
      { ...password, fields: [...password.fields, { slot: "pin", target: id("pin") }] },
      { ...password, effect: "submit", event: "change" },
      { ...password, signInPage: true },
      { ...password, signInPage: { title: "Log in" } },
      { ...password, signInPage: { ...words, heading: "x".repeat(121) } },
      click("go", "advance", mark),
      { ...go, press: "enter" },
      { ...go, shows: "ログイン" },
    ])
      expect(parses(step), JSON.stringify(step)).toBe(false);
  });
  it("never starts a login", () => {
    const marked = route([name, next, password, go]);
    const plain = route([name, next, fill("password"), click("go", "submit")]);
    if (!marked.success || !plain.success) throw new Error("Invalid synthetic recipe");
    expect(laterStartSteps(plain.output).map(({ index }) => index)).toEqual([2]);
    expect(laterStartSteps(marked.output)).toEqual([]);
    expect(recipeStartSteps(marked.output)).toHaveLength(1);
  });
});

describe("a route that ends with the advance that took the username", () => {
  const steps = (...entries: object[]) => entries as LoginStep[];
  it("fills the username last, before that one advance, and no password", () => {
    expect(advancesUsername(steps(name, next))).toBe(true);
    expect(advancesUsername(steps(fill("username", { effect: "advance", event: "change" })))).toBe(
      true,
    );
    expect(advancesUsername(steps())).toBe(false);
    expect(advancesUsername(steps(name))).toBe(false);
    expect(advancesUsername(steps(next))).toBe(false);
    expect(advancesUsername(steps(name, next, next))).toBe(false);
    expect(advancesUsername(steps(name, next, fill("branch"), next))).toBe(false);
    expect(advancesUsername(steps(fill("password"), name, next))).toBe(false);
  });
});
