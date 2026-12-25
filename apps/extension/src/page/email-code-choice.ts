import { namesEmailCode, offersEmailCode, type LoginMarkerTarget } from "@pateat/contracts";
import { asksNothing, controlTexts, controlsThat, pageTexts } from "./code-destination";
import { findTargets, visible } from "./targets";
import { controlContent, controlText, isButton, isScriptButton } from "./text";

/**
 * The page's button that `target` names, when it takes a code sent by email as the way to
 * confirm the sign-in (`namesEmailCode`), as V Point's 「Eメールで認証する」 (ADR 0092
 * amendment of 2026-12-25): the only such button, on a page whose texts name a one-time code
 * and no payment, order or change to the account, that shows no input to fill, no amount and
 * no open dialog in front of the button. A button whose hidden text or accessible name says
 * anything else, and a link, never counts.
 */
export function emailCodeButton(
  document: Document,
  target: LoginMarkerTarget,
): HTMLElement | undefined {
  const [only, other] = findTargets(document, target);
  if (
    other !== undefined ||
    !(only instanceof HTMLElement) ||
    !visible(only) ||
    !(isButton(only) || isScriptButton(only))
  )
    return undefined;
  const texts = [controlText(only), controlContent(only), ...controlTexts(only)];
  if (!texts.every((text) => text !== undefined && namesEmailCode(text))) return undefined;
  if (controlsThat(document, namesEmailCode).length !== 1 || !asksNothing(document, only))
    return undefined;
  const page = pageTexts(document, only);
  return page && offersEmailCode({ ...page, near: [...page.near, ...controlTexts(only)] })
    ? only
    : undefined;
}
