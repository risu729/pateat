import type { LocalSettings, SavedLoginBinding, SiteDefault } from "../settings/schema";
import { settingsDocumentBytes } from "../sync";

// Synthetic settings of a chosen size, shared by the contracts', service's and extension's
// tests of the settings limits.

const account = {
  provider: "bitwarden",
  server: "cloud-us",
  userId: "00000000-0000-4000-8000-000000000001",
};
/** The most entries each settings list takes. */
const MAX_ENTRIES = 1000;
const itemId = (index: number) => `10000000-0000-4000-8000-${String(index).padStart(12, "0")}`;

/** The longest name a vault item, account or field may have, at 3 UTF-8 bytes a character. */
export const LONG_NAME = "名".repeat(200);

/** A binding as real settings hold them: about 370 bytes. */
export const realBinding = (index: number): SavedLoginBinding => ({
  recipeId: `example-shop-${index}-signin`,
  origin: `https://login.example-shop-${index}.example`,
  ...account,
  itemId: itemId(index),
  itemName: `Shop ${index}`,
  accountName: "Personal vault",
  slots: [
    { slot: "username", field: "username" },
    { slot: "password", field: "password" },
  ],
});

/** A site default as real settings hold them: about 240 bytes. */
export const realSiteDefault = (index: number): SiteDefault => ({
  origin: `https://login.example-shop-${index}.example`,
  ...account,
  itemId: itemId(index),
  itemName: `Shop ${index}`,
  accountName: "Personal vault",
});

/** A site default of about 800 bytes, for a profile's own part of a large document. */
export const longSiteDefault = (index: number): SiteDefault => ({
  ...realSiteDefault(index),
  itemName: LONG_NAME,
});

/** The fewest entries whose JSON takes at least `bytes`, within what one list may hold. */
export function filling<T>(entry: (index: number) => T, bytes: number): T[] {
  const entries: T[] = [];
  for (let size = 0; size < bytes; size += settingsDocumentBytes(entries.at(-1)) + 1) {
    if (entries.length === MAX_ENTRIES)
      throw new Error("a list of these entries cannot be this large");
    entries.push(entry(entries.length));
  }
  return entries;
}

/** `settings` with bindings, some of their names in Japanese, that bring it to exactly `bytes`. */
export function exactSettings(settings: LocalSettings, bytes: number): LocalSettings {
  const bindings = Array.from({ length: 900 }, (_, index) => ({
    ...realBinding(index),
    itemName: "名",
  }));
  const document = { ...settings, bindings };
  let remaining = bytes - settingsDocumentBytes(document);
  if (remaining < 0) throw new Error("the settings already exceed this size");
  for (const binding of bindings) {
    const wide = Math.min(Math.floor(remaining / 3), 200 - binding.itemName.length);
    binding.itemName += "名".repeat(wide);
    remaining -= 3 * wide;
    const narrow = Math.min(remaining, 200 - binding.itemId.length);
    binding.itemId += "x".repeat(narrow);
    remaining -= narrow;
  }
  if (remaining) throw new Error("the bindings cannot reach this size");
  return document;
}
