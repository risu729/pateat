import {
  cardDefaultSite,
  getItemEligibility,
  isSiteAllowed,
  isSiteExcluded,
  MAX_CARD_CHOICES,
  maskedItemName,
  resolvePagePermission,
  siteDefaultConnection,
  type CardChoiceRequest,
  type LocalSettings,
  type SettingsResponse,
  type VaultCatalog,
} from "@pateat/contracts";
import * as v from "valibot";
import type { CardChoiceOutcome } from "../service/card-choice";
import type { SessionValue, TrustedRecord } from "../storage";
import type { CardFillLine } from "./card-deliver";
import { cardPickedBySchema, type CardPickedBy } from "./card-fill-wire";
import { judgedTop, type CardTabState } from "./card-form-state";
import { namedCards } from "./card-name";
import { confirmFills } from "./card-section";
import type { CardAccount } from "./card-verify";
import type { DetailOwner } from "./details";
import type { PauseState } from "./pause";

// The card a card verification form gets when the person chose none for the login (ADR
// 0035, second card amendment of 2026-12-25): the site's default card, else the one card
// the names decide on the device (`card-name.ts`), else the one the AI chooses by the
// names alone. Nothing here fills a page or reads a card's value.

/** What became of the choices made for each login, and the AI's answers, on this device only. */
export const CARD_PICKS_KEY = "pateat.card-picks.v1";
/** Logins, tried logins and answers kept at most, each; the oldest goes first. */
export const CARD_PICKS_LIMIT = 1_000;
/** How often the values of a card the AI chose are given for a login that keeps none, at most. */
export const CARD_TRIES_LIMIT = 2;
/** The questions to the AI asked of each document and path, until the browser closes. */
export const CARD_ASKS_KEY = "session:pateat.card-choice-asks.v1";
/** Those questions kept at most; the oldest goes first. */
export const CARD_ASKS_LIMIT = 256;

const digestSchema = v.pipe(v.string(), v.regex(/^[0-9a-f]{64}$/u));
const itemIdSchema = v.pipe(v.string(), v.minLength(1), v.maxLength(128));
const answerSchema = v.strictObject({
  key: digestSchema,
  /** The chosen card's item, or null when the AI chose none. */
  itemId: v.nullable(itemIdSchema),
});
type Answer = v.InferOutput<typeof answerSchema>;
/** What a login was given by a guess: a card chosen without the person. */
const guessSchema = v.strictObject({
  key: digestSchema,
  /** The card item of each try, written before the page got its values. */
  tried: v.pipe(v.array(itemIdSchema), v.maxLength(CARD_TRIES_LIMIT)),
  /** The guessed card that became the login's links, and what chose it. */
  linked: v.optional(v.strictObject({ itemId: itemIdSchema, by: cardPickedBySchema })),
});
type Guess = v.InferOutput<typeof guessSchema>;
type Picks = { closed: string[]; guesses: Guess[]; answers: Answer[] };
const picksSchema = v.object({
  closed: v.array(v.unknown()),
  guesses: v.array(v.unknown()),
  answers: v.array(v.unknown()),
});

async function digestOf(value: unknown): Promise<string> {
  const bytes = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(JSON.stringify(value)),
  );
  return [...new Uint8Array(bytes)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}
const ownerParts = ({ origin, provider, server, userId, itemId }: DetailOwner) => [
  origin,
  provider,
  server,
  userId,
  itemId,
];

/**
 * What this device keeps of the automatic choice, by digests, so it holds no name and no
 * site: read once, written in order. A login whose record cannot be read counts as closed.
 */
function createPicksStore(record: TrustedRecord<unknown>) {
  const entries = <T>(schema: v.GenericSchema<unknown, T>, list: readonly unknown[]) =>
    list.flatMap((entry) => {
      const parsed = v.safeParse(schema, entry);
      return parsed.success ? [parsed.output] : [];
    });
  let loading: Promise<Picks> | undefined;
  const load = () =>
    (loading ??= record.read().then(
      (stored) => {
        const parsed = v.safeParse(picksSchema, stored);
        return parsed.success
          ? {
              closed: entries(digestSchema, parsed.output.closed),
              guesses: entries(guessSchema, parsed.output.guesses),
              answers: entries(answerSchema, parsed.output.answers),
            }
          : { closed: [], guesses: [], answers: [] };
      },
      (error: unknown) => {
        // Read again the next time.
        loading = undefined;
        throw error;
      },
    ));
  let writes: Promise<unknown> = Promise.resolve();
  const save = (picks: Picks): Promise<void> => {
    picks.closed.splice(0, picks.closed.length - CARD_PICKS_LIMIT);
    picks.guesses.splice(0, picks.guesses.length - CARD_PICKS_LIMIT);
    picks.answers.splice(0, picks.answers.length - CARD_PICKS_LIMIT);
    const write = writes.then(() => record.write(structuredClone(picks)));
    writes = write.catch(() => undefined);
    return write;
  };
  /** Reads the record for a login; `fallback` when it cannot be read. */
  const read = async <T>(
    owner: DetailOwner,
    of: (picks: Picks, key: string) => T,
    fallback: T,
  ): Promise<T> => {
    const key = await digestOf(ownerParts(owner));
    return load().then(
      (picks) => of(picks, key),
      () => fallback,
    );
  };
  /**
   * Changes the record for a login in one step, so no other tab's change comes between, and
   * writes it unless `change` answers false. Resolves false when it could not be written;
   * the running worker keeps the change all the same.
   */
  const write = async (
    owner: DetailOwner,
    change: (picks: Picks, key: string) => boolean,
  ): Promise<boolean> => {
    const key = await digestOf(ownerParts(owner));
    try {
      const picks = await load();
      if (change(picks, key)) await save(picks);
      return true;
    } catch {
      return false;
    }
  };
  const guessOf = (picks: Picks, key: string) => picks.guesses.find((guess) => guess.key === key);
  /** Puts `guess` in the place of the login's last one, as the latest, or takes that away. */
  const put = (picks: Picks, key: string, guess?: Guess) => {
    picks.guesses = [
      ...picks.guesses.filter((other) => other.key !== key),
      ...(guess ? [guess] : []),
    ];
  };
  /** Ends the choice for a login; its guess is forgotten too unless it `stays`. */
  const end = (owner: DetailOwner, stays: (guess: Guess) => boolean) =>
    write(owner, (picks, key) => {
      const guess = guessOf(picks, key);
      const closed = picks.closed.includes(key);
      const forget = guess !== undefined && !stays(guess);
      if (!closed) picks.closed.push(key);
      if (forget) put(picks, key);
      return !closed || forget;
    });
  const open = (owner: DetailOwner) =>
    read(owner, (picks, key) => !picks.closed.includes(key), false);
  return {
    open,
    /** Whether the AI may still choose a card: the choice is open and a try is left. */
    left: (owner: DetailOwner) =>
      read(
        owner,
        (picks, key) =>
          !picks.closed.includes(key) &&
          (guessOf(picks, key)?.tried.length ?? 0) < CARD_TRIES_LIMIT,
        false,
      ),
    /**
     * Whether the card's values may be given now, asked right before: while the choice is
     * open. A card the AI chose takes one of the login's tries too: false when none is left
     * or it could not be written. Two tabs never take the same one. The site's default card
     * and the one card the names decide need none (owner, 2026-12-26).
     */
    async take(owner: DetailOwner, itemId: string, by: CardPickedBy | undefined): Promise<boolean> {
      if (by === "site-default" || by === "name") return open(owner);
      let taken = false as boolean;
      const written = await write(owner, (picks, key) => {
        const guess = guessOf(picks, key);
        const tried = guess?.tried ?? [];
        taken = !picks.closed.includes(key) && tried.length < CARD_TRIES_LIMIT;
        if (taken) put(picks, key, { ...guess, key, tried: [...tried, itemId] });
        return taken;
      });
      // The person may have stopped it, or the site refused it elsewhere, during the write.
      return written && taken && (await open(owner));
    },
    /**
     * Keeps that the card about to become the login's links came from a guess, before they
     * are written; false when the choice ended or it could not be kept.
     */
    async mark(owner: DetailOwner, itemId: string, by: CardPickedBy): Promise<boolean> {
      let marked = false as boolean;
      const written = await write(owner, (picks, key) => {
        marked = !picks.closed.includes(key);
        if (marked)
          put(picks, key, { key, tried: guessOf(picks, key)?.tried ?? [], linked: { itemId, by } });
        return marked;
      });
      return written && marked;
    },
    /** What chose the login's linked card, when it came from a guess of this device. */
    guessed: (owner: DetailOwner, itemId: string): Promise<CardPickedBy | undefined> =>
      read(
        owner,
        (picks, key) => {
          const linked = guessOf(picks, key)?.linked;
          return linked?.itemId === itemId ? linked.by : undefined;
        },
        undefined,
      ),
    /**
     * The login has links: no card is chosen for it any more. That they came from a guess
     * stays kept, unless they name another card than the guess did; `itemId` is left out
     * while they name none the device can use.
     */
    linked: (owner: DetailOwner, itemId?: string): Promise<boolean> =>
      end(
        owner,
        ({ linked }) => linked !== undefined && (itemId === undefined || linked.itemId === itemId),
      ),
    /**
     * The person chose or stopped a card, or the site refused the guess: no card is chosen
     * for the login any more, and none it has counts as a guess.
     */
    close: (owner: DetailOwner): Promise<boolean> => end(owner, () => false),
    /** The kept answer's item, null for an abstention, undefined when none is kept. */
    answer: async (key: string): Promise<string | null | undefined> =>
      (await load()).answers.find((entry) => entry.key === key)?.itemId,
    async keep(answer: Answer): Promise<void> {
      const picks = await load();
      picks.answers.push(answer);
      await save(picks);
    },
  };
}

/**
 * Which documents and paths a question was asked for, by digests, kept in the session before
 * it is asked: a worker stopped meanwhile does not ask it for them again. An answer kept
 * comes first, so this decides only where none came.
 */
function createAsks(store: SessionValue) {
  const loaded = store.getValue().then(
    (stored) => {
      const parsed = v.safeParse(v.array(digestSchema), stored);
      return parsed.success ? parsed.output : [];
    },
    (): string[] => [],
  );
  return {
    /** Whether the question is new for the document and path; it is no more after this. */
    async first(question: string, documentId: string | undefined, page: string): Promise<boolean> {
      const look = await digestOf([question, documentId, page]);
      const asks = await loaded;
      if (asks.includes(look)) return false;
      asks.push(look);
      asks.splice(0, asks.length - CARD_ASKS_LIMIT);
      // The running worker keeps it all the same.
      await store.setValue([...asks]).catch(() => undefined);
      return true;
    },
  };
}

/**
 * Whether the judged page asks for nothing of a card any more: its top document was judged,
 * and shows neither a card verification form nor any other card input of its own.
 */
export function asksNoCard(state: CardTabState): boolean {
  const top = state.documents.find((entry) => entry.document === "top");
  return (
    !state.pending &&
    !state.verifies &&
    (top?.judgement.outcome === "abstained" || judgedTop(state)?.details.length === 0)
  );
}

/** How a choice ended: the card, if one was chosen, why, and how long the AI took. */
type Found = { itemId?: string; reason: string; ms?: number };

/** A card item of the login's vault account, and whether it may be filled unasked now. */
type Offered = { itemId: string; name: string; usable: boolean };

/**
 * The card items of a connection. One the device may not use now, that asks for the master
 * password, or that lacks an expiry date or security code is no card to fill, but still
 * counts where names are compared: an ambiguous name decides nothing.
 */
function offeredCards(
  settings: LocalSettings,
  catalog: VaultCatalog,
  connection: VaultCatalog["connections"][number],
): Offered[] {
  return connection.items
    .filter((item) => item.fields.some((field) => field.id === "card.number"))
    .map((item) => {
      const eligibility = getItemEligibility(settings, catalog, connection.id, item.id);
      return {
        itemId: item.id,
        name: item.label,
        usable:
          !item.inactive &&
          !item.reprompt &&
          !connection.quarantinedItemIds?.includes(item.id) &&
          eligibility.eligible &&
          ["card.expMonth", "card.expYear", "card.code"].every(
            (id) =>
              eligibility.fieldIds.includes(id) &&
              item.fields.some((field) => field.id === id && !field.empty),
          ),
      };
    });
}

/**
 * Chooses a card for a login's card verification form without the person. `choose` answers
 * none once a card was ever kept, stopped or refused for that login and origin (`linked`,
 * `close`). The AI chooses none either once {@link CARD_TRIES_LIMIT} were given there
 * (`take`), nor in a tab where no login ran.
 */
export function createCardPicker(options: {
  record: TrustedRecord<unknown>;
  asks: SessionValue;
  settings: { handle(value: unknown): Promise<SettingsResponse> };
  /** What pauses automatic login of the page (`pauseOf`, ADR 0062). */
  pause(
    live: { url: string; incognito?: boolean | undefined },
    kinds: { private?: false },
  ): Promise<PauseState | undefined>;
  tab(tabId: number): Promise<{ incognito?: boolean | undefined } | undefined>;
  /** Asks the AI, on the paths of the card judgement (`service/card-choice.ts`). */
  ask(request: CardChoiceRequest): Promise<CardChoiceOutcome>;
  report(line: CardFillLine): void;
  now?(): number;
}) {
  const { now = Date.now } = options;
  const store = createPicksStore(options.record);
  const asks = createAsks(options.asks);
  /** Questions under way, so two tabs that show the same form ask once. */
  const calls = new Map<string, Promise<Found>>();

  /** Whether the names may leave the device for this page: the card judgement's conditions. */
  async function mayAsk(tabId: number, page: string, settings: LocalSettings): Promise<boolean> {
    if (
      URL.parse(page)?.protocol !== "https:" ||
      isSiteExcluded(settings, page) ||
      !isSiteAllowed(settings, page) ||
      !confirmFills(settings, page) ||
      resolvePagePermission(settings, page, "personal-details")?.permission === "off"
    )
      return false;
    try {
      const { incognito } = (await options.tab(tabId)) ?? {};
      return (await options.pause({ url: page, incognito }, {})) === undefined;
    } catch {
      return false;
    }
  }

  /** The card the AI chooses by the names of the usable cards, kept once it answered. */
  async function asked(
    tabId: number,
    state: CardTabState,
    account: CardAccount,
    settings: LocalSettings,
    cards: readonly Offered[],
  ): Promise<Found> {
    const { page, documentId } = state.top;
    const login = maskedItemName(account.label);
    const sent = cards
      .filter((card) => card.usable)
      .map(({ itemId, name }) => ({ itemId, name: maskedItemName(name) }))
      .filter((card) => card.name)
      .toSorted((a, b) => (`${a.name} ${a.itemId}` < `${b.name} ${b.itemId}` ? -1 : 1));
    if (!login || !sent.length) return { reason: "no-card" };
    if (sent.length > MAX_CARD_CHOICES) return { reason: "too-many" };
    const key = await digestOf([ownerParts(account.owner), login, sent]);
    const before = async (): Promise<Found | undefined> => {
      const kept = await store.answer(key);
      if (kept === undefined) return undefined;
      return kept === null ? { reason: "abstained-before" } : { itemId: kept, reason: "kept" };
    };
    const question = async (): Promise<Found> => {
      // Another tab may have had the answer since it was read above.
      const kept = await before();
      if (kept) return kept;
      if (!(await asks.first(key, documentId, page))) return { reason: "failed-before" };
      const started = now();
      const outcome = await options
        .ask({
          version: 1,
          origin: account.owner.origin,
          login,
          cards: sent.map(({ name }, at) => ({ id: `c${at + 1}`, name })),
        })
        .catch((): CardChoiceOutcome => ({ outcome: "failed", reason: "unexpected-response" }));
      const ms = now() - started;
      if (outcome.outcome !== "chosen" && outcome.outcome !== "abstained")
        return { reason: outcome.reason, ms };
      const card =
        outcome.outcome === "chosen"
          ? sent.find((_, at) => `c${at + 1}` === outcome.card)
          : undefined;
      // Two cards of one name are told apart by nothing the AI saw.
      const twin = card && sent.some((other) => other !== card && other.name === card.name);
      const itemId = card && !twin ? card.itemId : null;
      await store.keep({ key, itemId }).catch(() => undefined);
      if (itemId !== null) return { itemId, reason: "chosen", ms };
      return { reason: outcome.outcome === "abstained" ? outcome.reason : "ambiguous", ms };
    };
    const kept = await before();
    if (kept) return kept;
    if (!(await mayAsk(tabId, page, settings))) return { reason: "not-allowed" };
    return calls.getOrInsertComputed(key, () => question().finally(() => calls.delete(key)));
  }

  return {
    open: store.open,
    take: store.take,
    mark: store.mark,
    guessed: store.guessed,
    linked: store.linked,
    close: store.close,
    /**
     * The card for the login's form on the tab's page, or none. A default card the person
     * set for the site decides before any name; one that cannot be filled now, or is of
     * another vault account than the login, decides for none, and so does a name that
     * holds such a card: the AI is not asked then. A name that may be another company's
     * (`other`) decides nothing, and the AI is asked.
     */
    async choose(
      tabId: number,
      state: CardTabState,
      account: CardAccount,
    ): Promise<{ connectionId: string; itemId: string; by: CardPickedBy } | undefined> {
      const { owner, connectionId } = account;
      if (!(await store.open(owner))) return undefined;
      const response = await options.settings
        .handle({ version: 1, type: "settings.get" })
        .catch(() => undefined);
      if (!response?.ok) return undefined;
      const { catalog } = response;
      const { settings } = response.snapshot;
      const connection = catalog.connections.find((entry) => entry.id === connectionId);
      if (!connection || connection.state === "locked" || connection.state === "unavailable")
        return undefined;
      const cards = offeredCards(settings, catalog, connection);
      if (!cards.length) return undefined;
      const answer = (by: CardPickedBy, found: Found) => {
        // A name that decided is named by the fill's own line.
        if (found.itemId === undefined || found.ms !== undefined)
          options.report({
            tabId,
            origin: owner.origin,
            outcome: found.itemId === undefined ? "not-picked" : "picked",
            reason: found.reason,
            via: "auto",
            by,
            ...(found.ms === undefined ? {} : { ms: found.ms }),
          });
        return found.itemId === undefined ? undefined : { connectionId, itemId: found.itemId, by };
      };
      const only = (card: Offered | undefined) =>
        card?.usable ? { itemId: card.itemId, reason: "chosen" } : { reason: "unusable" };
      const site = cardDefaultSite(owner.origin);
      const preset = settings.cardSiteDefaults?.find((entry) => entry.site === site);
      if (preset) {
        const mapped = siteDefaultConnection(preset, catalog);
        const here = mapped.ok && mapped.connectionId === connectionId;
        return answer(
          "site-default",
          only(here ? cards.find((card) => card.itemId === preset.itemId) : undefined),
        );
      }
      const named = namedCards({
        origin: owner.origin,
        login: account.label,
        cards: cards.map((card) => card.name),
      }).map(({ at, other }) => ({ card: cards[at]!, other }));
      const own = named.filter(({ other }) => !other).map(({ card }) => card);
      const alone = named.length === 1 ? own[0] : undefined;
      if (alone || own.some((card) => !card.usable)) return answer("name", only(alone));
      // The AI's choice is less sure than a name that decides, so it is held to more.
      if (account.loginId === undefined || !(await store.left(owner))) return undefined;
      return answer("ai", await asked(tabId, state, account, settings, cards));
    },
  };
}
export type CardPicker = ReturnType<typeof createCardPicker>;
