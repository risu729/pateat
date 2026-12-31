import { latinWord } from "./account-list";
import { pageShowsOther } from "./accounts";
import { anyCodeRefused } from "./code-source";
import { pageAsksForCode } from "./code-step";
import { visible } from "./code-submission";
import { findKeypad, keypadField } from "./keypad";
import { pictureCheck } from "./picture-check";
import { characterMember } from "./chosen-characters";
import { boxInput } from "../login/inputs";
import { robotCheckPage } from "./robot-check-page";
import { behindCodePanel, codeMarked } from "./target-state";
import { autocompleteTokens } from "./targets";
import { collapseText, readBehindModal, renderedText } from "./text";
import { elementProperty } from "./form-native";
import {
  closestAcross,
  composedParent,
  containsAcross,
  controlsOf,
  formOf,
  queryAll,
  readingPage,
  treeOf,
} from "./shadow";

// The page signs of ADR 0029, read after an effect step that no check explained. Nothing
// read here, including the username compared with the header, leaves the content script:
// only the flags do.

/** What the page showed when an effect step ran, to compare with afterwards (F1, F2). */
export interface SubmittedPage {
  /** The step's sign-in inputs: the ones it filled, or those of the form it clicked in. */
  readonly fields: readonly HTMLInputElement[];
  /**
   * Those of `fields` this attempt filled, for a click outside every form, whose `fields` are the
   * whole page's: only their forms are the login's (`loginFormInputs`).
   */
  readonly own?: readonly HTMLInputElement[];
  /** Those of `fields` already marked invalid. */
  readonly invalid: ReadonlySet<HTMLInputElement>;
  readonly alerts: ReadonlySet<string>;
  /**
   * Those of `fields` entered on the page's software keyboard, which stay read-only
   * (ADR 0067).
   */
  readonly keyed: ReadonlySet<HTMLInputElement>;
}

/** The page signs the content script can read (ADR 0029). */
export interface PageSigns {
  /** S2: a shown password input that is not for a new password. */
  readonly password: boolean;
  /**
   * S3: a shown input a one-time code goes in, or a page whose headings ask for the
   * code or where to send it (`pageAsksForCode`). Without the login's own sign-in form
   * (`form`), also an input that names itself a one-time code's (`showsNamedCode`).
   */
  readonly code: boolean;
  /**
   * With `nextCode` asked: every shown code input is empty, or one of them stands on a page that
   * says a code was refused ({@link anyCodeRefused}); absent when none shows or one holds a value.
   */
  readonly nextCode?: "empty" | "refused";
  /** S4: a shown CAPTCHA widget, or a picture whose characters the form asks for. */
  readonly captcha: boolean;
  /**
   * S4 shows and no token field of its service holds a token yet: the person has not
   * solved it (ADR 0029 amendment of 2026-11-07); only then.
   */
  readonly captchaUnsolved?: true;
  /**
   * The login's form asks for a picture's characters (`pictureCheck`), typed or not: its
   * button stays the person's (ADR 0029 amendment of 2026-12-30).
   */
  readonly captchaPicture?: true;
  /**
   * The page is only a robot check in place of the site's page ({@link robotCheckPage}), which
   * counts as S4, unsolved for as long as it shows; only then.
   */
  readonly robotCheck?: true;
  /**
   * F1: a sign-in input of the effect step became `aria-invalid="true"`, in its document;
   * in a new document that shows the sign-in form again, one of its sign-in inputs is.
   */
  readonly invalid: boolean;
  /**
   * F2: an alert shows text it did not show at the effect step, in its document; in a new
   * document that shows the sign-in form again, an alert next to the form shows any text.
   */
  readonly alert: boolean;
  /**
   * Why F2 does not hold on a sign-in form shown again in a new document, for the log; only
   * then.
   */
  readonly alertMiss?: AlertMiss;
  /** E2: the username shows in the page header or navigation; only when one was given. */
  readonly username?: boolean;
  /**
   * The page's header, navigation or first headings show another account than the username;
   * read only for the fill of the account a page shows (`masked`).
   */
  readonly other?: true;
}

// As the fill check reads them: alerts anywhere, status and polite live regions only
// inside a sign-in input's form or when one names them. A region around a sign-in input
// changes with any text of the form, and a button's own text, such as "Signing in…" or a
// close button's "×", is not a message.
const alertSelector = '[role="alert"], [aria-live="assertive"]';
const statusSelector = '[role="status"], [aria-live="polite"]';
const landmarkSelector = 'header, nav, [role="banner"], [role="navigation"]';
/**
 * Page chrome a region beside a re-shown sign-in form must not share a container with: a
 * banner, navigation, footer or dialog there makes the container the page, not the form's.
 */
const chromeSelector =
  'header, nav, footer, [role="banner"], [role="navigation"], [role="contentinfo"], dialog, [role="dialog"]';
/** The page's main content area, which a container beside the form must not hold. */
const mainSelector = 'main, [role="main"]';
/** How much of an alert is read. */
const alertReadLimit = 1000;
/** How much of the header and navigation is read for the username. */
const landmarkReadLimit = 4000;
/** Shorter usernames match too much unrelated text; the observation's hiding uses it too. */
export const minUsernameLength = 3;
/**
 * Digits an all-digit username, such as a member number, needs to show beside kana or
 * kanji (`会員番号12345678さん`); a shorter number there may be a date or a count, as in
 * `2026年10月` or `残り123件` (owner, 2026-10-23).
 */
const memberNumberMinDigits = 8;
/**
 * Frames of the CAPTCHA services, by host and path: reCAPTCHA (`google.com/recaptcha/`,
 * `recaptcha.net/recaptcha/`), hCaptcha and Cloudflare Turnstile.
 */
const captchaFrames: readonly { host: RegExp; path: string }[] = [
  { host: /^(?:www\.)?google\.com$/u, path: "/recaptcha/" },
  { host: /^(?:www\.)?recaptcha\.net$/u, path: "/recaptcha/" },
  { host: /(?:^|\.)hcaptcha\.com$/u, path: "/" },
  { host: /^challenges\.cloudflare\.com$/u, path: "/" },
];
/** A CAPTCHA frame this small is a badge or an invisible check, not a widget to solve. */
const minCaptchaSide = 30;

function writableInput(element: Element): element is HTMLInputElement {
  return (
    element instanceof HTMLInputElement &&
    visible(element) &&
    !element.matches(":disabled") &&
    !element.readOnly &&
    // A `maxlength` of 0 takes no character, as the page's description reads it (ADR 0027
    // amendment of 2026-11-22); the browser ignores it on a number input.
    (element.maxLength !== 0 || element.type === "number")
  );
}
/**
 * A sign-in input that still counts: shown, enabled and writable, or read-only when it is
 * one of `keyed`, entered on the page's software keyboard (ADR 0067).
 */
const signInInput = (input: HTMLInputElement, keyed: ReadonlySet<HTMLInputElement>) =>
  keyed.has(input) ? visible(input) && !input.matches(":disabled") : writableInput(input);
const ariaInvalid = (input: HTMLInputElement) =>
  input.getAttribute("aria-invalid")?.trim().toLowerCase() === "true";

/** Input types that hold no value a person enters: buttons, check boxes and hidden data. */
const unaskedInputs = new Set([
  "hidden",
  "checkbox",
  "radio",
  "submit",
  "button",
  "reset",
  "image",
]);

/**
 * Whether `form` asks the person for something: it holds a shown, enabled control they
 * enter a value in or pick from (any input but a button, check box or hidden one, even a
 * read-only date picker, a text area, a select or an editable region). A form of buttons,
 * hidden inputs or check boxes, as a passkey, social sign-in, language or sign-out form,
 * does not. Each control's own visibility counts, so a form laid out with
 * `display: contents` still does.
 */
function asksForInput(form: HTMLFormElement): boolean {
  return (
    controlsOf(form, elementProperty(form, "ownerDocument")).some(
      (control) =>
        ((control instanceof HTMLInputElement && !unaskedInputs.has(control.type)) ||
          control instanceof HTMLTextAreaElement ||
          control instanceof HTMLSelectElement) &&
        !control.matches(":disabled") &&
        visible(control),
    ) ||
    queryAll<HTMLElement>(form, "[contenteditable]").some(
      (element) => element.isContentEditable && visible(element),
    )
  );
}

/**
 * Why no alert next to a sign-in form shown again counted, for the log (ADR 0019): no alert
 * or status region outside the sign-in inputs shows text (`no-alert`), none of the named
 * sign-in elements is a single shown writable input (`no-input`), or the first rule of
 * {@link besideForm} that the region closest to counting failed: their nearest common
 * container is the body or the root (`body`), or holds page chrome (`chrome`), another
 * form that asks for input (`other-form`) or the main area (`main`).
 */
export const alertMisses = [
  "no-alert",
  "no-input",
  "body",
  "chrome",
  "other-form",
  "main",
] as const;
export type AlertMiss = (typeof alertMisses)[number];
/** The rules of {@link besideForm}, in the order they are checked. */
const besideRules = ["body", "chrome", "other-form", "main"] as const;
type BesideRule = (typeof besideRules)[number];

/**
 * Whether `region` sits beside a sign-in input's form (or the input, outside any form):
 * their nearest common container is neither the body nor the root, holds no page chrome
 * and no main content area (`main`, as a single-page site's root wrapper holds), and no
 * other form that asks for input, as a flash message above a sign-in form in its own box
 * beside a passkey or social sign-in button form. Returns `undefined` when it does, else
 * the first rule failed, of the input that came closest.
 */
function besideForm(
  region: Element,
  fields: readonly HTMLInputElement[],
  forms: ReadonlySet<HTMLFormElement>,
): BesideRule | undefined {
  const { body, documentElement } = region.ownerDocument;
  let closest = -1;
  for (const input of fields) {
    let common: Element | null = formOf(input) ?? input;
    while (common && !containsAcross(common, region)) common = composedParent(common);
    const miss: BesideRule | undefined =
      !common || common === body || common === documentElement
        ? "body"
        : // A sign-in dialog of its own still counts; one inside the container does not.
          queryAll(common, chromeSelector).length > 0
          ? "chrome"
          : queryAll<HTMLFormElement>(common, "form").some(
                (form) => !forms.has(form) && asksForInput(form),
              )
            ? "other-form"
            : queryAll(common, mainSelector).length > 0
              ? "main"
              : undefined;
    if (miss === undefined) return undefined;
    closest = Math.max(closest, besideRules.indexOf(miss));
  }
  return besideRules[closest] ?? "body";
}

/** The forms of the sign-in inputs `fields`. */
const formsOf = (fields: readonly HTMLInputElement[]) =>
  new Set(
    fields.flatMap((input) => {
      const form = formOf(input);
      return form ? [form] : [];
    }),
  );

/** The text of an alert or status region, without the text of its buttons. */
const regionText = (element: Element) =>
  collapseText(renderedText(element, alertReadLimit, { skip: 'button, [role="button"]' }) ?? "");

/**
 * The texts of the alerts next to the sign-in inputs `fields`. In the submitted document
 * (`beside` unset): alerts anywhere, and status regions inside a sign-in input's form or
 * named by one, as the fill check reads them. In a new document that shows the sign-in
 * form again (`beside`), which has nothing to compare with: alerts and status regions
 * inside a sign-in input's form, named by one, or {@link besideForm}, so a site-wide
 * banner never counts.
 */
function alertTexts(
  document: Document,
  fields: readonly HTMLInputElement[],
  beside = false,
): Set<string> {
  const named = new Set<Element | null>(
    fields.flatMap((input) =>
      ["aria-describedby", "aria-errormessage"].flatMap((name) =>
        (input.getAttribute(name) ?? "")
          .split(/\s+/u)
          .filter(Boolean)
          .map((id) => (input.isConnected ? treeOf(input).getElementById(id) : null)),
      ),
    ),
  );
  const forms = formsOf(fields);
  const near = (element: Element) =>
    [...forms].some((form) => containsAcross(form, element)) || named.has(element);
  const regions = beside
    ? queryAll(document, `${alertSelector}, ${statusSelector}`).filter(
        (element) => near(element) || besideForm(element, fields, forms) === undefined,
      )
    : [...queryAll(document, alertSelector), ...queryAll(document, statusSelector).filter(near)];
  const texts = new Set<string>();
  for (const element of regions) {
    if (fields.some((input) => containsAcross(element, input))) continue;
    const text = regionText(element);
    if (text) texts.add(text);
  }
  return texts;
}

/**
 * Why no alert counted next to the sign-in inputs `fields` of a form shown again, which
 * {@link alertTexts} found none beside: of the alerts and status regions with text outside
 * the sign-in inputs, the rule of {@link besideForm} that the one closest to counting
 * failed first ({@link alertMisses}).
 */
function alertMiss(document: Document, fields: readonly HTMLInputElement[]): AlertMiss {
  if (fields.length === 0) return "no-input";
  const forms = formsOf(fields);
  let closest = -1;
  for (const element of queryAll(document, `${alertSelector}, ${statusSelector}`)) {
    if (fields.some((input) => containsAcross(element, input)) || !regionText(element)) continue;
    const miss = besideForm(element, fields, forms);
    if (miss !== undefined) closest = Math.max(closest, besideRules.indexOf(miss));
  }
  return besideRules[closest] ?? "no-alert";
}

/**
 * The marks and alerts the page shows now, taken just before an effect step with its
 * sign-in inputs, of which `keyed` were entered on the page's software keyboard.
 */
export function submittedPage(
  document: Document,
  fields: readonly HTMLInputElement[],
  keyed: ReadonlySet<HTMLInputElement> = new Set(),
): SubmittedPage {
  return {
    fields,
    invalid: new Set(fields.filter(ariaInvalid)),
    alerts: alertTexts(document, fields),
    keyed,
  };
}

/**
 * S2: a shown password input, except one for a new password and those of a form with two
 * or more shown password inputs (a password change or a registration), where the current
 * password must never go. Inputs outside any form count as one form. A read-only password
 * input counts when it is entered on the page's software keyboard (`keypadField`,
 * ADR 0067), as a PIN page shown again after a wrong PIN. One that a panel asking for a code is
 * drawn over is not shown (`behindCodePanel`, ADR 0029 amendment of 2026-12-31).
 */
function showsPassword(document: Document): boolean {
  // The keypad is looked for once, and only for a read-only password input.
  let keypad: { container: Element | undefined } | undefined;
  const keyed = (input: HTMLInputElement) => {
    keypad ??= { container: findKeypad(document) };
    return visible(input) && keypadField(input, keypad.container);
  };
  const passwords = queryAll<HTMLInputElement>(document, "input").filter(
    (input) =>
      (input.type === "password" || autocompleteTokens(input).includes("current-password")) &&
      (writableInput(input) || keyed(input)) &&
      !behindCodePanel(input),
  );
  return passwords.some(
    (input) =>
      !autocompleteTokens(input).includes("new-password") &&
      passwords.filter((other) => formOf(other) === formOf(input)).length < 2,
  );
}

/**
 * The shown inputs that the executor would type a one-time code into, in page order. As
 * the login's `codeInput`, the service's `isCodeField`: a numeric input without a
 * `maxlength`, which only a judge's code fills (ADR 0027 amendment of 2026-11-07), is none,
 * nor is an input of a secret's chosen characters (ADR 0091). The boxes of a code split
 * into one input per character count together (`boxInput`, ADR 0027 amendment of
 * 2026-12-25), so a page that shows them is never read as signed in.
 */
export function shownCodeInputs(document: Document): HTMLInputElement[] {
  // The attributes first, as they cost less, and the split codes read once for every input.
  return readingPage(() =>
    queryAll<HTMLInputElement>(document, "input").filter(
      (input) =>
        (autocompleteTokens(input).includes("one-time-code") ||
          ((input.inputMode === "numeric" || input.type === "tel" || input.type === "number") &&
            input.maxLength >= 1 &&
            input.maxLength <= 10) ||
          boxInput(input)) &&
        writableInput(input) &&
        !characterMember(input),
    ),
  );
}

/** S3: a shown input that the executor would type a one-time code into. */
function showsCode(document: Document): boolean {
  return shownCodeInputs(document).length > 0;
}

/**
 * S3 also: a shown input that names itself a one-time code's (`codeMarked`), as Docker's
 * "Authentication Code" on a plain text input (ADR 0029 amendment of 2026-12-25).
 */
function showsNamedCode(document: Document): boolean {
  return namedCodeInputs(document).length > 0;
}

const namedCodeInputs = (document: Document): HTMLInputElement[] =>
  readingPage(() =>
    queryAll<HTMLInputElement>(document, "input").filter(
      (input) => writableInput(input) && codeMarked(input) && !characterMember(input),
    ),
  );

/** What the page's shown code inputs say of the next code ({@link PageSigns.nextCode}). */
function nextCodeSign(document: Document): "empty" | "refused" | undefined {
  const inputs = [...new Set([...shownCodeInputs(document), ...namedCodeInputs(document)])];
  if (inputs.length === 0) return undefined;
  if (anyCodeRefused(document, inputs)) return "refused";
  return inputs.every((input) => input.value === "") ? "empty" : undefined;
}

/**
 * Whether every such input is one of `own`, the login's sign-in inputs: a numeric member
 * number of ten digits or fewer looks like a code input.
 */
export function showsOnlyOwnCode(document: Document, own: readonly Element[]): boolean {
  const codes = shownCodeInputs(document);
  return codes.length > 0 && codes.every((input) => own.includes(input));
}

/** The fields the CAPTCHA services fill with their token once the challenge is passed. */
const captchaTokens = ["g-recaptcha-response", "h-captcha-response", "cf-turnstile-response"];

/** Whether a CAPTCHA service's token field of the page holds a token. */
export function passedCaptcha(document: Document): boolean {
  return captchaTokens.some((name) =>
    queryAll(document, `[name="${name}"]`).some(
      (field) =>
        (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) &&
        field.value !== "",
    ),
  );
}

/** S4: a shown frame of a CAPTCHA service large enough to be solved. */
function showsCaptcha(document: Document): boolean {
  return queryAll<HTMLIFrameElement>(document, "iframe").some((frame) => {
    const url = URL.parse(frame.src);
    if (!url) return false;
    if (
      !captchaFrames.some(
        ({ host, path }) => host.test(url.hostname) && url.pathname.startsWith(path),
      )
    )
      return false;
    if (url.searchParams.get("size") === "invisible") return false;
    const box = frame.getBoundingClientRect();
    return visible(frame) && box.width >= minCaptchaSide && box.height >= minCaptchaSide;
  });
}

/**
 * Whether the page shows a CAPTCHA the person has not solved: a service's widget without its
 * token, or a picture whose characters are still to be typed among `inputs`, those of the form
 * the login is at.
 */
export const unsolvedCaptcha = (document: Document, inputs: readonly HTMLInputElement[]): boolean =>
  (showsCaptcha(document) && !passedCaptcha(document)) || pictureCheck(inputs) === "empty";

/**
 * E2: the username, ignoring case, as a whole word of the header or navigation text,
 * read behind an open modal dialog too, as the signed-in page's description is. As in
 * ADR 0028, a username with a Latin letter whose edge is a Latin letter or digit may
 * touch a letter of another script, such as kana or kanji, there (`taro_yさん`). An all-digit one may touch kana or kanji only
 * with {@link memberNumberMinDigits} digits or more, and no other letter.
 */
export function showsUsername(document: Document, username: string): boolean {
  // Page text is read without format characters, so the username is compared without them.
  const name = username
    .replace(/\p{Cf}+/gu, "")
    .normalize("NFKC")
    .trim()
    .toLowerCase();
  if (name.length < minUsernameLength) return false;
  const texts = readBehindModal(document, () =>
    queryAll(document, landmarkSelector).map(
      (landmark) => renderedText(landmark, landmarkReadLimit, { everyElement: true }) ?? "",
    ),
  );
  // `risu` is not shown by `risu729` nor by `x.risu@example.com`.
  // An all-digit username, such as a member number, keeps the strict rule (`2026年`)
  // unless it is long enough to be a member number.
  const latin = /\p{Script=Latin}/u.test(name);
  const blockedBefore =
    latin && latinWord.test(name[0]!) ? /[\p{Script=Latin}\p{N}_.@-]/u : /[\p{L}\p{N}_.@-]/u;
  const blockedAfter =
    latin && latinWord.test(name.at(-1)!) ? /[\p{Script=Latin}\p{N}_@-]/u : /[\p{L}\p{N}_@-]/u;
  const memberNumber =
    /^\p{Decimal_Number}+$/u.test(name) && [...name].length >= memberNumberMinDigits;
  // Script extensions also cover ー and 〆, which `メンバー` and `〆切` use.
  const kanaOrKanji = /[\p{scx=Han}\p{scx=Hiragana}\p{scx=Katakana}]/u;
  const blocks = (blocked: RegExp, edge: string) =>
    blocked.test(edge) && !(memberNumber && kanaOrKanji.test(edge));
  return texts.some((raw) => {
    const text = raw.normalize("NFKC").toLowerCase();
    for (let at = text.indexOf(name); at >= 0; at = text.indexOf(name, at + 1)) {
      const before = text.slice(0, at).at(-1) ?? " ";
      const after = text[at + name.length] ?? " ";
      if (!blocks(blockedBefore, before) && !blocks(blockedAfter, after)) return true;
    }
    return false;
  });
}

/** How much of each part's rendered text is searched for a masked account number. */
const maskedReadLimit = 4000;
/** The digits a masked account number shows at its end at least, as the last four of a card. */
const maskedMinDigits = 4;
/** Where a page names the account a form asks about: its forms, dialogs and landmarks. */
const maskedSelector = `form, dialog, [role="dialog"], [role="alertdialog"], ${landmarkSelector}`;
/**
 * A masked number's run of digits and mask characters, never touching a Latin letter, a
 * digit or `_@-/`, nor a `.` that goes on into a letter or digit (`******0287.5`).
 */
const maskedRun =
  /(?<![\p{Script=Latin}\p{N}_@\-/*●•])[0-9*●•]+(?![\p{Script=Latin}\p{N}_@\-/*●•]|\.[\p{L}\p{N}])/gu;

/**
 * Whether the page shows `username`, an all-digit account number of at least
 * {@link memberNumberMinDigits} digits, masked in a form, dialog, header or navigation:
 * a run of digits and mask characters (`*`, `●`, `•`) as long as the number that ends in
 * at least {@link maskedMinDigits} digits, each shown digit equal to the number's digit at
 * its position, as ANA's 「お客様番号： ******0287」 (ADR 0035, amended 2026-11-22). Not
 * when another masked run there, one that also ends in {@link maskedMinDigits} digits,
 * does not fit the number, as a page listing several members' numbers. Only the fill for
 * the account a verification page shows reads it; its lookup keeps it only when no other
 * matching account fits too.
 */
export function showsMaskedNumber(document: Document, username: string): boolean {
  const number = username
    .replace(/\p{Cf}+/gu, "")
    .normalize("NFKC")
    .trim();
  if (!/^[0-9]+$/u.test(number) || number.length < memberNumberMinDigits) return false;
  let fits = false;
  for (const root of queryAll(document, maskedSelector)) {
    // A part inside another is read with it.
    const parent = composedParent(root);
    if (parent && closestAcross(parent, maskedSelector)) continue;
    const text = (renderedText(root, maskedReadLimit, { everyElement: true }) ?? "").normalize(
      "NFKC",
    );
    for (const [run] of text.matchAll(maskedRun)) {
      if (!/[*●•]/u.test(run) || !new RegExp(`[0-9]{${maskedMinDigits}}$`, "u").test(run)) continue;
      const same =
        run.length === number.length &&
        [...run].every((char, at) => !/[0-9]/u.test(char) || char === number[at]);
      if (!same) return false;
      fits = true;
    }
  }
  return fits;
}

/**
 * The page signs of ADR 0029 that the page itself shows. `submitted` is what this
 * document showed at the effect step, when the step ran in it. `reshown` are the recipe's
 * sign-in inputs a new document after the submission shows, when the sign-in form came
 * back in one: with no earlier reading to compare with, any mark on them and any text of
 * an alert next to them count (owner, 2026-10-12 22:03 UTC); `keyed` are those of them
 * entered on the page's software keyboard. Without either, F1 and F2 are not read. `form`
 * says that the page shows the login's own sign-in form (S1), which may have a code field.
 * `nextCode` asks for {@link PageSigns.nextCode}. `inputs` are those of the form the login is
 * at (`loginFormInputs`), the only ones read for a picture's characters.
 */
export function pageSigns(
  document: Document,
  {
    submitted,
    reshown,
    keyed = new Set(),
    username,
    masked,
    form = false,
    nextCode = false,
    inputs = [],
  }: {
    submitted?: SubmittedPage;
    reshown?: readonly HTMLInputElement[];
    keyed?: ReadonlySet<HTMLInputElement>;
    username?: string;
    masked?: boolean;
    form?: boolean;
    nextCode?: boolean | undefined;
    inputs?: readonly HTMLInputElement[];
  } = {},
): PageSigns {
  // A sign-in input of the step newly marked invalid, or of the re-shown form marked so.
  const invalid =
    reshown !== undefined
      ? reshown.some((input) => ariaInvalid(input) && signInInput(input, keyed))
      : submitted !== undefined &&
        submitted.fields.some(
          (input) =>
            ariaInvalid(input) &&
            !submitted.invalid.has(input) &&
            signInInput(input, submitted.keyed),
        );
  const alert =
    reshown !== undefined
      ? reshown.length > 0 && alertTexts(document, reshown, true).size > 0
      : submitted !== undefined &&
        [...alertTexts(document, submitted.fields)].some((text) => !submitted.alerts.has(text));
  const picture = pictureCheck(inputs);
  const widget = showsCaptcha(document);
  const robotCheck = robotCheckPage(document);
  const next = nextCode ? nextCodeSign(document) : undefined;
  return {
    password: showsPassword(document),
    code: showsCode(document) || (!form && showsNamedCode(document)) || pageAsksForCode(document),
    ...(next ? { nextCode: next } : {}),
    captcha: robotCheck || widget || picture !== undefined,
    ...(robotCheck || (widget && !passedCaptcha(document)) || picture === "empty"
      ? { captchaUnsolved: true as const }
      : {}),
    ...(picture ? { captchaPicture: true as const } : {}),
    ...(robotCheck ? { robotCheck: true as const } : {}),
    invalid,
    alert,
    ...(reshown !== undefined && !alert ? { alertMiss: alertMiss(document, reshown) } : {}),
    ...(username === undefined
      ? {}
      : {
          username:
            showsUsername(document, username) ||
            (masked === true && showsMaskedNumber(document, username)),
          ...(masked === true && pageShowsOther(document, username, { masked })
            ? { other: true as const }
            : {}),
        }),
  };
}
