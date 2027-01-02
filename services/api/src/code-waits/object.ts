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
import {
  linkCandidate,
  matchOffer,
  needsModelCheck,
  withoutChosenLink,
  type MatchedValue,
  type MatchedWait,
} from "./match";
import {
  codeOfferSchema,
  type CodeOffer,
  type CodeOfferResult,
  type ModelQuestion,
  type StoredOfferResult,
} from "./offer";
import { importWaitKey, sealValue } from "./seal";
import {
  claimSignIn,
  createSignInTable,
  keepSignIn,
  SIGN_IN_KEPT_MS,
  type SignIn,
  type SignInNotice,
} from "../login-notices/store";

/** How long a wait lasts from its registration (ADR 0092). */
export const CODE_WAIT_MS = 10 * 60 * 1000;
/** How long one `GET` is held: under Chrome's 30-second bound on an extension fetch. */
export const CODE_WAIT_HOLD_MS = 25 * 1000;
/** Live waits one owner may hold at once; a login registers one. */
export const MAX_CODE_WAITS = 8;
/**
 * How often one wait's candidate may change (`candidate_seq`) before the person is asked
 * about none any more. Each change answers the device's held `GET` early, and the device sends
 * at most two for each 25 seconds of a wait and a few more (`requestBudget` in the extension's
 * `service/code-waits.ts`), about 27 of its 59 without any change: without a bound, many mails
 * of one domain would spend them and end the wait before its own link came.
 */
export const MAX_CANDIDATE_CHANGES = 10;
/** How long an expired wait still answers `expired` before it is deleted. */
const EXPIRED_KEPT_MS = 60 * 60 * 1000;
/** How long an offer's result is kept for fumi's `receipt()` and repeated offers. */
const RECEIPT_MS = 7 * 24 * 60 * 60 * 1000;

/** Forgets a wait's candidate, once the wait is no longer `waiting`. */
const NO_CANDIDATE = "candidate = NULL, candidate_domain = NULL, candidate_received = NULL";

type State = "waiting" | "ready" | "ambiguous" | "spoiled";

type WaitRow = {
  id: string;
  device_id: string;
  site: string;
  title: string;
  channel: "email" | "sms" | "any";
  kind: MatchedWait["kind"];
  code_length: number | null;
  /** The names of the page's choices as JSON, of a `choice` wait alone, until it ends. */
  choices: string | null;
  public_key: string;
  /** The site's learned senders and keywords as JSON `CodeWaitSenders`, checked by the route. */
  senders: string;
  since: number;
  expires: number;
  state: State;
  /** The sealed code or link with its source's recipient, sender and channel. */
  value: string | null;
  /**
   * A waiting wait's candidate (ADR 0092 amendment of 2026-12-24): the sealed link to the site
   * from mail of another domain, for the person to say whether it is opened, that domain in the
   * clear, so a later mail of the same one replaces it and one of another one ends the asking,
   * and when that mail was received. All null without one.
   */
  candidate: string | null;
  candidate_domain: string | null;
  candidate_received: number | null;
  /** How often the candidate changed: a held `GET` answers one the device has not seen. */
  candidate_seq: number;
  /**
   * 1 once mail of two other domains came, or the candidate changed `MAX_CANDIDATE_CHANGES`
   * times: the person is asked about none any more.
   */
  candidate_closed: number;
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
  /** When fumi stops waiting: `FUMI_WAIT_MS` after the offer arrived. */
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

/** A live wait an offer fits: what it matches, or else the link the person may be asked about. */
type Fitting = {
  row: WaitRow;
  value: MatchedValue | undefined;
  candidate: ReturnType<typeof linkCandidate>;
};

/** What the match reads of a stored wait. */
const matchedWait = (row: WaitRow): MatchedWait => ({
  site: row.site,
  channel: row.channel,
  kind: row.kind,
  codeLength: row.code_length,
  ...(row.choices === null ? {} : { choices: JSON.parse(row.choices) as string[] }),
  since: row.since,
  expires: row.expires,
  senders: JSON.parse(row.senders) as CodeWaitSenders,
});

/**
 * One owner's waits for a code or link sent to the person (ADR 0092), addressed by
 * `idFromName(ownerId)`. A wait belongs to the device that registered it. Codes and links
 * are stored only encrypted to the wait's key and are never logged. A wait's learned
 * senders are stored as they came: they are the owner's synced settings, not vault values,
 * and are never logged either; the domain of a candidate is kept beside it for the wait's
 * life at most, and is never logged. It also keeps the owner's sign-ins of the last hour,
 * which explain the sites' notices of them (ADR 0095).
 */
export class CodeWaits extends DurableObject<Env> {
  /** Held `GET`s per wait, woken when the wait's state changes. */
  readonly #listeners = new Map<string, Set<() => void>>();
  /** The operations `offerLate` has looked at, while the object is in memory. */
  readonly #lateGiven = new Set<string>();
  /** `whenHeld` calls not yet answered. */
  readonly #heldWatchers = new Set<{ id: string; count: number; resolve: () => void }>();

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    // A table made before waits held a page's choices is dropped: a wait lives ten minutes at most,
    // and a login whose wait is gone leaves its page to the person.
    const columns = ctx.storage.sql.exec<{ name: string }>("PRAGMA table_info(waits)").toArray();
    if (columns.length && !columns.some((column) => column.name === "choices"))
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
        choices TEXT,
        public_key TEXT NOT NULL,
        senders TEXT NOT NULL,
        since INTEGER NOT NULL,
        expires INTEGER NOT NULL,
        state TEXT NOT NULL,
        value TEXT,
        candidate TEXT,
        candidate_domain TEXT,
        candidate_received INTEGER,
        candidate_seq INTEGER NOT NULL DEFAULT 0,
        candidate_closed INTEGER NOT NULL DEFAULT 0
      );
      CREATE TABLE IF NOT EXISTS receipts (
        operation_id TEXT PRIMARY KEY,
        request_sha256 TEXT NOT NULL,
        result TEXT NOT NULL,
        created_at INTEGER NOT NULL
      );
    `);
    createSignInTable(ctx.storage.sql);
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

  /** Sets the alarm to the next expiry, forgotten wait, old receipt or sign-in, if any. */
  async #schedule(now: number) {
    const [next] = this.ctx.storage.sql
      .exec<{ at: number | null }>(
        `SELECT min(at) AS at FROM (
          SELECT CASE WHEN expires > ?1 THEN expires ELSE expires + ?2 END AS at FROM waits
          UNION ALL SELECT created_at + ?3 FROM receipts
          UNION ALL SELECT last_at + ?4 FROM sign_ins
        )`,
        now,
        EXPIRED_KEPT_MS,
        RECEIPT_MS,
        SIGN_IN_KEPT_MS,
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
    const { email, sms, keywords, links } = request.senders ?? { email: [], sms: [] };
    this.ctx.storage.sql.exec(
      `INSERT INTO waits (id, device_id, site, title, channel, kind, code_length, choices,
        public_key, senders, since, expires, state)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'waiting')`,
      id,
      deviceId,
      request.site,
      request.title,
      request.channel,
      request.kind,
      request.codeLength ?? null,
      request.choices ? JSON.stringify(request.choices) : null,
      JSON.stringify({ kty, crv, x, y }),
      JSON.stringify({
        email,
        sms,
        keywords: keywords ?? { email: [], sms: [] },
        links: links ?? [],
      } satisfies CodeWaitSenders),
      now - (request.sentWithinMs ?? 0),
      expires,
    );
    await this.#schedule(now);
    return { id, expires };
  }

  /** What the wait has to report, and of a waiting one the candidate not yet `seen`. */
  #status(row: WaitRow, now: number, seen: number): CodeWaitStatus | undefined {
    if (now >= row.expires) return { status: "expired" };
    if (row.state === "ambiguous" || row.state === "spoiled") return { status: row.state };
    if (row.state === "ready" && row.value !== null)
      return { status: "ready", value: JSON.parse(row.value) as SealedCodeWaitValue };
    if (row.candidate_seq > seen)
      return {
        status: "waiting",
        candidate: {
          seq: row.candidate_seq,
          value: row.candidate === null ? null : (JSON.parse(row.candidate) as SealedCodeWaitValue),
        },
      };
    return undefined;
  }

  /**
   * The wait's state once it has one to report, or `waiting` after `boundMs` (at most
   * `CODE_WAIT_HOLD_MS`) or at its expiry, whichever comes first. A change to the wait
   * answers at once; the timer is only the bound. A candidate that changed after the change
   * numbered `seen` answers at once too, as `waiting` with it, and the device asks again.
   * `null` for an unknown wait or one another device registered.
   */
  async hold(deviceId: string, id: string, boundMs = CODE_WAIT_HOLD_MS, seen = 0) {
    const row = this.#wait(id, deviceId);
    if (!row) return null;
    const first = this.#status(row, Date.now(), seen);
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
    return (
      this.#status(after, Date.now(), seen) ?? ({ status: "waiting" } satisfies CodeWaitStatus)
    );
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
   * operation not offered, or offered with another request digest than one named.
   */
  receipt(operationId: string, requestSha256?: string): StoredOfferResult | "not_found" {
    const row = this.#receipt(operationId);
    if (!row) return "not_found";
    return requestSha256 === undefined || row.request_sha256 === requestSha256
      ? row.result
      : "not_found";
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
   * Gives a mail or SMS to the one wait it matches (ADR 0092, Matching): `handled` when exactly
   * one wait matches, `not_applicable` otherwise. `modelSaidYes` lists the waits the model check
   * answered `yes` for; a wait it did not answer for, or answered otherwise, is not matched by
   * step 4. Two or more matching waits are all made ambiguous; a matching wait that already
   * holds a value is spoiled. A repeated operation answers its stored result without matching
   * again, and the same `operationId` with another request digest answers `rejected` (fumi's
   * protocol: a changed body under an operation is refused) without matching or storing
   * anything. A new operation whose time is up (`expiresAt`, when fumi stops waiting)
   * answers `retryable_error` with no effect, as fumi's protocol asks of a strict receiver just
   * before its claim. A source that fails `codeOfferSchema` matches nothing. Each wait is
   * matched with the learned senders and keywords it was registered with. A link that came only
   * through a domain the person always opens is given only when the mail fits no other live
   * wait, as a match or a candidate (`withoutChosenLink`): no other wait loses its own match to
   * it, and with no match left the mail is the person's and the waits go on. A value the model
   * check matched is sealed with the keywords the model gave for its wait (`modelKeywords`),
   * those the contract takes, for the extension to learn. Mail that matches no wait may still be
   * a candidate the person is asked about (`#propose`), and answers `not_applicable` all the
   * same. No other call runs until it is done, so two offers never both see a wait as waiting.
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
    const { fitting, matches } = this.#matching(source, options.modelSaidYes ?? [], now);
    const result = await this.#give(matches, source, options.modelKeywords ?? {});
    if (!matches.length) await this.#propose(fitting, source);
    this.#keepReceipt(source, result, now);
    await this.#schedule(now);
    return result;
  }

  /**
   * Gives a source whose offer fumi was answered `not_applicable` to the wait it matches now
   * that a model check the answer did not wait for said `yes` (ADR 0092, amendment of
   * 2026-12-31), by the rules of `offer`. The stored result stays what fumi was told, so the
   * person also keeps fumi's notice. Without that result nothing is given.
   */
  async offerLate(
    source: CodeOffer,
    options: Pick<OfferOptions, "modelSaidYes" | "modelKeywords">,
  ): Promise<void> {
    const checked = v.safeParse(codeOfferSchema, source);
    if (!checked.success) return;
    await this.ctx.blockConcurrencyWhile(async () => {
      const stored = this.#receipt(source.operationId);
      if (stored?.request_sha256 !== source.requestSha256 || stored.result !== "not_applicable")
        return;
      // Two attempts of one operation at once would each bring the answer, and the second would
      // spoil the wait the first gave the code to.
      if (this.#lateGiven.has(source.operationId)) return;
      this.#lateGiven.add(source.operationId);
      const said = options.modelSaidYes ?? [];
      const { matches } = this.#matching(checked.output, said, Date.now());
      await this.#give(matches, checked.output, options.modelKeywords ?? {});
    });
  }

  /** The live waits an offer fits, and of those the ones it matches. */
  #matching(source: CodeOffer, modelSaidYes: readonly string[], now: number) {
    const said = new Set(modelSaidYes);
    const fitting: Fitting[] = this.#liveWaits(now).flatMap(({ row, wait }) => {
      const value = matchOffer(wait, source, said.has(row.id));
      const candidate = value ? undefined : linkCandidate(wait, source);
      return value || candidate ? [{ row, value, candidate }] : [];
    });
    const fits = fitting.flatMap(({ row, value: found }) => {
      const value = found && fitting.length > 1 ? withoutChosenLink(found) : found;
      return value ? [{ row, value }] : [];
    });
    // Mail that names a page's choices is that page's, whatever link it also holds.
    const named = fits.filter(({ value }) => value.kind === "choice");
    return { fitting, matches: named.length ? named : fits };
  }

  #keepReceipt(
    { operationId, requestSha256 }: { operationId: string; requestSha256: string },
    result: StoredOfferResult,
    now: number,
  ) {
    this.ctx.storage.sql.exec(
      "INSERT INTO receipts (operation_id, request_sha256, result, created_at) VALUES (?, ?, ?, ?)",
      operationId,
      requestSha256,
      result,
      now,
    );
  }

  /** Keeps a sign-in Pateat makes now on a device (ADR 0095). */
  async signedIn(signIn: SignIn): Promise<void> {
    const now = Date.now();
    keepSignIn(this.ctx.storage.sql, signIn, now);
    await this.#schedule(now);
  }

  /**
   * Closes a site's sign-in notice that one of Pateat's own sign-ins explains (ADR 0095):
   * `handled` then, else `not_applicable`, as always for a mail that is no such notice
   * (`notice` undefined). Results are kept and repeated as `offer`'s are, and a new operation
   * whose attempt expired takes no sign-in. It takes one before it first awaits, so two
   * notices never share one.
   */
  async closeNotice(
    operation: { operationId: string; requestSha256: string; expiresAt: number },
    notice: SignInNotice | undefined,
  ): Promise<CodeOfferResult> {
    const stored = this.#receipt(operation.operationId);
    if (stored)
      return stored.request_sha256 === operation.requestSha256 ? stored.result : "rejected";
    const now = Date.now();
    if (now >= operation.expiresAt) return "retryable_error";
    const closed =
      notice !== undefined && claimSignIn(this.ctx.storage.sql, notice, operation.operationId);
    const result = closed ? "handled" : "not_applicable";
    this.#keepReceipt(operation, result, now);
    await this.#schedule(now);
    return result;
  }

  /** Replaces a wait's candidate, or withdraws it, and tells its held `GET`. */
  #setCandidate(
    id: string,
    candidate?: { sealed: SealedCodeWaitValue; domain: string; received: number },
    closed = false,
  ) {
    this.ctx.storage.sql.exec(
      `UPDATE waits SET candidate = ?, candidate_domain = ?, candidate_received = ?,
        candidate_closed = ?, candidate_seq = candidate_seq + 1 WHERE id = ?`,
      candidate ? JSON.stringify(candidate.sealed) : null,
      candidate?.domain ?? null,
      candidate?.received ?? null,
      closed ? 1 : 0,
      id,
    );
    this.#wake(id);
  }

  /**
   * Keeps mail that was given to no wait as the candidate of the one waiting wait it fits
   * (`linkCandidate`; ADR 0092 amendment of 2026-12-24), beside the wait's state, which stays
   * `waiting`: the person says whether its link is opened, and the source still answers
   * `not_applicable`, so fumi's own notice stays. The newest mail of one domain wins. Mail of
   * a second domain ends the asking for the wait, as nothing tells which one the login sent,
   * and so does the mail after `MAX_CANDIDATE_CHANGES` changes. Mail that fits two waits, also
   * where one always opens its domain's links, is no wait's, and withdraws what they hold.
   */
  async #propose(fitting: Fitting[], source: CodeOffer): Promise<void> {
    const [only] = fitting;
    if (!only) return;
    if (fitting.length > 1) {
      for (const { row } of fitting) if (row.candidate !== null) this.#setCandidate(row.id);
      return;
    }
    const { row, candidate } = only;
    if (!candidate) return;
    const { url, domain } = candidate;
    if (row.state !== "waiting" || row.candidate_closed) return;
    if (row.candidate_domain !== null && row.candidate_domain !== domain) {
      this.#setCandidate(row.id, undefined, true);
      return;
    }
    const received = Date.parse(source.receivedAt ?? "");
    // fumi may offer an older mail after a newer one, as from its backlog.
    if (row.candidate_received !== null && received < row.candidate_received) return;
    if (row.candidate_seq >= MAX_CANDIDATE_CHANGES) {
      this.#setCandidate(row.id, undefined, true);
      return;
    }
    try {
      const sealed = await sealValue(JSON.parse(row.public_key), row.id, {
        kind: "candidate",
        url,
        recipient: source.recipient,
        domain,
      });
      this.#setCandidate(row.id, { sealed, domain, received });
    } catch {
      // Nothing of the source is stored; an older link it replaces may no longer work.
      if (row.candidate !== null) this.#setCandidate(row.id);
    }
  }

  async #give(
    matches: { row: WaitRow; value: MatchedValue }[],
    source: CodeOffer,
    modelKeywords: Readonly<Record<string, readonly string[]>>,
  ): Promise<StoredOfferResult> {
    const forget = (id: string, state: State) => {
      this.ctx.storage.sql.exec(
        `UPDATE waits SET state = ?, value = NULL, ${NO_CANDIDATE} WHERE id = ?`,
        state,
        id,
      );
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
      `UPDATE waits SET state = 'ready', value = ?, ${NO_CANDIDATE} WHERE id = ?`,
      JSON.stringify(sealed),
      row.id,
    );
    this.#wake(row.id);
    return "handled";
  }

  /** Forgets values of expired waits and deletes what is past its keeping. */
  override async alarm() {
    const now = Date.now();
    this.ctx.storage.sql.exec(
      `UPDATE waits SET value = NULL, choices = NULL, ${NO_CANDIDATE} WHERE expires <= ?`,
      now,
    );
    this.ctx.storage.sql.exec("DELETE FROM waits WHERE expires + ? <= ?", EXPIRED_KEPT_MS, now);
    this.ctx.storage.sql.exec("DELETE FROM receipts WHERE created_at + ? <= ?", RECEIPT_MS, now);
    this.ctx.storage.sql.exec("DELETE FROM sign_ins WHERE last_at + ? <= ?", SIGN_IN_KEPT_MS, now);
    await this.#schedule(now);
  }
}
