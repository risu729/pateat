import { toBase64Url } from "@risu729/recludat-provider/webauthn";
import * as v from "valibot";
import { canonicalJson, isSsoFieldName, type VaultConnectionMetadata } from "@pateat/contracts";
import {
  ssoIdpAnswer,
  ssoItemMethods,
  ssoItemOrigins,
  usernameProof,
  validUsername,
  type SsoItemField,
} from "../crypto/sso-item";
import { SSO_METHOD_LIMIT, type SsoCandidates } from "../crypto/sso-wire";
import type { SsoVaults } from "../login/sso-vault";
import { USERNAMES_PER_EXCHANGE, type RecludatClient } from "./recludat";
import type { AdmittedCatalog, RecludatItem } from "./recludat-catalog";
import { admitField } from "./recludat-fields";

const emptyText = v.strictObject({ kind: v.literal("text"), value: v.literal("") });
type Live = { source: AdmittedCatalog; client: RecludatClient };

/**
 * What an SSO sign-in learns from the managed vault (ADR 0093, amendment of 2026-12-24): the
 * text of the site item's `SSO` fields, and the usernames of the items that could be the IdP
 * account it names. They are compared here and never reach the service. Only the flow gives a
 * page a username, as with a local vault. No read has a page to check, as a comparison goes on
 * while the tab is at the other site.
 */
export function createRecludatSso({
  open,
  read,
}: {
  /** The connection as last read, once this launch and its registration are checked. */
  open(connection: VaultConnectionMetadata): Promise<Live | undefined>;
  /** Runs one group of reads within the time limit of a login's operation. */
  read<T>(run: (signal: AbortSignal) => Promise<T>, cancel?: AbortSignal): Promise<T>;
}): Required<Pick<SsoVaults, "open" | "username">> {
  // Proofs are compared within this extension and never stored.
  let key: Promise<CryptoKey> | undefined;
  const proofKey = () =>
    (key ??= crypto.subtle.generateKey({ name: "HMAC", hash: "SHA-256" }, false, [
      "sign",
    ]) as Promise<CryptoKey>);

  async function answered<T>(run: Promise<T>) {
    try {
      return { ok: true as const, data: await run };
    } catch {
      // The host's failure can contain arbitrary input.
      return { ok: false as const, error: { code: "vault-unavailable" } };
    }
  }
  /** One exchange, for which the launch and the registration are checked again. */
  async function exchange(
    connection: VaultConnectionMetadata,
    send: (client: RecludatClient) => Promise<unknown>,
  ) {
    const live = await open(connection);
    if (!live) throw new Error("unavailable");
    return send(live.client);
  }
  const text = (raw: unknown, slot: string) => {
    const value = admitField(raw, { kind: "field", slot, expected: "text" }, 0);
    if (value.kind !== "text") throw new Error("unavailable");
    return value.value;
  };

  /** The item's custom fields with the values of its allowed `SSO` fields only. */
  async function ssoFields(
    connection: VaultConnectionMetadata,
    { snapshot }: AdmittedCatalog,
    item: RecludatItem,
    allowed: ReadonlySet<string>,
    signal: AbortSignal,
  ) {
    const idOf = (index: number) => `custom.${snapshot.snapshotId}.${index}`;
    const named = item.fields.flatMap(({ name, type, code }, index) =>
      isSsoFieldName(name) && (type === 0 || type === 1) ? [{ index, code }] : [],
    );
    const unreadable = new Set<string>();
    const wanted = named.filter(({ index, code }) => {
      if (!code && allowed.has(idOf(index))) return true;
      // An excluded field is never asked for, and a code's seed is never given.
      unreadable.add(idOf(index));
      return false;
    });
    const values = new Map<number, string>();
    // The site's item is refused for that many. Another item stays unknown.
    if (wanted.length > SSO_METHOD_LIMIT)
      for (const { index } of wanted) unreadable.add(idOf(index));
    else
      for (const { index } of wanted) {
        const slot = `custom.${index}`;
        // eslint-disable-next-line no-await-in-loop -- one exchange at a time per connection
        const raw = await exchange(connection, (client) =>
          client.field(snapshot, item.id, slot, false, signal),
        );
        // An empty field holds no method, as in a local vault.
        values.set(index, v.is(emptyText, raw) ? "" : text(raw, slot));
      }
    const fields: SsoItemField[] = item.fields.map(({ name, type }, index) => ({
      name,
      type,
      value: values.get(index) ?? null,
    }));
    return { fields, unreadable };
  }

  async function usernames(
    connection: VaultConnectionMetadata,
    { snapshot }: AdmittedCatalog,
    items: readonly RecludatItem[],
    signal: AbortSignal,
  ) {
    const found: { item: RecludatItem; username: string }[] = [];
    for (let start = 0; start < items.length; start += USERNAMES_PER_EXCHANGE) {
      const group = items.slice(start, start + USERNAMES_PER_EXCHANGE);
      // eslint-disable-next-line no-await-in-loop -- one exchange at a time per connection
      const raw = await exchange(connection, (client) =>
        client.usernames(
          snapshot,
          group.map(({ id }) => id),
          signal,
        ),
      );
      if (!Array.isArray(raw) || raw.length !== group.length) throw new Error("unavailable");
      for (const [index, item] of group.entries())
        found.push({ item, username: text(raw[index], "login.username") });
    }
    return found;
  }

  return {
    async username(connection, itemId) {
      const live = await open(connection);
      if (!live) return undefined;
      const { source } = live;
      const item = source.logins.find(({ id }) => id === itemId);
      if (!item?.username) return undefined;
      return read(
        async (signal) => (await usernames(connection, source, [item], signal))[0]?.username,
      );
    },
    async open(connection) {
      const live = await open(connection).catch(() => undefined);
      if (!live) return undefined;
      const { source } = live;
      const { snapshotId } = source.snapshot;
      const items = new Map(source.logins.map((item) => [item.id, item]));
      return {
        methods: ({ itemId, allowedFieldIds }, cancel) =>
          answered(
            read(async (signal) => {
              const item = items.get(itemId);
              if (!item) throw new Error("unavailable");
              const allowed = new Set(allowedFieldIds);
              const { fields, unreadable } = await ssoFields(
                connection,
                source,
                item,
                allowed,
                signal,
              );
              // Only the URL form takes the account from the item's own username.
              const needsUsername =
                item.username &&
                !item.password &&
                allowed.has("login.username") &&
                fields.some(({ value }) => value && !value.trim().startsWith("["));
              const [own] = needsUsername
                ? await usernames(connection, source, [item], signal)
                : [];
              // The metadata has the digest of the custom fields and the item's revision.
              const evidence = new TextEncoder().encode(canonicalJson([connection.id, item]));
              return {
                itemId,
                snapshotId,
                sourceEvidence: toBase64Url(
                  new Uint8Array(await crypto.subtle.digest("SHA-256", evidence)),
                ),
                result: await ssoItemMethods(
                  {
                    snapshotId,
                    fields,
                    unreadable,
                    hasPassword: item.password,
                    username: own?.username,
                  },
                  allowed,
                  await proofKey(),
                ),
              };
            }, cancel),
          ),
        candidates: ({ usernameProof: proof, candidates }, origin, cancel) =>
          answered(
            read(async (signal) => {
              const answer: SsoCandidates = { snapshotId, candidates: [] };
              // Without an origin only a person can choose, and this browser has none.
              if (origin === undefined) return answer;
              const { defaultMatch } = source.uriContext;
              const allowed = new Map(
                candidates.map((entry) => [entry.itemId, new Set(entry.allowedFieldIds)]),
              );
              const possible = [...allowed.keys()].flatMap((id) => {
                const item = items.get(id);
                if (!item) throw new Error("unavailable");
                const own = ssoItemOrigins(item.uris, defaultMatch);
                return item.username && (own.unavailable || own.origins.includes(origin))
                  ? [item]
                  : [];
              });
              const usable = await proofKey();
              for (const { item, username } of await usernames(
                connection,
                source,
                possible,
                signal,
              )) {
                // eslint-disable-next-line no-await-in-loop -- few names are left to compare
                if ((await usernameProof(username, usable)) !== proof) continue;
                if (username.length > 1024 || !validUsername(username)) {
                  answer.candidates.push({
                    itemId: item.id,
                    origins: [],
                    unavailable: "username-missing",
                  });
                  continue;
                }
                const fieldIds = allowed.get(item.id)!;
                answer.candidates.push({
                  itemId: item.id,
                  ...ssoIdpAnswer(
                    {
                      snapshotId,
                      // eslint-disable-next-line no-await-in-loop -- one item in practice
                      ...(await ssoFields(connection, source, item, fieldIds, signal)),
                      ownCredential: item.password || item.credentials.length > 0,
                      uris: item.uris,
                      defaultMatch,
                    },
                    fieldIds,
                  ),
                });
              }
              return answer;
            }, cancel),
          ),
      };
    },
  };
}
