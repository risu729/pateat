import { acceptsSecret } from "../login/inputs";
import { nearCodeHeadings } from "../observation/extract-near-text";
import { codeFieldSource } from "./code-source";
import { characterMember } from "./chosen-characters";
import { queryAll, readingPage } from "./shadow";
import { shownCodeInputs } from "./sign-in-state";
import { writable } from "./target-state";
import { autocompleteTokens } from "./targets";

/**
 * A digest of the page's first shown code field as a watched login reads it (ADR 0027
 * amendment of 2026-11-17): where its code comes from (`codeFieldSource`) and the headings
 * of its part of the page (`nearCodeHeadings`), or that no code field shows. A dialog that
 * swaps the emailed code's page for the authenticator app's in one document and one
 * input, as Luma's does, gets another digest; digits the person types do not change it.
 * With `plain`, as while the login follows a link the site mailed, a page with none of
 * those is read by its first text input that a code may go in though nothing marks it as a
 * code's, as Beem's `<input maxlength="6" placeholder="000000">` (ADR 0092 amendment of
 * 2026-12-25). Only the digest leaves this function, never a text or a value of the page.
 */
export async function codePageDigest(document: Document, plain = false): Promise<string> {
  const read = readingPage(() => {
    const field =
      shownCodeInputs(document)[0] ??
      (plain
        ? queryAll<HTMLInputElement>(document, "input").find(
            (input) => writable(input) && acceptsSecret(input, "otp") && !characterMember(input),
          )
        : undefined);
    return field ? [codeFieldSource(field) ?? "", ...nearCodeHeadings(field)] : null;
  });
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(read)),
  );
  return [...new Uint8Array(digest).slice(0, 8)]
    .map((byte) => byte.toString(16).padStart(2, "0"))
    .join("");
}

/** The most characters a one-time code's input takes; a phone or member number's takes more. */
const codeLength = 8;

/**
 * Whether the page's words say that its code was sent to the person (ADR 0027 amendment of
 * 2026-12-24): one of its code inputs reads `sent` (`codeFieldSource`) and none
 * `authenticator`. Those marked `one-time-code` are read, or without one those as short as a
 * code, or else all: a postal code's input may come before the code's, and a phone number's
 * beside it may say that offers are sent there.
 */
export function saysCodeSent(document: Document): boolean {
  const inputs = shownCodeInputs(document);
  const marked = inputs.filter((input) => autocompleteTokens(input).includes("one-time-code"));
  const short = inputs.filter((input) => input.maxLength <= codeLength);
  const read = marked.length ? marked : short.length ? short : inputs;
  const sources = new Set(read.map((input) => codeFieldSource(input)));
  return sources.has("sent") && !sources.has("authenticator");
}
