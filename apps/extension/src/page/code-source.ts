import { codeSourceOf, type CodeSource } from "@pateat/contracts";
import { fieldLabel } from "../observation/extract-labels";
import {
  nearCodeDescription,
  nearCodeHeadings,
  nearCodeTexts,
} from "../observation/extract-near-text";

/**
 * Where the code `field` takes comes from, as its page's words say (`codeSourceOf`, ADR
 * 0027 amendment of 2026-11-17): read from the texts the judged page carries near a code
 * field (`nearCodeTexts`, each kept whatever its length), the text its `aria-describedby`
 * names without links, buttons and other controls (`nearCodeDescription`), the headings
 * of the field's part of the page (`nearCodeHeadings`), and the field's own label
 * (`fieldLabel`, whose addresses read `[email]`) and placeholder, as the service reads a
 * judged page's (`judgedCodeSource`): Zenn's sentence 「…に確認コードが送信されました。」 is
 * its input's label only (ADR 0092 amendment of 2026-12-18). Only the class leaves this
 * function: the texts are never sent or logged.
 */
export function codeFieldSource(field: HTMLElement): CodeSource | undefined {
  const description = nearCodeDescription(field);
  const input =
    field instanceof HTMLInputElement || field instanceof HTMLSelectElement ? field : undefined;
  const label = input && fieldLabel(input);
  const placeholder = field instanceof HTMLInputElement ? field.placeholder : "";
  return codeSourceOf([
    ...nearCodeTexts(field, (text) => text),
    ...(description ? [description] : []),
    ...nearCodeHeadings(field),
    ...(label ? [label] : []),
    ...(placeholder ? [placeholder] : []),
  ]);
}
