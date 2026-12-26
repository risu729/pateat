import {
  getItemEligibility,
  isSiteAllowed,
  isSiteExcluded,
  onlyChoicesSince,
  resolvePagePermission,
  type CardDetail,
  type LoginAccount,
  type SettingsResponse,
  type VaultConnectionMetadata,
  type VaultItemMetadata,
} from "@pateat/contracts";
import * as v from "valibot";
import { browser, type Browser } from "wxt/browser";
import { senderDocumentOrigin } from "../messaging/sender";
import type { PauseState } from "./pause";
import type { MasterPasswordAnswer } from "./reprompt";
import { cardStatePage, judgedTop, type CardTabState } from "./card-form-state";
import { cardEnsureSchema, cardPageSchema, cardStateRequestSchema } from "./card-form-wire";
import {
  cardFillAuthorizeSchema,
  cardFillChangedSchema,
  cardFillRequestSchema,
  type CardFillFailure,
  type CardFillRequest,
  type CardFillResponse,
  type CardPickedBy,
  type CardSection,
  type CardSectionResponse,
} from "./card-fill-wire";
import { createAccountDigits } from "./card-account-digits";
import {
  ACCOUNT_LAST_4,
  CARD_FILL_WAIT_MS,
  createCardDelivery,
  detailFields,
  type CardFillForm,
  type CardFillLine,
  type CardValues,
} from "./card-deliver";
import type { CardFrameReports } from "./card-form-describe";
import { confirmFills, createCardSections, documentDetails, fillDocuments } from "./card-section";
import type { CardUses } from "./card-uses";
import type { CardLogin, CardVerifyHooks } from "./card-verify";
import { detailValue } from "./details";
import type { LoginFieldScope, LoginFieldSource } from "./vault";

// The popup's card **Fill** in the worker (ADR 0035 amendment of 2026-12-11): only on the
// person's press, except a card verification form's expiry date and security code, which
// the card the person chose for the tab's login fills by itself (amendment of 2026-12-25,
// `card-verify.ts`). Each is bound to the tab's top document, URL and each document the
// card state named, with every check made again. The card is read once the tab, the
// settings, the item and its re-prompt pass; a document is given values only once every
// document passed its own checks, and only the values of its own inputs
// (`card-deliver.ts`). Such a form's bank account digits come from another item
// (`card-account-digits.ts`), and are left out when none gives them.

type Sender = Browser.runtime.MessageSender;

/**
 * What started a fill other than the popup's **Fill**, for its log lines. `unless` runs
 * once the fill holds the tab's lock, before anything else: when it answers true the fill
 * is refused with `watching`, so a check and the fill it allows are never split by another.
 */
export type CardFillMarker = { via: "shortcut"; by: string; unless?: () => Promise<boolean> };

/**
 * The card kept for the tab's login fills its card verification form by itself (ADR 0035
 * amendment of 2026-12-25). `current` tells, each time the fill reads the tab again,
 * whether that login and its card still stand and no other work of Pateat holds the tab.
 */
export type CardFillAuto = {
  via: "auto";
  /** What chose the card, when the person did not (`card-pick.ts`). */
  by?: CardPickedBy | undefined;
  current(): Promise<boolean>;
};

/** A marked fill's refusal when its `unless` answered true: no log line, no response. */
export type CardFillHeld = { ok: false; reason: "watching" };

/**
 * A fill that filled every document it named: the documents that hold its values while
 * each watches its form (`card.fill.watching` asks them by `fillId`).
 */
export type CardFillDone = {
  tabId: number;
  /** The top document the fill was for. */
  top: string;
  fillId: string;
  documents: { frameId: number; documentId: string }[];
  /** When it ended (ms since the epoch). */
  at: number;
};

/**
 * The popup's card section and **Fill**, and the documents' requests during a fill, in
 * front of the card judgement's own messages (`cardForms`), which it passes on.
 */
export function createCardFill(options: {
  cardForms: {
    handle(request: unknown, sender: Sender): Promise<unknown>;
    state(tabId: number, documentId: string): Promise<CardTabState | undefined>;
  };
  settings: { handle(value: unknown): Promise<SettingsResponse> };
  fields: LoginFieldSource;
  uses: CardUses;
  /** Asks for the master password of a card with Bitwarden's re-prompt (ADR 0021 window). */
  askMasterPassword?: (input: {
    tabId: number;
    origin: string;
    account: LoginAccount;
    connection: VaultConnectionMetadata;
    item: VaultItemMetadata;
    signal: AbortSignal;
  }) => Promise<MasterPasswordAnswer>;
  report(line: CardFillLine): void;
  /** What a card verification form's fills keep and are told (`card-verify.ts`). */
  verify?: CardVerifyHooks;
  /** The tab's login, in whose vault account a bank account's digits are looked for. */
  login: Pick<CardLogin, "account">;
  /** A fill filled every document it named; its documents watch their forms now. */
  filled?(fill: CardFillDone): void;
  /**
   * The frames' reports of the nonces their top page posts them (`card.frame`), which the
   * card judgement keeps too: a frame's document gets its values only once the documents
   * that described its frame element and those around it vouched for them and the frame
   * reported that nonce (`frameVouched`).
   */
  reports: CardFrameReports;
  /**
   * What pauses automatic login of the page (`pauseOf`, ADR 0062), read again at **Fill**
   * as the person's own request reads it.
   */
  pause(
    live: { url: string; incognito?: boolean | undefined },
    kinds: { private?: false },
  ): Promise<PauseState | undefined>;
  send?: (
    target: { tabId: number; frameId: number; documentId: string },
    message: unknown,
  ) => Promise<unknown>;
  tab?(
    tabId: number,
  ): Promise<{ url?: string | undefined; incognito?: boolean | undefined } | undefined>;
  now?(): number;
  waitMs?: number;
}) {
  const {
    cardForms,
    settings,
    now = Date.now,
    waitMs = CARD_FILL_WAIT_MS,
    send = (target, message) =>
      browser.tabs.sendMessage(target.tabId, message, {
        frameId: target.frameId,
        documentId: target.documentId,
      }),
    tab = (tabId: number) => browser.tabs.get(tabId),
  } = options;
  /** Each tab's page that showed a card hint, by the URL its state is kept for. */
  const hinted = new Map<number, string>();
  const delivery = createCardDelivery({ reports: options.reports, send, now, waitMs });
  /**
   * The tabs a fill runs in, one at a time in each, and when each fill ends; an automatic
   * one with what gives it up, as the person's own press takes the tab from it.
   */
  const filling = new Map<number, { ended: Promise<void>; withdraw?: () => void }>();
  /** What ends the reads of the fill that a tab runs, once the tab shows another page. */
  const reading = new Map<number, { page: string; left: boolean }>();
  const accountDigits = createAccountDigits({
    login: options.login,
    fields: options.fields,
    send,
  });
  const sections = createCardSections({
    accountDigits,
    settings,
    fields: options.fields,
    uses: options.uses,
    hints: (tabId, entry, target) =>
      send(
        { tabId, frameId: entry.frameId, documentId: entry.documentId },
        { version: 1, type: "card.hints", target },
      ),
    ...(options.verify ? { verify: (tabId, state) => options.verify!.section(tabId, state) } : {}),
  });

  async function section(tabId: number, response: unknown): Promise<CardSectionResponse> {
    const state = (response as { state?: CardTabState } | undefined)?.state;
    const shown = await sections
      .section(tabId, state, state !== undefined && hinted.get(tabId) === state.top.page)
      .catch(() => undefined);
    return { version: 1, ok: true, ...(shown ? { section: shown } : {}) };
  }

  /** Reads the card's fields the documents' inputs need, each allowed and holding a value. */
  async function readCard(
    account: LoginAccount,
    connection: VaultConnectionMetadata,
    allowed: readonly string[],
    item: VaultItemMetadata,
    details: ReadonlySet<CardDetail>,
    scope: LoginFieldScope,
  ): Promise<CardValues | undefined> {
    const values: CardValues = {};
    for (const detail of details)
      for (const fieldId of detailFields[detail]) {
        if (
          !allowed.includes(fieldId) ||
          !item.fields.some((field) => field.id === fieldId && !field.empty)
        )
          continue;
        let value: string | undefined;
        try {
          // eslint-disable-next-line no-await-in-loop
          value = await options.fields({ account, connection, fieldId }, scope);
        } catch {
          return undefined;
        }
        if (value !== undefined) values[fieldId] = value;
      }
    return values;
  }

  /**
   * Whether automatic login is paused on the tab's page, as the person's own request reads
   * it; an automatic fill also counts it as off in a private window (ADR 0062 E).
   */
  async function paused(tabId: number, url: string, auto: boolean): Promise<boolean> {
    const shown = await tab(tabId).catch(() => undefined);
    const pause = await options
      .pause({ url, incognito: shown?.incognito }, auto ? {} : { private: false })
      .catch((): PauseState => ({ unreadable: true }));
    return pause !== undefined;
  }

  /**
   * The popup's **Fill**, the keyboard shortcut's (`marker`), or the one of the card kept
   * for the tab's login: one at a time in a tab, a second refused while the first runs. An
   * automatic one gives way: the person's press has it take back what it typed and waits
   * for its end.
   */
  async function fill(
    request: v.InferOutput<typeof cardFillRequestSchema>,
    marker?: CardFillMarker | CardFillAuto,
  ): Promise<CardFillResponse | CardFillHeld> {
    const auto = marker?.via === "auto" ? marker : undefined;
    const report = (line: CardFillLine) =>
      options.report(
        marker
          ? {
              ...line,
              via: marker.via,
              ...(line.document || !marker.by ? {} : { by: marker.by }),
            }
          : line,
      );
    const holder = filling.get(request.tabId);
    if (holder?.withdraw && !auto) {
      holder.withdraw();
      await holder.ended;
    }
    if (filling.has(request.tabId)) {
      report({ tabId: request.tabId, outcome: "busy" });
      return { ok: false, reason: "busy" };
    }
    let release!: () => void;
    const withdrawn = new AbortController();
    filling.set(request.tabId, {
      ended: new Promise<void>((resolve) => (release = resolve)),
      ...(auto ? { withdraw: () => withdrawn.abort() } : {}),
    });
    try {
      if (marker?.via === "shortcut" && (await marker.unless?.().catch(() => false)))
        return { ok: false, reason: "watching" };
      return await fillOnce(request, report, auto, withdrawn.signal);
    } finally {
      filling.delete(request.tabId);
      reading.delete(request.tabId);
      release();
    }
  }

  async function fillOnce(
    request: v.InferOutput<typeof cardFillRequestSchema>,
    report: (line: CardFillLine) => void,
    auto: CardFillAuto | undefined,
    withdrawn: AbortSignal,
  ): Promise<CardFillResponse> {
    const started = now();
    const { tabId } = request;
    let origin: string | undefined;
    let reprompted = false;
    const fail = (reason: CardFillFailure): CardFillResponse => {
      report({
        tabId,
        origin,
        outcome: reason,
        ...(reprompted ? { reprompt: true } : {}),
        ms: now() - started,
      });
      return { ok: false, reason };
    };
    const state = await cardForms.state(tabId, request.documentId).catch(() => undefined);
    if (!state) return fail("page-changed");
    origin = URL.parse(state.top.page)?.origin;
    const documents = fillDocuments(state);
    // A card verification form (ADR 0035 amendment of 2026-12-25) is the top document's
    // alone; only it is ever filled without a press, and only one the AI called a check.
    const verification = !state.complete && state.verifies;
    if (
      !origin ||
      state.blocked ||
      state.pending ||
      !(state.complete || verification) ||
      !documents.length ||
      (verification && documents.some((entry) => entry.document !== "top")) ||
      (auto && (!verification || judgedTop(state)?.purpose !== "verification"))
    )
      return fail("not-ready");
    const form: CardFillForm = verification
      ? { form: "verification", mode: auto ? "auto" : "person" }
      : { form: "payment" };
    const topOrigin = origin;
    const snapshot = await settings
      .handle({ version: 1, type: "settings.get" })
      .catch(() => undefined);
    if (!snapshot?.ok) return fail("unavailable");
    const policy = snapshot.snapshot.settings;
    // The top page and each document to fill: https, a site neither excluded nor left out
    // by the allowed sites (ADR 0077), and `personal-details` not `off` for its host.
    const allowedHere = (url: string) =>
      URL.parse(url)?.protocol === "https:" &&
      !isSiteExcluded(policy, url) &&
      isSiteAllowed(policy, url) &&
      resolvePagePermission(policy, url, "personal-details")?.permission !== "off";
    if (!allowedHere(state.top.page) || documents.some((entry) => !allowedHere(entry.origin)))
      return fail("not-ready");
    if (verification && !confirmFills(policy, state.top.page)) return fail("not-ready");
    // A pause set since the section was made (ADR 0062).
    if (await paused(tabId, state.top.page, auto !== undefined)) return fail("site-paused");
    const connection = snapshot.catalog.connections.find(
      (entry) => entry.id === request.connectionId,
    );
    const item = connection?.items.find((entry) => entry.id === request.itemId);
    const eligibility = getItemEligibility(
      policy,
      snapshot.catalog,
      request.connectionId,
      request.itemId,
    );
    // The fields the page cannot do without: a card verification form asks for no number,
    // so its fill needs, and later reads, none.
    const needed: readonly CardDetail[] = verification
      ? ["card-expiry", "card-code"]
      : ["card-number"];
    const allowed = eligibility.eligible ? eligibility.fieldIds : [];
    const holds = (fieldId: string) =>
      allowed.includes(fieldId) &&
      item?.fields.some((field) => field.id === fieldId && !field.empty) === true;
    if (
      !connection ||
      !item ||
      item.inactive ||
      connection.quarantinedItemIds?.includes(item.id) ||
      !eligibility.eligible ||
      !item.fields.some((field) => field.id === "card.number") ||
      (!verification && !holds("card.number"))
    )
      return fail("not-a-card");
    if (needed.some((entry) => !detailFields[entry].every(holds))) return fail("no-details");
    if (connection.state === "locked" || connection.state === "unavailable")
      return fail("unavailable");
    const account = { origin: topOrigin, connectionId: connection.id, itemId: item.id };
    // A card with Bitwarden's re-prompt asks for the master password at every fill, on any
    // site (owner's plan for PR 3): a card number is no site's login.
    if (item.reprompt) {
      // Never for a fill the person did not press: no window opens by itself.
      if (auto) return fail("no-master-password");
      reprompted = true;
      const answer = options.askMasterPassword
        ? await options
            .askMasterPassword({
              tabId,
              origin: topOrigin,
              account,
              connection,
              item,
              signal: new AbortController().signal,
            })
            .catch((): MasterPasswordAnswer => "unavailable")
        : "unavailable";
      if (answer !== "verified") return fail("no-master-password");
      const again = await cardForms.state(tabId, request.documentId).catch(() => undefined);
      const after = await settings
        .handle({ version: 1, type: "settings.get" })
        .catch(() => undefined);
      if (
        !again ||
        JSON.stringify(fillDocuments(again)) !== JSON.stringify(documents) ||
        !after?.ok ||
        !onlyChoicesSince(after.snapshot, snapshot.snapshot.revision) ||
        after.catalog.connections.find((entry) => entry.id === connection.id)?.snapshotId !==
          connection.snapshotId
      )
        return fail("page-changed");
    }
    // A paying bank account's last four digits: left to the person when no item gives them.
    const digits = await accountDigits(tabId, state, {
      settings: policy,
      catalog: snapshot.catalog,
    });
    /** The tab still shows the page the state was for, with the same documents. */
    const current = async (): Promise<boolean> => {
      const shown = await tab(tabId).catch(() => undefined);
      const latest = await cardForms.state(tabId, request.documentId).catch(() => undefined);
      const read = await settings
        .handle({ version: 1, type: "settings.get" })
        .catch(() => undefined);
      return (
        !(await paused(tabId, state.top.page, auto !== undefined)) &&
        cardStatePage(shown?.url) === state.top.page &&
        latest !== undefined &&
        (!verification || latest.verifies) &&
        JSON.stringify(
          fillDocuments(latest).map((entry) => [entry.documentId, entry.judgement]),
        ) === JSON.stringify(documents.map((entry) => [entry.documentId, entry.judgement])) &&
        read?.ok === true &&
        onlyChoicesSince(read.snapshot, snapshot.snapshot.revision) &&
        read.catalog.connections.find((entry) => entry.id === connection.id)?.snapshotId ===
          connection.snapshotId &&
        (!digits ||
          (await digits.current({ settings: read.snapshot.settings, catalog: read.catalog }))) &&
        !withdrawn.aborted &&
        (!auto || (await auto.current().catch(() => false)))
      );
    };
    if (auto && !(await current())) return fail("page-changed");
    const details = new Set(documents.flatMap(documentDetails));
    // The page a remote source checks each read against. `current` reads the tab again
    // before any value is given.
    const shown = { page: state.top.page, left: false };
    reading.set(tabId, shown);
    const incognito = (await tab(tabId).catch(() => undefined))?.incognito ?? true;
    const top = request.documentId;
    const scope: LoginFieldScope = {
      detail: true,
      page: () =>
        shown.left || withdrawn.aborted
          ? undefined
          : {
              document: { tabId, frameId: 0, documentId: top, origin: topOrigin },
              topDocumentId: top,
              url: shown.page,
              topUrl: shown.page,
              incognito,
            },
    };
    const values = await readCard(account, connection, eligibility.fieldIds, item, details, scope);
    if (!values) return fail("unavailable");
    const paying = await digits?.read(scope);
    if (paying) values[ACCOUNT_LAST_4] = paying.last4;
    try {
      if (verification) {
        const month = values["card.expMonth"];
        const year = values["card.expYear"];
        const code = values["card.code"];
        if (month === undefined || year === undefined || code === undefined)
          return fail("unavailable");
        if (
          detailValue("card-expiry", "mm/yy", month, year) === undefined ||
          detailValue("card-code", undefined, code) === undefined
        )
          return fail("no-details");
      } else {
        if (values["card.number"] === undefined) return fail("unavailable");
        if (detailValue("card-number", undefined, values["card.number"]) === undefined)
          return fail("unreadable");
      }
      const fillId = crypto.randomUUID();
      const card = { connectionId: connection.id, itemId: item.id };
      // Kept before the page is told anything, so no other automatic fill of this document
      // and path follows, also after a worker restart.
      if (
        verification &&
        options.verify &&
        !(await options.verify.begin({
          tabId,
          documentId: request.documentId,
          page: state.top.page,
          fillId,
          card,
          ...(paying
            ? { account: { connectionId: paying.connectionId, itemId: paying.itemId } }
            : {}),
          auto: auto !== undefined,
          by: auto?.by,
        }))
      )
        return fail("not-ready");
      const delivered = await delivery.deliver({
        tabId,
        fillId,
        form,
        top: request.documentId,
        topOrigin,
        frames: state.frames,
        documents,
        values,
        current,
        ...(verification && options.verify
          ? {
              granted: () => options.verify!.granted({ tabId, fillId, auto: auto !== undefined }),
            }
          : {}),
        report,
        withdrawn,
      });
      if (!delivered.ok) return fail(delivered.reason);
      const { filled } = delivered;
      if (!filled.length) return fail("unreadable");
      if (verification) await options.verify?.filled({ tabId, fillId });
      await options.uses.note(connection.id, item.id, now()).catch(() => undefined);
      options.filled?.({
        tabId,
        top: request.documentId,
        fillId,
        documents: delivered.documents.map((entry) => ({
          frameId: entry.frameId,
          documentId: entry.documentId,
        })),
        at: now(),
      });
      report({
        tabId,
        origin: topOrigin,
        outcome: "filled",
        documents: filled.length,
        frames: delivered.documents.filter((entry) => entry.document === "frame").length,
        ...(digits ? { bank: paying ? "filled" : digits.miss } : {}),
        ...(reprompted ? { reprompt: true } : {}),
        ms: now() - started,
      });
      // The person's choice is kept for the tab's login, for the next time (ADR 0035
      // amendment of 2026-12-25); an automatic fill is one already kept.
      const remembered =
        verification && !auto
          ? await options.verify
              ?.remember({ tabId, state, fillId, card, payment: delivered.payment })
              .catch(() => "not-saved" as const)
          : undefined;
      return {
        ok: true,
        ...(remembered ? { remembered } : {}),
        ...(digits ? { account: paying ? { item: paying.label } : {} } : {}),
        filled: filled as [(typeof filled)[number], ...typeof filled],
      };
    } finally {
      for (const key of Object.keys(values)) values[key] = "";
    }
  }

  return {
    /**
     * The background's `card` area: the popup's `card.state`, `card.ensure` (answered with
     * the section) and `card.fill`, a document's `card.fill.authorize` and
     * `card.fill.changed`; every other request goes to the card judgement. The caller
     * checks the sender is of the right kind.
     */
    async handle(request: unknown, sender: Sender): Promise<unknown> {
      const page = v.safeParse(cardPageSchema, request);
      if (page.success && page.output.hint && sender.tab?.id !== undefined) {
        const shown = cardStatePage(sender.tab.url);
        if (shown) hinted.set(sender.tab.id, shown);
      }
      const asked = v.safeParse(v.union([cardEnsureSchema, cardStateRequestSchema]), request);
      if (asked.success)
        return section(asked.output.tabId, await cardForms.handle(request, sender));
      const fillRequest = v.safeParse(cardFillRequestSchema, request);
      if (fillRequest.success) return fill(fillRequest.output);
      if (v.is(cardFillAuthorizeSchema, request)) return delivery.authorize(request, sender);
      const changed = v.safeParse(cardFillChangedSchema, request);
      if (changed.success) {
        if (sender.tab?.id !== undefined)
          options.report({
            tabId: sender.tab.id,
            origin: senderDocumentOrigin(sender),
            document: sender.frameId === 0 ? "top" : "frame",
            outcome: "not-filled",
            reason: "form-changed",
          });
        return undefined;
      }
      return cardForms.handle(request, sender);
    },
    /**
     * The popup's section for the tab as its card state is now, as `card.state` answers
     * it, judging nothing, and the top page the state is for (origin and path): what the
     * keyboard shortcut reads.
     */
    async sectionOf(tabId: number): Promise<{ section?: CardSection; page?: string }> {
      const response = await cardForms
        .handle({ version: 1, type: "card.state", tabId }, {})
        .catch(() => undefined);
      const page = (response as { state?: CardTabState } | undefined)?.state?.top.page;
      const { section: shown } = await section(tabId, response);
      return { ...(shown ? { section: shown } : {}), ...(page ? { page } : {}) };
    },
    /** Settles once the fill that holds the tab, if one does, ends. */
    idle: (tabId: number): Promise<void> => filling.get(tabId)?.ended ?? Promise.resolve(),
    /**
     * The keyboard shortcut's fill, or the one of the card kept for the tab's login, as the
     * popup's **Fill** with its log lines marked.
     */
    fill: (request: CardFillRequest, marker: CardFillMarker | CardFillAuto) =>
      fill({ version: 1, type: "card.fill", ...request }, marker),
    /** The tab moved to another URL or closed: its hint and a fill's reads end with the page. */
    tabUpdated(tabId: number, url: string | undefined): void {
      if (hinted.get(tabId) !== cardStatePage(url)) hinted.delete(tabId);
      const read = reading.get(tabId);
      if (read && read.page !== cardStatePage(url)) read.left = true;
    },
    tabRemoved(tabId: number): void {
      hinted.delete(tabId);
      const read = reading.get(tabId);
      if (read) read.left = true;
    },
  };
}
export type CardFill = ReturnType<typeof createCardFill>;
