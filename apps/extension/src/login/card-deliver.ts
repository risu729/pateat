import type { CardDetail, DetailField, DetailFormat } from "@pateat/contracts";
import { registrableSite } from "@pateat/contracts/site";
import * as v from "valibot";
import type { Browser } from "wxt/browser";
import { senderDocumentOrigin } from "../messaging/sender";
import { cardBrandOf } from "../page/card-hints";
import type { CardDocumentState, CardTabState } from "./card-form-state";
import {
  CARD_DETAIL_ORDER,
  cardDocumentResultSchema,
  cardFillAuthorizeSchema,
  cardFillCommandSchema,
  type CardDocumentCause,
  type CardDocumentResult,
  type CardFillFailure,
  type CardFillInput,
  type CardFillValue,
} from "./card-fill-wire";
import { frameVouched, type CardFrameSend, type FrameVouch } from "./card-fill-frame";
import type { CardFrameReports } from "./card-form-describe";
import { documentDetails } from "./card-section";
import { holderNameValue } from "./card-holder-name";
import { detailFieldValues, detailValue } from "./details";

// How a card fill's values reach the documents it names (ADR 0035 amendment of
// 2026-12-11), for the popup's **Fill**, the keyboard shortcut and the card kept for a
// login's card verification form (amendment of 2026-12-25): each document checks its
// inputs, asks for their values and is given only those, once every one of them asked.
// Which card is read, and whether the page may have it, is decided before (`card-fill.ts`).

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
  /**
   * A card verification form that asks for the paying bank account's last four digits:
   * `filled`, or why they were left to the person (`AccountDigitsMiss`).
   */
  bank?: string | undefined;
  /** The card item asked for the master password first. */
  reprompt?: boolean;
  ms?: number;
  /**
   * The keyboard shortcut started the fill, or opened the popup instead (`popup`); or the
   * card kept for the tab's login filled its card verification form (`auto`).
   */
  via?: "shortcut" | "auto";
  /**
   * The fill line of the shortcut, or of a card chosen without the person: why that card, as
   * `site-default`, `last-used`, `name` or `ai`.
   */
  by?: string;
};

/** The card fields each detail is read from. */
export const detailFields: Readonly<Record<CardDetail, readonly string[]>> = {
  "card-number": ["card.number"],
  "card-expiry": ["card.expMonth", "card.expYear"],
  "card-code": ["card.code"],
  "card-name": ["card.cardholderName"],
  "card-brand": ["card.brand"],
  // Read from another item (`card-account-digits.ts`), as ACCOUNT_LAST_4 below.
  "account-last-4": [],
};

/** Where {@link CardValues} holds the paying bank account's last four digits. */
export const ACCOUNT_LAST_4 = "account.last4";

/**
 * What a fill's documents hold: a payment form's card, or a card verification form's
 * expiry date and security code, asked for by the person or by the card kept for the
 * tab's login (`auto`).
 */
export type CardFillForm = { form: "payment" } | { form: "verification"; mode: "person" | "auto" };

/** The card's values read for one fill; cleared once it ends. */
export type CardValues = Partial<Record<string, string>>;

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
  form: CardFillForm;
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
  /** Told right before a document's values are given to it, which false refuses. */
  granted?: (() => Promise<boolean>) | undefined;
};

/**
 * A document's inputs as the fill names them, from its judgement; the one for a bank
 * account's last four digits only when `values` hold them, else it is left as it is.
 */
function fillInputs(entry: CardDocumentState, values: CardValues): CardFillInput[] {
  if (entry.judgement.outcome !== "judged") return [];
  const named = entry.judgement.details.filter(
    (detail) => detail.field !== "account-last-4" || values[ACCOUNT_LAST_4] !== undefined,
  );
  return named.map((detail) => ({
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
 * parts; the security code; the holder's name, trimmed, or the half of it and in the
 * script the input asks for (`holderNameValue`); and the brand as `card.brand`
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
  const holder = card["card.cardholderName"];
  for (const [at, input] of inputs.entries()) {
    if (input.field === "card-name" && holder !== undefined) {
      const name = holderNameValue(holder, input as Parameters<typeof holderNameValue>[1]);
      // One Pateat split or wrote in kana that is too long for its input is left out, as
      // the person types it then; the name as the card has it is checked by the page.
      const made = input.part !== undefined || input.format !== undefined;
      const long = made && lengths[at]! > 0 && name !== undefined && name.length > lengths[at]!;
      if (name !== undefined && name.length <= 128 && !long)
        values[at] = { kind: "text", value: name };
      continue;
    }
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
    else if (input.field === "account-last-4") value = card[ACCOUNT_LAST_4];
    else if (input.field === "card-brand" && card["card.brand"] !== undefined) {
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

/** One fill to deliver, its card read and every check of the page and the settings made. */
export type CardDelivery = {
  tabId: number;
  fillId: string;
  form: CardFillForm;
  /** The top document the fill is for, and its origin. */
  top: string;
  topOrigin: string;
  /** The page's frames as the state bound them. */
  frames: CardTabState["frames"];
  /** The documents to fill, the top one first. */
  documents: readonly CardDocumentState[];
  values: CardValues;
  /** Whether the tab, its state and the settings still allow the fill, read now. */
  current(): Promise<boolean>;
  /**
   * For a card verification form: its values are about to be given to the document, which
   * gets none when this answers false (`CardVerifyHooks`).
   */
  granted?: (() => Promise<boolean>) | undefined;
  report(line: CardFillLine): void;
  /** Aborted to give the fill up at once, its values taken back. */
  withdrawn?: AbortSignal | undefined;
};

/** What a delivery filled, or why it filled nothing; what some documents took is taken back. */
export type CardDelivered =
  | {
      ok: true;
      documents: CardDocumentState[];
      /** The details filled, by host, in the documents' order. */
      filled: { host: string; details: CardDetail[] }[];
      /** A card verification form that shows an amount or names an order or a payment. */
      payment: boolean;
    }
  | { ok: false; reason: CardFillFailure };

/** The fills under way in the worker, and their documents' requests for their values. */
export function createCardDelivery(options: {
  /** The frames' reports of the nonces the documents around them post (`frameVouched`). */
  reports: CardFrameReports;
  send: CardFrameSend;
  now(): number;
  waitMs: number;
}) {
  const { send, now, waitMs } = options;
  const fills = new Map<string, RunningFill>();

  /** Fills the job's documents, reporting each one's line. */
  async function deliver(job: CardDelivery): Promise<CardDelivered> {
    const { tabId, fillId, form, documents, values, report } = job;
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
    const giveUp = setTimeout(() => givenUp.resolve(undefined), waitMs + CARD_FILL_ANSWER_GRACE_MS);
    // The person's own press takes the tab from an automatic fill at once.
    const withdraw = () => {
      settle(false);
      givenUp.resolve(undefined);
    };
    if (job.withdrawn?.aborted) withdraw();
    job.withdrawn?.addEventListener("abort", withdraw, { once: true });
    /** Documents given up unanswered: they may still hold values, so they are cleared too. */
    const unanswered = new Set<string>();
    let checked: Promise<boolean> | undefined;
    /** The tab, its state or the settings changed while the documents checked theirs. */
    let changed = false;
    const running: RunningFill = {
      tabId,
      form,
      top: job.top,
      topOrigin: job.topOrigin,
      frames: job.frames,
      expiresAt,
      documents: new Map(
        documents.map((entry) => [
          entry.documentId,
          {
            state: entry,
            inputs: fillInputs(entry, values),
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
        checked ??= job.current().then((still) => {
          changed = !still;
          return still;
        });
        return checked;
      }),
      current: () =>
        job.current().then((still) => {
          changed ||= !still;
          return still;
        }),
      granted: job.granted,
    };
    fills.set(fillId, running);
    /** One document's command, answered once it checked and filled its inputs. */
    const ask = async (entry: CardDocumentState) => {
      // Read by its schema, so a card verification form's command never names a number.
      const command = v.safeParse(cardFillCommandSchema, {
        version: 1,
        type: "card.fill.document",
        fillId,
        ...form,
        origin: entry.origin,
        path: entry.path,
        expiresAt,
        inputs: running.documents.get(entry.documentId)!.inputs,
      });
      if (!command.success) {
        settle(false);
        return { entry, result: { ok: false, reason: "not-authorized" } as const };
      }
      const sent = send(
        { tabId, frameId: entry.frameId, documentId: entry.documentId },
        command.output,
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
    job.withdrawn?.removeEventListener("abort", withdraw);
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
      const reason: CardFillFailure = changed
        ? "page-changed"
        : reasons.includes("form-changed")
          ? "form-changed"
          : reasons.every((entry) => entry === "page-changed")
            ? "page-changed"
            : "not-filled";
      return { ok: false, reason };
    }
    return {
      ok: true,
      documents: results.map(({ entry }) => entry),
      filled: results.flatMap(({ entry }) => {
        const host = URL.parse(entry.origin)?.hostname;
        const named = running.documents.get(entry.documentId)!.filled;
        return host && named.length ? [{ host, details: named }] : [];
      }),
      payment: results.some(({ result }) => result.ok && result.payment === true),
    };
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
    // A card verification form gets all of its details or none.
    if (!values || (running.form.form === "verification" && values.includes(null))) {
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
    if (ready && running.granted)
      ready =
        (await running.granted().catch(() => false)) && fills.get(parsed.output.fillId) === running;
    entry.values = undefined;
    if (!ready) return { ok: false };
    entry.filled = CARD_DETAIL_ORDER.filter((detail) =>
      entry.inputs.some((input, at) => values[at] !== null && input.field === detail),
    );
    return { ok: true, values };
  }

  return { deliver, authorize };
}
