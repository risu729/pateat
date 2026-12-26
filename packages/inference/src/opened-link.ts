import {
  codeInputByName,
  fillRoles,
  isCodeField,
  judgedCodeInput,
  splitCodeInputs,
  statesCodeSent,
  type LoginObservation,
  type ObservedCandidate,
} from "@pateat/contracts";

/** A search box, by its input mode or its label or placeholder. */
const searchWords = /\bsearch\b|検索|探す/iu;

/** A text with both speaks of a code beside a link, as "If the link shows a verification code". */
const linkWord = /\blinks?\b|リンク/iu;
const codeWord = /\bcodes?\b|コード/iu;

/** Whether a candidate asks the person to type something other than a search. */
export function asksForInput(candidate: ObservedCandidate): boolean {
  if (!(fillRoles as readonly string[]).includes(candidate.role)) return false;
  const search =
    candidate.role === "text" &&
    (candidate.autocomplete === undefined || candidate.autocomplete === "off") &&
    (candidate.inputMode === "search" ||
      [candidate.label, candidate.placeholder].some((text) => text && searchWords.test(text)));
  return !search;
}

/**
 * The inputs of a code the judge says the opened sign-in link would show (`opened-link`, ADR
 * 0092 amendment of 2026-12-24), which a `link` page may show: a code input or a split
 * code's inputs, whichever of them the answer names. An answer that names no code on such a
 * page means the page's only code input, one marked or labelled for a one-time code, when a
 * text speaks of a link and a code together and none states that a code was sent, as on
 * claude.ai (amendment of 2026-12-26). None for a code of another source or an input that
 * takes no code.
 */
export function openedLinkInputs(
  page: LoginObservation,
  code: { field: string; source: string } | undefined,
): readonly ObservedCandidate[] {
  if (code === undefined) {
    const [only, second] = page.candidates.filter(asksForInput);
    const near = [...(page.headings ?? []), ...(page.nearCode ?? []), ...(page.nearButtons ?? [])];
    return only &&
      !second &&
      codeInputByName(only) &&
      near.some((text) => linkWord.test(text) && codeWord.test(text)) &&
      !near.some(statesCodeSent)
      ? [only]
      : [];
  }
  if (code.source !== "opened-link") return [];
  const named = page.candidates.find((candidate) => candidate.id === code.field);
  if (!named) return [];
  return (
    splitCodeInputs(page, named) ?? (isCodeField(named) || judgedCodeInput(named) ? [named] : [])
  );
}
