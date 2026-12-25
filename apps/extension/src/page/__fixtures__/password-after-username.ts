// A synthetic page with the structure of Lenovo ID's sign-in, read on 2026-12-25 (#2334,
// ADR 0018 amendment of that day): one page whose main part first asks for the address and
// then, in place, for the password in an input marked `new-password`, outside every form. The
// site's header holds a search with a combo box, its footer a newsletter's address and a
// country to choose, the heading's `aria-label` repeats its text, and a box joins a reward
// scheme.

export interface SiteTexts {
  readonly heading: string;
  readonly welcome: string;
  readonly password: string;
  readonly stay: string;
  readonly rewards: { readonly name: string; readonly label: string; readonly join: string };
  readonly offer: string;
  readonly submit: string;
  readonly code: string;
  readonly banner: string;
}
export const japanese: SiteTexts = {
  heading: "パスワードを入力",
  welcome: "ようこそ！パスワードを入力してログインしてください。",
  password: "パスワード",
  stay: "ログイン状態を保持する",
  rewards: {
    name: "My Example Rewards",
    label: "MyExample リワード",
    join: "リワードプログラムに参加（無料）",
  },
  offer:
    "購入等でポイントを獲得＆利用できるリワードプログラムに参加します。<a href='/rewards'>詳しくはこちら</a>。",
  submit: "ログイン",
  code: "認証コードでログインする",
  banner: "",
};
/** The same page in English, with its words beside the box and a banner of the shop. */
export const english: SiteTexts = {
  heading: "Enter your password",
  welcome: "Welcome back! Enter your password to sign in.",
  password: "Password",
  stay: "Keep me signed in",
  rewards: { name: "My Example Rewards", label: "Rewards Signup", join: "Join for Free" },
  offer:
    "Earn Rewards for everything you buy. Free to Join. By joining, you agree to the <a href='/terms'>terms</a>.",
  submit: "Sign In",
  code: "Sign in with a one-time code",
  banner: "New My Example Rewards members get 10% off",
};

const header = `<div class="shared-header"><header>
  <div role="presentation"><ul><li><a href="/register">登録またはサインイン</a></li></ul>
    <button type="button">窓口一覧</button></div>
  <div role="search"><form>
    <div role="combobox" tabindex="0" aria-label="Category" aria-expanded="false">すべて</div>
    <input id="commonHeaderSearch" type="text" role="combobox" autocomplete="off"
      placeholder="キーワード検索" aria-haspopup="listbox"></form></div></header></div>`;
const footer = `<div><footer>
  <section><h2>メールマガジンに登録</h2><form><label for="common-footer-email">メール</label>
    <input id="common-footer-email" autocomplete="email" value="">
    <button type="submit" aria-label="登録"></button></form></section>
  <section><h2 id="common-footer-country-label">国・地域を選択</h2>
    <div role="combobox" aria-haspopup="listbox" aria-labelledby="common-footer-country-label"
      aria-expanded="false"><input type="text" role="textbox" value=""
        aria-labelledby="common-footer-country-label" placeholder="国・地域を選択してください"></div>
    <ul role="listbox" style="display:none"></ul></section>
  <div role="navigation"><section><h2>ショッピング</h2></section></div></footer></div>`;

/** The main part once the address was taken. */
export const passwordPart = (texts: SiteTexts) => `<div class="signIn">
  <div aria-level="1" id="main" role="heading" aria-label="${texts.heading}" tabindex="-1">${texts.heading}</div>
  <div aria-live="polite" aria-atomic="true"></div>
  <div>${texts.welcome}</div><div>${texts.banner}</div>
  <div class="signIn_input"><input type="password" id="inputField" autocomplete="new-password"
      tabindex="0" aria-required="true" aria-label="${texts.password}">
    <label for="inputField">${texts.password}</label>
    <div aria-label="show password" role="button" tabindex="0"></div></div>
  <div><div><div><input type="checkbox" tabindex="0" aria-label="${texts.stay}"></div>
      <span>${texts.stay}</span></div>
    <span role="link" tabindex="0" aria-label="パスワードを忘れた場合">パスワードを忘れた場合</span></div>
  <div class="signIn_loyalty">
    <div><div><input type="checkbox" id="rewards" tabindex="0" aria-label="${texts.rewards.name}"></div>
      <div>${texts.rewards.label}</div></div>
    <div>${texts.rewards.join}</div><br>
    <div aria-label="learn more about the rewards">${texts.offer}</div></div>
  <button tabindex="0" id="go" aria-label="${texts.submit}" disabled>${texts.submit}</button>
  <div><div>または</div></div>
  <button role="link" tabindex="0" aria-label="${texts.code}">${texts.code}</button>
  <div style="display:none"><h3 aria-label="認証コードの入力">認証コードの入力</h3>
    <input type="text" id="mfa-fields-code" name="code"><button>提出する</button></div></div>`;

/** The main part before it. */
export const addressPart = `<div class="signIn">
  <div aria-level="1" id="main" role="heading" aria-label="ログイン">ログイン</div>
  <input type="email" id="emailInput" aria-label="Eメールアドレス">
  <button type="button" id="next">次に進む</button></div>`;

/** The whole page's body around `part`. */
export const siteBody = (part: string) =>
  `<h1 style="height:0;width:0;overflow:hidden">ログイン</h1><div class="page_body">${header}
    <main class="main_content"><div><div class="app">${part}</div></div></main>${footer}</div>`;
