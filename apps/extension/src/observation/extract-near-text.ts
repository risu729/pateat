import {
  codeSentStatement,
  codeSourceOf,
  codeSourcesIn,
  namesCodeApp,
  saysThisCodeSent,
  statesCodeSent,
} from "@pateat/contracts";
import { splitCodeOf } from "../page/code-submission";
import { elementProperty, nodeProperty } from "../page/form-native";
import { isElement, isHtmlElement, isText } from "../page/node-kind";
import {
  closestAcross,
  composedOrder,
  composedParent,
  containsAcross,
  queryAll,
  shadowRootOf,
  treeOf,
} from "../page/shadow";
import { openModals, renderedText, shown } from "../page/text";
import { landmarks, typedFields, visible } from "./extract-controls";
import { rawLimit, observedText, uncutText, visibleText } from "./extract-text";
import { fieldLabel, idList, liveRegions } from "./extract-labels";

const nearDepth = 6;

const maxNear = 3;

/** Parents searched for a sentence that states that a code was sent. */
const sentDepth = 12;

/** Elements examined for text near a code field or a page's buttons. */
const nearScanLimit = 2000;

/**
 * Elements whose text is never text near a code field: live regions and error messages,
 * which can echo a typed value (ADR 0010), editable text and output boxes, which can
 * show it, controls, labels and links, which the observation describes as candidates,
 * headings, which it already carries, and code-like text (`code`, `pre`, `kbd`,
 * `samp`), which may show a setup key or recovery code. Such an element anywhere above
 * the field, as a page wrapped in a live region, leaves out every text.
 */
const notNearElements = [
  "a, button, label, input, select, textarea, output, h1, h2, h3, code, pre, kbd, samp",
  "[contenteditable]:not([contenteditable='false' i])",
  ...["button", "link", "heading", "textbox", "searchbox", "combobox", "spinbutton"].map(
    (role) => `[role~='${role}' i]`,
  ),
].join(", ");

export const notNear = `${liveRegions}, ${notNearElements}`;

/** A radio button or checkbox, also one that the page draws itself. */
const choice =
  ":is(input[type='radio' i], input[type='checkbox' i], [role~='radio' i], [role~='checkbox' i])";

/**
 * Elements a sentence that states that a code was sent is never read from: {@link notNear}
 * without a `<label>` that has no `for`, holds no control and stands beside no {@link choice}.
 * United's code page writes "Enter the verification code sent to … via text." in one over its
 * inputs (ADR 0027 amendment of 2026-12-31). Such a label often is a choice's text all the
 * same, so its text counts for nothing else.
 */
const notSentence = `${liveRegions}, ${notNearElements.replace(
  "label,",
  `label:is([for], :has(button, input, meter, output, progress, select, textarea, ${choice}), :has(+ ${choice}), ${choice} + *),`,
)}`;

/** A live region announcing a page's step politely, without a role of its own. */
const politeStep = `[aria-live='polite' i]:not(${["alert", "status", "log", "marquee", "timer"]
  .map((role) => `[role~='${role}' i]`)
  .join(", ")})`;

/**
 * Up to three short texts a signed-in page shows near its code field, for the judge to
 * tell where the code comes from (ADR 0027, owner decision 2026-10-12 22:04 UTC), such as
 * an authenticator-app sentence outside the code form: each the rendered text of one
 * shown element without child elements, or whose child elements are only inline text
 * (`textBlock`, as a sentence with a `<br>` or `<strong>`), within six parents of the
 * field (never the body or above) and below the first parent that holds another shown field to type in, so the
 * texts stay with the code's own part of the page, nearest parent first and then in page
 * order, returned in page order. A text that looks like a key or recovery code
 * ({@link keyLike}, read before redaction), or whose parent up to the area shows one
 * ({@link inKey}), is left out; any other is normalized as
 * `observedText` does but not cut, then passed to `keep`, which hides it, cuts it or
 * drops it; only kept texts count, and each once. Elements matching
 * `notNear`, those inside one and those the field's `aria-errormessage` names are left
 * out, and a field marked `aria-invalid="true"` gets none, as its description does.
 *
 * Where neither those texts nor the page's title and headings or the field's own label,
 * placeholder and description say where the code comes from, a text held directly by an
 * element that holds other elements too counts when it states that the code was sent
 * ({@link ownStatement}), in place of the last of three.
 *
 * When neither all of them nor `said`, the page's other words on the code such as the field's
 * label, name a source at all, the nearest sentence before the field that states that a code
 * was sent (`codeSentStatement`), at most `sentDepth` parents up, comes first (ADR 0027
 * amendment of 2026-12-25), as クロネコメンバーズ' paragraph over its form is seven up. The
 * page's header and navigation give none, and nothing does on a page that names an app a
 * code may come from (`pageNamesApp`). With `cap` it takes the place of the farthest of
 * three; without, it is a fourth. With `sentOnly` the only text given is that sentence, or a
 * nearer text that says so in other words.
 *
 * With `statement` false neither of the two is read, only the texts of the first paragraph.
 */
export function nearCodeTexts(
  field: HTMLElement,
  keep: (text: string) => string | undefined,
  {
    said = [],
    cap = false,
    sentOnly = false,
    statement = true,
  }: { said?: readonly string[]; cap?: boolean; sentOnly?: boolean; statement?: boolean } = {},
): string[] {
  if (field.getAttribute("aria-invalid")?.trim().toLowerCase() === "true") return [];
  const errors = idList(field, "aria-errormessage").flatMap((id) => {
    const element = treeOf(field).getElementById(id);
    return element ? [element] : [];
  });
  const input = isHtmlElement(field, "input") || isHtmlElement(field, "select") ? field : undefined;
  const says = () =>
    [
      field.ownerDocument.title,
      ...nearCodeHeadings(field),
      ...queryAll(field.ownerDocument, headingElements).map(
        (heading) => visibleText(heading) ?? "",
      ),
      (input && fieldLabel(input)) ?? "",
      isHtmlElement(field, "input") ? field.placeholder : "",
      nearCodeDescription(field) ?? "",
    ].some(saysSource);
  const around = nearTexts([field], keep, errors, { statement: statement && !says() });
  if (!statement) return sentOnly ? [] : around;
  const named = codeSourcesIn([...around, ...said]);
  const near = sentOnly ? [] : around;
  if (named.authenticator || (named.sent && !sentOnly)) return near;
  const nearer = sentOnly ? around.find(saysThisCodeSent) : undefined;
  const [sent] = nearer
    ? [nearer]
    : nearTexts(
        [field],
        (text) => {
          const stated = codeSentStatement(text);
          return stated && keep(stated);
        },
        [...errors, ...queryAll(field.ownerDocument, landmarks)],
        { most: 1, before: true },
      );
  if (!sent || pageNamesApp(field.ownerDocument)) return near;
  if (!cap || near.length < maxNear) return [sent, ...near];
  return [sent, ...nearTexts([field], keep, errors, { most: maxNear - 1 })];
}

/** How much of a page is read for an authenticator app's name. */
const pageScanLimit = 20_000;

/**
 * Whether the page's title, its shown text up to {@link pageScanLimit} characters or the
 * name of a button that shows no text of its own names an app that a code may come from
 * (`namesCodeApp`): a sentence read from farther away than the near texts then tells
 * nothing, as the app's may be farther still, or after the field ("Or enter the code from
 * your authenticator app").
 */
const pageNamesApp = (document: Document): boolean =>
  namesCodeApp(document.title) ||
  namesCodeApp(renderedText(document.body, pageScanLimit) ?? "") ||
  queryAll<HTMLElement>(
    document,
    "input[type=button i], input[type=submit i], :is(button, a, [role=button i])[aria-label]",
  ).some(
    (button) =>
      namesCodeApp(button instanceof HTMLInputElement ? button.value : (button.ariaLabel ?? "")) &&
      shown(button),
  );

/** Whether `text` says by itself where a code comes from. */
const saysSource = (text: string) => codeSourceOf([text]) !== undefined;

/**
 * Up to three short texts the top page shows around one of its frame elements, for the
 * card judgement to tell what the frame is (ADR 0035 amendment of 2026-12-11): read as
 * {@link nearCodeTexts} reads them around a code field, from the frame element's parents
 * in the top page alone, never from the frame's own document.
 */
export const nearFrameTexts = (
  frame: HTMLElement,
  keep: (text: string) => string | undefined,
): string[] => nearTexts([frame], keep, []);

/** Headings, as the page's outline and assistive technology read them. */
export const headingElements = "h1, h2, h3, h4, h5, h6, [role~='heading' i]";

/** Headings read for the code field's own part of the page. */
const maxPartHeadings = 3;

/**
 * The shown headings of a code field's own part of the page, the first three in page
 * order, normalized and redacted as the observation's headings (`visibleText`) but not
 * cut, for the login to tell where its code comes from (ADR 0027 amendment of
 * 2026-11-17); they are never sent or logged. The part is the field's nearest parent
 * that shows a heading, bounded as {@link nearCodeTexts} bounds its texts: within six
 * parents, never the body or above, and no parent that holds another shown field to type
 * in, so a sign-in form's or a newsletter's heading beside the code is not the code's.
 * Inside an open modal dialog the walk may reach the dialog itself however far it is, and
 * never goes past it; the same bound holds there, so a dialog's title over another form
 * is not read either. A heading inside a live region is left out, as the observation's
 * near texts leave out such text.
 */
export const nearCodeHeadings = (field: HTMLElement): string[] => codePart(field)?.headings ?? [];

/** That part of the page and its headings, if there is one: {@link nearCodeHeadings}. */
export function codePart(field: HTMLElement): { area: Element; headings: string[] } | undefined {
  const read = (area: Element) =>
    queryAll(area, headingElements)
      .filter((heading) => !closestAcross(heading, liveRegions))
      .flatMap((heading) => {
        const text = visibleText(heading);
        return text ? [text] : [];
      })
      .slice(0, maxPartHeadings);
  const modal = openModals(field.ownerDocument).find((open) => containsAcross(open, field));
  let area = composedParent(field);
  for (let depth = 0; area; depth += 1, area = composedParent(area)) {
    if (
      area === field.ownerDocument.body ||
      area === field.ownerDocument.documentElement ||
      (modal ? !containsAcross(modal, area) : depth >= nearDepth) ||
      otherEntryField(area, field)
    )
      break;
    const headings = read(area);
    if (headings.length) return { area, headings };
  }
  return undefined;
}

/**
 * The text of the elements a code field's `aria-describedby` names, for the login to tell
 * where its code comes from (ADR 0027 amendment of 2026-11-17), never sent or logged:
 * read as {@link nearCodeTexts} reads near texts, so a link, a button, a control, a
 * heading, a live region or code-like text inside it (`notNear`), such as "Send code by
 * SMS instead", gives none, and a description that is or sits inside one gives nothing.
 * The field's `aria-errormessage` and a field marked `aria-invalid="true"` give none.
 */
export function nearCodeDescription(field: HTMLElement): string | undefined {
  if (field.getAttribute("aria-invalid")?.trim().toLowerCase() === "true") return undefined;
  const errors = new Set(idList(field, "aria-errormessage"));
  const parts = idList(field, "aria-describedby").flatMap((id) => {
    const described = errors.has(id) ? null : treeOf(field).getElementById(id);
    if (!described || closestAcross(described, notNear)) return [];
    const text = uncutText(renderedText(described, rawLimit, { skip: notNear }));
    return text ? [text] : [];
  });
  return uncutText(parts.join(" "));
}

/**
 * Up to three short texts a signed-in page without a code field shows near its buttons,
 * for the judge to tell what a button whose label says little, such as "Verify", starts
 * (ADR 0027, owner decision 2026-10-13 04:22 UTC). They are read as `nearCodeTexts` reads
 * them, around every given button at once, nearest parent first. An open modal dialog
 * that holds one of the buttons, or else the page's first shown main landmark, bounds
 * them: only the buttons inside it count and only texts inside it are read, so a help or
 * account widget beside it does not take the texts. Buttons and texts in the header and
 * navigation, which `headerText` already carries, never count. A polite live region
 * inside the modal or main that holds one of the counted buttons, as the step Oracle
 * Cloud's sign-in swaps in place (2026-10-13), is read as any other parent: its text is
 * the step's own (`politeStep`). Any other live region still leaves out its text: one
 * that holds none of the buttons, an alert, status, log, marquee or timer even with a
 * dismiss button, an assertive one, and one around the modal or main, such as a page
 * wrapped whole.
 */
export function nearButtonTexts(
  buttons: readonly HTMLElement[],
  keep: (text: string) => string | undefined,
): string[] {
  const document = buttons[0]?.ownerDocument;
  if (!document) return [];
  const bound =
    openModals(document).find((modal) => buttons.some((button) => containsAcross(modal, button))) ??
    queryAll(document, "main, [role~='main' i]").find((main) => shown(main));
  const anchors = buttons.filter(
    (button) => (!bound || containsAcross(bound, button)) && !closestAcross(button, landmarks),
  );
  const steps = new Set<Element>();
  const regionAbove = (element: Element) => {
    const parent = composedParent(element);
    return parent ? closestAcross(parent, liveRegions) : null;
  };
  const inBound = (region: Element) => bound !== undefined && containsAcross(bound, region);
  for (const anchor of anchors)
    for (let region = regionAbove(anchor); region && inBound(region); region = regionAbove(region))
      if (region.matches(politeStep) && !region.matches(notNearElements)) steps.add(region);
  return nearTexts(anchors, keep, queryAll(document, landmarks), { within: bound, read: steps });
}

/**
 * The elements that may sit inside a text block: line breaks, emphasis, `span` and
 * `font` and other inline text, and an icon image. Links, buttons, controls, code-like
 * elements and every other element keep their parent from being one.
 */
const inlineText = new Set([
  "abbr",
  "b",
  "bdi",
  "bdo",
  "br",
  "cite",
  "del",
  "dfn",
  "em",
  "font",
  "i",
  "img",
  "ins",
  "mark",
  "q",
  "rb",
  "rp",
  "rt",
  "ruby",
  "s",
  "small",
  "span",
  "strong",
  "sub",
  "sup",
  "u",
  "wbr",
]);

/** Child elements a text block may hold, so a large region is never read as one. */
const textBlockElements = 20;

/**
 * Whether `element` holds child elements that are all inline text (`inlineText`), at
 * most `textBlockElements` of them in all, as a sentence written
 * `<p>セキュリティ強化のため…<br>ピースを動かして…</p>` (EPOS Net, 2026-11-11): its
 * rendered text is read whole, as one element without child elements is. A child element
 * with a role, a live region's `aria-live`, editable text, a shadow root, or one that is
 * or holds an `excluded` element (an error message the field names) keeps it from being
 * one, so its parts are read one by one and such a part is left out as before.
 */
export function textBlock(element: Element, excluded: readonly Element[]): boolean {
  if (element.childElementCount === 0) return false;
  let count = 0;
  for (const child of element.querySelectorAll("*")) {
    if (
      (count += 1) > textBlockElements ||
      !inlineText.has(child.localName) ||
      child.hasAttribute("role") ||
      child.matches(notNear) ||
      shadowRootOf(child)
    )
      return false;
  }
  return !excluded.some((other) => other !== element && containsAcross(element, other));
}

/** Elements a page lays out as blocks of their own, so no word runs on into one. */
const blocks = new Set(
  "address article aside blockquote br div dl fieldset figure footer form h1 h2 h3 h4 h5 h6 header hr main nav ol p pre section table ul".split(
    " ",
  ),
);

/**
 * The first text `element` holds directly, beside other elements, that states that the code
 * was sent (`statesCodeSent`), as AirAsia's sentence between a title and the end of their
 * `div` (ADR 0027 amendment of 2026-12-25): `<div><div><p>Verify your email address</p>
 * </div>To continue, please enter the OTP we've sent you at …</div>`. One run of text nodes
 * with no element between them. A run gives nothing when it touches an element that is no
 * block (`blocks`) without a space or a Japanese full stop between, as its word may go on
 * there: a part of an address or a username would pass the redaction. Undefined where the
 * element's own text does not show (a shadow host, a closed `<details>`), where the element
 * shows a key, and where it holds too much text to tell.
 */
function ownStatement(element: Element): string | undefined {
  let run = "";
  let before: Element | null = null;
  // Through the prototypes, as a form's named controls hide its own members.
  let node = nodeProperty(element, "firstChild");
  for (; ; node = nodeProperty(node, "nextSibling")) {
    if (isText(node)) run += node.data;
    else if (!node || isElement(node)) {
      const goesOn = node !== null && /^\s*[@＠]/u.test(nodeProperty(node, "textContent") ?? "");
      const parted = (beside: Element | null, edge: RegExp) =>
        !beside || blocks.has(elementProperty(beside, "localName")) || edge.test(run);
      if (
        run.trim() &&
        run.length <= keyScanLimit &&
        !goesOn &&
        parted(before, /^\s/u) &&
        parted(node, /[\s。！？]$/u) &&
        statesCodeSent(run)
      )
        break;
      if (!node) return undefined;
      run = "";
      before = node;
    }
  }
  const view = elementProperty(element, "ownerDocument").defaultView;
  if (
    shadowRootOf(element) ||
    (isHtmlElement(element, "details") && !Element.prototype.hasAttribute.call(element, "open")) ||
    view?.getComputedStyle(element).contentVisibility === "hidden"
  )
    return undefined;
  // An element that is not shown gives no text.
  const whole = renderedText(element, keyScanLimit);
  return whole === undefined || whole.length > keyScanLimit || keyLike(whole) ? undefined : run;
}

/**
 * The texts near `anchors` that `nearCodeTexts` describes, read around each anchor in page
 * order, one parent further out at a time, until three are kept; `excluded` elements and
 * those inside them are left out, with `within`, no parent outside it is read, and
 * `read` live regions leave out none of their text. `most` keeps fewer than three; with
 * `before`, only elements before the anchor count, also a label that belongs to no control
 * ({@link notSentence}), up to `sentDepth` parents and none that holds more elements than one
 * walk reads. With `statement`, the first
 * {@link ownStatement} met on the way counts too when no text kept says where a code comes
 * from.
 */
function nearTexts(
  anchors: readonly HTMLElement[],
  keep: (text: string) => string | undefined,
  excluded: readonly Element[],
  {
    within,
    read = new Set(),
    most = maxNear,
    before = false,
    statement = false,
  }: {
    within?: Element | undefined;
    read?: ReadonlySet<Element>;
    most?: number;
    before?: boolean;
    statement?: boolean;
  } = {},
): string[] {
  const leftOut = before ? notSentence : notNear;
  const notNearAbove = (element: Element) => {
    let at = closestAcross(element, leftOut);
    while (at && read.has(at)) {
      const parent = composedParent(at);
      at = parent && closestAcross(parent, leftOut);
    }
    return at !== null;
  };
  const found: { element: Element; text: string }[] = [];
  let stated: (typeof found)[number] | undefined;
  /** The outermost parent read. */
  let around: Element | undefined;
  const keyParents = new Map<Element, boolean>();
  // The inline elements of a text block read whole, which give no text of their own.
  const inBlock = new Set<Element>();
  let scanned = 0;
  // Each anchor's innermost parent read so far; an anchor whose area may not grow is
  // dropped.
  let reached = anchors.map((anchor) => ({ anchor, inner: anchor as Element }));
  const deepest = before ? sentDepth : nearDepth;
  for (let depth = 0; depth < deepest && reached.length > 0 && found.length < most; depth += 1) {
    const next: typeof reached = [];
    for (const { anchor, inner } of reached) {
      if (found.length >= most || scanned > nearScanLimit) break;
      const area = composedParent(inner);
      if (
        !area ||
        area === anchor.ownerDocument.body ||
        area === anchor.ownerDocument.documentElement ||
        (within !== undefined && !containsAcross(within, area)) ||
        otherEntryField(area, anchor)
      )
        continue;
      const inside = queryAll(area, "*");
      if (before && inside.length > nearScanLimit) continue;
      around = area;
      const state = (element: Element) => {
        if (!statement || stated || notNearAbove(element)) return;
        if (excluded.some((error) => containsAcross(error, element))) return;
        const own = ownStatement(element);
        if (own === undefined || inKey(element, area, keyParents)) return;
        const raw = observedText(own, Number.POSITIVE_INFINITY);
        const text = raw && keep(raw);
        if (text) stated = { element, text };
      };
      state(area);
      for (const element of inside) {
        if (found.length >= most || (scanned += 1) > nearScanLimit) break;
        if (before && composedOrder(element, anchor) > 0) break;
        const block = textBlock(element, excluded);
        if (element.childElementCount > 0 && !block) {
          if (!containsAcross(inner, element)) state(element);
          continue;
        }
        if (
          inBlock.has(element) ||
          (shadowRootOf(element)?.childElementCount ?? 0) > 0 ||
          containsAcross(inner, element) ||
          notNearAbove(element) ||
          excluded.some((error) => containsAcross(error, element))
        )
          continue;
        const rendered = renderedText(element, rawLimit);
        if (rendered === undefined) continue;
        // A block read, or left out as a key, gives no text through its parts; one with no
        // text, or whose text `keep` drops, leaves them to be read alone.
        const silence = () => {
          if (block) for (const child of element.querySelectorAll("*")) inBlock.add(child);
        };
        // A text that looks like a key or recovery code may be a secret, and is never
        // sent; it is read before redaction hides its digits. A key printed one group per
        // element shows only in the text of a parent, so each parent up to the area is
        // read too.
        if (keyLike(rendered) || inKey(element, area, keyParents)) {
          silence();
          continue;
        }
        const raw = observedText(rendered, Number.POSITIVE_INFINITY);
        const text = raw && keep(raw);
        if (!text) continue;
        silence();
        if (!found.some((entry) => entry.text === text)) found.push({ element, text });
      }
      next.push({ anchor, inner: area });
    }
    reached = next;
  }
  // An app named elsewhere around the field, as in another text beside a link, leaves the
  // source open.
  const said =
    stated && around && renderedText(around, statementScanLimit, { skip: notNearElements });
  if (
    stated &&
    codeSourceOf([said ?? ""]) === "sent" &&
    !found.some(({ text }) => saysSource(text))
  )
    found.splice(Math.min(found.length, maxNear - 1), 1, stated);
  return found
    .sort((left, right) => composedOrder(left.element, right.element))
    .map(({ text }) => text);
}

/** How much text around a code field is read to tell whether it names an app. */
const statementScanLimit = 10_000;

/** How much of a parent's text is read to tell whether it shows a key. */
const keyScanLimit = 2000;

/**
 * Whether a parent of `element`, up to and including `area`, shows text that looks like
 * a key or recovery code ({@link keyLike}), as a key printed one group per element does.
 * Answers are kept in `seen`, since leaves share their parents.
 */
function inKey(element: Element, area: Element, seen: Map<Element, boolean>): boolean {
  for (let parent = composedParent(element); parent; parent = composedParent(parent)) {
    const key = seen.getOrInsertComputed(parent, () => {
      const text = renderedText(parent, keyScanLimit);
      return text !== undefined && keyLike(text);
    });
    if (key) return true;
    if (parent === area) break;
  }
  return false;
}

/**
 * Whether `area` holds a shown, enabled and writable field to type in other than the code
 * field `field`, or than another one-character input of a code split into one input per
 * digit. A read-only field, such as the account shown above a code, does not count, nor does
 * one that no one can see to type in, as JAL's 1 by 1 pixel text input after its code field,
 * which keeps Enter from sending the form (ADR 0049 amendment of 2026-12-25).
 */
function otherEntryField(area: Element, field: HTMLElement): boolean {
  const split = isHtmlElement(field, "input") && field.maxLength === 1;
  // The other inputs of a code split into inputs that declare no `maxlength` (ADR 0027
  // amendment of 2026-11-04).
  const digits = isHtmlElement(field, "input") ? splitCodeOf(field, visible) : undefined;
  for (const element of queryAll<HTMLElement>(area, typedFields)) {
    if (element === field || containsAcross(field, element) || !visible(element)) continue;
    // A disabled or read-only field, or one kept out of reach as a form's trap for bots is.
    if (
      element.matches(
        ":disabled, [readonly], [aria-readonly='true' i], [aria-disabled='true' i], [tabindex='-1']",
      ) ||
      closestAcross(element, "[aria-hidden='true' i]")
    )
      continue;
    if (split && isHtmlElement(element, "input") && element.maxLength === 1) continue;
    if (digits?.includes(element as HTMLInputElement)) continue;
    return true;
  }
  return false;
}

/**
 * A phone or card number whose digits but the last two to four are x's, as `XXXXXX1234`,
 * `+1XXXXXX1234`, `XXX-XXX-1234` and `XXXX-1234`: where a code went, and no key (ADR 0027
 * amendment of 2026-12-31). Three or more x's stand first, but for a country code, and no more
 * letters or digits follow. Each further group needs its separator, so that a long run of x's
 * is read once.
 */
const maskedNumber =
  /(?<![\p{L}\p{N}-])(?:\+?\d{1,3}[- ]?)?(?:x{3,}|X{3,})(?:[- .](?:x{2,}|X{2,})){0,4}[- .]?\d{2,4}(?![\p{L}\p{N}]|-[\p{L}\p{N}])/gu;

/**
 * Whether a text shows what may be a key or recovery code, as one printed whole or in
 * groups is: a word of ten or more letters and digits that holds both, such as an
 * unspaced setup key; two or more groups of four or five letters and digits joined by
 * hyphens, holding a letter and a digit, or three or more such groups holding a letter;
 * two words side by side of four to eight letters and digits that each mix both; four or
 * more words in a row of four letters and digits of which two or more mix both; or three
 * or more words in a row of four or five capitals and digits of which two or more hold a
 * letter. Invisible format characters, such as a zero-width
 * space inside a key, are read as nothing; an email address is not read at all, nor is a
 * number masked with x's up to its last digits ({@link maskedNumber}); and digits alone,
 * such as a phone number after a word, never make one.
 */
function keyLike(text: string): boolean {
  // An email address names where a code went, and is no key; digits alone, such as a
  // phone number, are hidden anyway.
  const normalized = text
    .replace(/\p{Cf}/gu, "")
    .normalize("NFKC")
    .replace(/\S+@\S+/gu, " ")
    .replace(maskedNumber, " ");
  const groups = normalized.match(
    /(?<![A-Za-z0-9-])[A-Za-z0-9]{4,5}(?:-[A-Za-z0-9]{4,5})+(?![A-Za-z0-9-])/gu,
  );
  if (
    groups?.some(
      (group) => /[A-Za-z]/u.test(group) && (/\d/u.test(group) || group.split("-").length >= 3),
    )
  )
    return true;
  const words = normalized.split(/[^\p{L}\p{N}]+/u);
  if (
    words.some(
      (word) => /^[A-Za-z0-9]{10,}$/u.test(word) && /\d/u.test(word) && /[A-Za-z]/u.test(word),
    )
  )
    return true;
  let mixedBefore = false;
  let fourRun = 0;
  let fourMixed = 0;
  let capitalRun = 0;
  let lettered = 0;
  for (const word of words) {
    const letter = /[A-Za-z]/u.test(word);
    const mixed = letter && /\d/u.test(word);
    // Two mixed words side by side, such as `XK7Q 9PLM` or `JBSWY3DP EHPK3PXP`.
    const mixedNow = mixed && /^[A-Za-z0-9]{4,8}$/u.test(word);
    if (mixedNow && mixedBefore) return true;
    mixedBefore = mixedNow;
    // Four or more groups of four, such as `jbsw y3dp ehpk 3pxp`.
    if (/^[A-Za-z0-9]{4}$/u.test(word)) {
      fourRun += 1;
      if (mixed) fourMixed += 1;
      if (fourRun >= 4 && fourMixed >= 2) return true;
    } else {
      fourRun = 0;
      fourMixed = 0;
    }
    if (/^[A-Z0-9]{4,5}$/u.test(word)) {
      capitalRun += 1;
      if (letter) lettered += 1;
      if (capitalRun >= 3 && lettered >= 2) return true;
    } else {
      capitalRun = 0;
      lettered = 0;
    }
  }
  return false;
}
