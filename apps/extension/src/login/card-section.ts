import {
  getItemEligibility,
  getPagePermissionDefaults,
  isSiteAllowed,
  isSiteExcluded,
  onlyChoicesSince,
  resolvePagePermission,
  type CardDetail,
  type LocalSettings,
  type LoginMarkerTarget,
  type SettingsResponse,
  type VaultCatalog,
} from "@pateat/contracts";
import { registrableSite } from "@pateat/contracts/site";
import * as v from "valibot";
import { cardBrandOf, cardBrands, MAX_CARD_LAST_4 } from "../page/card-hints";
import type { CardDocumentState, CardTabState } from "./card-form-state";
import {
  CARD_DETAIL_ORDER,
  MAX_SECTION_CARDS,
  type CardReason,
  type CardSection,
} from "./card-fill-wire";
import { leftOutPaymentCards } from "./card-left-out";
import {
  cardChoices,
  cardDefaults,
  cardKey,
  cardReference,
  chooseCard,
  type CardChoice,
} from "./card-choice";
import type { FindAccountDigits } from "./card-account-digits";
import type { CardUses } from "./card-uses";
import type { CardVerifyView } from "./card-verify";
import { cardLast4, MAX_CARD_GUESS_READS, rankCards, type CardFacts } from "./details";
import type { LoginFieldSource } from "./vault";

// The popup's card section (ADR 0035 amendment of 2026-12-11), made in the worker from the
// tab's card state: which hosts Pateat fills with which details, the cards it may
// use, the one it chooses, and why nothing can be filled. Nothing here fills a page.

/** The reasons a look stopped for that end in no section: the page is no payment page. */
const silentBlocks: ReadonlySet<string> = new Set([
  "site-excluded",
  "site-not-allowed",
  "not-https",
  "settings-unavailable",
  "nothing",
  "page-changed",
]);
/** What the popup says for each other reason a look stopped. */
const blockReasons: Readonly<Record<string, CardReason>> = {
  "no-card": "no-card",
  "vault-locked": "vault-locked",
  "not-connected": "not-connected",
  "site-paused": "site-paused",
  "pause-unreadable": "site-paused",
  "private-window": "private-window",
  "personal-details-off": "personal-details-off",
};
/** The model's reasons that say the day's or month's card judgements are used up. */
const limitReasons: ReadonlySet<string> = new Set([
  "card-form-limit",
  "daily-limit",
  "monthly-limit",
]);

/** Why one document's judgement gave nothing to fill, as the popup says it. */
function judgementReason(document: CardDocumentState): CardReason | undefined {
  const { judgement } = document;
  switch (judgement.outcome) {
    case "judged":
    case "abstained":
    case "pending":
      return undefined;
    case "skipped":
      return "not-connected";
    case "not-sent":
      return limitReasons.has(judgement.reason)
        ? "daily-limit"
        : judgement.reason === "personal-details-off"
          ? "personal-details-off"
          : "not-checked";
    default:
      return limitReasons.has(judgement.reason) ? "daily-limit" : "ai-unavailable";
  }
}

/** The cards by their last fill on this device, the latest first, then by name. */
export function orderCards(cards: CardChoice[], uses: ReadonlyMap<string, number>): CardChoice[] {
  return cards.toSorted(
    (a, b) =>
      (uses.get(cardKey(b)) ?? -1) - (uses.get(cardKey(a)) ?? -1) ||
      a.name.localeCompare(b.name) ||
      a.account.localeCompare(b.account),
  );
}

/**
 * The documents a fill of the state's page puts card details in: the top one and each
 * frame filled by its role (`fillable`), each judged with details, top first.
 */
export function fillDocuments(state: CardTabState): CardDocumentState[] {
  const documents = state.documents.filter(
    (entry) =>
      entry.judgement.outcome === "judged" &&
      entry.judgement.details.length > 0 &&
      (entry.document === "top" ||
        state.frames.some((frame) => frame.id === entry.frame && frame.fillable)),
  );
  return documents.toSorted(
    (a, b) => Number(a.document === "frame") - Number(b.document === "frame"),
  );
}

/** The details a judged document takes, each once, in the popup's order. */
export function documentDetails(entry: CardDocumentState): CardDetail[] {
  const named = new Set(
    entry.judgement.outcome === "judged"
      ? entry.judgement.details.map((detail) => detail.field)
      : [],
  );
  return CARD_DETAIL_ORDER.filter((detail) => named.has(detail));
}

/**
 * Whether Pateat fills the site's verification pages (`confirm`, ADR 0035): a card
 * verification form is one too, so with it off the popup offers nothing for that form.
 */
export const confirmFills = (settings: LocalSettings, url: string): boolean =>
  (resolvePagePermission(settings, url, "confirm")?.permission ??
    getPagePermissionDefaults(settings).confirm) === "fill";

const hostOf = (origin: string) => URL.parse(origin)?.hostname;

/**
 * What the page shows about the card it asks for beside a card number's input
 * (`card.hints`), answered by the document that holds it.
 */
export type AskHints = (
  tabId: number,
  entry: CardDocumentState,
  target: LoginMarkerTarget,
) => Promise<unknown>;

const hintsSchema = v.object({
  ok: v.literal(true),
  last4: v.pipe(v.array(v.pipe(v.string(), v.regex(/^\d{4}$/u))), v.maxLength(MAX_CARD_LAST_4)),
  brands: v.pipe(v.array(v.picklist(cardBrands)), v.maxLength(cardBrands.length)),
});

/**
 * The popup's card section and the card guess it keeps (ADR 0035 amendment of 2026-12-11,
 * ADR 0061's card guess). `hinted` says whether the tab's page showed a card hint, so a
 * page only the popup asked about shows a section once it holds a card form.
 */
export function createCardSections(options: {
  settings: { handle(value: unknown): Promise<SettingsResponse> };
  fields: LoginFieldSource;
  uses: CardUses;
  hints: AskHints;
  /** The tab's login and card kept for a card verification form (`card-verify.ts`). */
  verify?(tabId: number, state: CardTabState): Promise<CardVerifyView>;
  /** What gives a card verification form's bank account digits (`card-account-digits.ts`). */
  accountDigits: FindAccountDigits;
}) {
  /** Kept guesses by tab, document and vault, with a digest of the page's answer. */
  const guesses = new Map<string, { key: string; vault: string; chosen: string | undefined }>();

  /**
   * The one card the page's last four digits and brand decide (`rankCards`): the page's
   * answer beside the card number's input, then each card's number and brand, read one at
   * a time as a fill reads them, the first `MAX_CARD_GUESS_READS`, never one with
   * Bitwarden's re-prompt. Only the last four digits and the brand are kept until the
   * ranking; the result is kept by the page's answer's digest and the vault.
   */
  async function guess(
    tabId: number,
    state: CardTabState,
    cards: CardChoice[],
    snapshot: { settings: LocalSettings; revision: number },
    catalog: VaultCatalog,
  ): Promise<string | undefined> {
    const holder = fillDocuments(state).find(
      (entry) =>
        entry.judgement.outcome === "judged" &&
        entry.judgement.details.some((detail) => detail.field === "card-number"),
    );
    const number =
      holder?.judgement.outcome === "judged"
        ? holder.judgement.details
            .filter((detail) => detail.field === "card-number")
            .toSorted((a, b) => Number(a.part ?? 0) - Number(b.part ?? 0))[0]
        : undefined;
    if (!holder || !number) return undefined;
    const slot = `${holder.documentId} ${number.candidate}`;
    const vault = JSON.stringify([
      snapshot.revision,
      catalog.connections.map((entry) => entry.snapshotId ?? ""),
      cards.map(cardKey),
    ]);
    const kept = guesses.get(slot);
    const answer = v.safeParse(
      hintsSchema,
      await options.hints(tabId, holder, number.target).catch(() => undefined),
    );
    if (!answer.success) return kept?.vault === vault ? kept.chosen : undefined;
    const hints = answer.output;
    const digest = new Uint8Array(
      await crypto.subtle.digest(
        "SHA-256",
        new TextEncoder().encode(JSON.stringify([[...hints.last4].sort(), hints.brands])),
      ),
    );
    const key = `${vault} ${[...digest].map((byte) => byte.toString(16).padStart(2, "0")).join("")}`;
    if (kept?.key === key) {
      hints.last4.fill("");
      return kept.chosen;
    }
    const keep = (chosen: string | undefined) => {
      guesses.delete(slot);
      if (guesses.size >= 32) guesses.delete(guesses.keys().next().value!);
      guesses.set(slot, { key, vault, chosen });
      return chosen;
    };
    if (!hints.last4.length && !hints.brands.length) return keep(undefined);
    const facts = new Map<string, CardFacts>();
    try {
      for (const card of cards.slice(0, MAX_CARD_GUESS_READS)) {
        if (card.reprompt) continue;
        const connection = catalog.connections.find((entry) => entry.id === card.connectionId);
        const eligibility = getItemEligibility(
          snapshot.settings,
          catalog,
          card.connectionId,
          card.itemId,
        );
        if (!connection || !eligibility.eligible) continue;
        const held: CardFacts = {};
        for (const fieldId of ["card.number", "card.brand"] as const) {
          if (!eligibility.fieldIds.includes(fieldId)) continue;
          let value: string | undefined;
          try {
            // Serial reads through the shared vault host, as for a fill.
            // eslint-disable-next-line no-await-in-loop
            value = await options.fields({
              account: {
                origin: new URL(state.top.page).origin,
                connectionId: connection.id,
                itemId: card.itemId,
              },
              connection,
              fieldId,
            });
          } catch {
            return undefined;
          }
          if (value !== undefined && fieldId === "card.number") held.last4 = cardLast4(value);
          else if (value !== undefined) held.brand = cardBrandOf(value);
          value = "";
        }
        facts.set(cardKey(card), held);
      }
      const after = await options.settings
        .handle({ version: 1, type: "settings.get" })
        .catch(() => undefined);
      if (
        !after?.ok ||
        !onlyChoicesSince(after.snapshot, snapshot.revision) ||
        after.catalog.connections.some(
          (entry) =>
            entry.snapshotId !==
            catalog.connections.find((other) => other.id === entry.id)?.snapshotId,
        )
      )
        return undefined;
      const ranked = rankCards(
        cards.map((card) => ({ ...card, itemId: cardKey(card) })),
        facts,
        hints,
      );
      const first = ranked.candidates[0];
      const firstFacts = first && facts.get(first.itemId);
      // Chosen only when the page's digits, or with none its one brand, name that card.
      const decided =
        ranked.preselect &&
        first !== undefined &&
        firstFacts !== undefined &&
        (hints.last4.length
          ? firstFacts.last4 !== undefined && hints.last4.includes(firstFacts.last4)
          : hints.brands.length === 1 && firstFacts.brand === hints.brands[0]);
      return keep(decided ? first?.itemId : undefined);
    } finally {
      facts.clear();
      hints.last4.fill("");
    }
  }

  /**
   * The popup's section for the tab's state (`hinted`: the page showed a card hint), or
   * none: no state, a site the exclusions or the allowed sites leave out (ADR 0077), a
   * page with no card form, or one only the popup asked about that holds none yet.
   */
  async function section(
    tabId: number,
    state: CardTabState | undefined,
    hinted: boolean,
  ): Promise<CardSection | undefined> {
    if (!state) return undefined;
    const page = URL.parse(state.top.page);
    if (page?.protocol !== "https:") return undefined;
    const response = await options.settings
      .handle({ version: 1, type: "settings.get" })
      .catch(() => undefined);
    if (!response?.ok) return undefined;
    const { settings } = response.snapshot;
    if (isSiteExcluded(settings, page.href) || !isSiteAllowed(settings, page.href))
      return undefined;
    if (state.verifies && !confirmFills(settings, page.href)) return undefined;
    const registrable = registrableSite(page.origin);
    const base = {
      ...(state.top.documentId ? { documentId: state.top.documentId } : {}),
      site: { host: page.hostname, ...(registrable ? { registrable } : {}) },
      pending: state.pending,
    };
    if (state.blocked !== undefined) {
      if (silentBlocks.has(state.blocked) || !hinted) return undefined;
      return {
        ...base,
        pending: false,
        ready: false,
        destinations: [],
        cards: [],
        reasons: [{ code: blockReasons[state.blocked] ?? "not-checked" }],
      };
    }
    const documents = fillDocuments(state);
    // One line per host: a provider can split the card over several frames of one host,
    // and the popup names where the details go, not how many documents hold them.
    // Hosts in the documents' order; each host's details in the popup's order.
    const hosts = new Map<string, Set<CardDetail>>();
    for (const entry of documents) {
      const host = hostOf(entry.origin);
      const details = documentDetails(entry);
      if (!host || !details.length) continue;
      const named = hosts.get(host) ?? new Set();
      for (const detail of details) named.add(detail);
      hosts.set(host, named);
    }
    const destinations = [...hosts].map(([host, named]) => ({
      host,
      details: CARD_DETAIL_ORDER.filter((detail) => named.has(detail)),
    }));
    const reasons: CardSection["reasons"] = [];
    const add = (code: CardReason, host?: string) => {
      if (
        reasons.length < 8 &&
        !reasons.some((entry) => entry.code === code && entry.host === host)
      )
        reasons.push({ code, ...(host ? { host } : {}) });
    };
    if (state.pending) add("checking");
    // A document to fill on a site the exclusions or the allowed sites leave out (ADR
    // 0077) keeps the whole card out, as **Fill** refuses it: said before any other
    // reason, so the list's bound never leaves it out.
    const outside = documents.filter(
      (entry) => isSiteExcluded(settings, entry.origin) || !isSiteAllowed(settings, entry.origin),
    );
    for (const entry of outside) add("frame-site-excluded", hostOf(entry.origin));
    for (const entry of state.documents) {
      const reason = judgementReason(entry);
      if (reason)
        add(
          reason,
          entry.document === "frame" && reason === "personal-details-off"
            ? hostOf(entry.origin)
            : undefined,
        );
    }
    // A frame Pateat does not fill: one judged unclear always, as it may hold the
    // page's card inputs; an unrelated one or one without an origin only when the page's
    // card form is not complete, as an advertisement's frame beside one says nothing.
    for (const frame of state.frames) {
      if (frame.fillable || frame.reason === "no-role") continue;
      if (frame.reason !== "unclear" && state.complete) continue;
      add("frame-not-filled", frame.origin ? hostOf(frame.origin) : undefined);
    }
    const { cards, locked } = cardChoices(settings, response.catalog);
    if (!cards.length) add(locked ? "vault-locked" : "no-card");
    const ready =
      (state.complete || state.verifies) && !state.pending && cards.length > 0 && !outside.length;
    const judgedCard = destinations.length > 0;
    if (!ready && !state.pending && !reasons.length && (hinted || judgedCard)) add("incomplete");
    if (!ready && !((state.pending && hinted) || (reasons.length && (hinted || judgedCard))))
      return undefined;
    const listed = orderCards(cards, await options.uses.all().catch(() => new Map())).slice(
      0,
      MAX_SECTION_CARDS,
    );
    // The cards the list leaves out, counted by why (ADR 0035, amendment of 2026-12-24).
    const left = leftOutPaymentCards(settings, response.catalog, cards.length, MAX_SECTION_CARDS);
    // The person's defaults count only for a card listed here: one that is gone, locked
    // or no longer allowed is ignored.
    const defaults = cardDefaults(settings, response.catalog, listed, registrable);
    const ref = (card: CardChoice) => ({ connectionId: card.connectionId, itemId: card.itemId });
    // Chosen by the owner's order (`chooseCard`) once the page holds a form to fill; the
    // only card is chosen at once.
    let choice: ReturnType<typeof chooseCard> = {};
    const verify =
      ready && state.verifies
        ? ((await options.verify?.(tabId, state).catch(() => undefined)) ?? {})
        : undefined;
    const { linked: kept, account: gave, ...view } = verify ?? {};
    const digits =
      verify &&
      (await options
        .accountDigits(tabId, state, { settings, catalog: response.catalog })
        .catch(() => undefined));
    // The item is named once its digits are in the page: before that its field is not read,
    // so whether it gives any is not known.
    const from = view.filled ? gave : undefined;
    const item = response.catalog.connections
      .find((entry) => entry.id === from?.connectionId)
      ?.items.find((entry) => entry.id === from?.itemId)?.label;
    const mayFill = !view.filled && digits?.source !== undefined;
    const linked = kept && cards.find((card) => cardKey(card) === cardKey(kept));
    // The card kept for the login comes first, also past the list's end.
    if (linked && !listed.includes(linked)) listed.splice(-1, 1, linked);
    if (linked) choice = { card: linked, by: "linked" };
    else if (listed.length === 1) choice = chooseCard({ cards: listed });
    else if (ready && listed.length > 1) {
      const chosen = await guess(tabId, state, listed, response.snapshot, response.catalog).catch(
        () => undefined,
      );
      choice = chooseCard({
        cards: listed,
        ...defaults,
        digits: listed.find((entry) => cardKey(entry) === chosen),
      });
    }
    return {
      ...base,
      ready,
      // A bank account's digits only where an item gave or may give them; else
      // `verify.account` says that they are left to the person.
      destinations:
        item || mayFill
          ? destinations
          : destinations.map(({ host, details }) => ({
              host,
              details: details.filter((detail) => detail !== "account-last-4"),
            })),
      // A card with no synced reference can be no default; the popup offers none for it.
      cards: listed.map((card) =>
        cardReference(card, response.catalog) ? card : { ...card, noDefault: true as const },
      ),
      ...(choice.card && choice.by ? { preselect: { ...ref(choice.card), by: choice.by } } : {}),
      ...(choice.conflict ? { conflict: true as const } : {}),
      ...(verify
        ? {
            verify: {
              ...view,
              ...(linked ? { linked: true as const } : {}),
              ...(digits && !mayFill ? { account: item ? { item } : {} } : {}),
            },
          }
        : {}),
      ...(defaults.site || defaults.all
        ? {
            defaults: {
              ...(defaults.site ? { site: ref(defaults.site) } : {}),
              ...(defaults.all ? { all: ref(defaults.all) } : {}),
            },
          }
        : {}),
      reasons,
      ...(Object.keys(left).length ? { left } : {}),
    };
  }

  return { section };
}
export type CardSections = ReturnType<typeof createCardSections>;
