import {
  codeKeywordAllowed,
  MAX_CODE_SOURCE_KEYWORDS,
  type CodeWaitCreated,
  type CodeWaitRequest,
  type CodeWaitSenders,
  type CodeWaitStatus,
  type SealedCodeWaitValue,
} from "@pateat/contracts";
import { DurableObject } from "cloudflare:workers";
import * as v from "valibot";
import { matchOffer, needsModelCheck, type MatchedValue, type MatchedWait } from "./match";
import {
  codeOfferSchema,
  type CodeOffer,
  type CodeOfferResult,
  type ModelQuestion,
  type StoredOfferResult,
} from "./offer";
import { importWaitKey, sealValue } from "./seal";

/** How long a wait lasts from its registration (ADR 0092). */
export const CODE_WAIT_MS = 10 * 60 * 1000;
/** How long one `GET` is held: under Chrome's 30-second bound on an extension fetch. */
export const CODE_WAIT_HOLD_MS = 25 * 1000;
/** Live waits one owner may hold at once; a login registers one. */
export const MAX_CODE_WAITS = 8;
/** How long an expired wait still answers `expired` before it is deleted. */
const EXPIRED_KEPT_MS = 60 * 60 * 1000;
/** How long an offer's result is kept for fumi's `receipt()` and repeated offers. */
const RECEIPT_MS = 7 * 24 * 60 * 60 * 1000;

type State = "waiting" | "ready" | "ambiguous" | "spoiled";

type WaitRow = {
  id: string;
  device_id: string;
  site: string;
  title: string;
  channel: "email" | "sms" | "any";
  kind: "code" | "link" | "any";
  code_length: number | null;
  public_key: string;
  /** The site's learned senders and keywords as JSON `CodeWaitSenders`, checked by the route. */
  senders: string;
  since: number;
  expires: number;
  state: State;
  /** The sealed code or link with its source's recipient, sender and channel. */
  value: string | null;
};

export type CodeWaitRegistration = CodeWaitCreated | "limit" | "bad_key";

/** What `offer()` takes besides the source. */
export type OfferOptions = {
  /** The waits the model check answered `yes` for. */
  modelSaidYes?: readonly string[];
  /**
   * The keywords the model gave with its `yes`, by wait (ADR 0092, Learned senders and
   * keywords).
   */
  modelKeywords?: Readonly<Record<string, readonly string[]>>;
  /** fumi's `attempt.expiresAt`. */
  expiresAt?: number;
};

/**
 * The keywords a sealed value may carry: those the contract lets the extension learn
 * (`codeKeywordAllowed`), each once ignoring letter case, at most
 * `MAX_CODE_SOURCE_KEYWORDS`.
 */
function learnableKeywords(keywords: readonly string[]): string[] {
  const kept = new Map<string, string>();
  for (const keyword of keywords)
    if (codeKeywordAllowed(keyword) && !kept.has(keyword.toLowerCase()))
      kept.set(keyword.toLowerCase(), keyword);
  return [...kept.values()].slice(0, MAX_CODE_SOURCE_KEYWORDS);
}

/** What the match reads of a stored wait. */
const matchedWait = (row: WaitRow): MatchedWait => ({
  site: row.site,
  channel: row.channel,
  kind: row.kind,
  codeLength: row.code_length,
  since: row.since,
  expires: row.expires,
  senders: JSON.parse(row.senders) as CodeWaitSenders,
});

/**
 * One owner's waits for a code or link sent to the person (ADR 0092), addressed by
 * `idFromName(ownerId)`. A wait belongs to the device that registered it. Codes and links
 * are stored only encrypted to the wait's key and are never logged. A wait's learned
 * senders are stored as they came: they are the owner's synced settings, not vault values,
 * and are never logged either.
 */
export class CodeWaits extends DurableObject<Env> {
  /** Held `GET`s per wait, woken when the wait's state changes. */
  readonly #listeners = new Map<string, Set<() => void>>();
  /** `whenHeld` calls not yet answered. */
  readonly #heldWatchers = new Set<{ id: string; count: number; resolve: () => void }>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // A table made before waits carried their senders is dropped: a wait lives ten minutes
    // at most, and no login used one before this column existed.
    const columns = ctx.storage.sql.exec<{ name: string }>("PRAGMA table_info(waits)").toArray();
    if (columns.length && !columns.some((column) => column.name === "senders"))
      ctx.storage.sql.exec("DROP TABLE waits");
    ctx.storage.sql.exec(`
      CREATE TABLE IF NOT EXISTS waits (
        id TEXT PRIMARY KEY,
        device_id TEXT NOT NULL,
        site TEXT NOT NULL,
        title TEXT NOT NULL,
        channel TEXT NOT NULL,
        kind TEXT NOT NULL,
        code_length INTEGER,
        public_key TEXT NOT NULL,
        senders TEXT NOT NULL,
        since INTEGER NOT NULL,
        expires INTEGER NOT NULL,
        state TEXT NOT NULL,
        value TEXT
      );
      CREATE TABLE IF NOT EXISTS receipts (
        operation_id TEXT PRIMARY KEY,
        request_sha256 TEXT NOT NULL,
        result TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
    `);
  }

  #wait(id: string, deviceId: string): WaitRow | undefined {
    return this.ctx.storage.sql
      .exec<WaitRow>("SELECT * FROM waits WHERE id = ? AND device_id = ?", id, deviceId)
      .toArray()[0];
  }

  #wake(id: string) {
    const listeners = this.#listeners.get(id);
    this.#listeners.delete(id);
    for (const wake of listeners ?? []) wake();
  }

  #listen(id: string, wake: () => void) {
    const listeners = this.#listeners.get(id) ?? new Set();
    listeners.add(wake);
    this.#listeners.set(id, listeners);
    for (const watcher of this.#heldWatchers)
      if (listeners.size >= watcher.count && watcher.id === id) {
        this.#heldWatchers.delete(watcher);
        watcher.resolve();
      }
  }

  /** Drops a held `GET`'s listener, and the wait's entry once none is left. */
  #unlisten(id: string, wake: () => void) {
    const listeners = this.#listeners.get(id);
    if (!listeners?.delete(wake) || listeners.size > 0) return;
    this.#listeners.delete(id);
  }

  /**
   * Resolves once `count` `GET`s are held on wait `id`: the signal tests order an offer or
   * a removal after, instead of a set time.
   */
  whenHeld(id: string, count = 1): Promise<void> {
    return new Promise((resolve) => {
      if ((this.#listeners.get(id)?.size ?? 0) >= count) resolve();
      else this.#heldWatchers.add({ id, count, resolve });
    });
  }

  /** Sets the alarm to the next expiry, forgotten wait or old receipt, if any. */
  async #schedule(now: number) {
    const [next] = this.ctx.storage.sql
      .exec<{ at: number | null }>(
        `SELECT min(at) AS at FROM (
          SELECT CASE WHEN expires > ?1 THEN expires ELSE expires + ?2 END AS at FROM waits
          UNION ALL SELECT created_at + ?3 FROM receipts
        )`,
        now,
        EXPIRED_KEPT_MS,
        RECEIPT_MS,
      )
      .toArray();
    if (next?.at == null) await this.ctx.storage.deleteAlarm();
    else await this.ctx.storage.setAlarm(Math.max(next.at, now));
  }

  async register(deviceId: string, request: CodeWaitRequest): Promise<CodeWaitRegistration> {
    try {
      await importWaitKey(request.publicKey);
    } catch {
      return "bad_key";
    }
    const now = Date.now();
    const [live] = this.ctx.storage.sql
      .exec<{ count: number }>("SELECT count(*) AS count FROM waits WHERE expires > ?", now)
      .toArray();
    if ((live?.count ?? 0) >= MAX_CODE_WAITS) return "limit";
    const id = crypto.randomUUID();
    const expires = now + CODE_WAIT_MS;
    const { kty, crv, x, y } = request.publicKey;
    const { email, sms, keywords } = request.senders ?? { email: [], sms: [] };
    this.ctx.storage.sql.exec(
      `INSERT INTO waits (id, device_id, site, title, channel, kind, code_length, public_key,
        senders, since, expires, state) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'waiting')`,
      id,
      deviceId,
      request.site,
      request.title,
      request.channel,
      request.kind,
      request.codeLength ?? null,
      JSON.stringify({ kty, crv, x, y }),
      JSON.stringify({
        email,
        sms,
        keywords: keywords ?? { email: [], sms: [] },
      } satisfies CodeWaitSenders),
      now,
      expires,
    );
    await this.#schedule(now);
    return { id, expires };
  }

  #status(row: WaitRow, now: number): CodeWaitStatus | undefined {
    if (now >= row.expires) return { status: "expired" };
    if (row.state === "ambiguous" || row.state === "spoiled") return { status: row.state };
    if (row.state === "ready" && row.value !== null)
      return { status: "ready", value: JSON.parse(row.value) as SealedCodeWaitValue };
    return undefined;
  }

  /**
   * The wait's state once it has one to report, or `waiting` after `boundMs` (at most
   * `CODE_WAIT_HOLD_MS`) or at its expiry, whichever comes first. A change to the wait
   * answers at once; the timer is only the bound. `null` for an unknown wait or one
   * another device registered.
   */
  async hold(deviceId: string, id: string, boundMs = CODE_WAIT_HOLD_MS) {
    const row = this.#wait(id, deviceId);
    if (!row) return null;
    const first = this.#status(row, Date.now());
    if (first) return first;
    const bound = Math.min(Math.max(boundMs, 0), CODE_WAIT_HOLD_MS, row.expires - Date.now());
    let timer: ReturnType<typeof setTimeout> | undefined;
    let wake: (() => void) | undefined;
    await new Promise<void>((resolve) => {
      wake = resolve;
      timer = setTimeout(resolve, bound);
      this.#listen(id, resolve);
    });
    clearTimeout(timer);
    if (wake) this.#unlisten(id, wake);
    const after = this.#wait(id, deviceId);
    if (!after) return null;
    return this.#status(after, Date.now()) ?? ({ status: "waiting" } satisfies CodeWaitStatus);
  }

  /**
   * Removes a wait: `ack` once its value was received, `remove` when its login ended.
   * `null` for an unknown wait or another device's; else whether the wait held a value the
   * service had given it (`ready`), as one that came while the device stopped holding it.
   */
  async remove(deviceId: string, id: string): Promise<{ given: boolean } | null> {
    const [removed] = this.ctx.storage.sql
      .exec<{ state: State }>(
        "DELETE FROM waits WHERE id = ? AND device_id = ? RETURNING state",
        id,
        deviceId,
      )
      .toArray();
    if (!removed) return null;
    this.#wake(id);
    await this.#schedule(Date.now());
    return { given: removed.state === "ready" };
  }

  #receipt(operationId: string) {
    return this.ctx.storage.sql
      .exec<{ request_sha256: string; result: StoredOfferResult }>(
        "SELECT request_sha256, result FROM receipts WHERE operation_id = ?",
        operationId,
      )
      .toArray()[0];
  }

  /**
   * The stored result of an earlier offer, for fumi's `receipt()`; `not_found` for an
   * operation not offered, or offered with another request hash.
   */
  receipt(operationId: string, requestSha256: string): StoredOfferResult | "not_found" {
    const row = this.#receipt(operationId);
    return row?.request_sha256 === requestSha256 ? row.result : "not_found";
  }

  #liveWaits(now: number) {
    return this.ctx.storage.sql
      .exec<WaitRow>("SELECT * FROM waits WHERE expires > ?", now)
      .toArray()
      .map((row) => ({ row, wait: matchedWait(row) }));
  }

  /**
   * The waits the model check must be asked about before `offer(source)` (ADR 0092,
   * Matching, step 4): each live wait that `source` matches by every rule but its sender,
   * and only when some wait it could match can still take it (one that is neither
   * ambiguous nor spoiled). None for a source that fails `codeOfferSchema`, or whose
   * operation already has a result, so a repeated offer asks no model. Each says whether
   * its site has no learned keyword on the source's channel (`learnKeywords`).
   */
  modelQuestions(source: CodeOffer): ModelQuestion[] {
    const checked = v.safeParse(codeOfferSchema, source);
    if (!checked.success || this.#receipt(source.operationId)) return [];
    const waits = this.#liveWaits(Date.now());
    const asked = waits.filter(({ wait }) => needsModelCheck(wait, checked.output));
    const open = (state: State) => state === "waiting" || state === "ready";
    if (
      !asked.length ||
      ![...asked, ...waits.filter(({ wait }) => matchOffer(wait, checked.output))].some(({ row }) =>
        open(row.state),
      )
    )
      return [];
    const channel = checked.output.channel === "mail" ? "email" : "sms";
    return asked.map(({ row, wait }) => ({
      waitId: row.id,
      site: row.site,
      title: row.title,
      learnKeywords: !wait.senders.keywords?.[channel].length,
    }));
  }

  /**
   * Gives a mail or SMS to the one wait it matches (ADR 0092, Matching): `handled` when
   * exactly one wait matches, `not_applicable` otherwise. `modelSaidYes` lists the waits
   * the model check answered `yes` for; a wait it did not answer for, or answered
   * otherwise, is not matched by step 4. Two or more matching waits are all made
   * ambiguous; a matching wait that already holds a value is spoiled. A repeated operation
   * answers its stored result without matching again, and the same `operationId` with
   * another request hash answers `rejected` (fumi's protocol: a changed body under an
   * operation is refused) without matching or storing anything. A new operation whose
   * attempt expired (`expiresAt`, fumi's `attempt.expiresAt`) answers `retryable_error`
   * with no effect, as fumi's protocol asks of a strict receiver just before its claim. A
   * source that fails `codeOfferSchema` matches nothing. Each wait is matched with the
   * learned senders and keywords it was registered with. A value the model check matched is
   * sealed with the keywords the model gave for its wait (`modelKeywords`), those the
   * contract takes, for the extension to learn. No other call runs until it is done, so two
   * offers never both see a wait as waiting.
   */
  async offer(source: CodeOffer, options: OfferOptions = {}): Promise<CodeOfferResult> {
    const checked = v.safeParse(codeOfferSchema, source);
    if (!checked.success) return "not_applicable";
    return this.ctx.blockConcurrencyWhile(() => this.#offer(checked.output, options));
  }

  async #offer(source: CodeOffer, options: OfferOptions): Promise<CodeOfferResult> {
    const stored = this.#receipt(source.operationId);
    if (stored) return stored.request_sha256 === source.requestSha256 ? stored.result : "rejected";
    const now = Date.now();
    if (options.expiresAt !== undefined && now >= options.expiresAt) return "retryable_error";
    const said = new Set(options.modelSaidYes ?? []);
    const matches: { row: WaitRow; value: MatchedValue }[] = [];
    for (const { row, wait } of this.#liveWaits(now)) {
      const value = matchOffer(wait, source, said.has(row.id));
      if (value) matches.push({ row, value });
    }
    const result = await this.#give(matches, source, options.modelKeywords ?? {});
    this.ctx.storage.sql.exec(
      "INSERT INTO receipts (operation_id, request_sha256, result, created_at) VALUES (?, ?, ?, ?)",
      source.operationId,
      source.requestSha256,
      result,
      now,
    );
    await this.#schedule(now);
    return result;
  }

  async #give(
    matches: { row: WaitRow; value: MatchedValue }[],
    source: CodeOffer,
    modelKeywords: Readonly<Record<string, readonly string[]>>,
  ): Promise<StoredOfferResult> {
    const forget = (id: string, state: State) => {
      this.ctx.storage.sql.exec("UPDATE waits SET state = ?, value = NULL WHERE id = ?", state, id);
      this.#wake(id);
    };
    const [only] = matches;
    if (!only) return "not_applicable";
    if (matches.length > 1) {
      for (const { row } of matches) forget(row.id, "ambiguous");
      return "not_applicable";
    }
    const { row, value } = only;
    // An ambiguous or spoiled wait's login already ended with the person, who needs
    // fumi's notice.
    if (row.state === "ambiguous" || row.state === "spoiled") return "not_applicable";
    if (row.state === "ready") {
      forget(row.id, "spoiled");
      return "handled";
    }
    const keywords =
      value.via === "model" ? learnableKeywords(modelKeywords[row.id] ?? []) : undefined;
    let sealed: SealedCodeWaitValue;
    try {
      sealed = await sealValue(JSON.parse(row.public_key), row.id, {
        ...value,
        recipient: source.recipient,
        sender: source.sender,
        channel: source.channel === "mail" ? "email" : "sms",
        ...(keywords?.length ? { keywords } : {}),
      });
    } catch {
      // Nothing of the source is stored, so it stays the person's; the wait's login ends.
      // Caught here: a throw out of `blockConcurrencyWhile` would reset the object.
      forget(row.id, "spoiled");
      return "not_applicable";
    }
    this.ctx.storage.sql.exec(
      "UPDATE waits SET state = 'ready', value = ? WHERE id = ?",
      JSON.stringify(sealed),
      row.id,
    );
    this.#wake(row.id);
    return "handled";
  }

  /** Forgets values of expired waits and deletes waits and receipts past their keeping. */
  override async alarm() {
    const now = Date.now();
    this.ctx.storage.sql.exec("UPDATE waits SET value = NULL WHERE expires <= ?", now);
    this.ctx.storage.sql.exec("DELETE FROM waits WHERE expires + ? <= ?", EXPIRED_KEPT_MS, now);
    this.ctx.storage.sql.exec("DELETE FROM receipts WHERE created_at + ? <= ?", RECEIPT_MS, now);
    await this.#schedule(now);
  }
}
