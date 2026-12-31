// Whether a page registers an account, and its two password inputs (ADR 0018 amendment of
// 2026-12-30): the saved password goes into both, and into no other page's by this rule.
import {
  currentWording,
  fieldWords,
  loginFieldTargetSchema,
  namesCodeInput,
  namesPasskey,
  namesSignInOnly,
  creationText,
  newWording,
  otherSecretWording,
  registersPasskey,
  type LoginFieldTarget,
} from "@pateat/contracts";
import * as v from "valibot";
import { typedFields } from "../observation/extract-controls";
import { fieldLabel } from "../observation/extract-labels";
import { locate, locatorIndex } from "../observation/extract-locators";
import { headings } from "./form-words";
import { signedInByLogout } from "./logout-controls";
import { presenceMiss } from "./presence";
import { closestAcross, composedOrder, formOf, queryAll } from "./shadow";
import { overlaid } from "./sign-in-layer";
import { codeMarked, writable } from "./target-state";
import { autocompleteTokens, findTargets, visible } from "./targets";
import { buttonText, controlName, isButton, isScriptButton, scriptControls } from "./text";

/** Words of a field that takes the value of the one before it once more. */
const repeatWording =
  /再入力|再度|もう\s*一度|(?<!本人)確認(?!\s*(?:番号|コード|キー))|\b(?:confirm(?:ation)?|repeat|re ?(?:enter|type)|again|verify)\b/iu;
/** What a site adds to the first field's name for the second, as `Password` and `Password_R`. */
const repeatAffix =
  /^(?:r|re|cfm|conf|confirm|confirmation|check|verify|repeat|retype|reenter|again|kakunin)$/u;
/** Words of a page that changes, resets or edits what an account that exists has. */
export const changeWording =
  /変更|更新(?!情報|日|履歴)|編集|修正|訂正|再設定|再発行|リセット|忘れ|期限(?:が)?切れ|\b(?:reset(?:ting)?|chang(?:e|ing)|updat(?:e|ing)|renew(?:al)?|edit(?:ing)?|modif(?:y|ying)|expired|forgot(?:ten)?|recover(?:y)?)\b/iu;
/** A new password, for a text that is no field's: "New customer" registers. */
const newPasswordWording =
  /\bnew (?:\w+ ){0,2}pass ?(?:word|code|phrase)s?\b|新(?:しい|規)?\s*(?:の\s*)?パスワード/iu;
/** An account someone else made for the person, or that the person makes for someone else. */
export const othersAccountWording =
  /招待|有効化|初回ログイン|初期パスワード|(?:ユーザー?|メンバー|アカウント|スタッフ|社員|従業員|担当者|管理者)\s*[のを]?\s*(?:新規)?追加|(?:スタッフ|社員|従業員)\s*[のを]?\s*(?:新規)?登録|\b(?:invit(?:e[sd]?|ations?)|activat(?:e|ion|ing))\b|\badd (?:(?:an?|new|another) )*(?:team )?(?:users?|members?|accounts?|admins?|administrators?|staff|employees?|customers?)\b|\bregister (?:(?:an?|new|another) )+(?:users?|employees?)\b|\bcreate (?:(?:an?|new) )*(?:user|member|admin|administrator|employee)\b(?! (?:account|profile|id)\b)|^\s*new (?:user|member)\s*$/iu;
/** Words of a secret other than an account's password, wherever they stand. */
const protectWording =
  /出金|暗号化|復号|開封|\b(?:withdraw(?:als?|ing)?|encrypt(?:ed|ing|ion)?|decrypt(?:ed|ing|ion)?|keystore)\b/iu;
/** Things with a password of their own, right before the word. */
const ownPasswordWording =
  /(?:マスター|金庫|保管庫|バックアップ|アーカイブ|圧縮|解凍|zip|pdf|ファイル|共有|会議)\s*[のを用]?\s*パスワード|\b(?:master|vault|backups?|archives?|zip|pdf|files?|documents?|wallet|shar(?:e|ed|ing)|link|wi ?fi|network|database|smtp|ftp|api|meeting)(?: \w+)? pass ?(?:word|code|phrase)s?\b|\b(?:protect|lock)\b.*\bpass ?(?:word|code|phrase)\b/iu;
/** The same in an input's own texts, whose name need not say that it is a password. */
const ownPasswordInput = /\b(?:vault|archive|zip)\b/iu;
const passwordWording = /パスワード|\bpass ?(?:word|code|phrase)s?\b/iu;
const pinWording = /暗証番号|\bpin\b/iu;
/** Words of a page that registers someone. 「パスワード登録」 only sets a password. */
export const registerWording = new RegExp(
  `${creationText.source}|(?<!パスワード[のを]?\\s*)登録(?!済|情報|内容)|入会|応募|エントリー|申し?込|開設|サイン ?アップ|\\b(?:regist(?:er|ration|ering)?|signup|apply|entry|join|enroll?(?:ment)?|get started|new (?:account|customer|member))\\b`,
  "iu",
);
/** A button that keeps what is there, as an account's settings, or only sets a password. */
const keepsButton =
  /^(?:save\b.*|apply|(?:.*を)?(?:保存|適用)(?:する)?|set (?:(?:your|my|the) )?password|パスワードを?設定(?:する)?)$/iu;
/** A button beside a password input that shows it or makes one up. */
const toggleButton =
  /^(?:(?:パスワードを?)?(?:非?表示|隠す|見る)(?:する)?|(?:show|hide|view|reveal|toggle)\b.*|generate\b.*|.*(?:自動)?生成.*)$/iu;
/** A button that signs in through another account. */
const ssoButton = /.で(?:ログイン|サインイン)|\b(?:sign|log) ?in (?:with|using|via)\b/iu;

const reads = (wording: RegExp, texts: readonly string[]) =>
  texts.some((text) => wording.test(text.normalize("NFKC")) || wording.test(fieldWords(text)));

const saidOf = (input: HTMLInputElement) =>
  [fieldLabel(input), input.placeholder].filter((text): text is string => !!text);
const textsOf = (input: HTMLInputElement) =>
  [...saidOf(input), input.id, input.name].filter(Boolean);

const compact = (name: string) => name.toLowerCase().replaceAll(/[^\p{L}\p{N}]+/gu, "");
/** Whether `second` is `first` with what a site adds to repeat it, before or after. */
function repeatsName(first: string, second: string): boolean {
  const [one, two] = [compact(first), compact(second)];
  return (
    one !== "" &&
    ((two.startsWith(one) && repeatAffix.test(two.slice(one.length))) ||
      (two.endsWith(one) && repeatAffix.test(two.slice(0, -one.length))))
  );
}

/** Whether the second of two password inputs asks for the value of the first once more. */
function repeats(first: HTMLInputElement, second: HTMLInputElement): boolean {
  return (
    [first, second].every((input) => autocompleteTokens(input).includes("new-password")) ||
    repeatsName(first.id, second.id) ||
    repeatsName(first.name, second.name) ||
    (reads(repeatWording, textsOf(second)) && !reads(repeatWording, textsOf(first)))
  );
}

/** Whether a person sees the input and may type in it here: no layer lies over it. */
const shownInput = (input: HTMLInputElement) =>
  presenceMiss(input) === undefined && !overlaid(input);

/** The form an input or a button, also one only a script handles, belongs to. */
const ownerOf = (control: HTMLElement) =>
  isButton(control) || control instanceof HTMLInputElement
    ? formOf(control)
    : closestAcross(control, "form");

/** The page's shown buttons with their texts, but those that clear a form. */
const buttonsOf = (document: Document) =>
  queryAll<HTMLElement>(document, `button, input, a, ${scriptControls}`)
    .filter(
      (control) =>
        (isButton(control) ? control.type !== "reset" : isScriptButton(control)) &&
        visible(control),
    )
    .map((control) => ({
      control,
      native: isButton(control),
      text: (buttonText(control) ?? controlName(control) ?? "").normalize("NFKC"),
    }));

/** The shown fields to type in that ask for neither a password, a search nor a code. */
const otherFields = (document: Document) =>
  queryAll<HTMLInputElement>(document, "input").filter(
    (input) =>
      ["text", "email", "tel", "number"].includes(input.type) &&
      writable(input) &&
      !codeMarked(input) &&
      !namesCodeInput(textsOf(input)) &&
      !reads(/検索|\b(?:search|q|query)\b/iu, textsOf(input)) &&
      presenceMiss(input) === undefined,
  );

/**
 * What the page's address and the form's say of it, as words. Its query, which may name
 * another page, is left out.
 */
const pathsOf = (document: Document, form: HTMLFormElement | null) => {
  const action = form && Element.prototype.getAttribute.call(form, "action");
  return [
    document.location.pathname,
    (action && URL.parse(action, document.baseURI)?.pathname) || "",
  ].map(fieldWords);
};

/** Whether a title, a heading or a button names a secret other than an account's password. */
const namesOtherSecret = (text: string) =>
  [protectWording, ownPasswordWording, pinWording].some((wording) => reads(wording, [text])) ||
  (reads(otherSecretWording, [text]) && reads(passwordWording, [text]));

/**
 * The password inputs of a page that registers an account, or undefined: its only
 * password inputs are two empty ones of one form (or outside every form) that a person sees
 * and that take text, with no other field between them, and the second repeats the first. A
 * third one is a password change's or a sign-in's beside it, so such a page is none. Neither
 * is one whose inputs name the current password, a new one or another secret, or whose title,
 * headings, address or later buttons change or reset a password, speak of an account made by
 * or for someone else or of another secret, or whose later button only signs in, saves or sets
 * a password; nor one that shows no word of registering and asks for nothing but the password,
 * nor one that offers to log out. When in doubt it is none: that costs one paste, while a
 * wrong fill puts the password on a wrong page.
 */
export function registrationInputs(
  document: Document,
): readonly [HTMLInputElement, HTMLInputElement] | undefined {
  const passwords = queryAll<HTMLInputElement>(document, "input").filter(
    (input) => input.type === "password" && visible(input),
  );
  const [first, second] = passwords.toSorted(composedOrder);
  if (!first || !second || passwords.length > 2 || formOf(first) !== formOf(second))
    return undefined;
  if (
    passwords.some(
      (input) =>
        !writable(input) ||
        input.value !== "" ||
        !shownInput(input) ||
        autocompleteTokens(input).includes("current-password") ||
        codeMarked(input) ||
        namesCodeInput(textsOf(input)) ||
        // The name of an ASP.NET field may start with its master page's.
        reads(ownPasswordWording, saidOf(input)) ||
        [currentWording, newWording, otherSecretWording, protectWording, ownPasswordInput].some(
          (wording) => reads(wording, textsOf(input)),
        ),
    ) ||
    !repeats(first, second) ||
    queryAll<HTMLElement>(document, `${typedFields}, select`).some(
      (field) =>
        composedOrder(first, field) < 0 && composedOrder(field, second) < 0 && visible(field),
    )
  )
    return undefined;
  const form = formOf(first);
  // Every later button of the form, but one that shows the password. Where none of them is a
  // native one, a script may use the next button of the page for the form.
  const later = buttonsOf(document).filter(
    ({ control, text }) =>
      text !== "" && !toggleButton.test(text) && composedOrder(second, control) < 0,
  );
  const own = later.filter(({ control }) => ownerOf(control) === form);
  const buttons = own.some(({ native }) => native)
    ? own
    : [...own, ...later.filter((button) => !own.includes(button)).slice(0, 1)];
  const [submit] = buttons;
  if (
    (submit && (namesSignInOnly(submit.text) || keepsButton.test(submit.text))) ||
    own.some(({ native, text }) => native && namesSignInOnly(text))
  )
    return undefined;
  const said = [
    document.title,
    ...queryAll<HTMLElement>(document, `${headings}, legend, caption`)
      .filter(visible)
      .map((heading) => heading.textContent ?? ""),
    ...buttons.map(({ text }) => text),
  ];
  const paths = pathsOf(document, form);
  if (
    [changeWording, newPasswordWording, othersAccountWording].some((wording) =>
      reads(wording, [...said, ...paths]),
    ) ||
    reads(/\badmin(?:istration)?\b/iu, paths) ||
    said.some(namesOtherSecret) ||
    !(
      reads(registerWording, [...said, ...paths]) ||
      otherFields(document).some((field) => formOf(field) === form)
    ) ||
    signedInByLogout(document)
  )
    return undefined;
  return [first, second];
}

/**
 * Whether the page also shows a way to sign in outside the form of `inputs`, for which it may
 * get a recipe: a form that asks for an account alone, or a button that signs in with a passkey
 * or another account. A sign-in inside that form, as in the header of a page that is one form,
 * is none, since its button belongs to the registration's form too.
 */
export function signsInBeside(document: Document, [input]: readonly HTMLInputElement[]): boolean {
  const form = input ? formOf(input) : null;
  const beside = buttonsOf(document).filter(({ control }) => ownerOf(control) !== form);
  return (
    beside.some(({ text }) => {
      const button = { target: { by: "text", value: text } } as const;
      return ssoButton.test(text) || (namesPasskey(button) && !registersPasskey(button));
    }) ||
    otherFields(document).some((field) => {
      const owner = formOf(field);
      if (owner === form) return false;
      const marked = autocompleteTokens(field).includes("username");
      // Outside every form, a button of the page's header is no sign of what a field asks.
      if (marked || (!owner && field.type !== "email")) return marked;
      return beside.some(
        ({ control, text }) => ownerOf(control) === owner && namesSignInOnly(text),
      );
    })
  );
}

/** Whether the page registers an account ({@link registrationInputs}). */
export const registrationPage = (document: Document): boolean =>
  registrationInputs(document) !== undefined;

/**
 * How `inputs` are found on this page alone, each by a locator that names no other, or
 * undefined where one has none.
 */
export function registrationTargets(
  inputs: readonly [HTMLInputElement, HTMLInputElement],
): [LoginFieldTarget, LoginFieldTarget] | undefined {
  const [first, second] = inputs.map((input) => {
    const target = locate(input, locatorIndex(input.ownerDocument), { labels: true });
    if (!v.is(loginFieldTargetSchema, target)) return undefined;
    const found = findTargets(input.ownerDocument, target);
    return found.length === 1 && found[0] === input ? target : undefined;
  });
  return first && second && [first, second];
}
