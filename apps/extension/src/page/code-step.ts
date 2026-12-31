import { asksForCode, mayHoldCode } from "@pateat/contracts";
import { visibleText } from "../observation/extract-text";
import { describedAutocomplete, visible } from "./code-submission";
import { takesCharacters } from "./keypad";
import { queryAll } from "./shadow";

/** Whether `input` is shown, can be typed in and may hold a one-time code (`mayHoldCode`). */
function shownForCode(input: HTMLInputElement): boolean {
  const { type } = input;
  if (type !== "text" && type !== "tel" && type !== "number" && type !== "password") return false;
  const autocomplete = describedAutocomplete(input);
  // As the page's description: no `maxlength` for none or one past 1024.
  const limited = input.maxLength >= 0 && input.maxLength <= 1024;
  return (
    mayHoldCode({
      role: type,
      ...(limited ? { maxLength: input.maxLength } : {}),
      ...(autocomplete === undefined ? {} : { autocomplete }),
    }) &&
    visible(input) &&
    !input.matches(":disabled") &&
    takesCharacters(input)
  );
}

/**
 * Whether the page asks for the one-time code step of a sign-in (`asksForCode`, ADR 0029
 * amendment of 2026-12-24): a shown heading asks where to send the code, or asks to enter
 * it on a page with a shown input it may go in. The headings are those the page's
 * description carries. Only the answer leaves this function, never a text.
 */
export function pageAsksForCode(document: Document): boolean {
  return asksForCode(
    queryAll(document, "h1, h2, h3").flatMap((heading) => visibleText(heading) ?? []),
    () => queryAll<HTMLInputElement>(document, "input").some(shownForCode),
  );
}
