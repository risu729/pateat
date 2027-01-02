import { createClient, initSync } from "@risu729/recludat-client";
import * as v from "valibot";
import { accountSchema } from "./recludat-catalog";
import type { RecludatHost } from "./recludat-session";

// No DNS server answers this name. The proxy on the browser's own machine takes the request,
// so it crosses no network in plain text and Chrome needs no extra certificate.
const ENDPOINT = "http://pateat.invalid/vault";

const servers = { us: "cloud-us", eu: "cloud-eu" } as const;
const sessionEntries = {
  connectionId: accountSchema.entries.connectionId,
  userId: accountSchema.entries.userId,
  keyGeneration: v.string(),
};
/** Recludat names the server as Pateat does. Releases before recludat#180 name Bitwarden's
 * cloud by its region, and Lustret still uses one of those. */
const sessionSchema = v.union([
  v.strictObject({
    ...sessionEntries,
    // Only a local connection may use plain HTTP.
    server: v.pipe(v.string(), v.regex(/^(?:cloud-|https:)/u), accountSchema.entries.server),
  }),
  v.strictObject({ ...sessionEntries, region: v.picklist(["us", "eu"]) }),
]);
const replySchema = v.strictObject({ reply: v.nullable(v.string()) });
const repliesSchema = v.strictObject({ replies: v.nullable(v.array(v.string())) });
const openedSchema = v.variant("kind", [
  v.strictObject({ kind: v.literal("unchanged"), revision: v.unknown() }),
  v.strictObject({ kind: v.literal("scan"), scan: v.string() }),
]);
const finishedSchema = v.strictObject({ revision: v.unknown() });

/**
 * The managed vault of this browser launch (ADR 0093). A request names no launch and carries
 * no credential: the host knows the launch from its own side of the connection, and checks
 * the extension's origin. Chrome sends that origin with every POST.
 */
export async function connectRecludat({
  module,
  signal: start,
  fetch: send = fetch,
}: {
  /** Compiled from the managed build's pinned @risu729/recludat-client/wasm asset. */
  module: WebAssembly.Module;
  /** Ends the first request, which nothing else limits. */
  signal: AbortSignal;
  fetch?: typeof fetch;
}): Promise<RecludatHost> {
  async function request(body: object, signal?: AbortSignal): Promise<unknown> {
    signal?.throwIfAborted();
    const response = await send(ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      cache: "no-store",
      credentials: "omit",
      redirect: "error",
      referrerPolicy: "no-referrer",
      ...(signal ? { signal } : {}),
    });
    if (!response.ok) throw new Error("unavailable");
    return await response.json();
  }
  // One at a time. A new scan ends the launch's open one, and Recludat refuses a fifth
  // request while four still work, also when the browser has given up on those. A refusal
  // costs every other read.
  let last: Promise<unknown> = Promise.resolve();
  async function ask<const Schema extends v.GenericSchema>(
    schema: Schema,
    body: object,
    signal?: AbortSignal,
  ): Promise<v.InferOutput<Schema>> {
    const answer = last.then(() => request(body, signal));
    last = answer.catch(() => undefined);
    try {
      return v.parse(schema, await answer);
    } catch {
      // The original error could quote the answer.
      throw new Error("unavailable");
    }
  }

  const session = await ask(sessionSchema, { op: "session" }, start);
  const { connectionId, userId, keyGeneration } = session;
  const account = { connectionId, userId, keyGeneration };
  initSync({ module });

  return {
    ...account,
    server: "region" in session ? servers[session.region] : session.server,
    async scan(previous, signal) {
      const opened = await ask(openedSchema, { op: "scan", previous }, signal);
      if (opened.kind === "unchanged") return opened;
      const { scan } = opened;
      const client = createClient({
        ...account,
        exchange: async (raw, _assertion, cancelled) =>
          (await ask(replySchema, { op: "page", scan, raw }, cancelled)).reply,
      });
      const catalog = await client.catalog(signal);
      // The host checks the vault once more and only now names what it has sent.
      const { revision } = await ask(finishedSchema, { op: "finish", scan }, signal);
      return { kind: "catalog", revision, catalog };
    },
    selection: (previous) =>
      createClient({
        ...account,
        exchange: async (raw, input, signal) => {
          const assertion = input ?? null;
          const body = { op: "exchange", previous, raw, assertion };
          return (await ask(replySchema, body, signal)).reply;
        },
        exchangeUsernames: async (raws, signal) =>
          (await ask(repliesSchema, { op: "usernames", previous, raws }, signal)).replies,
      }),
  };
}
