import {
  cardDefaultSite,
  withCardDefault,
  type CardItemReference,
  type SettingsChangeCause,
  type SettingsSnapshot,
  type VaultCatalog,
} from "@pateat/contracts";
import * as v from "valibot";
import { cardChoices, cardKey, cardReference } from "./card-choice";
import { cardDefaultRequestSchema, type CardDefaultResponse } from "./card-fill-wire";
import type { CardTabState } from "./card-form-state";

// The popup's "Use as default for this site" and "Use as default for all sites" (ADR 0035
// amendment of 2026-12-11): the worker sets or clears the default card of the tab's site,
// the top page's registrable domain as the tab's card state holds it, never a site the
// popup names, or the one for all sites. Either is bound to the top document the popup's
// section was for, which must be https. Only the card item's provider account and item ID
// are stored.

/** The settings store's trusted write, as the background holds it. */
export interface CardDefaultSettings {
  update(
    expectedRevision: number | undefined,
    cause: SettingsChangeCause,
    mutate: (snapshot: SettingsSnapshot) => SettingsSnapshot,
    authorize?: (
      snapshot: SettingsSnapshot,
      catalog: () => Promise<VaultCatalog>,
    ) => Promise<boolean>,
  ): Promise<SettingsSnapshot>;
}

export function createCardDefaults(options: {
  /** The tab's card state, only while it is of the top document `documentId`. */
  state(tabId: number, documentId: string): Promise<CardTabState | undefined>;
  settings: CardDefaultSettings;
  /** Called once a default was written, so running work follows it and it is uploaded. */
  saved(cause: SettingsChangeCause): void;
}) {
  /** Answers `card.default`; anything else is not this module's (`undefined`). */
  async function handle(request: unknown): Promise<CardDefaultResponse | undefined> {
    const parsed = v.safeParse(cardDefaultRequestSchema, request);
    if (!parsed.success) return undefined;
    const { tabId, documentId, scope, card } = parsed.output;
    const state = await options.state(tabId, documentId).catch(() => undefined);
    if (!state) return { ok: false, reason: "page-changed" };
    // Either default is set only from an https top page (`page-changed` otherwise).
    const page = URL.parse(state.top.page);
    const site =
      page?.protocol !== "https:"
        ? undefined
        : scope === "all"
          ? "all"
          : cardDefaultSite(page.origin);
    if (!site) return { ok: false, reason: "page-changed" };
    let refused: CardDefaultResponse | undefined;
    let reference: CardItemReference | undefined;
    /** Set once the card was checked: whether the settings change. */
    let changed: boolean | undefined;
    try {
      await options.settings.update(
        undefined,
        "card-default",
        (snapshot) => {
          const next = withCardDefault(snapshot.settings, site, reference);
          return next === "full" ? snapshot : { ...snapshot, settings: next };
        },
        // Read in the store's queue with the write, so the card is checked against the
        // policy and vaults the write lands on.
        async (snapshot, catalog) => {
          if (card) {
            const vaults = await catalog();
            const allowed = cardChoices(snapshot.settings, vaults).cards.some(
              (entry) => cardKey(entry) === cardKey(card),
            );
            reference = allowed ? cardReference(card, vaults) : undefined;
            if (!reference) {
              refused = { ok: false, reason: "not-a-card" };
              return false;
            }
          }
          const next = withCardDefault(snapshot.settings, site, reference);
          if (next === "full") refused = { ok: false, reason: "full" };
          changed = next !== "full" && next !== snapshot.settings;
          // Nothing to write keeps the revision as it is.
          return changed;
        },
      );
    } catch {
      // A refused card or a full list, the default already as asked, or a store that
      // could not be read or written.
      return refused ?? (changed === false ? { ok: true } : { ok: false, reason: "unavailable" });
    }
    options.saved("card-default");
    return { ok: true };
  }
  return { handle };
}
export type CardDefaults = ReturnType<typeof createCardDefaults>;
