import { createClient, initSync } from "@risu729/recludat-client";
import * as v from "valibot";
import { accountSchema } from "./recludat-catalog";
import type { RecludatHost } from "./recludat-session";

// A name that no DNS server answers. The browser's host intercepts it.
const ENDPOINT = "https://pateat.invalid/vault";
/** Recludat's limit for one page, and room for JSON to escape that page's own JSON. */
const MAX_REPLY_CHARACTERS = 5 * 1024 * 1024;

const servers = { us: "cloud-us", eu: "cloud-eu" } as const;
const sessionSchema = v.strictObject({
  connectionId: accountSchema.entries.connectionId,
  userId: accountSchema.entries.userId,
  keyGeneration: v.string(),
  region: v.picklist(["us", "eu"]),
});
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
  fetch: send = (input, init) => fetch(input, init),
}: {
  /** Compiled from the managed build's pinned @risu729/recludat-client/wasm asset. */
  module: WebAssembly.Module;
  fetch?: typeof fetch;
}): Promise<RecludatHost> {
  async function ask<const Schema extends v.GenericSchema>(
    schema: Schema,
    body: object,
    signal?: AbortSignal,
  ): Promise<v.InferOutput<Schema>> {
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
    const text = response.ok ? await response.text() : "";
    // Why the host refused is not the extension's to know.
    if (!text || text.length > MAX_REPLY_CHARACTERS) throw new Error("unavailable");
    return v.parse(schema, JSON.parse(text));
  }

  const { region, ...account } = await ask(sessionSchema, { op: "session" });
  initSync({ module });

  return {
    ...account,
    server: servers[region],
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
