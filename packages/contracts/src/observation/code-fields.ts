import { codeWords, namesCodeInput } from "../code-step";
import { fillRoles, SPLIT_CODE_LENGTH, type ObservedCandidate, isCodeField } from "./candidate";

/**
 * The inputs of a code split into one input per digit that `field` is one of (ADR 0027,
 * owner decision 2026-10-12 19:21 UTC), in page order, when each has an attribute or
 * visible-name locator: every fill-role input of its form that {@link isCodeField} accepts,
 * when each takes one character (`maxlength` 1) and there are 4 to 8, counting those the
 * first says the description leaves out (`digits`; {@link splitCodeLength}); or every
 * fill-role input of its form, 6 to 8, when the first declares no `maxlength` and each is an
 * `unmarkedDigit` (ADR 0027 amendment of 2026-11-07, as Epic Games' six inputs are, and
 * Notion's of 2026-11-04; amendment of 2026-12-11: the first need not be marked
 * `one-time-code`, as on SNAR, where none is). Undefined for any other field.
 */
export function splitCodeInputs(
  page: { candidates: ObservedCandidate[] },
  field: ObservedCandidate,
): ObservedCandidate[] | undefined {
  const located = (inputs: ObservedCandidate[], min: number) =>
    splitCodeLength(inputs) >= min &&
    splitCodeLength(inputs) <= SPLIT_CODE_LENGTH.max &&
    inputs.includes(field) &&
    inputs.every((input) => input.target.by !== "text");
  // An input of a secret's chosen characters is no digit of a code (ADR 0091).
  const typed = page.candidates.filter(
    (candidate) =>
      candidate.group === field.group &&
      (fillRoles as readonly string[]).includes(candidate.role) &&
      candidate.characters === undefined,
  );
  const inputs = typed.filter((candidate) => isCodeField(candidate));
  if (
    located(inputs, SPLIT_CODE_LENGTH.sent) &&
    inputs.every((input, at) => input.maxLength === 1 && (at === 0 || input.digits === undefined))
  )
    return inputs;
  // A code split into inputs that declare no `maxlength`, as the extension's
  // `splitCodeInputs` reads it (ADR 0027 amendments of 2026-11-04, 2026-11-07 and
  // 2026-12-11): every fill-role input of the form, the first without a `maxlength`,
  // whether or not it is marked `one-time-code`.
  const first = typed[0];
  return first !== undefined &&
    first.maxLength === undefined &&
    located(typed, SPLIT_CODE_LENGTH.totp) &&
    typed.every(unmarkedDigit)
    ? typed
    : undefined;
}

/**
 * How many inputs a split code has, from those of it the page describes in page order: as
 * many, or as many as its first says when nothing names some of them alone (`digits`).
 */
export const splitCodeLength = (inputs: readonly ObservedCandidate[]): number =>
  Math.max(inputs.length, inputs[0]?.digits ?? 0);

/**
 * The page's first code field: the first input {@link isCodeField} accepts, or else the
 * first input of a code split into one input per digit ({@link splitCodeInputs}), as
 * SNAR's six `inputmode="numeric"` inputs without `maxlength` or `autocomplete` are (ADR
 * 0027 amendment of 2026-12-11): its texts tell where the code comes from, as a single
 * code field's do. Else the page's only tel input the judge may name a code field
 * ({@link judgedCodeInput}), whatever text inputs it shows, as Zenn's
 * `<input type="tel" placeholder="1234-5678">` (ADR 0092 amendment of 2026-12-18): its
 * texts are carried too, while of a text input's only one that states that a code was sent
 * is ({@link soleJudgedInput}), as a page's only text input is as often a search box. A tel
 * input longer than a code, as Amazon's, counts only on a page without another tel input
 * the judge may name and without another input it may, but for another form's plain text
 * input whose label speaks of no code: beside one it is the phone number's (ADR 0027
 * amendment of 2026-12-26). Undefined on a page with none of
 * these.
 */
export function firstCodeField(page: {
  candidates: ObservedCandidate[];
}): ObservedCandidate | undefined {
  const tels = page.candidates.filter(
    (candidate) => candidate.role === "tel" && judgedCodeInput(candidate),
  );
  const plain = tels.filter((tel) => !longTel(tel));
  const [tel, second] = plain.length > 0 ? plain : tels;
  const alone =
    tel !== undefined &&
    second === undefined &&
    !(
      longTel(tel) &&
      page.candidates.some(
        (other) =>
          other !== tel &&
          judgedCodeInput(other) &&
          // A plain text input of another form, as the site's search box, says nothing.
          (other.group === tel.group ||
            other.role !== "text" ||
            other.maxLength !== undefined ||
            namedAsCode(other) ||
            /\bcodes?\b|コード/iu.test(`${other.label ?? ""} ${other.placeholder ?? ""}`)),
      )
    );
  return (
    page.candidates.find(isCodeField) ??
    page.candidates.find((candidate) => splitCodeInputs(page, candidate)?.[0] === candidate) ??
    (alone ? tel : undefined)
  );
}

/**
 * A digit input of a code split into inputs that may declare no `maxlength`, as the
 * extension's `unmarkedDigit` reads one (ADR 0027 amendment of 2026-11-04): a text input
 * with `inputmode="numeric"`, or a tel or number input, that declares no `maxlength` or 1
 * and whose `autocomplete` names nothing but `off` or `one-time-code`.
 */
function unmarkedDigit(candidate: ObservedCandidate): boolean {
  return (
    (candidate.maxLength === undefined || candidate.maxLength === 1) &&
    (candidate.autocomplete === undefined ||
      candidate.autocomplete === "off" ||
      candidate.autocomplete === "one-time-code") &&
    (candidate.role === "tel" ||
      candidate.role === "number" ||
      (candidate.role === "text" && candidate.inputMode === "numeric"))
  );
}

/**
 * A text input with no `inputmode` or one of `text` or `numeric`, that declares no
 * `maxlength` or one of 6 to 10, and whose `autocomplete` names nothing or only `off` (ADR
 * 0027 amendments of 2026-11-07, 2026-11-08 and 2026-11-21), as HCP Cloud's "Enter your
 * one-time code", Supabase's "Authentication code" and ImmiAccount's
 * `<input id="authenticationCode" maxlength="6">` are, or a tel input that declares no
 * `maxlength`, as Zenn's sent code's `<input type="tel" placeholder="1234-5678">` (ADR 0092
 * amendment of 2026-12-18), or one longer than a code, as Amazon's
 * `<input type="tel" maxlength="20">` (ADR 0027 amendment of 2026-12-26), or a number input, whose `maxlength` means nothing and is not
 * described, as Qiita's `<input type="number" id="otp_code">` (ADR 0027 amendment of
 * 2026-12-25): a `totp` or `sent-code` handler's code field when
 * the judge names it, though {@link isCodeField} does not count it as a code input
 * anywhere else. The extension's TOTP fill rule takes it the same way (`acceptsSecret`).
 */
export function judgedCodeInput(candidate: ObservedCandidate): boolean {
  if (candidate.autocomplete !== undefined && candidate.autocomplete !== "off") return false;
  // A tel input whose `maxlength` says nothing about a code: none, as Zenn's code field (ADR
  // 0092 amendment of 2026-12-18), or one past 10, as Amazon's (ADR 0027 amendment of
  // 2026-12-26). One with a `maxlength` of 1 to 10 is a code field anywhere (`isCodeField`).
  if (candidate.role === "tel")
    return (
      (candidate.maxLength === undefined || candidate.maxLength > 10) &&
      candidate.characters === undefined
    );
  if (candidate.role === "number") return true;
  return (
    candidate.role === "text" &&
    (candidate.inputMode === undefined ||
      candidate.inputMode === "text" ||
      candidate.inputMode === "numeric") &&
    (candidate.maxLength === undefined || (candidate.maxLength >= 6 && candidate.maxLength <= 10))
  );
}

/** A tel input that takes more than a code, as Amazon's code field and many a phone number's. */
const longTel = (candidate: ObservedCandidate) =>
  candidate.role === "tel" && (candidate.maxLength ?? 0) > 10;

/** Labels of a one-time code beyond {@link codeWords}, which a card's or an order's may be too. */
const codeLabel =
  /\b(?:security\s+codes?|passcodes?)\b|セキュリティ\s*コード|確認\s*番号|認証\s*キー/iu;

/** Whether the label or the placeholder names a one-time code. */
function namedAsCode({ label, placeholder }: ObservedCandidate): boolean {
  const text = `${label ?? ""} ${placeholder ?? ""}`
    .normalize("NFKC")
    .replaceAll(/[^\p{L}\p{N}]+/gu, " ");
  return codeWords.test(text) || codeLabel.test(text);
}

/**
 * The page's only input that {@link judgedCodeInput} takes, or the only one of several whose
 * label or placeholder names a one-time code, as 国立国会図書館サーチ's 「認証コード」 beside
 * its header's search box; else undefined, as on a page with a search box and a name field.
 * A tel input longer than a code is left out beside any other, as the phone number's (ADR
 * 0027 amendment of 2026-12-26).
 */
export function soleJudgedInput(page: {
  candidates: ObservedCandidate[];
}): ObservedCandidate | undefined {
  const all = page.candidates.filter(judgedCodeInput);
  const plain = all.filter((candidate) => !longTel(candidate));
  const judged = plain.length > 0 ? plain : all;
  if (judged.length === 1) return judged[0];
  const named = judged.filter(namedAsCode);
  return named.length === 1 ? named[0] : undefined;
}

/**
 * Whether `field` and `button` of this page may be a `totp` handler's code field and the
 * button that submits it (ADR 0027): a fill-role input located by an attribute or its
 * visible name (ADR 0037) that
 * {@link isCodeField} or {@link judgedCodeInput} accepts, either with at least 6 characters
 * when it limits them and the only such input in its form, or the first of a code split
 * into one input per digit ({@link splitCodeInputs}), at least 6, or 4 for a `sent-code`
 * handler (`sent`, ADR 0027 amendment of 2026-12-24), which the executor fills one digit
 * per input; and a button of that form, or no button on a page that submits the code once
 * it is in (ADR 0027 amendment of 2026-10-23). The judge and the recipe assembly both check
 * this.
 */
export function isTotpCode(
  page: { candidates: ObservedCandidate[] },
  field: ObservedCandidate,
  button: ObservedCandidate | undefined,
  options?: { sent?: boolean },
): boolean {
  return totpCodeRefusal(page, field, button, options) === undefined;
}

/**
 * Why {@link isTotpCode} refuses `field` and `button`, for the log, or undefined when it
 * accepts them: the field is no fill-role input (`not-input`), is located by its text
 * (`text-locator`), is no code input (`not-code-field`), limits the code below 6
 * characters, or splits one below 6 without `sent` (`code-too-short`), is one of several
 * code inputs of its form that are no split code, or not the first of one
 * (`several-code-fields`), or the button is no button (`submit-not-button`) or not of the
 * field's form (`submit-other-form`). Without a button, the field's form must show none
 * (`submit-unnamed`): a form with a button is taken to submit the code with it, so a code
 * typed there without its click would wait for the person.
 */
export function totpCodeRefusal(
  page: { candidates: ObservedCandidate[] },
  field: ObservedCandidate,
  button: ObservedCandidate | undefined,
  { sent = false }: { sent?: boolean } = {},
): string | undefined {
  if (!(fillRoles as readonly string[]).includes(field.role)) return "not-input";
  if (field.target.by === "text") return "text-locator";
  if (!isCodeField(field) && !judgedCodeInput(field)) return "not-code-field";
  const split = splitCodeInputs(page, field);
  if (split) {
    if (split[0] !== field) return "several-code-fields";
    if (!sent && splitCodeLength(split) < SPLIT_CODE_LENGTH.totp) return "code-too-short";
  } else {
    if (field.maxLength !== undefined && field.maxLength < 6) return "code-too-short";
    // A field taken only as the judge named it counts the inputs taken so as code inputs
    // too, but a tel input longer than a code only beside another: next to any other field
    // it is as often the phone number's (ADR 0027 amendment of 2026-12-26).
    const judged = !isCodeField(field);
    const long = longTel(field);
    if (
      page.candidates.some(
        (other) =>
          other !== field &&
          other.group === field.group &&
          (isCodeField(other) || (judged && judgedCodeInput(other) && (long || !longTel(other)))),
      )
    )
      return "several-code-fields";
  }
  if (!button)
    return field.group !== undefined &&
      page.candidates.some(
        (candidate) => candidate.role === "button" && candidate.group === field.group,
      )
      ? "submit-unnamed"
      : undefined;
  if (button.role !== "button") return "submit-not-button";
  if (button.group !== field.group) return "submit-other-form";
  return undefined;
}

/**
 * Whether an input is a one-time code's by its own words or `autocomplete`, so never the
 * account's username or password, even where a sign-in field's locator names it, as Visit
 * Japan Web gives its code input the ID of its email input on the same path (ADR 0029
 * amendment of 2026-12-25). One of its label and placeholder is enough, as a described label
 * may be a text that only stands near the input: the extension reads the live input's own
 * texts more strictly (`codeMarked`) before it sends the page or types the code.
 */
export function codeInputByName(candidate: ObservedCandidate): boolean {
  if (candidate.autocomplete?.split(" ").includes("one-time-code")) return true;
  return (
    (candidate.role === "text" || candidate.role === "tel" || candidate.role === "number") &&
    (candidate.autocomplete === undefined || candidate.autocomplete === "off") &&
    [candidate.label, candidate.placeholder].some((text) => text && namesCodeInput([text]))
  );
}

/** Whether the page shows an input the executor would fill a TOTP code into. */
export function showsCodeField(observation: { candidates: ObservedCandidate[] }): boolean {
  return observation.candidates.some(isCodeField);
}
