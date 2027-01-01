import { choiceName } from "@pateat/contracts";
import { labelTexts } from "../observation/extract-labels";
import { amountIn, pageShowsAmount } from "./amount";
import {
  alerts as alertPlaces,
  errorElements,
  headingsOf,
  sentencesOf,
  showsError,
  type PageContent,
} from "./birth-date-parts";
import { choicesMoveMoney, readChoices } from "./choice-code";
import type { ChoicePressMiss } from "./choice-signs";
import {
  namesActBeside,
  namesOtherTask,
  namesPaid,
  remembersBrowser,
  saysChoicesAsked,
  saysChoicesGoWell,
  saysChoicesWrong,
  saysTheseWrong,
  sendsChoices,
  withoutLoginStep,
  withoutMemberChange,
  withoutOwnTask,
} from "./choice-words";
import { codeApprovesOther, namesMoneyMove } from "./code-source";
import { labelsOf, ownerOf, shownFields } from "./form-ask";
import { identityContent, identityWords, wordsMiss } from "./identity-page";
import { inChrome } from "./money";
import { presenceMiss } from "./presence";
import { closestAcross, containsAcross, queryAll, readingPage } from "./shadow";
import { overlaid } from "./sign-in-layer";
import { unsolvedCaptcha } from "./sign-in-state";
import { visible } from "./targets";
import { dialogOf, isButton, isScriptButton, renderedText, scriptControls } from "./text";

// The one button that sends a mailed one-time password chosen by its pictures or checkboxes
// (ADR 0092, third amendment of 2026-12-31; owner, 2026-12-31 13:14 UTC: Pateat may press the
// button there too). Nothing here is a site's, and what is in doubt leaves the button to the
// person: that costs one press, while a wrong one may lock the account or act.

/** The page's button, with the checkboxes that are chosen and the form that is sent. */
export interface ChoicePress {
  button: HTMLElement;
  /** The button's form, which is the choices' too where they stand in one. */
  form: HTMLFormElement | null;
  boxes: HTMLInputElement[];
}

const errorWords = { asks: saysChoicesAsked, refuses: saysChoicesWrong };
const dialogs = "dialog, [role$='dialog' i]";
/**
 * What the page says now of choices that it refused: each sentence of its content, or of a
 * dialog, that says so (`said`), and beside the choices each other alert that is none of progress
 * or success (`alert`). One that stood there before the press says nothing of it, so the caller
 * compares.
 */
export const choiceRefusals = (document: Document): Map<string, "said" | "alert"> =>
  readingPage(() => {
    const anchor = readChoices(document, { disabled: true })?.choices[0]?.element;
    const content = (anchor && identityContent(anchor)) ?? {
      root: (anchor && dialogOf(anchor)) ?? document.querySelector("main") ?? document.body,
      beside: new Set(queryAll(document, siteMenus)),
    };
    const own = { beside: new Set<Element>() };
    const said = [
      ...(sentencesOf(content.root, content) ?? []),
      ...queryAll<HTMLElement>(document, dialogs)
        .filter(visible)
        .flatMap((dialog) => sentencesOf(dialog, { root: dialog, ...own }) ?? []),
    ];
    const alerts = errorElements(content, [], { asks: saysChoicesGoWell, refuses: () => false });
    const alerted = (anchor ? [...alerts, ...queryAll<HTMLElement>(document, alertPlaces)] : [])
      .flatMap((element) => sentencesOf(element, { root: element, ...own }) ?? [])
      .filter((text) => !saysChoicesGoWell(text));
    return new Map(
      [...alerted, ...said.filter(saysTheseWrong)].map((text) => [
        text,
        saysTheseWrong(text) ? "said" : "alert",
      ]),
    );
  });

/** What a site shows on each page, whose words name what else it offers. */
const siteMenus =
  "nav, footer, [role='navigation' i], [role='menu' i], [role='menubar' i], [role='contentinfo' i]";
/**
 * The site's own headers whose amount is a balance: none of their texts but the menus' and links'
 * says that one is paid or moved. An amount in a link is read with its words.
 */
function balanceHeaders(document: Document, button: Element): Set<Element> {
  const headers = queryAll(document, "header, [role='banner' i]").filter(
    (header) => inChrome(header) && !containsAcross(header, button),
  );
  return new Set(
    headers.filter((header) => {
      const links = queryAll<HTMLElement>(header, "a, button").filter(
        (link) => !amountIn(renderedText(link, headerLimit) ?? ""),
      );
      const leave = new Set([...queryAll(header, siteMenus), ...links]);
      const text = renderedText(header, headerLimit, { leave }) ?? "";
      return text.length <= headerLimit && !namesPaid(text);
    }),
  );
}
const headerLimit = 4000;
/** Whether the page names an act anywhere beside its content, but in the site's menus and links. */
function actsBeside(document: Document): boolean {
  const beside = new Set(queryAll(document, siteMenus));
  const leave = queryAll(document, "a, [role='link' i]");
  const said = sentencesOf(document.body, { root: document.body, beside }, { leave });
  return said === undefined || said.some(namesActBeside);
}

/** A field beside the choices that asks for something else than to know the browser again. */
const asksMore = (field: HTMLElement): boolean =>
  !(
    field instanceof HTMLInputElement &&
    field.type === "checkbox" &&
    !field.checked &&
    !field.required &&
    labelTexts(field).some(remembersBrowser)
  );

/** Whether the page shows exactly `wanted` as chosen, as far as it marks it. */
function choosesOnly(
  { choices, copies }: NonNullable<ReturnType<typeof readChoices>>,
  wanted: ReadonlySet<string>,
): boolean {
  // Pictures may be marked by their look alone, which `choice-taken.ts` compares.
  const marks =
    choices[0]!.element instanceof HTMLInputElement || choices.some(({ chosen }) => chosen);
  return (
    copies.every((name) => wanted.has(choiceName(name))) &&
    (!marks || choices.every(({ name, chosen }) => chosen === wanted.has(choiceName(name))))
  );
}

/**
 * The one button to press once the choices at the places `chosen` of `names` were chosen, or why
 * there is none ({@link ChoicePressMiss}). The page must name no other purpose anywhere, as one
 * that only confirms the person by a password (`identity-page.ts`); that it asks to choose a
 * one-time password says that it confirms. During a `login` its words may sign in and name the
 * login's second step, and what a code's page must not name (`codeApprovesOther`) is read too. After
 * one, its title and the headings outside the choices' form may name a plain change of the
 * member's data: a link led there, so nothing was changed yet, and the change comes after it.
 */
export const choicePress = (
  document: Document,
  names: readonly string[],
  chosen: readonly number[],
  login: boolean,
): ChoicePress | ChoicePressMiss =>
  readingPage(() => {
    const found = readChoices(document, { disabled: true });
    const wanted = new Set(chosen.map((place) => choiceName(names[place]!)));
    if (
      !found ||
      JSON.stringify(found.names) !== JSON.stringify(names) ||
      !choosesOnly(found, wanted)
    )
      return "choices";
    const { area, choices } = found;
    const elements = choices.map(({ element }) => element);
    if (choicesMoveMoney(found)) return "money";
    if (
      shownFields(document).some(
        (field) => !elements.includes(field) && containsAcross(area, field) && asksMore(field),
      )
    )
      return "fields";
    // Only what stands with the choices sends them; a control around a choice chooses it.
    const controls = queryAll<HTMLElement>(area, `button, input, a, ${scriptControls}`).filter(
      (control) =>
        (isButton(control) ? control.type !== "reset" : isScriptButton(control)) &&
        visible(control) &&
        !elements.some((element) => containsAcross(control, element)),
    );
    const sending = controls.filter((control) => {
      const labels = labelsOf(control);
      return labels.length > 0 && labels.every((text) => sendsChoices(text, login));
    });
    const [button, ...more] = sending;
    if (!button || more.length || presenceMiss(button) !== undefined) return "button";
    if (overlaid(button)) return "covered";
    if (controls.some((control) => control !== button && labelsOf(control).some(namesOtherTask)))
      return "other-purpose";
    const chosenIn = closestAcross(elements[0]!, "form");
    const own = ownerOf(button);
    // A button may name another form than the one it stands in.
    if (chosenIn && own !== chosenIn) return "button";
    const form = own instanceof HTMLFormElement ? own : null;
    const around = identityContent(button);
    const content: PageContent = around ?? {
      root: dialogOf(button) ?? document.body,
      beside: new Set(),
    };
    if (pageShowsAmount(document, balanceHeaders(document, button))) return "amount";
    const words = identityWords(button, form, content);
    if (!words) return "other-purpose";
    if ([...words.heads, ...words.regions].map(withoutOwnTask).some(namesMoneyMove)) return "money";
    if (!login && !around) return "place";
    if (login && codeApprovesOther(elements[0]!, button, { plain: withoutLoginStep }))
      return "other-purpose";
    const known = new Set(names.map(choiceName));
    const read = (texts: string[]) => texts.map(login ? withoutLoginStep : withoutOwnTask);
    const above = (texts: string[]) => read(login ? texts : texts.map(withoutMemberChange));
    // The body has the headings' texts too, and a trail names the page as they do. What stands with
    // the choices is read as it is.
    const named = new Set(login ? [] : [...words.heads, ...words.titles]);
    const inForm = { root: form ?? area, beside: content.beside };
    const body = [
      ...words.body.filter((text) => !named.has(text)),
      ...(sentencesOf(inForm.root, inForm) ?? []),
    ];
    const miss = wordsMiss(
      {
        heads: [...above(words.heads), ...read(headingsOf(inForm, button).heads)],
        titles: above(words.titles),
        regions: read(words.regions),
        // A picture's own word, as a key or a gift, says nothing of the page.
        body: read(body.filter((text) => !known.has(choiceName(text)))),
      },
      form,
      button,
    );
    if (miss === "other-purpose" || actsBeside(document)) return "other-purpose";
    if (showsError(content, [], errorWords)) return "error";
    // A frame there may ask for something of its own, as a CAPTCHA does.
    if (unsolvedCaptcha(document, []) || queryAll<HTMLElement>(area, "iframe").some(visible))
      return "captcha";
    const boxes = choices.flatMap(({ element, chosen: on }) =>
      on && element instanceof HTMLInputElement ? [element] : [],
    );
    return { button, form, boxes };
  });
