import { detailLinkSchema, sameDetailOwner } from "@pateat/contracts";
import { registrableSite } from "@pateat/contracts/site";
import * as v from "valibot";
import type { Browser } from "wxt/browser";
import type { CardFillAuto, CardFillHeld } from "./card-fill";
import {
  cardFillChangedSchema,
  cardFillSubmittedSchema,
  cardPickedBySchema,
  cardUnlinkRequestSchema,
  type CardFillRequest,
  type CardFillResponse,
  type CardPickedBy,
  type CardRemembered,
  type CardUnlinkResponse,
} from "./card-fill-wire";
import type { CardFillLine } from "./card-deliver";
import { cardPageSchema } from "./card-form-wire";
import { asksNoCard, type CardPicker } from "./card-pick";
import { CARD_PAGE_MAX, cardStatePage, judgedTop, type CardTabState } from "./card-form-state";
import type { DetailOwner } from "./details";

// The card kept for a login's card verification form (ADR 0035 amendment of 2026-12-25,
// owner 12:08 UTC, "Automatic after choosing once"): a page of a card issuer that asks,
// once signed in, for the expiry date and the security code of a card it knows. The person
// chooses the card once in the popup; from then on the two values go in by themselves,
// the card's number is never read and nothing is pressed. The choice is ADR 0061's detail
// links, by page origin and login item, so two logins of one issuer keep a card each.
// What is kept here is only which documents were filled and what became of them. Where the
// person chose none yet, a card is chosen by its name (`card-pick.ts`, second amendment of
// that day), and is kept as the login's once the site took its values. One the AI chose is
// given at most twice before that, and any ends for good once the site asks again.

/** Each tab's last fills of card verification forms, until the browser closes. */
export const CARD_VERIFIES_KEY = "session:pateat.card-verifies.v1";
/** Tabs kept at most; the one filled longest ago goes first. */
export const CARD_VERIFIES_LIMIT = 100;
/** Documents and paths of a tab kept as filled at most; the oldest goes first. */
const TRIED_LIMIT = 32;
/** Pages kept since a fill: one other than the form's says it was no next page. */
const SINCE_LIMIT = 4;

/** A card item on this device. */
type Card = { connectionId: string; itemId: string };

/**
 * The login a card verification form belongs to, as its runtime finds it: the tab's confirmed
 * one, or the one the page is signed in with in a tab where none ran (2026-12-26).
 */
export type CardAccount = {
  /** The ID of the tab's confirmed login; none where no login of the page's origin ran. */
  loginId?: string;
  /** Whose links the page reads: its origin and the login item's vault account and ID. */
  owner: DetailOwner;
  /** The login item's vault connection on this device, and its label, for the popup only. */
  connectionId: string;
  label: string;
  /** The one card both links name, when the device may use it and the site did not refuse it. */
  linked?: Card | undefined;
  /** A link for either value is saved, or its removal not written yet, usable or not. */
  chosen?: true;
};

/** What the login's runtime knows and keeps for a card verification form (`card-account.ts`). */
export type CardLogin = {
  /** The login that the tab's `page` (origin and path) belongs to, if one is known. */
  account(tabId: number, page: string): Promise<CardAccount | undefined>;
  /** Whether no login, confirmation fill, account switch or press of the person holds the tab. */
  free(tabId: number, documentId: string, account: CardAccount): boolean;
  /**
   * Keeps `itemId` as the owner's card for both details. A `guessed` one is written only
   * while the owner has no card link at the time of the write, else it is `taken`.
   */
  link(
    owner: DetailOwner,
    itemId: string,
    guessed?: true,
  ): Promise<"saved" | "unchanged" | "busy" | "failed" | "taken">;
  /**
   * Forgets the owner's card: at once and also when the write fails when the site `refused`
   * it, and then only while the links still name `itemId`.
   */
  unlink(
    owner: DetailOwner,
    refused?: { itemId: string },
  ): Promise<"saved" | "unchanged" | "busy" | "failed">;
};

/** What the popup's section shows about a card verification form. */
export type CardVerifyView = {
  login?: string;
  linked?: Card;
  filled?: true;
  /** With `filled`: the item that gave the paying bank account's last four digits, if any. */
  account?: Card;
  refused?: true;
  /** What chose `linked` when the person did not. */
  picked?: CardPickedBy;
};

/** What a fill of a card verification form asks and tells (`card-fill.ts`). */
export type CardVerifyHooks = {
  section(tabId: number, state: CardTabState): Promise<CardVerifyView>;
  /**
   * Keeps that the document and path are being filled with `card`; false for an automatic
   * fill of ones filled before, or when it could not be kept.
   */
  begin(fill: {
    tabId: number;
    documentId: string;
    page: string;
    fillId: string;
    card: Card;
    account?: Card | undefined;
    auto: boolean;
    /** What chose the card, when no person did. */
    by?: CardPickedBy | undefined;
  }): Promise<boolean>;
  /**
   * The document is about to be given the values: from here on they count as sent for the
   * page's site and login, as no page need show that it sends them. False when that could
   * not be kept for an automatic fill, which then gives none, and when a guess may
   * not be given any more (`take` in `card-pick.ts`).
   */
  granted(fill: { tabId: number; fillId: string; auto: boolean }): Promise<boolean>;
  /** The page kept the values: until then nothing says that they are in it. */
  filled(fill: { tabId: number; fillId: string }): Promise<void>;
  /** The person's fill went in: keeps its card for the tab's login, or says why not. */
  remember(fill: {
    tabId: number;
    state: CardTabState;
    fillId: string;
    card: Card;
    payment: boolean;
  }): Promise<CardRemembered>;
};

const id = v.pipe(v.string(), v.minLength(1), v.maxLength(128));
const pageSchema = v.pipe(v.string(), v.minLength(1), v.maxLength(CARD_PAGE_MAX));
const entrySchema = v.strictObject({
  tabId: v.pipe(v.number(), v.integer(), v.minValue(0)),
  documentId: id,
  /** The page's origin and path, as the tab's card state names it. */
  page: pageSchema,
  fillId: v.pipe(v.string(), v.uuid()),
  card: v.strictObject({ connectionId: id, itemId: id }),
  /** The item that gave the paying bank account's last four digits (`card-account-digits.ts`). */
  account: v.optional(v.strictObject({ connectionId: id, itemId: id })),
  /** Whose links the fill's card is of, once known. */
  owner: v.optional(v.pick(detailLinkSchema, ["origin", "provider", "server", "userId", "itemId"])),
  /** The tab's confirmed login the page was filled for; none where only the page told it. */
  loginId: v.optional(id),
  /**
   * The document was given the values. What the tab showed since, or since they were
   * submitted: its other top documents, by ID, and the other pages (origin and path) its
   * URL moved to; a change of the query or the fragment is none.
   */
  since: v.optional(
    v.strictObject({
      documents: v.pipe(v.array(id), v.maxLength(SINCE_LIMIT)),
      pages: v.pipe(v.array(pageSchema), v.maxLength(SINCE_LIMIT)),
      /** The tab's URL is the filled page's again, after one of `pages`. */
      back: v.optional(v.literal(true)),
    }),
  ),
  /** The values went in and stayed; a page that changed meanwhile has them taken back. */
  filled: v.optional(v.literal(true)),
  /** The filled values were seen submitted. */
  submitted: v.optional(v.literal(true)),
  /** After that the document itself moved on to another page without the form. */
  left: v.optional(v.literal(true)),
  /** The site asked again after the submission. */
  refused: v.optional(v.literal(true)),
  /**
   * The refused card's links are gone. The same card kept for the login after that is a
   * new choice, as in another tab once the vault's card was corrected, and stays.
   */
  forgotten: v.optional(v.literal(true)),
  /** What chose the card when the person did not, until they choose or stop one. */
  picked: v.optional(cardPickedBySchema),
  /** The card was no link of the login: whether its values may be given is the guess's rule. */
  guess: v.optional(v.literal(true)),
  /** Documents and paths of the tab that were filled, the latest last. */
  tried: v.pipe(v.array(v.string()), v.maxLength(TRIED_LIMIT)),
  /**
   * The sites, each with the login item the page belonged to where it was known, whose
   * form was given the values in the tab, the latest last: they may have been sent unseen
   * and refused, so only the person fills a form of theirs that comes there later, until a
   * new login of that item is confirmed in the tab (owner, 2026-12-26). One entry is kept
   * for each `loginId`, the login they were given for.
   */
  sent: v.pipe(
    v.array(v.strictObject({ site: pageSchema, itemId: v.optional(id), loginId: v.optional(id) })),
    v.maxLength(TRIED_LIMIT),
  ),
});
type Entry = v.InferOutput<typeof entrySchema>;

/** A page's registrable domain, or its origin where it has none. */
function siteOf(page: string): string | undefined {
  const origin = URL.parse(page)?.origin;
  return origin && (registrableSite(origin) ?? origin);
}

/** What a page after the fill's says of it is read: the next one says nothing more. */
function endWatch(entry: Entry): void {
  delete entry.since;
  delete entry.submitted;
  delete entry.left;
}

const triedKey = (documentId: string, page: string) => JSON.stringify([documentId, page]);

/**
 * Fills a card verification form with the card kept for the tab's login, keeps the
 * person's choice, and forgets it once the site refuses it. `fill` is the popup's
 * **Fill** marked as automatic, with every check it makes; `state` the tab's card state.
 */
export function createCardVerify(options: {
  store: { getValue(): Promise<unknown>; setValue(value: unknown): Promise<void> };
  login: CardLogin;
  state(tabId: number, documentId?: string): Promise<CardTabState | undefined>;
  fill(request: CardFillRequest, marker: CardFillAuto): Promise<CardFillResponse | CardFillHeld>;
  report(line: CardFillLine): void;
  /** Chooses a card where the person chose none for the login (`card-pick.ts`). */
  pick?: CardPicker;
  /** Asks the tab's top document whether it shows a card hint, answered by `card.page`. */
  ask?(tabId: number): Promise<unknown>;
}) {
  const { login, pick } = options;
  const tabs = new Map<number, Entry>();
  const loaded = (async () => {
    const stored: unknown = await options.store.getValue().catch(() => undefined);
    if (!Array.isArray(stored)) return;
    for (const raw of stored.slice(-CARD_VERIFIES_LIMIT)) {
      const parsed = v.safeParse(entrySchema, raw);
      if (parsed.success) tabs.set(parsed.output.tabId, parsed.output);
    }
  })();
  let writes: Promise<unknown> = Promise.resolve();
  /** Keeps `tabs` in the session, in order; rejects when that write failed. */
  const save = (): Promise<void> => {
    for (const old of tabs.keys()) {
      if (tabs.size <= CARD_VERIFIES_LIMIT) break;
      tabs.delete(old);
    }
    const write = writes.then(() => options.store.setValue([...tabs.values()]));
    writes = write.catch(() => undefined);
    return write;
  };
  const saveQuietly = () => save().catch(() => undefined);
  /** The entry of the document that a filled top document's message about `fillId` names. */
  const entryOf = (fillId: string, sender: Browser.runtime.MessageSender): Entry | undefined => {
    const entry = sender.tab?.id === undefined ? undefined : tabs.get(sender.tab.id);
    return entry?.fillId === fillId &&
      sender.frameId === 0 &&
      sender.documentId === entry.documentId
      ? entry
      : undefined;
  };

  /** Each tab's automatic work, one after another. */
  const work = new Map<number, Promise<void>>();
  const queued = (tabId: number, job: () => Promise<void>): Promise<void> => {
    const run = (work.get(tabId) ?? Promise.resolve())
      .then(job)
      .catch(() => undefined)
      .finally(() => {
        if (work.get(tabId) === run) work.delete(tabId);
      });
    work.set(tabId, run);
    return run;
  };

  /**
   * The next page `page` of the tab asks for no card: the site took the values, so a card
   * chosen without the person becomes the login's, unless one was kept, stopped or refused
   * for it meanwhile. That it is a guess is kept before the link, so a wrong one is never
   * taken for the person's choice. A write that failed, as while a login runs, is made at a
   * later page.
   */
  async function keepPicked(tabId: number, page: string | undefined): Promise<void> {
    const entry = tabs.get(tabId);
    const owner = entry?.owner;
    if (!pick || !entry?.picked || !entry.guess || !entry.submitted || !owner) return;
    if (!page || siteOf(page) !== siteOf(entry.page)) return;
    const now = await login.account(tabId, entry.page);
    if (!now || now.linked || now.chosen || !sameDetailOwner(now.owner, owner)) return;
    const { itemId } = entry.card;
    if (!(await pick.mark(owner, itemId, entry.picked))) return;
    if (tabs.get(tabId) !== entry || !entry.submitted) return;
    const written = await login.link(owner, itemId, true);
    // A card kept meanwhile, as by a sync, is no guess of this device.
    if (written === "taken") await pick.close(owner);
    if (written !== "saved") return;
    await pick.linked(owner, itemId);
    if (entry.refused) await login.unlink(owner, { itemId });
  }

  /** The person chose or stopped a card for the login: no card it has counts as a guess. */
  async function endGuess(owner: DetailOwner): Promise<boolean> {
    for (const entry of tabs.values())
      if (entry.owner && sameDetailOwner(entry.owner, owner)) delete entry.picked;
    await saveQuietly();
    return (await pick?.close(owner)) ?? true;
  }

  /** Removes the links of the entry's refused card for `owner`, once. */
  async function unlinkRefused(entry: Entry, owner: DetailOwner): Promise<void> {
    // Ends the choice first; a guess stays one until its links are gone.
    await pick?.linked(owner);
    if (entry.forgotten) return;
    const written = await login
      .unlink(owner, { itemId: entry.card.itemId })
      .catch(() => "failed" as const);
    if (written !== "saved" && written !== "unchanged") return;
    entry.forgotten = true;
    await pick?.close(owner);
    await saveQuietly();
  }

  /**
   * Removes the links of a refused card, for the login the page belongs to. Where none was
   * known while it was filled it is looked up now, and again once one is confirmed.
   */
  async function forget(entry: Entry): Promise<void> {
    if (!entry.owner) {
      const account = await login.account(entry.tabId, entry.page).catch(() => undefined);
      if (!account) return;
      entry.owner = account.owner;
      await saveQuietly();
    }
    await unlinkRefused(entry, entry.owner);
  }

  /** The site refused the entry's card: its links go at once, and the popup asks again. */
  async function refuse(entry: Entry, reason: "asked-again" | "in-place"): Promise<void> {
    if (entry.refused) return;
    entry.refused = true;
    endWatch(entry);
    options.report({
      tabId: entry.tabId,
      origin: URL.parse(entry.page)?.origin,
      outcome: "refused",
      reason,
    });
    await Promise.all([saveQuietly(), forget(entry)]);
  }

  /** Keeps that the entry's site has its values, for the login they were filled for. */
  function markSent(entry: Entry): void {
    const site = siteOf(entry.page);
    if (!site) return;
    const itemId = entry.owner?.itemId;
    const { loginId } = entry;
    entry.sent = [
      ...entry.sent.filter(
        (sent) => sent.site !== site || sent.itemId !== itemId || sent.loginId !== loginId,
      ),
      {
        site,
        ...(itemId === undefined ? {} : { itemId }),
        ...(loginId === undefined ? {} : { loginId }),
      },
    ].slice(-TRIED_LIMIT);
  }

  /**
   * Whether the page's site was given values for `now` in the entry's tab: for this very
   * login, so not once a new one is confirmed there. Where the tab's login is not known,
   * any values its item's page was given count, and those of an unknown item always do.
   */
  const wasSent = (entry: Entry, page: string, now: CardAccount) =>
    entry.sent.some(
      ({ site, itemId, loginId }) =>
        site === siteOf(page) &&
        (itemId === undefined ||
          (itemId === now.owner.itemId && (now.loginId === undefined || loginId === now.loginId))),
    );

  /**
   * Reads what a page that shows a card verification form says of the last one submitted:
   * the site refused the values when the tab's next document asks for them again, or the
   * same document does on the next path. After another page between, as a page that says
   * the request is being processed, an error page or one a single-page site moved on to, it
   * says nothing for sure: the card stays, and only the person fills the form (`wasSent`).
   * So it does without a submission seen, which may be a reload. A guess has less to say for
   * it: once submitted, the login's form coming back in the tab refuses it, whatever page
   * was between. A form shown for another login than the one submitted for refuses only a
   * card the AI chose. Where the values were given for a confirmed login, nothing is read of
   * any other card while the tab has none, as before a new one is confirmed; but a guess that
   * the form came back for is not kept either.
   */
  async function readRefusal(entry: Entry, state: CardTabState): Promise<void> {
    const { since, submitted } = entry;
    const { documentId, page } = state.top;
    if (!since || !submitted) return;
    if (entry.documentId === documentId && entry.page === page && !(entry.picked && since.back))
      return;
    /** Whether `now` is the login submitted for; undefined while that cannot be told. */
    const sameLogin = (now: CardAccount | undefined) =>
      entry.loginId !== undefined && now?.loginId === undefined
        ? undefined
        : now?.loginId === entry.loginId;
    if (entry.picked) {
      if (siteOf(entry.page) !== siteOf(page)) return;
      const { owner } = entry;
      const now = await login.account(entry.tabId, page);
      // The form of another login of the site, once that is known, says nothing of this
      // one's card; where none is known, the AI's guess is refused to be safe.
      if (now && owner && !sameDetailOwner({ ...now.owner, origin: owner.origin }, owner)) return;
      if (entry.picked === "ai") return refuse(entry, "asked-again");
      const same = now && sameLogin(now);
      if (same) return refuse(entry, "asked-again");
      if (same === undefined) delete entry.guess;
      else endWatch(entry);
      return saveQuietly();
    }
    const between =
      entry.documentId === documentId
        ? since.pages.some((shown) => shown !== page)
        : entry.left === true || since.documents.some((shown) => shown !== documentId);
    if (!between && siteOf(entry.page) === siteOf(page)) {
      // Values given in a tab without a login may be of the one confirmed only now.
      const same = entry.loginId === undefined || sameLogin(await login.account(entry.tabId, page));
      if (same === undefined) return;
      if (same) return refuse(entry, "asked-again");
    }
    endWatch(entry);
    await saveQuietly();
  }

  async function fillLinked(tabId: number): Promise<void> {
    await loaded;
    const refusedBefore = tabs.get(tabId);
    // The login may be confirmed only now, on whichever page the tab shows.
    if (refusedBefore?.refused && !refusedBefore.owner) await forget(refusedBefore);
    const state = await options.state(tabId);
    const documentId = state?.top.documentId;
    const entry = tabs.get(tabId);
    if (state && documentId !== entry?.documentId && asksNoCard(state))
      await keepPicked(tabId, state.top.page);
    if (!state?.verifies || state.pending || state.blocked !== undefined || !documentId) return;
    if (entry) await readRefusal(entry, state);
    if (entry?.tried.includes(triedKey(documentId, state.top.page))) return;
    if (judgedTop(state)?.purpose !== "verification") return;
    const { page } = state.top;
    const account = await login.account(tabId, page);
    if (!account || !login.free(tabId, documentId, account)) return;
    const { linked } = account;
    // A card kept for the login once is the person's to change, also where it is gone since.
    if (linked || account.chosen) await pick?.linked(account.owner, linked?.itemId);
    if (!linked && account.chosen) return;
    // The write that forgets a refused card may have failed, as before a worker restart.
    const last = tabs.get(tabId);
    if (
      last?.refused &&
      !last.forgotten &&
      last.card.itemId === linked?.itemId &&
      last.owner &&
      sameDetailOwner(last.owner, account.owner)
    ) {
      await unlinkRefused(last, account.owner);
      return;
    }
    if (last && wasSent(last, page, account)) return;
    const { by, ...card } = linked
      ? { ...linked, by: undefined }
      : ((await pick?.choose(tabId, state, account)) ?? { by: undefined });
    if (!("itemId" in card)) return;
    await options.fill(
      { tabId, documentId, ...card },
      {
        via: "auto",
        by,
        async current() {
          const now = await login.account(tabId, page);
          return (
            now !== undefined &&
            now.loginId === account.loginId &&
            sameDetailOwner(now.owner, account.owner) &&
            now.linked?.connectionId === linked?.connectionId &&
            now.linked?.itemId === linked?.itemId &&
            (by === undefined || (!now.chosen && (await pick!.open(now.owner)))) &&
            login.free(tabId, documentId, now)
          );
        },
      },
    );
  }

  const hooks: CardVerifyHooks = {
    async section(tabId, state) {
      await loaded;
      const { documentId, page } = state.top;
      const account = await login.account(tabId, page);
      const entry = tabs.get(tabId);
      const here = entry?.documentId === documentId && entry?.page === page;
      // A card chosen without the person counts as the login's while its values are here.
      const filled =
        here &&
        // Once the page moved on, the form it shows again holds no value of the card.
        entry.filled &&
        entry.since &&
        !entry.since.pages.length;
      const linked =
        account?.linked ??
        (account &&
        filled &&
        entry.picked &&
        entry.owner &&
        sameDetailOwner(entry.owner, account.owner)
          ? entry.card
          : undefined);
      return {
        ...(account ? { login: account.label } : {}),
        ...(linked ? { linked } : {}),
        ...(linked && filled && entry.card.itemId === linked.itemId
          ? {
              filled: true as const,
              ...(entry.picked ? { picked: entry.picked } : {}),
              ...(entry.account ? { account: entry.account } : {}),
            }
          : {}),
        ...(!linked && entry?.refused && siteOf(entry.page) === siteOf(page)
          ? { refused: true as const }
          : {}),
      };
    },
    async begin({ tabId, documentId, page, fillId, card, account: digits, auto, by }) {
      await loaded;
      const before = tabs.get(tabId);
      const key = triedKey(documentId, page);
      if (auto && before?.tried.includes(key)) return false;
      const account = await login.account(tabId, page).catch(() => undefined);
      // A linked card this device once guessed is still one: the person never chose it.
      const picked =
        by ??
        (auto && account?.linked?.itemId === card.itemId
          ? await pick?.guessed(account.owner, card.itemId)
          : undefined);
      // Re-inserted, so the tab filled longest ago stays first.
      tabs.delete(tabId);
      tabs.set(tabId, {
        tabId,
        documentId,
        page,
        fillId,
        card,
        ...(digits ? { account: digits } : {}),
        ...(account ? { owner: account.owner } : {}),
        ...(account?.loginId === undefined ? {} : { loginId: account.loginId }),
        ...(picked ? { picked } : {}),
        ...(by ? { guess: true as const } : {}),
        tried: [...(before?.tried ?? []).filter((tried) => tried !== key), key].slice(-TRIED_LIMIT),
        sent: before?.sent ?? [],
      });
      return save().then(
        () => true,
        // The person's own fill goes on; an automatic one needs its claim.
        () => !auto,
      );
    },
    async granted({ tabId, fillId, auto }) {
      const entry = tabs.get(tabId);
      if (entry?.fillId !== fillId) return !auto;
      const { guess, owner, card, picked } = entry;
      if (guess && !(owner && (await pick?.take(owner, card.itemId, picked)))) return false;
      entry.since = { documents: [], pages: [] };
      markSent(entry);
      return save().then(
        () => true,
        () => !auto,
      );
    },
    async filled({ tabId, fillId }) {
      const entry = tabs.get(tabId);
      if (entry?.fillId !== fillId) return;
      entry.filled = true;
      await saveQuietly();
    },
    async remember({ tabId, state, fillId, card, payment }) {
      const account = await login.account(tabId, state.top.page);
      // The person chose: from here on no card is chosen for them, whatever is kept.
      if (account) await endGuess(account.owner);
      if (payment || judgedTop(state)?.purpose !== "verification") return "payment-page";
      if (!account) return "no-login";
      if (account.connectionId !== card.connectionId) return "other-account";
      const latest = tabs.get(tabId);
      const entry = latest?.fillId === fillId ? latest : undefined;
      // The page may have refused the values before they were kept.
      if (entry?.refused) return "not-saved";
      // The login may have been confirmed only while the card was filled: a refusal removes
      // the links of the login they are kept for.
      if (entry) {
        entry.owner = account.owner;
        if (account.loginId !== undefined) entry.loginId = account.loginId;
        markSent(entry);
        await saveQuietly();
      }
      const written = await login.link(account.owner, card.itemId);
      if (written !== "saved" && written !== "unchanged") return "not-saved";
      if (entry?.refused) {
        await login.unlink(account.owner, { itemId: card.itemId }).catch(() => undefined);
        return "not-saved";
      }
      // A new choice: a removal another tab still owes for the same card is off.
      for (const other of tabs.values())
        if (
          other.refused &&
          other.card.itemId === card.itemId &&
          other.owner &&
          sameDetailOwner(other.owner, account.owner)
        )
          other.forgotten = true;
      await saveQuietly();
      return "saved";
    },
  };

  return {
    hooks,
    /**
     * Fills the tab's card verification form with the card kept for its login, if it shows
     * one and everything allows it: called when a look at the page ends, when a login of
     * the tab is confirmed and when a confirmation fill of it ends.
     */
    fillLinkedCard: (tabId: number): Promise<void> => queued(tabId, () => fillLinked(tabId)),
    /**
     * The `card` area's messages about these forms: a filled document's
     * `card.fill.submitted`, `card.fill.left`, `card.fill.edited` and `card.fill.refused`,
     * and the popup's `card.unlink`; undefined for any other, also for `card.fill.changed`
     * and `card.page`, which it only reads. The caller checks the sender is of the right kind.
     */
    async handle(
      request: unknown,
      sender: Browser.runtime.MessageSender,
    ): Promise<{ handled: true; answer?: CardUnlinkResponse } | undefined> {
      const told = v.safeParse(cardFillSubmittedSchema, request);
      if (told.success) {
        await loaded;
        const entry = entryOf(told.output.fillId, sender);
        if (!entry) return { handled: true };
        if (told.output.type === "card.fill.submitted") {
          if (!entry.refused) {
            entry.since = { documents: [], pages: [] };
            entry.submitted = true;
          }
          await saveQuietly();
        } else if (told.output.type === "card.fill.left") {
          if (entry.submitted) entry.left = true;
          await saveQuietly();
          await queued(entry.tabId, () => keepPicked(entry.tabId, entry.page));
        } else if (told.output.type === "card.fill.edited") {
          // What the site answers from here on is about the person's own values.
          endWatch(entry);
          await saveQuietly();
        } else if (entry.submitted) await refuse(entry, "in-place");
        return { handled: true };
      }
      const changed = v.safeParse(cardFillChangedSchema, request);
      if (changed.success) {
        await loaded;
        // The document took its values back: the popup names no card as filled.
        const entry = entryOf(changed.output.fillId, sender);
        if (entry?.filled) {
          delete entry.filled;
          await saveQuietly();
        }
        return undefined;
      }
      const page = v.safeParse(cardPageSchema, request);
      if (page.success) {
        const tabId = sender.tab?.id;
        // The answer of a document that came after the submission: it shows no card hint.
        if (tabId !== undefined && page.output.asked && !page.output.hint && sender.frameId === 0) {
          await loaded;
          if (tabs.get(tabId)?.since?.documents.includes(sender.documentId ?? ""))
            void queued(tabId, () => keepPicked(tabId, cardStatePage(sender.tab?.url)));
        }
        return undefined;
      }
      const unlink = v.safeParse(cardUnlinkRequestSchema, request);
      if (!unlink.success) return undefined;
      const { tabId, documentId } = unlink.output;
      const state = await options.state(tabId, documentId);
      const account = state?.verifies ? await login.account(tabId, state.top.page) : undefined;
      if (!account) return { handled: true, answer: { ok: false, reason: "page-changed" } };
      const closed = await endGuess(account.owner);
      const written = await login.unlink(account.owner);
      return {
        handled: true,
        answer:
          closed && (written === "saved" || written === "unchanged")
            ? { ok: true }
            : { ok: false, reason: "unavailable" },
      };
    },
    /**
     * A content script of the tab's top document `documentId` spoke: counted after a fill
     * and anew after its submission, so only the next document tells that the site refused
     * the values.
     */
    async documentShown(tabId: number, documentId: string): Promise<void> {
      await loaded;
      const entry = tabs.get(tabId);
      const shown = entry?.since?.documents;
      if (
        !shown ||
        documentId === entry.documentId ||
        shown.includes(documentId) ||
        shown.length >= SINCE_LIMIT
      )
        return;
      shown.push(documentId);
      await saveQuietly();
      if (entry.picked && entry.guess && entry.submitted)
        await options.ask?.(tabId).catch(() => undefined);
    },
    /** The tab's URL moved to `url`: counted as `documentShown` does, by its origin and path. */
    async navigated(tabId: number, url: string): Promise<void> {
      const page = cardStatePage(url)?.slice(0, CARD_PAGE_MAX);
      await loaded;
      const entry = tabs.get(tabId);
      const since = entry?.since;
      if (!page || !since) return;
      const back = page === entry.page && since.pages.length > 0;
      const known = page === entry.page || since.pages.includes(page);
      const added = !known && since.pages.length < SINCE_LIMIT;
      if (!added && back === (since.back ?? false)) return;
      if (added) since.pages.push(page);
      if (back) since.back = true;
      else delete since.back;
      await saveQuietly();
    },
    /** The tab closed: what was filled in it goes with it. */
    async tabRemoved(tabId: number): Promise<void> {
      await loaded;
      if (tabs.delete(tabId)) await saveQuietly();
    },
    /**
     * Chrome gave the tab a new ID, as when it discards it (`tabs.onReplaced`). It is the
     * same tab to the person, and its login moves with it: so does what was sent in it.
     */
    async tabReplaced(added: number, removed: number): Promise<void> {
      await loaded;
      const entry = tabs.get(removed);
      if (!entry || added === removed) return;
      tabs.delete(removed);
      entry.tabId = added;
      tabs.set(added, entry);
      await saveQuietly();
    },
  };
}
export type CardVerify = ReturnType<typeof createCardVerify>;
