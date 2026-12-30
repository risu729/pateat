import { choosePhoneCountry, phoneEntry } from "../page/phone-country";
import { nextFrame } from "../page/frames";
import type { LoginSecretKind } from "./wire";
import type { Control } from "./content-dom";

/** Chooses the number's country beside its input, just before it is typed. */
export type PhoneChoice = (
  chosen?: (choice: [HTMLSelectElement, HTMLOptionElement]) => void,
) => Promise<boolean>;

/**
 * Writes each whole phone number among `values` as its input takes it (`phoneEntry`, ADR 0061
 * amendment of 2026-12-30), and gives the country's choice for each such input, which answers
 * whether the page still takes the number so. Undefined, with nothing written to the page, when
 * nothing it shows says how a number goes in.
 */
export function phonesFor(
  inputs: readonly (Element | undefined)[],
  values: readonly { value: string; secret?: LoginSecretKind | undefined }[],
): ReadonlyMap<Control, PhoneChoice> | undefined {
  const phones = new Map<Control, PhoneChoice>();
  for (const [index, value] of values.entries()) {
    const input = inputs[index];
    if (value.secret !== "phone-number" || !(input instanceof HTMLInputElement)) continue;
    const number = value.value;
    const entry = phoneEntry(input, number);
    if (!entry) return undefined;
    value.value = entry.text;
    phones.set(input, (chosen) => choosePhoneCountry(input, number, entry, nextFrame, chosen));
  }
  return phones;
}
