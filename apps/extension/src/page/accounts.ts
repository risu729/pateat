import { readBehindModal, renderedText, shown as rendered } from "./text";
import { closestAcross, composedParent, formOf, inputsOf, queryAll } from "./shadow";
import { autocompleteTokens } from "./targets";
import { findKeypad, keypadEntered, takesCharacters } from "./keypad";
import { presence } from "./presence";
import { splitCodeOf } from "./code-submission";

const readLimit = 4000;
const headingLimit = 8;
const headingReadLimit = 300;
/** What one header or navigation landmark adds to `readLimit` for `pageShowsOther`. */
const landmarkReadLimit = 1000;
/**
 * An email address, possibly masked: `my2@example.com`, `m***@example.com`. It must not
 * continue a word or a URL (`tarō@…`, `https://user@host`), and its parts are bounded so
 * a long run of letters stays linear.
 */
const emailPattern = /(?<![\p{L}\p{N}._%+\-*/])[A-Za-z0-9._%+\-*]{1,64}@[A-Za-z0-9.\-*]{1,253}/gu;
/** A masked identifier: three or more `*` next to letters or digits, `****1234`. */
const maskedPattern =
  /(?<![A-Za-z0-9*])(?:[A-Za-z0-9]{0,32}\*{3,}[A-Za-z0-9]{1,32}|[A-Za-z0-9]{1,32}\*{3,}[A-Za-z0-9]{0,32})(?![A-Za-z0-9*])/gu;

/** An address without trailing `.` or `-`; a loop, as `/[.-]+$/` backtracks quadratically. */
function withoutTrailingPunctuation(email: string): string {
  let end = email.length;
  while (end > 0 && (email[end - 1] === "." || email[end - 1] === "-")) end -= 1;
  return email.slice(0, end);
}

/**
 * Account identifiers a page shows: email addresses (masked or not) and masked IDs that
 * show at least two characters (`****1234`, `ab***yz`; not `5***`). Format characters
 * such as a zero-width space or soft hyphen are removed, fullwidth forms are folded to
 * ASCII and `●` `•` to `*` first.
 */
export function shownAccounts(text: string): string[] {
  const folded = text
    .replace(/\p{Cf}+/gu, "")
    .normalize("NFKC")
    .replace(/[●•]/gu, "*");
  // Sentence punctuation after an address is not part of it: "as my2@example.com."
  const emails = (folded.match(emailPattern) ?? []).map(withoutTrailingPunctuation);
  const masked = (folded.replace(emailPattern, " ").match(maskedPattern) ?? []).filter(
    (entry) => entry.replace(/\*/gu, "").length >= 2,
  );
  return [...emails, ...masked];
}

/**
 * Whether `username` fits `shown`, where each run of `*` stands for one or more unknown
 * characters, or with `empty` also for none, ignoring case. A linear wildcard match: a page
 * cannot make it backtrack.
 */
export function fits(shown: string, username: string, { empty = false } = {}): boolean {
  // `one` is any one character and `many` any number; a `*` in the username is literal.
  const one = Symbol("one");
  const many = Symbol("many");
  const pattern = shown
    .toLowerCase()
    .split(/(\*+)/u)
    .flatMap((part, index): (string | symbol)[] =>
      index % 2 ? (empty ? [many] : [one, many]) : [...part],
    );
  const text = [...username.toLowerCase()];
  let p = 0;
  let t = 0;
  let star = -1;
  let resume = 0;
  while (t < text.length) {
    if (p < pattern.length && (pattern[p] === one || pattern[p] === text[t])) {
      p += 1;
      t += 1;
    } else if (pattern[p] === many) {
      star = p;
      p += 1;
      resume = t;
    } else if (star >= 0) {
      p = star + 1;
      resume += 1;
      t = resume;
    } else return false;
  }
  while (pattern[p] === many) p += 1;
  return p === pattern.length;
}

/**
 * Whether the page shows another account than `username`. Only identifiers of the
 * username's kind count: email addresses for an email username; masked IDs for a
 * username of digits only, and only when `masked` is set (a step that fills a masked
 * secret, as a password, PIN or card number: a one-time code page usually shows the
 * masked phone number the code went to). The page
 * conflicts only when it shows such identifiers and none of them fits the username; a
 * masked identifier that fits (`m***@example.com`) cannot be told apart. A digits-only
 * username also fits without its spaces and hyphens (`0000-1234` fits `00001234`), and
 * an unmasked number fits it whatever leading zeros either has (`0001234567` fits
 * `1234567`).
 */
export function showsOtherAccount(
  shown: readonly string[],
  username: string,
  { masked }: { masked: boolean },
): boolean {
  const name = accountName(username);
  const compact = name.includes("@") ? name : name.replace(/[\s-]/gu, "");
  const comparable = comparableAccounts(shown, username, { masked });
  // Two numbers are one account whatever leading zeros either is written with.
  const number = /^\d+$/u;
  const unpadded = (value: string) => value.replace(/^0+(?=\d)/u, "");
  const same = (entry: string) =>
    number.test(entry) && number.test(compact) && unpadded(entry) === unpadded(compact);
  return (
    comparable !== undefined &&
    comparable.length > 0 &&
    !comparable.some((entry) => fits(entry, name) || fits(entry, compact) || same(entry))
  );
}

/**
 * The identifiers in `shown` that `showsOtherAccount` compares with `username`, or
 * `undefined` when a username of its kind is never compared.
 */
export function comparableAccounts(
  shown: readonly string[],
  username: string,
  { masked }: { masked: boolean },
): string[] | undefined {
  const name = accountName(username);
  const email = name.includes("@");
  if (!email && !(masked && /^\d+$/u.test(name.replace(/[\s-]/gu, "")))) return undefined;
  return shown.filter((entry) => entry.includes("@") === email);
}

function accountName(username: string): string {
  return username
    .replace(/\p{Cf}+/gu, "")
    .normalize("NFKC")
    .trim();
}

/**
 * The rendered text of the login form (or the page body for inputs outside a form) and
 * the first headings, with every element boundary separating words. Contact addresses
 * (`mailto:` links, `<address>`, `<footer>`) are not accounts and are skipped.
 */
export function accountText(document: Document, form: HTMLFormElement | null): string {
  const options = { everyElement: true, skip: 'a[href^="mailto:" i], address, footer' };
  const read = (root: Element, limit: number) =>
    (renderedText(root, limit, options) ?? "").slice(0, limit);
  const scope = form ?? document.body;
  const headings = queryAll(document, "h1, h2, h3")
    .filter((heading) => !closestAcross(heading, options.skip))
    .slice(0, headingLimit)
    .map((heading) => read(heading, headingReadLimit));
  return [scope ? read(scope, readLimit) : "", ...headings].join(" ");
}

/**
 * The accounts `form` (or the page, without one) shows, and the addresses it would submit
 * from an input for an account identifier the person cannot type into, hidden, read-only
 * or disabled (`:disabled`, including a disabled fieldset): a form for a remembered
 * account may keep the address only there (ADR 0049), and {@link accountText} never
 * includes an input's value. What a person types is never read (#932). A read-only
 * input marked `username` that the page shows (`presence` visible) with a number, as a
 * member number shown again above the password on a sign-in again (#1676), adds that
 * number without its spaces and hyphens, which a digits-only username is compared with
 * on a step that fills a masked secret. A number the page does not show, as a site's own
 * user ID in a hidden input, one beside a software keyboard (`findKeypad`, ADR 0067),
 * whose keys may have typed it, and one in an input of `typed` (the fill's own targets)
 * add nothing, and neither does an input Pateat entered on such a keyboard.
 */
export function formAccounts(
  document: Document,
  form: HTMLFormElement | null,
  typed: readonly Element[] = [],
): string[] {
  const submitted = inputsOf(form, document).flatMap((input) =>
    heldAccounts(document, input, typed),
  );
  return [...shownAccounts(accountText(document, form)), ...submitted];
}

/** What one input the person cannot type into holds of an account, for {@link formAccounts}. */
function heldAccounts(
  document: Document,
  input: HTMLInputElement,
  typed: readonly Element[],
  /** Masked addresses too, which a page shows its account by. */
  masked = false,
): string[] {
  const identifier = /user|mail|login|account|ident/iu;
  if (!(
    input.type !== "password" &&
    (input.type === "hidden" || input.readOnly || input.matches(":disabled")) &&
    input.value &&
    !keypadEntered(input) &&
    (input.type === "email" ||
      autocompleteTokens(input).some((token) => token === "username" || token === "email") ||
      identifier.test(`${input.name} ${input.id}`))
  ))
    return [];
  const found = shownAccounts(input.value).filter(
    (entry) => !entry.includes("*") || (masked && entry.includes("@")),
  );
  if (found.length || input.type === "hidden" || !input.readOnly) return found;
  if (
    !autocompleteTokens(input).includes("username") ||
    typed.includes(input) ||
    presence(input) !== "visible" ||
    findKeypad(document, input) !== undefined
  )
    return [];
  const number = accountName(input.value).replace(/[\s-]/gu, "");
  return /^\d{4,64}$/u.test(number) ? [number] : [];
}

/**
 * A fill's account check: its form, the inputs it fills (`typed` in {@link formAccounts}),
 * the item's username and whether it writes a masked secret.
 */
interface FillAccount {
  form: HTMLFormElement | null;
  inputs: readonly Element[];
  username: string;
  masked: boolean;
}

/** Whether the page shows another account than the fill's ({@link showsOtherAccount}). */
export const fillShowsOther = (document: Document, fill: FillAccount) =>
  showsOtherAccount(formAccounts(document, fill.form, fill.inputs), fill.username, fill);

/** Whether the page shows no identifier the fill's username is compared with. */
export const fillShowsNone = (document: Document, fill: FillAccount) =>
  comparableAccounts(formAccounts(document, fill.form, fill.inputs), fill.username, fill)
    ?.length === 0;

/** A page's header and navigation, where a search box is no account field. */
const pageChrome = "header, nav, [role~='banner' i], [role~='navigation' i]";
/** The page chrome that names the page's own header, read before its navigation. */
const banner = "header, [role~='banner' i]";

/** Never a page's own account: its contacts, footer, outputs, editable text and echoes. */
const notAccount = [
  'a[href^="mailto:" i], address, footer, output',
  "[role~='contentinfo' i]",
  "[contenteditable]:not([contenteditable='false' i])",
  // Live regions and status messages can echo what the person typed.
  ...["alert", "status", "log", "marquee", "timer"].map((role) => `[role~='${role}' i]`),
  "[aria-live]:not([aria-live='off' i])",
].join(", ");

/** Where a page's own account is not read: its header, navigation, contacts and echoes. */
const notShownAccount = `${pageChrome}, ${notAccount}`;

/**
 * Whether the page's header, navigation or first headings, read behind an open modal
 * dialog as ADR 0029's E2 reads the page, show another account than `username`
 * ({@link showsOtherAccount}): only their rendered text, never a mail link, an address, a
 * footer, an output, editable text or a live region there, nor an input's value. Only the
 * outermost header and navigation landmarks are read, as one inside another is read with
 * it: headers first, then navigation, each up to `landmarkReadLimit` characters and
 * `readLimit` in all, so one long menu does not hide the header; and the first
 * `headingLimit` headings up to `headingReadLimit` each. Checked for a fill for a verification page's only matching
 * account (ADR 0035, amended 2026-12-10), whose form and the headings it shows are
 * compared as every fill's are ({@link fillShowsOther}); a modal hides the page's
 * headings from that comparison.
 */
export function pageShowsOther(
  document: Document,
  username: string,
  { masked }: { masked: boolean },
): boolean {
  const options = { everyElement: true, skip: notAccount };
  const read = (root: Element, limit: number) =>
    (renderedText(root, limit, options) ?? "").slice(0, limit);
  const text = readBehindModal(document, () => {
    const parts: string[] = [];
    let left = readLimit;
    const outermost = queryAll(document, pageChrome).filter((landmark) => {
      const parent = composedParent(landmark);
      return !parent || !closestAcross(parent, pageChrome);
    });
    const headers = outermost.filter((landmark) => landmark.matches(banner));
    const menus = outermost.filter((landmark) => !landmark.matches(banner));
    for (const landmark of [...headers, ...menus]) {
      if (left <= 0) break;
      const part = read(landmark, Math.min(left, landmarkReadLimit));
      left -= part.length;
      parts.push(part);
    }
    const headings = queryAll(document, "h1, h2, h3")
      .filter((heading) => !closestAcross(heading, notAccount))
      .slice(0, headingLimit)
      .map((heading) => read(heading, headingReadLimit));
    return [...parts, ...headings].join(" ");
  });
  return showsOtherAccount(shownAccounts(text), username, { masked });
}

/** The nearest block an account shown beside a pressed control is read up to. */
const accountBlock = [
  "form, fieldset, section, article, dialog",
  "[role~='dialog' i], [role~='form' i], [role~='group' i], [role~='region' i]",
].join(", ");
/** Where the read of an account beside a pressed control stops, never reading it. */
const pageRoot = "body, main, [role~='main' i]";

/**
 * Whether the page shows another account than `username` beside `element`, a control about
 * to be pressed, as a passkey page for a remembered account shows its name and address
 * above its button (ADR 0049 amendment of 2026-12-19). The account area is the nearest
 * ancestor of `element` whose rendered text shows an account identifier
 * ({@link shownAccounts}), read up to the nearest form, fieldset, section, article,
 * dialog, group or region, and never as far as the page's `main` or body; inside it, the
 * page's header, navigation, contacts (`mailto:` links, `<address>`), footer, outputs,
 * editable text and live regions are skipped, and of the inputs only the shown
 * read-only ones of the control's form (or of none) that hold the account are read, as JAL's passkey page shows
 * the member number (ADR 0049 amendment of 2026-12-25, {@link heldAccounts}). So a
 * support address elsewhere on the page ("Write to help@example.com") is not taken for
 * the account. The page's header, navigation and first headings are compared too
 * ({@link pageShowsOther}). Addresses are compared ignoring case, as every check does.
 */
export function pressShowsOther(document: Document, element: Element, username: string): boolean {
  const form =
    element instanceof HTMLButtonElement || element instanceof HTMLInputElement
      ? formOf(element)
      : (closestAcross(element, "form") as HTMLFormElement | null);
  const held = inputsOf(form, document)
    .filter((input) => input.readOnly && presence(input) === "visible")
    .flatMap((input) => heldAccounts(document, input, [], true));
  if (showsOtherAccount(held, username, { masked: true })) return true;
  const options = { everyElement: true, skip: notShownAccount };
  for (
    let block = composedParent(element);
    block && !block.matches(pageRoot) && !closestAcross(block, notShownAccount);
    block = composedParent(block)
  ) {
    const found = shownAccounts(
      (renderedText(block, readLimit, options) ?? "").slice(0, readLimit),
    );
    if (found.length) {
      if (showsOtherAccount(found, username, { masked: false })) return true;
      break;
    }
    if (block.matches(accountBlock)) break;
  }
  return pageShowsOther(document, username, { masked: false });
}

/** A field the person types text into: a text-like input, a textarea or editable text. */
const typedField = [
  "input:not([type]), input[type='text' i], input[type='email' i], input[type='tel' i]",
  "input[type='search' i], input[type='url' i], textarea",
  "[contenteditable]:not([contenteditable='false' i])",
].join(", ");

/** The element that has focus, inside open shadow trees too. */
function focusedElement(document: Document): Element | null {
  let element = document.activeElement;
  while (element?.shadowRoot?.activeElement) element = element.shadowRoot.activeElement;
  return element;
}

/**
 * The one unmasked email address the top page shows as its account when a passkey is asked
 * for after a click (ADR 0028 amendment of 2026-11-17), or `undefined`. Read once, as the
 * page stands, without waiting: the rendered text of the form that holds the focused
 * element (the control just clicked), else of the page's only shown form, and of the first
 * headings; never inside the header, navigation, footer, a frame, an output, a live region
 * or editable text, and never an input's value. A page that shows a field to type text in
 * outside its header and navigation reads nothing, since its text may echo what is typed
 * there (#932). A masked address, or two different ones, read as none.
 */
export function shownPasskeyAccount(document: Document): string | undefined {
  if (queryAll(document, typedField).some((field) => rendered(field) && editable(field)))
    return undefined;
  const focused = focusedElement(document);
  const focusedForm = focused ? closestAcross(focused, "form") : null;
  const forms = queryAll(document, "form").filter((form) => rendered(form) && outside(form));
  const form =
    focusedForm && forms.includes(focusedForm)
      ? focusedForm
      : forms.length === 1
        ? forms[0]
        : undefined;
  return oneShownAddress(document, form);
}

/**
 * The one unmasked email address a page shows as its account beside `secret`, the input for a
 * password or an authenticator app's code the login is about to fill where it types no
 * identifier (ADR 0028 amendments of 2026-12-25 and 2027-01-01), or `undefined`: read as
 * {@link shownPasskeyAccount} reads, from the input's own form and the first headings. The
 * inputs of the code itself, `codes`, are not ones the person types an identifier in, nor is
 * one for text that nobody sees, as the transparent email input of no size that Microsoft
 * keeps beside its password.
 */
export function shownSecretAccount(
  document: Document,
  secret: Element,
  codes: readonly Element[] = [],
): string | undefined {
  const shown = (field: Element) => presence(field as HTMLElement) === "visible";
  const own = new Set(
    codes.flatMap((code) =>
      code instanceof HTMLInputElement ? (splitCodeOf(code, shown) ?? [code]) : [],
    ),
  );
  if (
    queryAll<HTMLInputElement>(document, typedField).some(
      (field) => !own.has(field) && shown(field) && editable(field),
    )
  )
    return undefined;
  const form = secret instanceof HTMLInputElement ? formOf(secret) : null;
  return oneShownAddress(document, form && outside(form) ? form : undefined);
}

const outside = (element: Element) => !closestAcross(element, notShownAccount);
const editable = (field: Element) =>
  !(
    (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) &&
    (field.matches(":disabled") ||
      (field instanceof HTMLInputElement ? !takesCharacters(field) : field.readOnly))
  ) && !closestAcross(field, pageChrome);

/** The only email address in the rendered text of `form` and the first headings, unmasked. */
function oneShownAddress(document: Document, form: Element | undefined): string | undefined {
  const options = { everyElement: true, skip: notShownAccount };
  const read = (root: Element, limit: number) =>
    (renderedText(root, limit, options) ?? "").slice(0, limit);
  const headings = queryAll(document, "h1, h2, h3")
    .filter(outside)
    .slice(0, headingLimit)
    .map((heading) => read(heading, headingReadLimit));
  const text = [form ? read(form, readLimit) : "", ...headings].join(" ");
  const emails = new Map<string, string>();
  for (const entry of shownAccounts(text))
    if (entry.includes("@")) emails.set(entry.toLowerCase(), entry);
  const [only] = emails.values();
  return emails.size === 1 && only !== undefined && !only.includes("*") && only.length <= 320
    ? only
    : undefined;
}
