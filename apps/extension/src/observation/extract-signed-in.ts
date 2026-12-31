import type { LoginTarget } from "@pateat/contracts";
import {
  boxInput,
  codeInput,
  judgedTelInput,
  limitedTextInput,
  shortNumericInput,
} from "../login/inputs";
import { authenticatorChoice } from "../page/authenticator-choice";
import { splitCodeOf } from "../page/code-submission";
import { passwordFormPlace } from "../page/password-form-field";
import { behindCodePanel, takesCode } from "../page/target-state";
import { autocompleteTokens } from "../page/targets";
import { closestAcross, composedOrder, queryAll, readingPage } from "../page/shadow";
import { observedPath } from "./path";
import {
  buttonText,
  isFragmentButton,
  isRoleButton,
  openModals,
  readBehindModal,
} from "../page/text";
import type { ObservationGap, ObservationResult, Draft } from "./extract-types";
import { maxCandidates, fillTypes } from "./extract-controls";
import { withoutNumbers, headerText, shownWords } from "./extract-text";
import {
  changingValue,
  codeBoxesTarget,
  locatorIndex,
  locate,
  locators,
  passwordChoiceTarget,
} from "./extract-locators";
import {
  autocomplete,
  leftOutInputs,
  markerWidgets,
  markerWidgetTarget,
  describeOffKeypads,
  maxSelects,
  describeSelects,
  shownValue,
} from "./extract-candidates";
import { observe, byLandmark } from "./extract-observe";
import { overlaidLabel } from "../page/overlaid-control";
import { transparentSubmits } from "./transparent-submit";

/**
 * Whether a field the executor cannot fill may still be a sign-in field: a password or an
 * email field, one marked for a username, an email, a password or a one-time code, or a
 * short numeric field or a split code's box as a code goes in (the executor's rule). Read-only password fields
 * are common with software keyboards. The page's only tel input without a `maxlength`, which
 * the judge may name a code field, counts too (`judgedTelInput`, `describeSignedIn`).
 */
function mayBeSignIn(input: HTMLInputElement): boolean {
  const hint = autocomplete(input);
  return (
    input.type === "password" ||
    input.type === "email" ||
    (hint !== undefined && hint !== "off") ||
    shortNumericInput(input) ||
    boxInput(input)
  );
}

/**
 * Builds the observation of the page shown after a generated recipe's final submission,
 * which the service judges for a signed-in marker (ADR 0018). It reads the same
 * value-free details as `extractLoginObservation`, but from the whole page: every field,
 * then buttons and links up to the candidate limit, those in the page header or
 * navigation first (`byLandmark`), listed in document order.
 *
 * The judge refuses a page that still shows a sign-in field, so every field that may be
 * one must be described: more fields than the limit mark the observation incomplete,
 * and so does a field that may be a sign-in field (`mayBeSignIn`) but cannot be located or
 * filled, except an input of a split code whose first input is located (`digits`). A field
 * that may not, such as a search box with no ID, a password change form's field or a hotel search's read-only date
 * picker, is left out (owner, 2026-10-12, ADR 0029), and so is a read-only field that
 * holds a value the page put there, whatever it may be (`shownValue`). A disabled one is
 * left out too, but the result says so (`disabledLeftOut`): it may be a code field
 * waiting for a timer or a sent code, so such a page completes only when the judge
 * answers `signed-in`. Up to
 * twelve shown single-choice selects follow the fields as `select`, by their label and
 * `autocomplete` and never their options, located by a lasting attribute or left out, so
 * the judge can name a split birth date's or card expiry date's parts (ADR 0061). A radio
 * button or text area, or an ARIA widget for one, is left out as well, and the result
 * says when the page shows one, or any select, that is no part of a site search
 * (`inputLeftOut`, `leftOutInputs`): an `optional` answer does not complete such a page
 * (ADR 0065). Buttons
 * and links are only possible markers; those past the limit or without a locator are
 * left out, and an ID another load may change (`changingId`) locates no element but a
 * field that may be a sign-in field. A link is located by its text too, as for an
 * account switch, and the executor looks for the completion marker the same way. A button
 * that nothing else names alone, or a link to a fragment of the page, that may go on to
 * the password is located by its accessible name (`passwordChoiceTarget`), such a link as a
 * `button`, so the judge can name it as a `password` handler's button (ADR 0048
 * amendment of 2026-10-19); no other page's description uses that locator. A shown tab,
 * menu item, tree item or link widget an attribute names is a `link` candidate too
 * (`markerWidgets`, ADR 0029 amendment of 2026-11-04). In a code field's form a submit button
 * the page keeps transparent under its drawing is a `transparent` button
 * (`transparentSubmits`, ADR 0092 amendment of 2026-12-25). A path
 * segment that may carry a token is sent as `REDACTED_PATH_SEGMENT` (`observedPath`). A
 * page with a code field also carries up to three texts near the first one
 * (`nearCodeTexts`), and a page without one up to three texts near its buttons
 * (`nearButtonTexts`) and, beside its only plain text input, a sentence that states that a
 * code was sent, hidden as the rest of the page. While a modal dialog is open, the
 * page behind it that the modal's script marked `aria-hidden` or `inert` is read as
 * shown (`readBehindModal`), and the modal's controls rank right after the header's.
 *
 * `known` names the fields the login's recipe locates by its sign-in form (ADR 0037 amendment
 * of 2026-12-25). A field at the same place of such a form that nothing lasting names is
 * located so here too, so the service still sees that the page shows the sign-in form, after a
 * failure too; any other field, as a card's code, keeps an ID a handler may name.
 */
export function extractSignedInObservation(
  document: Document = globalThis.document,
  known: readonly LoginTarget[] = [],
): ObservationResult {
  return readingPage(() => readBehindModal(document, () => describeSignedIn(document, known)));
}

/** How many buttons after a code field are described before the page's header. */
const maxCodeButtons = 3;

function describeSignedIn(document: Document, known: readonly LoginTarget[]): ObservationResult {
  const location = document.location;
  if (!location) return { ok: false, reason: "unsupported-page" };

  const index = locatorIndex(document);
  // A field a panel that asks for a code is drawn over is no field of the page shown (ADR
  // 0029 amendment of 2026-12-31).
  const found = describeOffKeypads(document, index).filter((entry) => {
    const field = entry.kind === "unsupported" ? entry.field : entry.draft.element;
    return !(field instanceof HTMLInputElement && behindCodePanel(field));
  });
  // One gap is reported; any gap makes it incomplete.
  let gap: ObservationGap | undefined;
  let disabledLeftOut = false;
  const inputLeftOut = leftOutInputs(document);
  const fieldEntries: { form: HTMLFormElement | null; draft: Draft }[] = [];
  const markers: { form: HTMLFormElement | null; draft: Draft }[] = [];
  for (const entry of found) {
    if (entry.kind === "unsupported") {
      // A read-only field that only shows a value the page put there, as the account's
      // email shown again, is left out as on a login page (`shownValue`).
      // A split code's locked boxes are not: the page may be checking the code in them.
      if (entry.field && shownValue(entry.field) && !boxInput(entry.field)) continue;
      // A disabled field may be a code field waiting for a timer or a sent code: one that
      // may not be a sign-in field is left out, but only `signed-in` completes the page.
      if (entry.field && mayBeSignIn(entry.field)) gap ??= "unfillable-field";
      else if (entry.field?.matches(":disabled")) disabledLeftOut = true;
    } else if (fillTypes[entry.draft.role]) fieldEntries.push(entry);
    else if (entry.draft.role !== "checkbox") markers.push(entry);
  }
  const header = headerText(document);
  const headerWords = shownWords(header);
  // A marker's locator is stored and must match every later sign-in, so text with a
  // number character, such as a balance or an unread count, never names one, nor does
  // an ID another load may change. A field that may be a sign-in field keeps such an
  // ID, as on a login page, rather than leave the page incomplete, and is located by its
  // visible name before it (ADR 0037), as a recipe's fill and a `totp` handler's code
  // field name it; a name with a number, which this page's text never shows, is not used
  // unless it numbers an input of a split code (`numbersCodeDigit`). A `role="button"`
  // element is located by its text only when it names the authenticator app's code
  // (`authenticatorChoice`, ADR 0081 amendment of 2026-11-03), as the method buttons of a
  // "Verify your identity" page often are: a login presses such a button by that text,
  // while a signed-in marker is looked up among links, never among such widgets.
  // On a page that shows a code input, any such element is located by its text too
  // (ADR 0027 amendment of 2026-11-04), as Notion's "Continue" below its code is: the
  // judge may name it as the code's button, and the service never takes a text button
  // of such a page for a signed-in marker.
  // A link that shows the same text keeps it, as on any judged page, rather than two
  // candidates sharing one target.
  // A code input as the service's `isCodeField` reads the description, which leaves a
  // number input's length out: one the service would not count would leave a widget
  // free to become a marker no later lookup finds.
  let codePage = fieldEntries.some(
    ({ draft: { element } }) =>
      element instanceof HTMLInputElement &&
      (codeInput(element) || boxInput(element)) &&
      (element.type !== "number" || autocompleteTokens(element).includes("one-time-code")),
  );
  const codeForms = new Set(
    fieldEntries.flatMap(({ form, draft: { element } }) =>
      form && element instanceof HTMLInputElement && (codeInput(element) || boxInput(element))
        ? [form]
        : [],
    ),
  );
  for (const form of codeForms)
    markers.push(...transparentSubmits(form).map((draft) => ({ form, draft })));
  const linkShares = (element: Element) => {
    const text = buttonText(element);
    return text !== undefined && index.get("link-text")!.has(text);
  };
  // The page's only tel input the judge may name a code field counts as a sign-in field,
  // as its code's field; two or more, as a phone number's parts, do not (ADR 0092
  // amendment of 2026-12-18), as the service reads only one (`firstCodeField`). One that
  // limits its length past a code's is as often a phone number's on a signed-in page, so it
  // is described where something locates it, and leaves no page incomplete (ADR 0027
  // amendment of 2026-12-26).
  const tels = fieldEntries.filter(
    ({ draft: { element } }) =>
      element instanceof HTMLInputElement &&
      judgedTelInput(element) &&
      (element.maxLength < 0 || element.maxLength > 1024),
  );
  const loneTel = tels.length === 1 ? tels[0]!.draft.element : undefined;
  const signInField = (element: Element): element is HTMLInputElement =>
    element instanceof HTMLInputElement && (mayBeSignIn(element) || element === loneTel);
  // The page's only text input limited to a code's length may be named by its visible name
  // too (`limitedTextInput`, ADR 0092 amendment of 2026-12-25), as Beem's, which has neither
  // `id` nor `name`, but only when that name is digits, as the placeholder `000000`: a name in
  // words, which may be the person's own, still leaves the input out.
  const limited = fieldEntries.filter(
    ({ draft: { element } }) => element instanceof HTMLInputElement && limitedTextInput(element),
  );
  const loneLimited = limited.length === 1 ? limited[0]!.draft.element : undefined;
  // Whatever the form says now: a failed sign-in shows a message in it or renames its button,
  // and nothing is typed by this description.
  const recipeField = (element: Element) => {
    const place = known.length ? passwordFormPlace(element) : undefined;
    return known.find((field) => field.by === "password-form-field" && field.value === place);
  };
  const located = (entries: typeof fieldEntries) =>
    entries.flatMap((entry) => {
      const { element } = entry.draft;
      const signIn = signInField(element) && fillTypes[element.type] !== undefined;
      const target = locate(element, index, {
        redactAttributes: true,
        links: true,
        lasting: !signIn,
        labels: signIn || element === loneLimited,
        hidden: !signIn,
        roles:
          isRoleButton(element) &&
          (codePage || authenticatorChoice(element)) &&
          !linkShares(element),
        formField: () => recipeField(element),
        paths: headerWords,
      });
      const worded =
        !signIn &&
        target?.by === "label" &&
        /\p{Letter}/u.test(target.value.replaceAll("[number]", ""));
      return target && !worded && !(target.by === "text" && /\p{Number}/u.test(target.value))
        ? [{ ...entry, target }]
        : [];
    });
  const described = new Set<Element>(fieldEntries.map(({ draft }) => draft.element));
  // The first input of a split code that nothing names is located as such (`code-boxes`, ADR
  // 0027 amendment of 2026-12-25), as Steam's five boxes without any attribute of their own.
  const fieldsLocated = fieldEntries.flatMap((entry) => {
    const [named] = located([entry]);
    // A value another load may change names it only when nothing lasting does.
    const attribute = locators.find(([by]) => by === named?.target.by)?.[1];
    if (named && !(attribute && changingValue(attribute, named.target.value))) return [named];
    const { element } = entry.draft;
    const target = codeBoxesTarget(element);
    // Not with a box locked or left out: the description would miscount the code.
    return target &&
      splitCodeOf(element as HTMLInputElement, (input) => described.has(input))?.length ===
        Number(target.value)
      ? [{ ...entry, target }]
      : named
        ? [named]
        : [];
  });
  // The service reads a field named so as a code's (`digits`), whatever its type.
  codePage ||= fieldsLocated.some(({ target }) => target.by === "code-boxes");
  // The inputs of a code split into one input per digit that nothing names alone are left
  // out when its first input is located, which then says how many there are (`digits`; ADR
  // 0027 amendment of 2026-12-24), as the last two of APA Hotel's four boxes share one ID:
  // a recipe names the first alone, and the code goes into the others by their place.
  // Only described inputs count, as the fill finds only those. A code whose boxes may hold
  // letters, or whose first input is located as such, always gives its count and leaves
  // the others out: one box alone says nothing of a code.
  const placed = new Set<Element>();
  const counted = fieldsLocated.map((entry) => {
    const { element, maxLength } = entry.draft;
    const split =
      element instanceof HTMLInputElement && (maxLength === 1 || entry.target.by === "code-boxes")
        ? splitCodeOf(element, (input) => described.has(input))
        : undefined;
    if (split?.[0] !== element) return entry;
    const whole = entry.target.by === "code-boxes" || boxInput(split[0]);
    const unnamed = split.filter((input) =>
      whole ? input !== element : fieldsLocated.every((kept) => kept.draft.element !== input),
    );
    for (const input of unnamed) placed.add(input);
    return unnamed.length ? { ...entry, draft: { ...entry.draft, digits: split.length } } : entry;
  });
  const fieldsFound = counted.filter(({ draft }) => !placed.has(draft.element));
  // A select is no sign-in field: one without a lasting locator, or past the limit, is
  // left out (ADR 0061).
  const selectsFound = located(
    describeSelects(document).filter(({ draft: { element } }) => !behindCodePanel(element)),
  ).slice(0, maxSelects);
  if (fieldsFound.length > maxCandidates) gap ??= "too-many-fields";
  // A field nothing can locate is left out unless it may be a sign-in field, as a search
  // box with no ID or a password change form's fields are not (S2 of ADR 0029: a new
  // password, or a form with two or more password fields; fields outside a form count as
  // one form).
  else if (
    fieldEntries.some(
      ({ form, draft: { element } }) =>
        signInField(element) &&
        !(
          element.type === "password" &&
          (autocompleteTokens(element).includes("new-password") ||
            fieldEntries.filter(
              (other) =>
                other.form === form &&
                other.draft.element instanceof HTMLInputElement &&
                other.draft.element.type === "password",
            ).length >= 2)
        ) &&
        !placed.has(element) &&
        !fieldsFound.some((kept) => kept.draft.element === element),
    )
  )
    gap ??= "unlocated-field";
  // A button or link that may go on to the password is located by its accessible name when
  // nothing else names it alone, and a link to a fragment of the page by that name first,
  // as a button, since only that locator counts it as one (ADR 0048 amendment of
  // 2026-10-19).
  const markersFound = markers.flatMap((entry) => {
    const { element } = entry.draft;
    const named = () =>
      entry.draft.transparent ? undefined : passwordChoiceTarget(element, index);
    const fragment = isFragmentButton(element);
    const target = fragment
      ? (named() ?? located([entry])[0]?.target)
      : (located([entry])[0]?.target ?? named());
    if (!target) return [];
    return [
      {
        ...entry,
        draft:
          target.by === "accessible-name"
            ? { ...entry.draft, role: "button" as const }
            : entry.draft,
        target,
      },
    ];
  });
  // A tab, menu item or tree item an attribute names may be a marker too (ADR 0029
  // amendment of 2026-11-04), in document order among the links and buttons.
  const widgetsFound = markerWidgets(document).flatMap((draft) => {
    const target = markerWidgetTarget(draft.element, index);
    return target
      ? [{ form: closestAcross(draft.element, "form") as HTMLFormElement | null, draft, target }]
      : [];
  });
  const ordered = [...markersFound, ...widgetsFound].sort((left, right) =>
    composedOrder(left.draft.element, right.draft.element),
  );
  // The buttons right after a code field are kept however long the page's header is: the judge
  // must see the one that submits the code (ADR 0029 amendment of 2026-12-31).
  const codeButtons = new Set(
    fieldsFound
      .filter(({ draft: { element } }) => takesCode(element))
      .flatMap((field) =>
        ordered
          .filter(
            ({ form, draft: { element, role } }) =>
              role === "button" &&
              form === field.form &&
              composedOrder(field.draft.element, element) < 0,
          )
          .slice(0, maxCodeButtons)
          .map(({ draft: { element } }) => element),
      ),
  );
  const ranked = byLandmark(ordered, openModals(document), codeButtons);
  const fieldsShown = [...fieldsFound, ...selectsFound].slice(0, maxCandidates);
  const chosen = [
    ...fieldsShown,
    ...ranked.slice(0, Math.max(0, maxCandidates - fieldsShown.length)),
  ];
  // A page with nothing to describe says whether it shows only click layers, its content
  // drawn rather than loading, with no field or choice left out (ADR 0029 amendment of
  // 2026-11-28), as UNSW Endeavour's student record chooser.
  if (chosen.length === 0)
    return {
      ok: false,
      reason: "no-candidates",
      ...(gap === undefined &&
      !disabledLeftOut &&
      !inputLeftOut &&
      fieldEntries.length === 0 &&
      !found.some((entry) => entry.kind === "candidate" && entry.draft.role === "checkbox") &&
      queryAll(document, "[tabindex]").some(
        (element) => overlaidLabel(element, { hit: false }) !== undefined,
      )
        ? { layersOnly: true as const }
        : {}),
    };
  const result = observe(
    document,
    chosen,
    gap === undefined,
    (text) => withoutNumbers(text),
    undefined,
    header,
    observedPath(location.pathname),
    true,
  );
  if (!result.ok) return result;
  return {
    ...result,
    ...(gap ? { gap } : {}),
    ...(disabledLeftOut ? { disabledLeftOut: true as const } : {}),
    ...(inputLeftOut ? { inputLeftOut: true as const } : {}),
  };
}
