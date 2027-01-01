import {
  isLoginTarget,
  loginObservationSchema,
  signsInWithPasskey,
  type LoginTarget,
  type ObservedCandidate,
} from "@pateat/contracts";
import * as v from "valibot";
import { autocompleteTokens, findTargets } from "../page/targets";
import {
  closestAcross,
  composedOrder,
  composedParent,
  containsAcross,
  formOf,
  hostOf,
  queryAll,
  readingPage,
} from "../page/shadow";
import { inPageChrome } from "../page/account-list";
import { signInHeading } from "../page/identifier-field";
import { codeMarked } from "../page/target-state";
import { clickLayers } from "../page/overlaid-control";
import { passwordFormFieldTarget } from "../page/password-form-field";
import { pressableOver, signInDialogs } from "../page/sign-in-layer";
import { signInPage } from "../page/sign-in-page";
import { redactsPath } from "./path";
import {
  buttonText,
  controlName,
  isButton,
  isScriptButton,
  isScriptLink,
  modalOf,
  openModals,
} from "../page/text";
import { codeInput } from "../login/inputs";
import type { Aside, ObservationGap, ObservationResult, Draft, Found } from "./extract-types";
import { withGap, observe } from "./extract-observe";
import { signOnTexts } from "./extract-sign-on-text";
import { withSplitParts } from "./extract-split";
import { settledChoice } from "./extract-choice";
import { characterSelects, withCharacterMembers } from "./extract-characters";
import { fieldLabel } from "./extract-labels";
import {
  maxCandidates,
  landmarks,
  controls,
  fillTypes,
  presence,
  enabled,
} from "./extract-controls";
import { locators, locatorIndex, locate, type LocatorIndex } from "./extract-locators";
import {
  autocomplete,
  siteSearch,
  describeAll,
  pageKeypads,
  shownValue,
} from "./extract-candidates";

/** Login-page gaps, the first one present reported (`extractLoginObservation`). */
const loginGaps = [
  "unfillable-field",
  "unsupported-control",
  "unlocated-field",
  "unlocated-checkbox",
  "unlocated-button",
  "too-many-candidates",
] as const satisfies readonly ObservationGap[];

type LoginGap = (typeof loginGaps)[number];

/**
 * How far above a login form a button outside every form still counts as the form's,
 * such as a passkey button beside the password form (SBI Securities: form, list item,
 * list). The body and the root element never count, so this never takes the whole page.
 */
const besideDepth = 2;

/**
 * How far above the fields outside every form a control the executor cannot act on, or a
 * script button named by its text (`formlessControl`), still counts as theirs
 * (`formlessFieldsArea`); a footer's language picker is farther away.
 */
const formlessDepth = 4;

/**
 * Whether a control's text reads like a key's: one character, or a number with at most
 * five letters after it, as a phone's `7 PQRS`.
 */
const keyLike = (text: string) =>
  [...text].length === 1 || /^\p{Number}+[^\p{Letter}\p{Number}]*\p{Letter}{0,5}$/u.test(text);

const maxBeside = 4;

/** The roles of the fields an account's identifier goes in. */
const accountRoles: ReadonlySet<string> = new Set(["text", "email", "tel", "number"]);

/**
 * An icon button that never submits a form on its own, such as the eye that shows the
 * password: `type="button"` and no text of its own, so no text locator either. One with
 * text, such as an `<input type="button" value="Login">` that submits by script, is not.
 * A textless button of any type outside every form has no form to submit either, but
 * one near the fields outside every form (`nearFields`) may be their script-run submit;
 * one away from them, such as a cookie banner's close button on Bank of America's home
 * page (2026-10-23), counts.
 */
const iconButton = (element: Element, nearFields: (element: Element) => boolean) =>
  isButton(element) &&
  (element.type === "button" || (formOf(element) === null && !nearFields(element))) &&
  buttonText(element) === undefined;

/**
 * Whether a button is the eye in a password input's own box: a `<button>` without a `type`, a
 * text, an image's or a drawing's title or a name of its own, and within `besideDepth` ancestors
 * the nearest area that holds a field holds that password input and this button alone. Saison
 * Asset Management's sign-in page has one outside every form (2027-01-01,
 * [#2364](https://github.com/risu729/pateat/issues/2364)). An arrow that submits can look the
 * same, so it counts only before a button that just says "Log in" (`signInHeading`).
 */
function passwordToggle(element: Element): boolean {
  const names = "[aria-label], [aria-labelledby], [title], [alt]:not([alt=''])";
  if (
    !(element instanceof HTMLButtonElement) ||
    element.hasAttribute("type") ||
    element.matches(names) ||
    queryAll(element, `${names}, input`).length > 0 ||
    (element.textContent ?? "").trim() !== ""
  )
    return false;
  let area = composedParent(element);
  for (let depth = 1; area && depth <= besideDepth; depth++) {
    const held = queryAll(area, controls);
    const field = held.find((control) => control !== element);
    if (field)
      return held.length === 2 && field instanceof HTMLInputElement && field.type === "password";
    area = composedParent(area);
  }
  return false;
}

/** A native button that submits its form: a submit `<button>`, or a submit or image input. */
const submits = (element: Element) =>
  (element instanceof HTMLButtonElement && element.type === "submit") ||
  (element instanceof HTMLInputElement && (element.type === "submit" || element.type === "image"));

/**
 * A `type="button"` button with text inside a login form, which never submits that form
 * on its own. A script may still make it the form's submit, such as an `<input
 * type="button" value="Login">`, so one without a locator counts unless a located native
 * submit button of the form sits between it and the form's last password field (or,
 * without one, its last account field), with no other fillable field between that field
 * and the submit (`locatedSubmitBefore`), as Kuroneko Members' ログイン does before its
 * 新規登録（無料）, whose text a second sign-up button outside the form repeats (seen
 * 2026-11-12, #1491).
 */
const plainFormButton = (element: Element, form: HTMLFormElement | null) =>
  form !== null && isButton(element) && element.type === "button";

/**
 * Whether an input asks for the account's identifier by its own markup: an email input,
 * or one whose `autocomplete` names a username, an email address or a passkey
 * (`webauthn`), as an identifier-first sign-in form's does. A search box does none.
 */
const accountField = (input: HTMLInputElement) =>
  input.type === "email" ||
  autocompleteTokens(input).some((token) => ["username", "email", "webauthn"].includes(token));

/**
 * Whether a checkbox must be checked before its form submits: `required`, or
 * `aria-required="true"` for a script that checks it.
 */
const mustCheck = (element: Element) =>
  (element instanceof HTMLInputElement && element.required) ||
  element.getAttribute("aria-required")?.trim().toLowerCase() === "true";

/**
 * The forms, among those holding a field (`null` for fields outside any form), whose
 * controls a login needs: those with one password field that is not `new-password` or
 * with a `username` or `one-time-code` field, as ADR 0016 detects a login; failing that,
 * any with a password field; otherwise all of them.
 */
function loginFormsOf(
  found: readonly Found[],
  fieldForms: ReadonlySet<HTMLFormElement | null>,
): ReadonlySet<HTMLFormElement | null> {
  const inputs = new Map<HTMLFormElement | null, HTMLInputElement[]>();
  for (const entry of found) {
    const input =
      entry.kind === "candidate"
        ? entry.draft.element instanceof HTMLInputElement && fillTypes[entry.draft.element.type]
          ? entry.draft.element
          : undefined
        : entry.field;
    if (input) inputs.set(entry.form, [...(inputs.get(entry.form) ?? []), input]);
  }
  const hints = (form: HTMLFormElement | null) =>
    (inputs.get(form) ?? []).map((input) => autocomplete(input));
  const passwords = (form: HTMLFormElement | null) =>
    (inputs.get(form) ?? []).filter((input) => input.type === "password");
  const tiers: ((form: HTMLFormElement | null) => boolean)[] = [
    (form) =>
      !hints(form).includes("new-password") &&
      (passwords(form).length === 1 ||
        (passwords(form).length === 0 &&
          hints(form).some((hint) => hint === "username" || hint === "one-time-code"))),
    (form) => passwords(form).length > 0,
  ];
  for (const tier of tiers) {
    const forms = new Set([...fieldForms].filter(tier));
    if (forms.size > 0) return forms;
  }
  return fieldForms;
}

/**
 * Builds the value-free observation of a top-level page that recipe generation
 * receives. It reads element types, locators, labels, placeholders, descriptions and
 * declared input constraints, plus the title and visible headings; never input values,
 * hidden inputs, query strings, scripts or markup. Label text comes from label elements,
 * ARIA, or the rendered text next to a field, with private-looking parts redacted.
 *
 * Only forms that hold a field matter: their buttons, checkboxes and, as context, their
 * links (or, for fields outside any form, every control outside a form; a site search box
 * outside every form is no such field, and a control the executor cannot act on counts
 * there only near those fields, `formlessFieldsArea`). Up to four buttons outside every
 * form but near a login form with a password field, or with an account field and a submit
 * button of its own (`besideDepth`, `accountField`), such as a passkey button, are kept
 * for each such form when they can be located and never make the observation
 * incomplete; so is a button that says it signs in with a passkey (`signsInWithPasskey`)
 * wherever such a page shows it outside its header and navigation, the other forms with
 * fields and another modal dialog. A field or button that cannot be located (other than a script button, an
 * icon button that never submits in a form with another button, a `type="button"` button
 * with text in a login form after a located native submit (`plainFormButton`), a textless
 * button away from the fields outside every form when another button outside every form
 * is located, or a checkbox the page does not require, which is left out) or a control
 * the executor cannot act on marks the observation incomplete when it is in a login form
 * (`loginFormsOf`), but for the radio buttons of a choice the page has already made, which
 * are left out (`settledChoice`); any other form with one is left out entirely. More than 48
 * candidates mark it incomplete too, and inference rejects an incomplete observation. An
 * incomplete result names its first cause in `loginGaps` order as `gap`, for the log
 * only. A page without a field is refused, and so is one where nothing can be located.
 * Each part of an identifier split over several inputs carries `split` (`withSplitParts`,
 * ADR 0089), and each input or select of a secret's chosen characters `characters`
 * (`withCharacterMembers`, ADR 0091), whose selects are described too. As on every observed page, a path segment that may carry a token is sent as
 * `REDACTED_PATH_SEGMENT` (`observedPath`, ADR 0039); on such a page an ID, name or test
 * ID that may be a token locates nothing.
 *
 * `known` names the fields a recipe already fills, on any of its paths, for a page that
 * continues it after an `advance` step (ADR 0018). Such a field shown read-only or disabled, as an
 * email address shown again beside the password, is left out instead: the recipe has
 * filled it, and no step of this page needs it. So is a read-only field that holds a
 * value the page put there, known or not (`shownValue`): an empty one still marks the
 * page incomplete.
 */
export function extractLoginObservation(
  document: Document = globalThis.document,
  known: readonly LoginTarget[] = [],
  /** With the texts that say what its buttons sign in with (ADR 0085, amended 2026-12-25). */
  signOn = false,
): ObservationResult {
  return readingPage(() => readLogin(document, known, signOn));
}

function readLogin(
  document: Document,
  known: readonly LoginTarget[],
  signOn: boolean,
): ObservationResult {
  const location = document.location;
  if (!location) return { ok: false, reason: "unsupported-page" };
  const tokens = redactsPath(location.pathname);

  const index = locatorIndex(document);
  const filled = (field: HTMLInputElement) =>
    (field.readOnly || field.matches(":disabled")) &&
    known.some((target) => {
      if ("within" in target && target.within) {
        const found = findTargets(document, target, { hidden: true });
        return found.length === 1 && found[0] === field;
      }
      if (
        target.by === "label" ||
        target.by === "password-form-name" ||
        target.by === "password-form-field"
      ) {
        const found = findTargets(document, target);
        return found.length === 1 && found[0] === field;
      }
      const attribute = locators.find(([by]) => by === target.by)?.[1];
      return (
        attribute !== undefined &&
        field.getAttribute(attribute) === target.value &&
        index.get(attribute)!.get(target.value) === 1
      );
    });
  const keypads = pageKeypads(document, index, tokens);
  const { keys } = keypads;
  // A field both faint and disabled takes input from no one, neither the person nor a
  // widget drawn over it, so a login page leaves it out as a decoy; Bitwarden never picks
  // a disabled field as the username or password field either. The signed-in page still
  // sees it, as a code field may wait there for a timer (`describeSignedIn`). A read-only
  // field that only shows a value the page put there, as a sign-in again shows the
  // account's number above an empty password field, is no field to fill (`shownValue`).
  // The selects of a secret's chosen characters are candidates (ADR 0091); any other
  // select is still a control the executor cannot act on.
  const selects = characterSelects(document);
  const all = describeAll(document, keypads)
    .map((entry): Found => {
      if (entry.kind !== "unsupported" || !(entry.element instanceof HTMLSelectElement))
        return entry;
      if (!selects.has(entry.element)) return entry;
      const label = fieldLabel(entry.element, keys);
      return {
        kind: "candidate",
        form: entry.form,
        draft: { element: entry.element, role: "select", ...(label ? { label } : {}) },
      };
    })
    .filter(
      (entry) =>
        !(
          entry.kind === "unsupported" &&
          entry.field &&
          (filled(entry.field) ||
            shownValue(entry.field, keypads) ||
            (entry.field.matches(":disabled") && presence(entry.field) === "faint"))
        ) &&
        !(
          entry.kind === "candidate" &&
          ((entry.draft.element instanceof HTMLInputElement && filled(entry.draft.element)) ||
            keys.has(entry.draft.element))
        ),
    );
  // While an open modal dialog asks for a password, the page behind it is no part of the
  // sign-in (`passwordModals`).
  // Only what sits in such a modal itself, never in another modal laid over it, as the
  // `password-form-text` locator looks (ADR 0072 amendment of 2026-12-09).
  const { open, modals } = passwordModals(document, all);
  const inModal = (element: Element) => {
    const modal = modals.length ? modalOf(element, open) : undefined;
    return modal !== undefined && modals.includes(modal);
  };
  // A control beside or over a layer that is no modal dialog, which a person can still press,
  // stays (`pressableOver`, ADR 0072 amendment of 2026-12-27).
  const layered = modals.length > 0 && openModals(document).length === 0;
  const inReach = modals.length
    ? all.filter((entry) => {
        const element = entry.kind === "candidate" ? entry.draft.element : entry.element;
        return inModal(element) || (layered && pressableOver(element));
      })
    : all;
  // A site search box outside every form, as in a navigation bar beside a sign-in form, is
  // no field of the sign-in, so it never draws that bar's other controls into the
  // description (LeetCode, 2026-11-07).
  const fieldForms = new Set(
    inReach.flatMap((entry) => {
      const field = entry.kind === "candidate" ? entry.draft.element : entry.field;
      return ((entry.kind === "candidate" &&
        (fillTypes[entry.draft.role] || entry.draft.role === "select")) ||
        (entry.kind === "unsupported" && entry.field)) &&
        !(entry.form === null && field && siteSearch(field))
        ? [entry.form]
        : [];
    }),
  );
  if (fieldForms.size === 0) return { ok: false, reason: "no-candidates" };
  const loginForms = loginFormsOf(inReach, fieldForms);
  // A login form's choice that the page has already made, with the fields of its other
  // answers, is no part of the sign-in (`settledChoice`).
  const settled = [...loginForms].map((form) => settledChoice(inReach, form));
  const found = inReach.filter((entry) => {
    const element = entry.kind === "candidate" ? entry.draft.element : entry.element;
    return !settled.some((elements) => elements.has(element));
  });
  // Forms with a control the executor cannot act on or locate, and why. In a login form
  // that makes the observation incomplete; any other such form is left out entirely, so
  // every form the observation describes is fully described.
  const flawed = new Map<HTMLFormElement | null, Set<LoginGap>>();
  const flaw = (form: HTMLFormElement | null, gap: LoginGap) =>
    flawed.getOrInsertComputed(form, () => new Set<LoginGap>()).add(gap);
  const gaps = new Set<LoginGap>();

  const required: { form: HTMLFormElement | null; draft: Draft }[] = [];
  // Script buttons are often widgets (menus, toggles), and text locators name only the
  // `<a>` ones and, in a login form, beside a password or account form or in the area of a
  // sign-in without a form (`formlessControl`), the `role="button"` ones and pointer tab
  // stops, so one without a locator is left out rather than marking the page incomplete.
  const scripted: typeof required = [];
  // Icon buttons follow the same rule, but only in a form that has another button to
  // submit with: an icon-only button may itself be the form's script submit.
  const icons: typeof required = [];
  // A login form's `type="button"` buttons with text count only without a located native
  // submit button right after the form's sign-in fields and before them
  // (`plainFormButton`).
  const plainButtons: typeof required = [];
  const links: typeof required = [];
  // A checkbox is context only, never checked by a recipe, so one the page does not
  // require, as "Remember me", is left out without a locator; a required one, as an
  // agreement the form cannot submit without, still marks the form incomplete.
  const checks: typeof required = [];
  // The buttons beside each login form's area, by area (`besideDepth`).
  const beside = new Map<Element, typeof required>();
  // The buttons that say they sign in with a passkey, away from a login form and outside
  // the forms with fields, as in a part of the page of their own above it.
  const passkeys: typeof required = [];
  const passkeyButton = ({ draft: { role, label = "", overlaid } }: (typeof required)[number]) =>
    signsInWithPasskey({
      role,
      label,
      target: { by: "text", value: label },
      ...(overlaid ? { overlaid } : {}),
    });
  // Only a form with a password field has such neighbours; a search form does not. So
  // does an identifier-first sign-in form with an account field and a submit button of
  // its own, whose passkey button may follow it (Luma, 2026-11-17: an email field,
  // "Continue with Email", and "Sign in with Passkey" after the form, #1655); one without
  // one may be submitted by a script button after it, which is then no form's action.
  const formButtons = new Set<HTMLFormElement | null>(
    found.flatMap((entry) =>
      entry.kind === "candidate" && entry.form !== null && submits(entry.draft.element)
        ? [entry.form]
        : [],
    ),
  );
  const neighbourFields = found.flatMap((entry) => {
    const input = entry.kind === "candidate" ? entry.draft.element : entry.field;
    if (!(input instanceof HTMLInputElement)) return [];
    return input.type === "password" || (accountField(input) && formButtons.has(entry.form))
      ? [{ form: entry.form, input }]
      : [];
  });
  const neighbourForms = new Set(neighbourFields.map(({ form }) => form));
  // The modal dialog each such field sits in, or none: a passkey button elsewhere counts
  // only where a person could press it beside that form.
  const neighbourModals = new Set(neighbourFields.map(({ input }) => modalOf(input, open)));
  // Fields outside every form, and whether a button is near them: one of them within the
  // button's `besideDepth` nearest ancestors, or the button within one of theirs, so a
  // button wrapped deeper beside the fields still counts. Reaching the body or the root
  // counts as near; a mistake that way only marks the page incomplete.
  const formless = found.flatMap((entry) => {
    const input =
      entry.kind === "candidate" ? fillTypes[entry.draft.role] && entry.draft.element : entry.field;
    return input && entry.form === null ? [input] : [];
  });
  const areaOf = (element: Element) => {
    let area: Element | null = element;
    for (let depth = 0; depth < besideDepth && area; depth++) area = composedParent(area);
    return area && area !== document.body && area !== document.documentElement ? area : undefined;
  };
  const nearFields = (element: Element) => {
    const area = areaOf(element);
    return (
      !area ||
      formless.some((field) => {
        const around = areaOf(field);
        return containsAcross(area, field) || !around || containsAcross(around, element);
      })
    );
  };
  const areas = [...loginForms].flatMap((form) => {
    if (!neighbourForms.has(form)) return [];
    let area: Element | null = form;
    for (let depth = 0; depth < besideDepth && area; depth++) area = composedParent(area);
    // Never the whole page, as when the form sits directly in the body.
    return area && area !== document.body && area !== document.documentElement ? [area] : [];
  });
  const formlessArea = loginForms.has(null) ? formlessFieldsArea(found, document) : undefined;
  // Whether a `role="button"` element or pointer tab stop outside every form is one of a
  // sign-in without a `<form>`: in the area of the fields there, one of them a password or
  // account field, and in a header, footer or navigation only near such a field (`areaOf`),
  // as in a dialog's own footer. Logi ID's ログイン is `<div class="button" tabindex="0">`
  // beside such fields (2026-12-24, #2215). One that reads like a key (`keyLike`) is none:
  // it may be on a software keyboard that `findKeypad` did not recognise, whose order is
  // never described (ADR 0067).
  const formlessSignIn = loginForms.has(null)
    ? formless.filter(
        (field) =>
          field instanceof HTMLInputElement && (field.type === "password" || accountField(field)),
      )
    : [];
  const formlessControl = ({ form, draft: { element } }: (typeof required)[number]) =>
    form === null &&
    formlessSignIn.length > 0 &&
    (formlessArea === undefined || containsAcross(formlessArea, element)) &&
    !keyLike(buttonText(element) ?? "") &&
    (!inPageChrome(element) ||
      formlessSignIn.some((field) => {
        const area = areaOf(field);
        return area !== undefined && containsAcross(area, element);
      }));
  // Whether an entry is such a passkey button (`passkeys`), also away from the fields of a
  // sign-in without a form.
  const awayPasskey = (entry: (typeof required)[number]) =>
    (loginForms.has(entry.form)
      ? entry.form === null &&
        formlessArea !== undefined &&
        !containsAcross(formlessArea, entry.draft.element)
      : entry.form === null || !fieldForms.has(entry.form)) &&
    passkeyButton(entry) &&
    !closestAcross(entry.draft.element, landmarks) &&
    neighbourModals.has(modalOf(entry.draft.element, open));
  // Whether a button after `eye`, in a sign-in without a form, just says "Log in", so that
  // the eye is not what submits (`passwordToggle`): not one in the page's header or a tab
  // above the fields.
  const signInAfter = (eye: Element) =>
    found.some(
      (entry) =>
        entry.kind === "candidate" &&
        entry.form === null &&
        isButton(entry.draft.element) &&
        composedOrder(eye, entry.draft.element) < 0 &&
        (formlessArea === undefined || containsAcross(formlessArea, entry.draft.element)) &&
        !inPageChrome(entry.draft.element) &&
        signInHeading.test(buttonText(entry.draft.element) ?? ""),
    );
  for (const entry of found) {
    const around =
      entry.kind === "candidate" &&
      entry.form === null &&
      !loginForms.has(null) &&
      entry.draft.role === "button" &&
      !closestAcross(entry.draft.element, landmarks)
        ? areas.filter((area) => containsAcross(area, entry.draft.element))
        : [];
    // The innermost area holding it, so nested areas never share their buttons.
    const area = around.find((outer) =>
      around.every((inner) => inner === outer || !containsAcross(outer, inner)),
    );
    if (area && entry.kind === "candidate") {
      beside.getOrInsertComputed(area, () => []).push(entry);
      continue;
    }
    if (entry.kind === "candidate" && awayPasskey(entry)) {
      passkeys.push(entry);
      continue;
    }
    if (!fieldForms.has(entry.form)) continue;
    if (entry.kind === "unsupported") {
      // Outside every form, a control far from the sign-in fields, such as a language
      // picker in the page's footer, is not one the sign-in needs.
      if (
        !entry.field &&
        entry.form === null &&
        formlessArea !== undefined &&
        !containsAcross(formlessArea, entry.element)
      )
        continue;
      flaw(entry.form, entry.field ? "unfillable-field" : "unsupported-control");
    } else if (entry.draft.role === "link") {
      if (entry.form) links.push(entry);
    } else if (entry.draft.role === "checkbox" && !mustCheck(entry.draft.element))
      checks.push(entry);
    else if (isScriptButton(entry.draft.element)) scripted.push(entry);
    else if (
      iconButton(entry.draft.element, nearFields) ||
      (entry.form === null &&
        passwordToggle(entry.draft.element) &&
        signInAfter(entry.draft.element))
    )
      icons.push(entry);
    else if (loginForms.has(entry.form) && plainFormButton(entry.draft.element, entry.form))
      plainButtons.push(entry);
    else required.push(entry);
  }
  // Beside fields outside every form with no button near them, the click layers there,
  // named by the text laid over them (ADR 0090).
  if (
    loginForms.has(null) &&
    !found.some(
      (entry) =>
        entry.kind === "candidate" &&
        entry.draft.role === "button" &&
        (formlessArea === undefined || containsAcross(formlessArea, entry.draft.element)),
    )
  )
    for (const { element, label } of clickLayers(formlessArea ?? document))
      if (!modals.length || inModal(element))
        scripted.push({ form: null, draft: { element, role: "button", label, overlaid: true } });

  // Links and script buttons without a locator are left out without flawing their form.
  // A `role="button"` element or pointer tab stop is named by its text only inside a login
  // form, beside a password or account form or among the fields of a sign-in without a form
  // (`formlessControl`), where it is the sign-in's own control rather than a widget
  // elsewhere; a search form beside the login form names none. A link never takes the text
  // of such an element, whatever its form, since one observation's candidates need distinct
  // targets and the login's own control needs that text more.
  let unlocated = false;
  // The first login-form button without a locator found, for the log
  // (`unlocatedButton`): required buttons first, then plain, then icon ones, each kind in
  // the page's order.
  let buttonMiss: string | undefined;
  const missButton = (entry: (typeof required)[number], kind: UnlocatedKind) => {
    if (buttonMiss === undefined && loginForms.has(entry.form))
      buttonMiss = unlocatedButton(entry.draft.element, entry.form, kind, index, inModal);
  };
  // Fields are located by their form only when the button that acts is in it, since the
  // locator compares the form's own buttons: not one whose button follows it (`besideForm`),
  // nor one Enter submits, perhaps beside an icon that shows the password.
  const pressedForms = new Set(
    found.flatMap((entry) =>
      entry.kind === "candidate" &&
      entry.draft.role === "button" &&
      !iconButton(entry.draft.element, nearFields)
        ? [entry.form]
        : [],
    ),
  );
  // On a page a login starts at, a password input is located by its form only beside a field
  // for the account there, as no recipe may start at it alone, or with a code (ADR 0037
  // amendment of 2026-12-25); one a recipe goes on to is.
  const lonePassword = ({ form, draft }: (typeof required)[number]) =>
    draft.role === "password" &&
    !required.some(
      (other) =>
        other.form === form &&
        other.draft.element instanceof HTMLInputElement &&
        accountRoles.has(other.draft.role) &&
        !codeInput(other.draft.element) &&
        !codeMarked(other.draft.element) &&
        !siteSearch(other.draft.element),
    );
  // A login form's native button that nothing else names alone is named by its accessible
  // name, which a route step's click may press (ADR 0048 amendment of 2026-10-23), or
  // with `formText` by its text within the sign-in form (ADR 0072 amendment of
  // 2026-11-17). `hashes` keeps the value that names a field located by its form without it,
  // for a page that shows a username where the locator holds the page's words.
  const hashes = new Map<Element, LoginTarget>();
  const located = (
    entries: typeof required,
    { optional = false, near = false, names = false, formText = false } = {},
  ) =>
    entries.flatMap((entry) => {
      const options = {
        tokens,
        links: true,
        labels: true,
        roles:
          near ||
          entry.draft.role === "link" ||
          (entry.form !== null && loginForms.has(entry.form)) ||
          formlessControl(entry),
        names: names && entry.draft.role === "button" && loginForms.has(entry.form),
        formText: formText && entry.draft.role === "button" && loginForms.has(entry.form),
      };
      const byForm =
        pressedForms.has(entry.form) && (known.length > 0 || !lonePassword(entry))
          ? () => passwordFormFieldTarget(entry.draft.element)
          : undefined;
      const target = locate(entry.draft.element, index, { ...options, formField: byForm });
      if (target?.by === "password-form-field") {
        const other = locate(entry.draft.element, index, options);
        if (other && isLoginTarget(other)) hashes.set(entry.draft.element, other);
      }
      if (!target) unlocated = true;
      if (!target && !optional) {
        flaw(entry.form, unlocatedGap(entry.draft.role));
        if (entry.draft.role === "button") missButton(entry, "required");
      }
      return target ? [{ ...entry, target }] : [];
    });
  const keep = <Entry extends (typeof required)[number]>(entries: Entry[]) =>
    entries.filter((entry) => !flawed.has(entry.form) || loginForms.has(entry.form));
  const kept = (entries: typeof required, options?: { optional: boolean }) =>
    keep(located(entries, options));
  const requiredFound = located(required, { names: true, formText: true });
  const locatedSubmits = requiredFound.filter((entry) => submits(entry.draft.element));
  // Each form's fillable fields, in the order the page shows them.
  const formFields = new Map<HTMLFormElement | null, Element[]>();
  for (const entry of found)
    if (entry.kind === "candidate" && fillTypes[entry.draft.role])
      formFields.getOrInsertComputed(entry.form, () => []).push(entry.draft.element);
  for (const fields of formFields.values()) fields.sort(composedOrder);
  // The sign-in field a submit must follow: the form's last password field, or without
  // one its last account field (`accountField`).
  const signInField = (form: HTMLFormElement | null) => {
    const fields = formFields.get(form) ?? [];
    const inputs = fields.filter((field) => field instanceof HTMLInputElement);
    return inputs.findLast((input) => input.type === "password") ?? inputs.findLast(accountField);
  };
  // A located native submit of the button's form after that form's sign-in field, with
  // no other fillable field between them, and before the button, so a search box's
  // submit before or after the sign-in fields never stands in for it.
  const locatedSubmitBefore = (entry: (typeof required)[number]) => {
    const anchor = signInField(entry.form);
    if (!anchor) return false;
    const fields = formFields.get(entry.form) ?? [];
    return locatedSubmits.some(
      ({ form, draft: { element } }) =>
        form === entry.form &&
        composedOrder(anchor, element) < 0 &&
        composedOrder(element, entry.draft.element) < 0 &&
        !fields.some(
          (field) => composedOrder(anchor, field) < 0 && composedOrder(field, element) < 0,
        ),
    );
  };
  // Such a button after a located submit is left out rather than named by its text within
  // the sign-in form, which would offer it as the form's action (#1491).
  const plainButtonsFound = plainButtons.flatMap((entry) =>
    located([entry], { optional: true, names: true, formText: !locatedSubmitBefore(entry) }),
  );
  for (const entry of plainButtons)
    if (
      !locatedSubmitBefore(entry) &&
      !plainButtonsFound.some((button) => button.draft === entry.draft)
    ) {
      flaw(entry.form, "unlocated-button");
      missButton(entry, "plain");
    }
  const iconsFound = located(icons, { optional: true });
  // The script buttons that only `formlessControl` names come after every other control,
  // those nearest a sign-in field first, so a page full of widgets costs the description
  // neither the sign-in's own button nor a control it held without them.
  const scriptedFound = kept(scripted, { optional: true });
  const named = scriptedFound.filter(
    (entry) =>
      !entry.draft.overlaid &&
      entry.target.by === "text" &&
      !isScriptLink(entry.draft.element) &&
      formlessControl(entry),
  );
  const levelsAway = (element: Element) =>
    Math.min(
      ...formlessSignIn.map((field) => {
        let levels = 0;
        for (let area: Element | null = field; area && !containsAcross(area, element); levels++)
          area = composedParent(area);
        return levels;
      }),
    );
  const nearestNamed = named
    .map((entry) => ({ entry, levels: levelsAway(entry.draft.element) }))
    .sort((left, right) => left.levels - right.levels)
    .map(({ entry }) => entry);
  const submitting = new Set(
    [...requiredFound, ...plainButtonsFound]
      .filter((entry) => entry.draft.role === "button")
      .map((entry) => entry.form),
  );
  for (const entry of icons)
    if (!submitting.has(entry.form) && !iconsFound.some((icon) => icon.draft === entry.draft)) {
      flaw(entry.form, "unlocated-button");
      missButton(entry, "icon");
    }
  const described = keep([...requiredFound, ...plainButtonsFound]);
  for (const [form, causes] of flawed)
    if (loginForms.has(form)) for (const cause of causes) gaps.add(cause);
  if (described.length > maxCandidates) gaps.add("too-many-candidates");
  const gap = loginGaps.find((cause) => gaps.has(cause));
  const buttons = [
    ...described,
    ...kept(checks, { optional: true }),
    ...keep(iconsFound),
    ...scriptedFound.filter((entry) => !named.includes(entry)),
    // More than a few beside one form is page content around it, not its alternatives, but
    // for a button that signs in with a passkey.
    ...located(
      [
        ...[...beside.values()].flatMap((entries) =>
          entries.length <= maxBeside ? entries : entries.filter(passkeyButton),
        ),
        ...passkeys,
      ],
      { optional: true, near: true },
    ),
  ].slice(0, maxCandidates);
  const chosen = [...buttons, ...kept(links, { optional: true }), ...nearestNamed].slice(
    0,
    maxCandidates,
  );
  if (chosen.length === 0) return { ok: false, reason: unlocated ? "no-locator" : "no-candidates" };
  // A chosen characters group of selects the description cannot mark leaves its selects
  // out, as controls the executor cannot act on (ADR 0091).
  const characters = withCharacterMembers(document, withSplitParts(document, chosen));
  // The page whose only field is marked `new-password` and that reads as a sign-in page is
  // stored with what it says (ADR 0018 amendment of 2026-12-25).
  const signIn = signInPage(document);
  for (const entry of characters.chosen)
    if (signIn && entry.draft.element === signIn.input)
      entry.draft = { ...entry.draft, signInPage: signIn.words };
  const finalGap = characters.unmarked.size > 0 ? (gap ?? "unsupported-control") : gap;
  const page = observe(document, characters.chosen, finalGap === undefined);
  const observed = withGap(signOn ? withSignOnTexts(page, document) : page, finalGap);
  // `observe` sorted the chosen elements and numbered them in that order.
  const asides = new Set(named.map((entry) => entry.draft.element));
  const aside = characters.chosen.flatMap(({ draft: { element } }, at): Aside[] => {
    const id = `c${at + 1}`;
    const target = hashes.get(element);
    return asides.has(element) ? [id] : target ? [{ id, target }] : [];
  });
  const result = observed.ok && aside.length ? { ...observed, aside } : observed;
  return result.ok && finalGap === "unlocated-button" && buttonMiss
    ? { ...result, gapDetail: buttonMiss }
    : result;
}

/** `page` with the texts that say what its buttons sign in with (`signOnTexts`). */
function withSignOnTexts(page: ObservationResult, document: Document): ObservationResult {
  if (!page.ok) return page;
  const { title, headings = [], candidates } = page.observation;
  const buttons = candidates.flatMap(({ role, label }) =>
    role === "button" && label ? [label] : [],
  );
  const texts = [title, ...headings, ...candidates.map(({ label }) => label)];
  const nearButtons = signOnTexts(
    document,
    buttons,
    new Set(texts.flatMap((text) => (text ? [text] : []))),
  );
  const extended = v.safeParse(loginObservationSchema, {
    ...page.observation,
    ...(nearButtons.length ? { nearButtons } : {}),
  });
  return extended.success ? { ...page, observation: extended.output } : page;
}

/**
 * Where the fields outside every form that a recipe can fill sit, site search boxes aside
 * (`siteSearch`): their nearest common ancestor (a lone field itself) and up to
 * `formlessDepth` levels above it, or `undefined` when that reaches the body or the root
 * element, so the whole page counts. With no `<form>` to start from, this reaches a little
 * further than `besideDepth` does above a form, so a row of fields beside a row with a
 * select still holds both.
 */
function formlessFieldsArea(found: readonly Found[], document: Document): Element | undefined {
  const inputs = found.flatMap((entry) =>
    entry.kind === "candidate" &&
    entry.form === null &&
    (fillTypes[entry.draft.role] || entry.draft.role === "select") &&
    !siteSearch(entry.draft.element)
      ? [entry.draft.element]
      : [],
  );
  let area: Element | null = inputs[0] ?? null;
  while (area && !inputs.every((input) => containsAcross(area!, input)))
    area = composedParent(area);
  for (let depth = 0; depth < formlessDepth && area; depth++) area = composedParent(area);
  return area && area !== document.body && area !== document.documentElement ? area : undefined;
}

/** The gap a login form's control without a locator makes, by its role. */
const unlocatedGap = (role: ObservedCandidate["role"]): LoginGap =>
  fillTypes[role]
    ? "unlocated-field"
    : role === "checkbox"
      ? "unlocated-checkbox"
      : "unlocated-button";

/**
 * The open dialogs (`signInDialogs`) that show a described password field, in the
 * flat tree (`flatContains`), so a dialog component's slotted content counts as its
 * own, each the innermost around its field (`modalOf`), with every open modal (`open`):
 * a modal that asks for the password again over a signed-in settings page, such as one
 * before a phone number change (#1666, 2026-12-09). The page
 * behind such a modal is blocked until it closes (`showModal()` makes it inert, and
 * `aria-modal="true"` declares it so, and a layer drawn over the whole viewport covers it,
 * but for the controls `pressableOver` keeps), so its controls are left out of the description,
 * as another form's are: a settings page's repeated buttons never mark the dialog
 * incomplete, and none of them stands in for the dialog's own. Neither does a control of
 * another modal laid over it, whose innermost modal is that one. A modal without a
 * password field, such as a newsletter's email prompt, changes nothing.
 */
function passwordModals(
  document: Document,
  found: readonly Found[],
): { open: HTMLElement[]; modals: HTMLElement[] } {
  const open = signInDialogs(document);
  if (!open.length) return { open, modals: [] };
  const modals = [
    ...new Set(
      found.flatMap((entry) => {
        const field = entry.kind === "candidate" ? entry.draft.element : entry.field;
        const modal =
          field instanceof HTMLInputElement && field.type === "password"
            ? modalOf(field, open)
            : undefined;
        return modal ? [modal] : [];
      }),
    ),
  ];
  return { open, modals };
}

/**
 * How a login form's button without a locator was counted: `required` (any button the
 * form needs named), `plain` (a `type="button"` button with text and no located submit
 * before it, `plainFormButton`) or `icon` (an icon button in a form with no other located
 * button, `iconButton`).
 */
type UnlocatedKind = "required" | "plain" | "icon";

/**
 * Why a login form's button had no locator, as a value-free code for the log's `detail`
 * after `unlocated-button:` (ADR 0019, #1666): its kind (`UnlocatedKind`), then
 * `unnamed` when it shows no text and has no accessible name, `shared` when another
 * control shows its text or has its name, or `unread` otherwise (redaction would change
 * it, it holds a number, or the rule for its kind of control refuses it), then the marks
 * that apply: `disabled`, `shadow` inside a shadow tree, `formless` outside every form,
 * `modal` inside an open modal dialog, or a layer over the page (`signInDialogs`), that asks
 * for the password. Never its text, name
 * or attributes.
 */
function unlocatedButton(
  element: HTMLElement,
  form: HTMLFormElement | null,
  kind: UnlocatedKind,
  index: LocatorIndex,
  inModal: (element: Element) => boolean,
): string {
  const text = buttonText(element);
  const name = controlName(element);
  const count = (key: string, value: string | undefined) =>
    value === undefined ? 0 : (index.get(key)!.get(value) ?? 0);
  const why =
    text === undefined && name === undefined
      ? "unnamed"
      : count("text", text) + count("script-text", text) + count("role-text", text) > 1 ||
          count("accessible-name", name) > 1
        ? "shared"
        : "unread";
  return [
    kind,
    why,
    ...(enabled(element) ? [] : ["disabled"]),
    ...(hostOf(element) ? ["shadow"] : []),
    ...(form === null ? ["formless"] : []),
    ...(inModal(element) ? ["modal"] : []),
  ].join(".");
}
