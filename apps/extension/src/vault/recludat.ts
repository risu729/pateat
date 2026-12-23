import { equalBytes, sha256, type PasskeyAssertion } from "@risu729/recludat-provider/webauthn";
import * as v from "valibot";
import { canonicalJson, siteDefaultConnection } from "@pateat/contracts";
import type { LocalFieldValue } from "@risu729/recludat-provider";
import { createRegexRunner, type RegexRunner } from "../crypto/regex";
import type { LoginFieldRequest, LoginFieldScope } from "../login/vault";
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
import { admitField, fieldChoices, type FieldIntent } from "./recludat-fields";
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
function catalogDigest({ snapshot, logins, uriContext }: AdmittedCatalog) {
  return sha256(new TextEncoder().encode(canonicalJson([snapshot, logins, uriContext])));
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
  confirm(signal?: AbortSignal): Promise<void>;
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
  scan(ctx: Context, signal?: AbortSignal): Promise<Scan>;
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
    async candidates(input: Intent, signal?: AbortSignal): Promise<Choices<Choice>> {
      const version = ++generation;
      try {
        signal?.throwIfAborted();
        const intent = admitIntent(input);
        const ctx = await current();
        const context = canonicalJson(ctx);
        if (!context || !active(version, signal)) return unavailable;
        const { sources, signal: cancellation, confirm } = await scan(ctx, signal);
        if (!active(version, cancellation)) return unavailable;
        const source = combineCatalogs(sources);
        const result =
          intent.kind === "field"
            ? await fieldChoices(source, ctx, intent, runner)
            : await assertionChoices(source, ctx, intent);
        await check(context, version, cancellation, mode === "set" ? confirm : undefined);
        if (!active(version, cancellation)) return unavailable;
        let selected = result.preferred;
        if (mode === "set" && !ctx.attempt) {
          // The ordinary passkey selector can return a sole alternative.
          // A managed launch must not replace a missing saved account.
          const saved = ctx.settings.siteDefaults.find((entry) => entry.origin === ctx.destination);
          const mapped = saved && siteDefaultConnection(saved, source.catalog);
          if (
            ctx.askEveryTime ||
            (saved &&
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
  // Re-check the executor's exact account and snapshot against the live document.
  // In a set, only the resolved choice holds a grant for the login executor.
  const loginField = async (
    { account: selected, connection, fieldId, code }: LoginFieldRequest,
    scope?: Partial<LoginFieldScope> & { signal?: AbortSignal },
  ): Promise<string | undefined> => {
    const { itemId, origin, connectionId } = selected;
    const binding = lookup(connectionId);
    const { snapshotId } = connection;
    if (
      !binding ||
      connection.id !== connectionId ||
      connection.provider !== "bitwarden" ||
      connection.server !== binding.account.server ||
      connection.userId !== binding.account.userId ||
      !snapshotId ||
      (connection.state !== "ready" && connection.state !== "review-required") ||
      connection.quarantinedItemIds?.includes(itemId)
    )
      return undefined;
    const result = await backend.candidates(
      {
        kind: "field",
        slot: fieldId,
        code: code === true || fieldId === "login.totp-code",
      },
      scope?.signal,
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
  return { ...backend, loginField };
}
