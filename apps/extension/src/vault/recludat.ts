import * as v from "valibot";
import { canonicalJson } from "@pateat/contracts";
import type { LocalFieldValue } from "@pateat/bitwarden";
import { createRegexRunner, type RegexRunner } from "../crypto/regex";
import { equalBytes, sha256 } from "../passkeys/encoding";
import type { LoginFieldSource } from "../login/vault";
import type { PasskeyAssertion } from "../passkeys/assertion";
import {
  accountSchema,
  admitCatalog,
  admitContext,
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
type Choices =
  | { kind: "ready"; choices: RecludatChoice[]; preferred?: RecludatChoice }
  | typeof unavailable;
type Value = LocalFieldValue | (PasskeyAssertion & { kind: "assertion" }) | typeof unavailable;
type Options = RecludatAccount & {
  client: RecludatClient;
  current: () => Promise<RecludatContext>;
  nowMs?: () => number;
  regex?: RegexRunner;
};
type Intent = FieldIntent | AssertionIntent;
type Listing = Awaited<ReturnType<typeof fieldChoices | typeof assertionChoices>>;
type Grant = Listing["entries"][number]["grant"];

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
  nowMs = Date.now,
  regex = createRegexRunner(),
}: Options) {
  const account = { connectionId, userId, server };
  let generation = 0;
  const choices = new WeakMap<
    RecludatChoice,
    {
      generation: number;
      context: string;
      origin: string;
      digest: Uint8Array;
      snapshot: RecludatSnapshot;
      grant: Grant;
      signal: AbortSignal | undefined;
    }
  >();
  // Overlapping searches can cancel one another, but the nested worker accepts
  // one regex batch at a time.
  let idle = Promise.resolve();
  const runner: RegexRunner = {
    run(patterns, url) {
      const result = idle.then(() => regex.run(patterns, url));
      idle = result.then(
        () => undefined,
        () => undefined,
      );
      return result;
    },
  };
  async function recheck(context: string, version: number, signal?: AbortSignal) {
    const ctx = admitContext(await current());
    if (generation !== version || signal?.aborted || canonicalJson(ctx) !== context)
      throw new Error("unavailable");
    return ctx;
  }
  const backend = {
    async candidates(input: Intent, signal?: AbortSignal): Promise<Choices> {
      const version = ++generation;
      try {
        signal?.throwIfAborted();
        const intent = admitIntent(input);
        const binding = v.parse(accountSchema, account);
        const ctx = admitContext(await current());
        const context = canonicalJson(ctx);
        if (!context || signal?.aborted || generation !== version) return unavailable;
        const source = admitCatalog(await client.catalog(signal), binding, ctx);
        const result =
          intent.kind === "field"
            ? await fieldChoices(source, ctx, intent, runner)
            : await assertionChoices(source, ctx, intent);
        const digest = await catalogDigest(source);
        await recheck(context, version, signal);
        const list = result.entries.map(({ id, label, grant }) => {
          const choice = Object.freeze({ id, label });
          choices.set(choice, {
            generation: version,
            context,
            origin: ctx.destination,
            digest,
            snapshot: source.snapshot,
            grant,
            signal,
          });
          return choice;
        });
        const preferred = list.find((entry) => entry.id === result.preferred);
        return { kind: "ready", choices: list, ...(preferred ? { preferred } : {}) };
      } catch {
        return unavailable;
      }
    },
    async use(choice: RecludatChoice, signal?: AbortSignal): Promise<Value> {
      const held = choices.get(choice);
      if (!held || held.generation !== generation) return unavailable;
      const version = ++generation;
      const { grant, snapshot, context } = held;
      if (!grant) return unavailable;
      try {
        const cancellation =
          held.signal && signal ? AbortSignal.any([held.signal, signal]) : (held.signal ?? signal);
        cancellation?.throwIfAborted();
        const ctx = await recheck(context, version, cancellation);
        const live = admitCatalog(await client.catalog(cancellation), account, ctx);
        if (!equalBytes(await catalogDigest(live), held.digest)) return unavailable;
        await recheck(context, version, cancellation);
        if (grant.kind === "field") {
          const raw = await client.field(
            snapshot,
            choice.id,
            grant.slot,
            grant.expected === "otp",
            cancellation,
          );
          await recheck(context, version, cancellation);
          return admitField(raw, grant, nowMs());
        }
        const raw = await client.assertion(snapshot, choice.id, grant.input, cancellation);
        const result = await admitAssertion(raw, grant);
        await recheck(context, version, cancellation);
        return result;
      } catch {
        // Errors from a host or a response parser can contain arbitrary input.
        return unavailable;
      }
    },
  };
  // The existing login executor already chose an account and authorized a field.
  // Re-check that particular account against the live document, even when the site
  // default or a different single match would otherwise win.
  const loginField: LoginFieldSource = async ({ account: selected, connection, fieldId, code }) => {
    const { itemId, origin } = selected;
    const { snapshotId } = connection;
    if (
      selected.connectionId !== connectionId ||
      connection.id !== connectionId ||
      connection.provider !== "bitwarden" ||
      connection.server !== server ||
      connection.userId !== userId ||
      !snapshotId ||
      (connection.state !== "ready" && connection.state !== "review-required") ||
      connection.quarantinedItemIds?.includes(itemId)
    )
      return undefined;
    const result = await backend.candidates({
      kind: "field",
      slot: fieldId,
      code: code === true || fieldId === "login.totp-code",
    });
    if (result.kind !== "ready") return undefined;
    const choice = result.choices.find((entry) => entry.id === itemId);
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
    const value = await backend.use(choice);
    return value.kind === "text" || value.kind === "otp" ? value.value : undefined;
  };
  return { ...backend, loginField };
}
