import { equalBytes, sha256, type PasskeyAssertion } from "@risu729/recludat-provider/webauthn";
import * as v from "valibot";
import { canonicalJson, siteDefaultConnection } from "@pateat/contracts";
import type { LocalFieldValue } from "@risu729/recludat-provider";
import { createRegexRunner, type RegexRunner } from "../crypto/regex";
import type { LoginFieldRequest, LoginFieldScope, PageUsernameRead } from "../login/vault";
import {
  accountSchema,
  admitCatalog,
  admitContext,
  combineCatalogs,
  type AdmittedCatalog,
  type RecludatAccount,
  type RecludatContext,
  type RecludatSnapshot,
} from "./recludat-catalog";
import {
  admitField,
  detailGrant,
  fieldChoices,
  passkeyUsernames,
  usernameGrants,
  type FieldIntent,
} from "./recludat-fields";
import {
  admitAssertion,
  assertionChoices,
  type AssertionIntent,
  type RecludatAssertion,
} from "./recludat-passkeys";

export type {
  RecludatCatalog,
  RecludatContext,
  RecludatItem,
  RecludatSnapshot,
} from "./recludat-catalog";

/** Inject only the managed host's authenticated Recludat client. It finishes all
 * pages before answering, checks the connection, revocation and both generations
 * at every use, and rejects on failure. No caller-supplied URL or bearer. */
export interface RecludatClient {
  catalog(signal?: AbortSignal): Promise<unknown>;
  /** A session can retire this exact catalog while matching or releasing a value. */
  catalogSignal?(catalog: unknown): AbortSignal;
  field(
    snapshot: RecludatSnapshot,
    id: string,
    slot: string,
    code: boolean,
    signal?: AbortSignal,
  ): Promise<unknown>;
  /** The login usernames of 1 to 32 distinct items, in order, all from one check or none. */
  usernames(
    snapshot: RecludatSnapshot,
    ids: readonly string[],
    signal?: AbortSignal,
  ): Promise<unknown>;
  assertion(
    snapshot: RecludatSnapshot,
    id: string,
    input: RecludatAssertion,
    signal?: AbortSignal,
  ): Promise<unknown>;
}

export type RecludatChoice = Readonly<{ id: string; label: string }>;
const unavailable = Object.freeze({ kind: "unavailable" as const });
type Choices<Choice extends RecludatChoice> =
  | { kind: "ready"; choices: Choice[]; preferred?: Choice }
  | typeof unavailable;
type Value = LocalFieldValue | (PasskeyAssertion & { kind: "assertion" }) | typeof unavailable;
export type RecludatAttemptOptions<Context = RecludatContext> = {
  current: () => Promise<Context>;
  nowMs?: () => number;
  regex?: RegexRunner;
};
type Options = RecludatAccount & RecludatAttemptOptions & { client: RecludatClient };
type Intent = FieldIntent | AssertionIntent;
/** How many usernames one exchange answers. */
export const USERNAMES_PER_EXCHANGE = 32;
type Listing = Awaited<ReturnType<typeof fieldChoices | typeof assertionChoices>>;
type Grant = Listing["entries"][number]["grant"];

function combine(first?: AbortSignal, second?: AbortSignal) {
  return first && second ? AbortSignal.any([first, second]) : (first ?? second);
}

function admitIntent(input: Intent): Intent {
  const intent = structuredClone(input);
  if (intent.kind === "field") {
    if (typeof intent.slot !== "string" || typeof intent.code !== "boolean")
      throw new Error("unavailable");
  } else if (intent.kind !== "assertion" || typeof intent.userActivation !== "boolean")
    throw new Error("unavailable");
  return intent;
}

// A changed candidate set under an unchanged generation is a protocol error. Compare
// the metadata that could affect the choice, without keeping every item in the handle.
function catalogDigest({ snapshot, logins, details, uriContext }: AdmittedCatalog) {
  const compared = canonicalJson([snapshot, logins, details, uriContext]);
  return sha256(new TextEncoder().encode(compared));
}

/** One managed login attempt. Keep this object and its choices inside the trusted
 * extension. A new search or a single use retires all choices of the previous search.
 * Nothing here registers a Chrome message listener or changes the local provider. */
export function createRecludatBackend({
  client,
  current,
  connectionId,
  userId,
  server,
  ...options
}: Options) {
  const account = { connectionId, userId, server };
  return createRecludatAttempt({
    ...options,
    mode: "single",
    current: async () => admitContext(await current()),
    connection: (id) => (id === connectionId ? { account, client } : undefined),
    choice: ({ id, label }) => Object.freeze({ id, label }),
    async scan(ctx, signal) {
      const binding = v.parse(accountSchema, account);
      const raw = await client.catalog(signal);
      const cancellation = combine(signal, client.catalogSignal?.(raw));
      cancellation?.throwIfAborted();
      const source = admitCatalog(raw, binding, ctx);
      const digest = await catalogDigest(source);
      return {
        sources: [source],
        signal: cancellation,
        async confirm(cancel) {
          const live = admitCatalog(await client.catalog(cancel), binding, ctx);
          if (!equalBytes(await catalogDigest(live), digest)) throw new Error("unavailable");
        },
      };
    },
  });
}

type Scan = {
  sources: readonly AdmittedCatalog[];
  signal: AbortSignal | undefined;
  /** Reads the catalogs again, without that of `exchanged` unless `all` are asked for. */
  confirm(signal?: AbortSignal, all?: boolean): Promise<void>;
  /** The connection whose catalog the exchange that follows confirms. */
  exchanged?: string | undefined;
};

/** The nested worker accepts one regex batch at a time. */
export function serialRegexRunner(regex: RegexRunner): RegexRunner {
  let idle = Promise.resolve();
  return {
    run(patterns, url) {
      const result = idle.then(() => regex.run(patterns, url));
      idle = result.then(
        () => undefined,
        () => undefined,
      );
      return result;
    },
  };
}

/** Both managed adapters use the same document checks, policy, one-use
 * choices and exchange. Only a connection set can decide automatically. */
export function createRecludatAttempt<
  Context extends RecludatContext & { askEveryTime?: boolean },
  Choice extends RecludatChoice,
>({
  current,
  connection: lookup,
  scan,
  choice: present,
  mode,
  nowMs = Date.now,
  regex = createRegexRunner(),
}: RecludatAttemptOptions<Context> & {
  mode: "single" | "set";
  connection(id: string): { account: RecludatAccount; client: RecludatClient } | undefined;
  /** With `forExchange` the caller asks for a value at once, or uses nothing it is given. */
  scan(ctx: Context, signal?: AbortSignal, forExchange?: boolean): Promise<Scan>;
  choice(entry: RecludatChoice & { connectionId: string }): Choice;
}) {
  let generation = 0;
  const choices = new WeakMap<
    Choice,
    {
      generation: number;
      context: string;
      origin: string;
      confirm: Scan["confirm"];
      snapshot: RecludatSnapshot;
      grant: Grant;
      signal: AbortSignal | undefined;
    }
  >();
  // Overlapping searches can cancel one another.
  const runner = serialRegexRunner(regex);
  async function recheck(context: string) {
    const ctx = await current();
    if (canonicalJson(ctx) !== context) throw new Error("unavailable");
  }
  // A queued cancellation or new search can run after recheck resolves. Test
  // both conditions in the continuation that actually sends or publishes.
  function active(version: number, signal?: AbortSignal) {
    return generation === version && !signal?.aborted;
  }
  async function check(
    context: string,
    version: number,
    signal: AbortSignal | undefined,
    confirm?: Scan["confirm"],
  ) {
    if (!active(version, signal)) throw new Error("unavailable");
    if (confirm) {
      await recheck(context);
      if (!active(version, signal)) throw new Error("unavailable");
      await confirm(signal);
      if (!active(version, signal)) throw new Error("unavailable");
    }
    await recheck(context);
  }
  const backend = {
    /** With `forExchange` the caller uses a choice at once and shows none, as the list may
     * be of a vault that has changed since. The exchange of `use` then says so. */
    async candidates(
      input: Intent,
      signal?: AbortSignal,
      forExchange = false,
    ): Promise<Choices<Choice>> {
      const version = ++generation;
      try {
        signal?.throwIfAborted();
        const intent = admitIntent(input);
        const ctx = await current();
        const context = canonicalJson(ctx);
        if (!context || !active(version, signal)) return unavailable;
        const { sources, signal: cancellation, confirm } = await scan(ctx, signal, forExchange);
        if (!active(version, cancellation)) return unavailable;
        const source = combineCatalogs(sources);
        const result =
          intent.kind === "field"
            ? await fieldChoices(source, ctx, intent, runner)
            : await assertionChoices(source, ctx, intent);
        await check(context, version, cancellation, mode === "set" ? confirm : undefined);
        if (!active(version, cancellation)) return unavailable;
        let selected = result.preferred;
        // A page that names its credentials names the account, whatever the saved one is.
        const named =
          intent.kind === "assertion" && (intent.request.allowCredentials?.length ?? 0) > 0;
        if (mode === "set" && !ctx.attempt) {
          // The ordinary passkey selector can return a sole alternative.
          // A managed launch must not replace a missing saved account.
          const saved = ctx.settings.siteDefaults.find((entry) => entry.origin === ctx.destination);
          const mapped = saved && siteDefaultConnection(saved, source.catalog);
          if (
            ctx.askEveryTime ||
            (saved &&
              !named &&
              (!mapped?.ok ||
                !selected ||
                mapped.connectionId !== selected.connectionId ||
                saved.itemId !== selected.id))
          )
            selected = undefined;
        }
        let preferred: Choice | undefined;
        const list = result.entries.map((entry) => {
          const { connectionId, grant } = entry;
          const choice = present(entry);
          if (entry === selected) preferred = choice;
          else if (mode === "set") return choice;
          choices.set(choice, {
            generation: version,
            context,
            origin: ctx.destination,
            confirm,
            snapshot: source.byId.get(connectionId)!.snapshot,
            grant,
            signal: cancellation,
          });
          return choice;
        });
        return { kind: "ready", choices: list, ...(preferred ? { preferred } : {}) };
      } catch {
        return unavailable;
      }
    },
    async use(choice: Choice, signal?: AbortSignal): Promise<Value> {
      const held = choices.get(choice);
      if (!held || held.generation !== generation) return unavailable;
      const version = ++generation;
      const { grant, snapshot, context, confirm } = held;
      if (!grant) return unavailable;
      try {
        const cancellation = combine(held.signal, signal);
        cancellation?.throwIfAborted();
        await check(context, version, cancellation, confirm);
        if (!active(version, cancellation)) return unavailable;
        const { client } = lookup(snapshot.connectionId)!;
        if (grant.kind === "field") {
          const raw = await client.field(
            snapshot,
            choice.id,
            grant.slot,
            grant.expected === "otp",
            cancellation,
          );
          await check(context, version, cancellation, mode === "set" ? confirm : undefined);
          const result = admitField(raw, grant, nowMs());
          return active(version, cancellation) ? result : unavailable;
        }
        const raw = await client.assertion(snapshot, choice.id, grant.input, cancellation);
        const result = await admitAssertion(raw, grant);
        await check(context, version, cancellation, mode === "set" ? confirm : undefined);
        return active(version, cancellation) ? result : unavailable;
      } catch {
        // Errors from a host or a response parser can contain arbitrary input.
        return unavailable;
      }
    },
  };
  /** The connection entry of a request still names this registered account and a usable item. */
  function registered(connection: LoginFieldRequest["connection"], itemId: string) {
    const account = lookup(connection.id)?.account;
    return (
      account !== undefined &&
      connection.provider === "bitwarden" &&
      connection.server === account.server &&
      connection.userId === account.userId &&
      (connection.state === "ready" || connection.state === "review-required") &&
      !connection.quarantinedItemIds?.includes(itemId)
    );
  }
  /** The usernames of accounts that the runtime compares with the page or hides from it, or,
   * with `rpId`, of accounts with a passkey. They need not match the page's URL. The page
   * must stay the same. One without a username the settings allow stays `undefined`; any
   * other failure ends all. */
  async function pageUsernames(
    reads: readonly PageUsernameRead[],
    signal?: AbortSignal,
    rpId?: string,
  ): Promise<(string | undefined)[]> {
    const version = ++generation;
    signal?.throwIfAborted();
    if (!reads.every(({ connection, itemId }) => registered(connection, itemId)))
      throw new Error("unavailable");
    const ctx = await current();
    const context = canonicalJson(ctx);
    if (!context || ctx.attempt || !active(version, signal)) throw new Error("unavailable");
    const { sources, signal: cancellation, confirm, exchanged } = await scan(ctx, signal, true);
    if (!active(version, cancellation)) throw new Error("unavailable");
    const source = combineCatalogs(sources);
    const entries =
      rpId === undefined
        ? usernameGrants(source, ctx, (from, { id }) =>
            reads.some(({ connection, itemId }) => connection.id === from && itemId === id),
          )
        : passkeyUsernames(source, ctx, rpId);
    await check(context, version, cancellation);
    if (!active(version, cancellation)) throw new Error("unavailable");
    const values = new Map<string, Map<string, string>>();
    let answered = false;
    await Promise.all(
      Map.groupBy(reads, ({ connection }) => connection.id)
        .entries()
        .map(async ([connectionId, wanted]) => {
          const snapshot = source.byId.get(connectionId)?.snapshot;
          if (
            !snapshot ||
            wanted.some((read) => read.connection.snapshotId !== snapshot.snapshotId)
          )
            throw new Error("unavailable");
          const ids = new Set(wanted.map(({ itemId }) => itemId));
          // The caller already found a passkey in each, so one missing here has changed.
          const listed = new Set(
            entries.flatMap((entry) => (entry.connectionId === connectionId ? [entry.id] : [])),
          );
          if (rpId !== undefined && !ids.isSubsetOf(listed)) throw new Error("unavailable");
          const asked = entries.flatMap(({ connectionId: from, id, grant }) =>
            from === connectionId && ids.has(id) && grant?.kind === "field" ? [{ id, grant }] : [],
          );
          const found = new Map<string, string>();
          values.set(connectionId, found);
          for (let start = 0; start < asked.length; start += USERNAMES_PER_EXCHANGE) {
            const group = asked.slice(start, start + USERNAMES_PER_EXCHANGE);
            // eslint-disable-next-line no-await-in-loop -- one exchange at a time per connection
            const raw = await lookup(connectionId)!.client.usernames(
              snapshot,
              group.map(({ id }) => id),
              cancellation,
            );
            if (
              !Array.isArray(raw) ||
              raw.length !== group.length ||
              !active(version, cancellation)
            )
              throw new Error("unavailable");
            answered ||= connectionId === exchanged;
            for (const [index, { id, grant }] of group.entries()) {
              const value = admitField(raw[index], grant, nowMs());
              if (value.kind !== "text") throw new Error("unavailable");
              found.set(id, value.value);
            }
          }
        }),
    );
    // A change to any connection, also one that was not asked, withholds every username.
    // The exchange has just confirmed its own.
    await check(context, version, cancellation, (cancel) => confirm(cancel, !answered));
    if (!active(version, cancellation)) throw new Error("unavailable");
    return reads.map(({ connection, itemId }) => values.get(connection.id)?.get(itemId));
  }
  /** One value of an item that the runtime chose for a detail (`detailGrant`). As with
   * `pageUsernames`, the item need not match the page, which must stay the same. */
  async function detailField(
    { account: { connectionId, itemId, origin }, connection, fieldId, code }: LoginFieldRequest,
    signal?: AbortSignal,
  ): Promise<string> {
    const version = ++generation;
    signal?.throwIfAborted();
    if (code || connection.id !== connectionId || !registered(connection, itemId))
      throw new Error("unavailable");
    const ctx = await current();
    const context = canonicalJson(ctx);
    if (!context || ctx.attempt || ctx.destination !== origin || !active(version, signal))
      throw new Error("unavailable");
    const { sources, signal: cancellation, confirm, exchanged } = await scan(ctx, signal, true);
    if (!active(version, cancellation)) throw new Error("unavailable");
    const source = combineCatalogs(sources);
    const snapshot = source.byId.get(connectionId)?.snapshot;
    const grant = detailGrant(source, ctx, { connectionId, itemId, slot: fieldId });
    if (!snapshot || !grant || connection.snapshotId !== snapshot.snapshotId)
      throw new Error("unavailable");
    await check(context, version, cancellation);
    if (!active(version, cancellation)) throw new Error("unavailable");
    const { client } = lookup(connectionId)!;
    const raw = await client.field(snapshot, itemId, grant.slot, false, cancellation);
    // The exchange has just confirmed its own connection.
    const all = connectionId !== exchanged;
    await check(context, version, cancellation, (cancel) => confirm(cancel, all));
    const value = admitField(raw, grant, nowMs());
    if (value.kind !== "text" || !active(version, cancellation)) throw new Error("unavailable");
    return value.value;
  }
  // Re-check the executor's exact account and snapshot against the live document.
  // In a set, only the resolved choice holds a grant for the login executor.
  const loginField = async (
    { account: selected, connection, fieldId, code }: LoginFieldRequest,
    scope?: Partial<LoginFieldScope> & { signal?: AbortSignal },
  ): Promise<string | undefined> => {
    const { itemId, origin, connectionId } = selected;
    const { snapshotId } = connection;
    if (connection.id !== connectionId || !snapshotId || !registered(connection, itemId))
      return undefined;
    const result = await backend.candidates(
      {
        kind: "field",
        slot: fieldId,
        code: code === true || fieldId === "login.totp-code",
      },
      scope?.signal,
      true,
    );
    if (result.kind !== "ready") return undefined;
    const choice = result.choices.find(
      (entry) => entry.id === itemId && choices.get(entry)?.snapshot.connectionId === connectionId,
    );
    const held = choice && choices.get(choice);
    if (
      !choice ||
      !held ||
      held.snapshot.snapshotId !== snapshotId ||
      held.origin !== origin ||
      held.grant?.kind !== "field" ||
      held.grant.expected === "boolean"
    )
      return undefined;
    const pending = backend.use(choice, scope?.signal);
    const version = generation;
    const value = await pending;
    if (!active(version, held.signal) || scope?.signal?.aborted) return undefined;
    return value.kind === "text" || value.kind === "otp" ? value.value : undefined;
  };
  return { ...backend, loginField, detailField, pageUsernames };
}
