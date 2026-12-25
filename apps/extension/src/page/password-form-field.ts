import { loginPasswordFormFieldTargetSchema, sameLoginTarget } from "@pateat/contracts";
import * as v from "valibot";
import { typedFields } from "../observation/extract-controls";
import { boxInput, codeInput } from "../login/inputs";
import { formWords } from "./form-words";
import { findKeypads } from "./keypad";
import { presence } from "./presence";
import { formOf, queryAll, readOnce } from "./shadow";
import { autocompleteTokens, visible } from "./targets";

// The fields a `password-form-field` locator names by the sign-in form they were learned in
// (ADR 0037 amendment of 2026-12-25), for a page that names them by nothing that lasts.

type PasswordFormField = v.InferOutput<typeof loginPasswordFormFieldTargetSchema>;
type Typed = HTMLInputElement | HTMLTextAreaElement;

/** A password input of at most this many characters takes a PIN or a card's code. */
const PIN_MAX_LENGTH = 6;

const isPassword = (field: Element): field is HTMLInputElement =>
  field instanceof HTMLInputElement && field.type === "password";

/** The password inputs read in this document, which a "Show" toggle may turn into text ones. */
const passwords = new WeakSet<Element>();
const wasPassword = (field: Element): field is HTMLInputElement =>
  isPassword(field) || (passwords.has(field) && (field as HTMLInputElement).type === "text");

/** Whether an input is marked for a new password or a code, which no sign-in fill takes. */
const markedOther = (input: Element) =>
  autocompleteTokens(input).some((token) => token === "new-password" || token === "one-time-code");

/**
 * The page's password inputs, as `secret` tells them, and the inputs and text areas to type
 * in beside them, in their forms, that `counts` takes. The page's controls are read once.
 */
function fieldsOf(document: Document, counts: (field: Typed) => boolean, secret = isPassword) {
  const typed = queryAll<Typed>(document, "input, textarea").filter(
    (field) => field.matches(typedFields) && counts(field),
  );
  const password = typed.filter(secret);
  for (const field of password) passwords.add(field);
  const forms = new Set(password.map(formOf));
  forms.delete(null);
  return {
    password,
    account: typed.filter(
      (field) => !password.includes(field as HTMLInputElement) && forms.has(formOf(field)),
    ),
  };
}
const shownFields = (document: Document) => fieldsOf(document, visible);

/** Whether an input's marks and shape allow the account's username or password. */
const takesAccount = (input: HTMLInputElement) =>
  presence(input) === "visible" &&
  !markedOther(input) &&
  !codeInput(input) &&
  !boxInput(input) &&
  (input.type === "password"
    ? input.getAttribute("inputmode")?.trim().toLowerCase() !== "numeric" &&
      !(input.maxLength >= 0 && input.maxLength <= PIN_MAX_LENGTH)
    : ["text", "email", "tel"].includes(input.type));

/**
 * Which field of its sign-in form `field` is by its place, marks and shape alone, whatever
 * the form says: the page's one shown password input, or the one shown input to type in
 * beside it in its form. Undefined when a mark or the shape of either input is a new
 * password's, a code's or a PIN's.
 */
export function passwordFormPlace(field: Element): PasswordFormField["value"] | undefined {
  const { password, account } = readOnce(field.ownerDocument, shownFields);
  const [secret] = password;
  if (
    !secret ||
    password.length > 1 ||
    !formOf(secret) ||
    !takesAccount(secret) ||
    !(field instanceof HTMLInputElement)
  )
    return undefined;
  if (field === secret) return "password";
  return account.length === 1 && account[0] === field && takesAccount(field)
    ? "account"
    : undefined;
}

/**
 * The `password-form-field` locator of `field` as its form reads now, the same when a recipe
 * is learned and when it fills. None without a {@link passwordFormPlace}, when the form has
 * no button, when the text of one of its buttons or of the field cannot be read, may echo
 * what was typed or is too long, or on a page with a software keyboard, whose keys' order is
 * never sent (ADR 0067).
 */
export function passwordFormFieldTarget(field: Element): PasswordFormField | undefined {
  const value = passwordFormPlace(field);
  if (!value || findKeypads(field.ownerDocument).length > 0) return undefined;
  const input = field as HTMLInputElement;
  const words = formWords(input, formOf(input)!);
  if (!words) return undefined;
  const { button, text } = words;
  const alone =
    value === "password" && readOnce(field.ownerDocument, shownFields).account.length === 0;
  const target = {
    by: "password-form-field",
    value,
    button,
    ...(text ? { text } : {}),
    ...(alone ? { alone } : {}),
  };
  return v.is(loginPasswordFormFieldTargetSchema, target) ? target : undefined;
}

/**
 * The elements a `password-form-field` locator names: the one field whose locator is still the
 * same ({@link passwordFormFieldTarget}), or every shown candidate when there are several.
 *
 * With `anyWords` or `hidden`, every such field of a form with a password input not marked for
 * a new password or a code, whatever the form says, hidden ones only with `hidden`: checks
 * that the sign-in form is gone, as a signed-in marker's missing elements (ADR 0029) and the
 * judge's gate, still see one that shows an error or that the page only hid, or whose password
 * the person had shown as text.
 */
export function passwordFormFields(
  document: Document,
  target: PasswordFormField,
  { hidden, anyWords }: { hidden: boolean; anyWords: boolean },
): Element[] {
  if (hidden || anyWords)
    return fieldsOf(
      document,
      (field) => !(wasPassword(field) && markedOther(field)) && (hidden || visible(field)),
      wasPassword,
    )[target.value];
  const found = readOnce(document, shownFields)[target.value];
  const [only] = found;
  if (!only || found.length > 1) return found;
  const live = passwordFormFieldTarget(only);
  return live && sameLoginTarget(live, target) ? found : [];
}
