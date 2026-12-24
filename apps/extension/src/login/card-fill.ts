import {
  getItemEligibility,
  isSiteAllowed,
  isSiteExcluded,
  onlyChoicesSince,
  resolvePagePermission,
  type CardDetail,
  type DetailField,
  type DetailFormat,
  type LoginAccount,
  type SettingsResponse,
  type VaultConnectionMetadata,
  type VaultItemMetadata,
} from "@pateat/contracts";
import { registrableSite } from "@pateat/contracts/site";
import * as v from "valibot";
import { browser, type Browser } from "wxt/browser";
import { senderDocumentOrigin } from "../messaging/sender";
import { cardBrandOf } from "../page/card-hints";
import type { PauseState } from "./pause";
import type { MasterPasswordAnswer } from "./reprompt";
import { cardStatePage, type CardDocumentState, type CardTabState } from "./card-form-state";
import { cardEnsureSchema, cardPageSchema, cardStateRequestSchema } from "./card-form-wire";
import {
  cardDocumentResultSchema,
  cardFillAuthorizeSchema,
  cardFillChangedSchema,
  cardFillRequestSchema,
  type CardDocumentCause,
  type CardDocumentResult,
  type CardFillCommand,
  type CardFillFailure,
  type CardFillInput,
  type CardFillResponse,
  type CardFillRequest,
  type CardFillValue,
  type CardSection,
  type CardSectionResponse,
  CARD_DETAIL_ORDER,
} from "./card-fill-wire";
import { frameVouched, type FrameVouch } from "./card-fill-frame";
import type { CardFrameReports } from "./card-form-describe";
import { createCardSections, documentDetails, fillDocuments } from "./card-section";
import type { CardUses } from "./card-uses";
import { detailFieldValues, detailValue } from "./details";
import type { LoginFieldSource } from "./vault";

// The popup's card **Fill** in the worker (ADR 0035 amendment of 2026-12-11): only on the
// person's press, bound to the tab's top document, URL and each document the card state
// named, with every check made again. The card is read once the tab, the settings, the item
// and its re-prompt pass; a document is given values only once every document passed its
// own checks, and only the values of its own inputs.

type Sender = Browser.runtime.MessageSender;

/**
 * How long a fill's documents have, at most, to check their inputs, ask for their values
 * and fill them: a bound, never a wait (ADR 0082).
 */
export const CARD_FILL_WAIT_MS = 15_000;

/**
 * How much past its bound a document's answer is still awaited before the worker gives the
 * document up as unanswered (its own bound ends its work at `expiresAt`): a bound, never a
 * wait.
 */
const CARD_FILL_ANSWER_GRACE_MS = 1000;

/** One value-free log line of a card fill (`card.fill`). */
export type CardFillLine = {
  tabId: number;
  origin?: string | undefined;
  /** A document's line names its kind; the fill's own line names none. */
  document?: "top" | "frame";
  /** `filled`, a failure of the fill (`CardFillFailure`), or a document's failure. */
  outcome: string;
  reason?: string | undefined;
  /** The card details filled or to fill in the document, as `card-number:card-code`. */
  details?: string | undefined;
  /**
   * A document's failure: where it stopped (`find`, `frame`, `show`, `enter` or `after`),
   * the input by its detail and part, the check, and how many inputs it had begun to write
   * (`CardDocumentCause`).
   */
  stage?: string | undefined;
  input?: string | undefined;
  check?: string | undefined;
  /** The document around a frame whose check stopped it (`top`, `frame-1`, ...). */
  around?: string | undefined;
  typed?: number | undefined;
  /** The fill's line: how many documents it filled, frames among them. */
  documents?: number;
  frames?: number;
  /** The card item asked for the master password first. */
  reprompt?: boolean;
  ms?: number;
  /** The keyboard shortcut started the fill, or opened the popup instead (`popup`). */
  via?: "shortcut";
  /** The shortcut's fill line: why it chose the card, as `site-default` or `last-used`. */
  by?: string;
};

/**
 * What started a fill other than the popup's **Fill**, for its log lines. `unless` runs
 * once the fill holds the tab's lock, before anything else: when it answers true the fill
 * is refused with `watching`, so a check and the fill it allows are never split by another.
 */
export type CardFillMarker = { via: "shortcut"; by: string; unless?: () => Promise<boolean> };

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

/** The card fields each detail is read from. */
const detailFields: Readonly<Record<CardDetail, readonly string[]>> = {
  "card-number": ["card.number"],
  "card-expiry": ["card.expMonth", "card.expYear"],
  "card-code": ["card.code"],
  "card-name": ["card.cardholderName"],
  "card-brand": ["card.brand"],
};

/** The card's values read for one fill; cleared once it ends. */
type CardValues = Partial<Record<string, string>>;

/** One document of a running fill. */
type FillDocument = {
  state: CardDocumentState;
  inputs: CardFillInput[];
  /**
   * Its inputs' values, made when it asked for them and held until every document of the
   * fill has its own; then answered and dropped.
   */
  values?: (CardFillValue | null)[] | undefined;
  authorized: boolean;
  /** Settles once it asked for its values, its own checks done. */
  asked: PromiseWithResolvers<void>;
  /**
   * Settles once the document before it answered, true when that one filled: it gets its
   * values only then, so the documents fill one after another, each scrolling its inputs
   * into view alone.
   */
  turn: Promise<boolean>;
  /** The details its values filled, known once it was answered. */
  filled: CardDetail[];
  /** Whether it is the fill's first document, whose turn comes at once. */
  first: boolean;
  /**
   * A frame the browser could not confirm visible asked with its inputs' area (ADR 0035
   * amendment of 2026-12-19): the documents around it read them again once it filled.
   */
  unconfirmed?: true;
  /** How many inputs its values were given for. */
  given?: number;
  /** Where the documents around it stopped it, which its log line names. */
  stopped?: CardDocumentCause;
};

/** The cause a refused vouch for a frame names in its document's log line. */
const vouchCause = (
  vouch: Extract<FrameVouch, { ok: false }>,
  typed?: number,
): CardDocumentCause => ({
  stage: "frame",
  check: vouch.check,
  ...(vouch.around && { around: vouch.around }),
  ...(typed !== undefined && { typed }),
});

/** A running fill, which the documents' `card.fill.authorize` read. */
type RunningFill = {
  tabId: number;
  top: string;
  topOrigin: string;
  /** The page's frames as the state bound them, which vouch for the frames' documents. */
  frames: CardTabState["frames"];
  /** The fill's bound (ms since the epoch), as each document's command carries it. */
  expiresAt: number;
  documents: Map<string, FillDocument>;
  values: CardValues;
  /**
   * Resolves true once every document asked for its values and each has its own, false
   * when one cannot.
   */
  ready: Promise<boolean>;
  settle(ok: boolean): void;
  /**
   * Whether the tab, its state and the settings still allow the fill, read now; a fill
   * found changed reports `page-changed`.
   */
  current(): Promise<boolean>;
};

/** A document's inputs as the fill names them, from its judgement. */
function fillInputs(entry: CardDocumentState): CardFillInput[] {
  if (entry.judgement.outcome !== "judged") return [];
  return entry.judgement.details.map((detail) => ({
    field: detail.field,
    ...(detail.format ? { format: detail.format } : {}),
    ...(detail.part === undefined ? {} : { part: detail.part }),
    target: detail.target,
  }));
}

/**
 * The value of each of a document's inputs, made from the card's values right after the
 * read (ADR 0061's rules): the number's digits, cut into its digit groups by each group's
 * input's `maxlength` (`lengths`); the expiry date in its format, or its month and year
 * parts; the security code; the holder's name, trimmed; and the brand as `card.brand`
 * names it. `null` for an input whose value the card does not hold; `undefined` when a
 * value the card holds fits none of its inputs, as digits that do not fit their groups.
 */
export function documentValues(
  inputs: readonly CardFillInput[],
  lengths: readonly number[],
  card: CardValues,
): (CardFillValue | null)[] | undefined {
  const values: (CardFillValue | null)[] = inputs.map(() => null);
  const number = card["card.number"];
  const groups = inputs.flatMap((input, at) =>
    input.field === "card-number" && typeof input.part === "number" ? [{ input, at }] : [],
  );
  if (number !== undefined && groups.length) {
    const sorted = groups.toSorted((a, b) => Number(a.input.part) - Number(b.input.part));
    if (sorted.some((entry) => lengths[entry.at]! < 1)) return undefined;
    const made = detailFieldValues(
      {
        detail: "card-number",
        parts: sorted.map((entry) => ({
          part: entry.input.part as number,
          length: lengths[entry.at]!,
          target: entry.input.target,
        })),
      } as DetailField,
      number,
    );
    if (!Array.isArray(made)) return undefined;
    for (const [index, entry] of sorted.entries())
      values[entry.at] = { kind: "text", value: made[index]!.value, group: made[index]!.group! };
  }
  const month = card["card.expMonth"];
  const year = card["card.expYear"];
  const expiryParts = inputs.flatMap((input, at) =>
    input.field === "card-expiry" && typeof input.part === "string" ? [{ input, at }] : [],
  );
  if (month !== undefined && year !== undefined && expiryParts.length) {
    const made = detailFieldValues(
      {
        detail: "card-expiry",
        parts: expiryParts.map(({ input, at }) => ({
          part: input.part as "month" | "year",
          // A part named without a format: a year's two digits in a two-character input,
          // else four; a month's two.
          format:
            input.format ?? (input.part === "year" ? (lengths[at] === 2 ? "yy" : "yyyy") : "mm"),
          target: input.target,
        })),
      } as DetailField,
      month,
      year,
    );
    if (!Array.isArray(made)) return undefined;
    for (const [index, entry] of expiryParts.entries()) {
      const part = made[index]!;
      values[entry.at] = {
        kind: "text",
        value: part.value,
        part: entry.input.part as "month" | "year",
        ...(part.shortYear ? { shortYear: true as const } : {}),
      };
    }
  }
  for (const [at, input] of inputs.entries()) {
    if (input.part !== undefined) continue;
    let value: string | undefined;
    if (input.field === "card-number" && number !== undefined)
      value = detailValue("card-number", undefined, number);
    else if (input.field === "card-expiry" && month !== undefined && year !== undefined)
      value = input.format
        ? detailValue("card-expiry", input.format as DetailFormat, month, year)
        : undefined;
    else if (input.field === "card-code" && card["card.code"] !== undefined)
      value = detailValue("card-code", undefined, card["card.code"]);
    else if (input.field === "card-name" && card["card.cardholderName"] !== undefined) {
      const name = card["card.cardholderName"].trim();
      value = name.length >= 1 && name.length <= 128 ? name : undefined;
    } else if (input.field === "card-brand" && card["card.brand"] !== undefined) {
      const brand = cardBrandOf(card["card.brand"]);
      if (brand) values[at] = { kind: "brand", brand };
      continue;
    }
    if (value !== undefined) values[at] = { kind: "text", value };
  }
  return values;
}

/** Whether a destination off the document's origin may get the card: https, of its site. */
export function destinationAllowed(url: string, origin: string, topOrigin: string): boolean {
  const parsed = URL.parse(url);
  if (parsed?.protocol !== "https:") return false;
  if (parsed.origin === origin) return true;
  const site = registrableSite(parsed.origin);
  return (
    site !== undefined && (site === registrableSite(origin) || site === registrableSite(topOrigin))
  );
}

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
  const fills = new Map<string, RunningFill>();
  /** The tabs a **Fill** runs in, one at a time in each, and when each fill ends. */
  const filling = new Map<number, Promise<void>>();
  const sections = createCardSections({
    settings,
    fields: options.fields,
    uses: options.uses,
    hints: (tabId, entry, target) =>
      send(
        { tabId, frameId: entry.frameId, documentId: entry.documentId },
        { version: 1, type: "card.hints", target },
      ),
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
          value = await options.fields({ account, connection, fieldId });
        } catch {
          return undefined;
        }
        if (value !== undefined) values[fieldId] = value;
      }
    return values;
  }

  /** Whether automatic login is paused on the tab's page, as the person's own request reads it. */
  async function paused(tabId: number, url: string): Promise<boolean> {
    const shown = await tab(tabId).catch(() => undefined);
    const pause = await options
      .pause({ url, incognito: shown?.incognito }, { private: false })
      .catch((): PauseState => ({ unreadable: true }));
    return pause !== undefined;
  }

  /**
   * The popup's **Fill**, or the keyboard shortcut's (`marker`): one at a time in a tab, a
   * second refused while the first runs.
   */
  async function fill(
    request: v.InferOutput<typeof cardFillRequestSchema>,
    marker?: CardFillMarker,
  ): Promise<CardFillResponse | CardFillHeld> {
    const report = (line: CardFillLine) =>
      options.report(
        marker ? { ...line, via: marker.via, ...(line.document ? {} : { by: marker.by }) } : line,
      );
    if (filling.has(request.tabId)) {
      report({ tabId: request.tabId, outcome: "busy" });
      return { ok: false, reason: "busy" };
    }
    let release!: () => void;
    filling.set(request.tabId, new Promise<void>((resolve) => (release = resolve)));
    try {
      if (marker?.unless && (await marker.unless().catch(() => false)))
        return { ok: false, reason: "watching" };
      return await fillOnce(request, report);
    } finally {
      filling.delete(request.tabId);
      release();
    }
  }

  async function fillOnce(
    request: v.InferOutput<typeof cardFillRequestSchema>,
    report: (line: CardFillLine) => void,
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
    if (!origin || state.blocked || state.pending || !state.complete || !documents.length)
      return fail("not-ready");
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
    // A pause set since the section was made (ADR 0062).
    if (await paused(tabId, state.top.page)) return fail("site-paused");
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
    if (
      !connection ||
      !item ||
      item.inactive ||
      connection.quarantinedItemIds?.includes(item.id) ||
      !eligibility.eligible ||
      !eligibility.fieldIds.includes("card.number") ||
      !item.fields.some((field) => field.id === "card.number" && !field.empty)
    )
      return fail("not-a-card");
    if (connection.state === "locked" || connection.state === "unavailable")
      return fail("unavailable");
    const account = { origin: topOrigin, connectionId: connection.id, itemId: item.id };
    // A card with Bitwarden's re-prompt asks for the master password at every fill, on any
    // site (owner's plan for PR 3): a card number is no site's login.
    if (item.reprompt) {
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
    const details = new Set(documents.flatMap(documentDetails));
    const values = await readCard(account, connection, eligibility.fieldIds, item, details);
    if (!values) return fail("unavailable");
    try {
      if (values["card.number"] === undefined) return fail("unavailable");
      if (detailValue("card-number", undefined, values["card.number"]) === undefined)
        return fail("unreadable");
      const fillId = crypto.randomUUID();
      const expiresAt = now() + waitMs;
      let settle!: (ok: boolean) => void;
      /** A document could not fill, or the bound passed: no further document is asked. */
      let refused = false;
      const settled = new Promise<boolean>(
        (resolve) =>
          (settle = (ok) => {
            refused ||= !ok;
            resolve(ok);
          }),
      );
      const bound = setTimeout(() => settle(false), waitMs);
      /** A document still unanswered here is given up, so the fill and its tab's lock end. */
      const givenUp = Promise.withResolvers<undefined>();
      const giveUp = setTimeout(
        () => givenUp.resolve(undefined),
        waitMs + CARD_FILL_ANSWER_GRACE_MS,
      );
      /** Documents given up unanswered: they may still hold values, so they are cleared too. */
      const unanswered = new Set<string>();
      let checked: Promise<boolean> | undefined;
      /** The tab, its state or the settings changed while the documents checked theirs. */
      let changed = false;
      const running: RunningFill = {
        tabId,
        top: request.documentId,
        topOrigin,
        frames: state.frames,
        expiresAt,
        documents: new Map(
          documents.map((entry) => [
            entry.documentId,
            {
              state: entry,
              inputs: fillInputs(entry),
              authorized: false,
              asked: Promise.withResolvers<void>(),
              turn: Promise.resolve(true),
              filled: [],
              first: entry === documents[0],
            },
          ]),
        ),
        values,
        settle: (ok) => settle(ok),
        ready: settled.then((ok) => {
          if (!ok) return false;
          checked ??= current().then((still) => {
            changed = !still;
            return still;
          });
          return checked;
        }),
        current: () =>
          current().then((still) => {
            changed ||= !still;
            return still;
          }),
      };
      /** The tab still shows the page the state was for, with the same documents. */
      async function current(): Promise<boolean> {
        const shown = await tab(tabId).catch(() => undefined);
        const latest = await cardForms.state(tabId, request.documentId).catch(() => undefined);
        const read = await settings
          .handle({ version: 1, type: "settings.get" })
          .catch(() => undefined);
        const revision = snapshot?.ok ? snapshot.snapshot.revision : -1;
        return (
          !(await paused(tabId, state!.top.page)) &&
          cardStatePage(shown?.url) === state!.top.page &&
          latest !== undefined &&
          JSON.stringify(
            fillDocuments(latest).map((entry) => [entry.documentId, entry.judgement]),
          ) === JSON.stringify(documents.map((entry) => [entry.documentId, entry.judgement])) &&
          read?.ok === true &&
          onlyChoicesSince(read.snapshot, revision) &&
          read.catalog.connections.find((entry) => entry.id === connection!.id)?.snapshotId ===
            connection!.snapshotId
        );
      }
      fills.set(fillId, running);
      /** One document's command, answered once it checked and filled its inputs. */
      const ask = async (entry: CardDocumentState) => {
        const command: CardFillCommand = {
          version: 1,
          type: "card.fill.document",
          fillId,
          origin: entry.origin,
          path: entry.path,
          expiresAt,
          inputs: running.documents.get(entry.documentId)!.inputs,
        };
        const sent = send(
          { tabId, frameId: entry.frameId, documentId: entry.documentId },
          command,
        ).then(
          (answer) => ({ answer }),
          () => ({ answer: undefined }),
        );
        const reply = await Promise.race([sent, givenUp.promise]);
        if (reply === undefined) unanswered.add(entry.documentId);
        const answer = reply?.answer;
        const parsed = v.safeParse(cardDocumentResultSchema, answer);
        let result: CardDocumentResult = parsed.success
          ? parsed.output
          : { ok: false, reason: "page-changed" };
        // A frame the browser could not confirm visible: the documents around it read its
        // filled inputs once more before its values stay (ADR 0035 amendment of 2026-12-19).
        const own = running.documents.get(entry.documentId)!;
        if (result.ok && (own.unconfirmed || result.area)) {
          const vouch: FrameVouch = result.area
            ? await frameVouched(
                { reports: options.reports, send, now },
                running,
                entry,
                running.expiresAt,
                result.area,
              )
            : { ok: false, check: "unvouched" };
          if (!vouch.ok) {
            own.stopped = vouchCause(vouch, own.given);
            // It holds its values: they are taken back now, not once every other document
            // answered, and again with the others', as an unanswered one's are.
            void send(
              { tabId, frameId: entry.frameId, documentId: entry.documentId },
              { version: 1, type: "card.fill.clear", fillId },
            ).catch(() => undefined);
            unanswered.add(entry.documentId);
            result = { ok: false, reason: "input-hidden", cause: own.stopped };
          }
        }
        // A document that cannot fill stops the others before they get their values.
        if (!result.ok) settle(false);
        return { entry, result };
      };
      // The documents check their inputs one after another, in the state's order, the top
      // document first: each is asked once the one before asked for its values (or
      // answered), and fills once the one before answered, as each scrolls its inputs into
      // the tab's view and reads them there. None is asked once one could not fill.
      const answers: Promise<{ entry: CardDocumentState; result: CardDocumentResult }>[] = [];
      let previous = Promise.resolve(true);
      for (const entry of documents) {
        if (refused) {
          answers.push(Promise.resolve({ entry, result: { ok: false, reason: "not-authorized" } }));
          continue;
        }
        const next = running.documents.get(entry.documentId)!;
        next.turn = previous;
        const answer = ask(entry);
        answers.push(answer);
        previous = answer.then(({ result }) => result.ok);
        // eslint-disable-next-line no-await-in-loop -- one document's checks at a time
        await Promise.race([next.asked.promise, answer, settled]);
      }
      const results = await Promise.all(answers);
      clearTimeout(bound);
      clearTimeout(giveUp);
      fills.delete(fillId);
      for (const entry of running.documents.values()) entry.values = undefined;
      const done = results.filter(({ result }) => result.ok);
      for (const { entry, result } of results) {
        const filled = running.documents.get(entry.documentId)!.filled;
        report({
          tabId,
          origin: entry.origin,
          document: entry.document,
          outcome: result.ok ? "filled" : "not-filled",
          ...(result.ok
            ? {}
            : {
                reason: result.reason,
                ...result.cause,
                ...running.documents.get(entry.documentId)!.stopped,
              }),
          ...(result.ok && result.rejected
            ? {
                reason: "rejected",
                check: result.rejected,
                ...(result.rejectedInput ? { input: result.rejectedInput } : {}),
              }
            : {}),
          details: (filled.length ? filled : documentDetails(entry)).join(":"),
        });
      }
      if (done.length !== results.length) {
        // Values one document took are taken back when another could not fill.
        const holding = results.filter(
          ({ entry, result }) => result.ok || unanswered.has(entry.documentId),
        );
        await Promise.all(
          holding.map(({ entry }) =>
            send(
              { tabId, frameId: entry.frameId, documentId: entry.documentId },
              { version: 1, type: "card.fill.clear", fillId },
            ).catch(() => undefined),
          ),
        );
        const reasons = results.flatMap(({ result }) => (result.ok ? [] : [result.reason]));
        return fail(
          changed
            ? "page-changed"
            : reasons.includes("form-changed")
              ? "form-changed"
              : reasons.every((reason) => reason === "page-changed")
                ? "page-changed"
                : "not-filled",
        );
      }
      const filled = results.flatMap(({ entry }) => {
        const host = URL.parse(entry.origin)?.hostname;
        const named = running.documents.get(entry.documentId)!.filled;
        return host && named.length ? [{ host, details: named }] : [];
      });
      if (!filled.length) return fail("unreadable");
      await options.uses.note(connection.id, item.id, now()).catch(() => undefined);
      options.filled?.({
        tabId,
        top: request.documentId,
        fillId,
        documents: results.map(({ entry }) => ({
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
        frames: results.filter(({ entry }) => entry.document === "frame").length,
        ...(reprompted ? { reprompt: true } : {}),
        ms: now() - started,
      });
      return {
        ok: true,
        filled: filled as [(typeof filled)[number], ...typeof filled],
      };
    } finally {
      for (const key of Object.keys(values)) values[key] = "";
    }
  }

  /**
   * A document's request for its values during a fill: only from the document the fill
   * named, in its tab and frame and at its origin, once; its destinations off its origin
   * each https and of its own or the top page's registrable domain. The values are given
   * once every document of the fill asked, the tab, its state and the settings are still
   * those of the fill, and each document before it filled; for a document after the
   * first, once they are read again then; and for a frame's document, once the top
   * document, and for a frame a frame of the page's site described that frame's document
   * too, vouched for the frame elements that show it (`frameVouched`), by the fill's bound:
   * with the area of its inputs when it sends one, as a frame the browser could not
   * confirm visible does, each also reads what covers them (ADR 0035 amendment of
   * 2026-12-19). A refused vouch's check and document are kept for its log line.
   */
  async function authorize(request: unknown, sender: Sender): Promise<unknown> {
    const parsed = v.safeParse(cardFillAuthorizeSchema, request);
    const running = parsed.success ? fills.get(parsed.output.fillId) : undefined;
    const entry =
      running && typeof sender.documentId === "string"
        ? running.documents.get(sender.documentId)
        : undefined;
    if (
      !parsed.success ||
      !running ||
      !entry ||
      entry.authorized ||
      sender.tab?.id !== running.tabId ||
      sender.frameId !== entry.state.frameId ||
      senderDocumentOrigin(sender) !== entry.state.origin ||
      parsed.output.lengths.length !== entry.inputs.length
    )
      return { ok: false };
    entry.asked.resolve();
    if (
      parsed.output.destinations.some(
        (url) => !destinationAllowed(url, entry.state.origin, running.topOrigin),
      )
    ) {
      running.settle(false);
      return { ok: false };
    }
    // Its values are made now: one whose inputs cannot take the card stops the fill before
    // any document gets a value.
    const values = documentValues(entry.inputs, parsed.output.lengths, running.values);
    if (!values) {
      running.settle(false);
      return { ok: false };
    }
    entry.values = values;
    entry.authorized = true;
    entry.given = values.filter((value) => value !== null).length;
    const area = entry.state.document === "frame" ? parsed.output.area : undefined;
    if (area) entry.unconfirmed = true;
    if ([...running.documents.values()].every((other) => other.authorized)) running.settle(true);
    // The documents before it fill first: it gets nothing once one of them did not fill.
    // A later one's turn may come long after `ready` read the tab, so it is read again;
    // a frame's is given only once the documents around it vouched for its frame element,
    // with its inputs' area when the browser could not confirm it visible.
    let ready =
      (await running.ready) && (await entry.turn) && (entry.first || (await running.current()));
    if (ready && entry.state.document === "frame") {
      const vouch = await frameVouched(
        { reports: options.reports, send, now },
        running,
        entry.state,
        running.expiresAt,
        area,
      );
      if (!vouch.ok) {
        entry.stopped = vouchCause(vouch);
        ready = false;
      }
    }
    entry.values = undefined;
    if (!ready) return { ok: false };
    entry.filled = CARD_DETAIL_ORDER.filter((detail) =>
      entry.inputs.some((input, at) => values[at] !== null && input.field === detail),
    );
    return { ok: true, values };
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
      if (v.is(cardFillAuthorizeSchema, request)) return authorize(request, sender);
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
    idle: (tabId: number): Promise<void> => filling.get(tabId) ?? Promise.resolve(),
    /** The keyboard shortcut's fill, as the popup's **Fill** with its log lines marked. */
    fill: (request: CardFillRequest, marker: CardFillMarker) =>
      fill({ version: 1, type: "card.fill", ...request }, marker),
    /** The tab moved to another URL or closed: its hint goes with the page. */
    tabUpdated(tabId: number, url: string | undefined): void {
      if (hinted.get(tabId) !== cardStatePage(url)) hinted.delete(tabId);
    },
    tabRemoved(tabId: number): void {
      hinted.delete(tabId);
    },
  };
}
export type CardFill = ReturnType<typeof createCardFill>;
