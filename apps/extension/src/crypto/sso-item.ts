import { toBase64Url } from "@risu729/recludat-provider/webauthn";
import { isSsoFieldName, ssoMethodName } from "@pateat/contracts";
import { SSO_METHOD_LIMIT, type SsoCandidates, type SsoMethods } from "./sso-wire";

// What an item's own values say about SSO, wherever they were decrypted: in the crypto host,
// or in Recludat for a managed browser (ADR 0085, ADR 0093).
export type SsoItemField = { name?: string | null; value?: string | null; type: number };
type SsoResult = SsoMethods["result"];
type SsoRefusal = Extract<SsoResult, { status: "refused" }>["reason"];
export type SsoIdpAnswer = Omit<SsoCandidates["candidates"][number], "itemId">;

/** Username comparison follows ADR 0026; it does not rewrite the stored value. */
export const normalizeSsoUsername = (username: string) => username.trim().toLowerCase();
export async function usernameProof(username: string, key: CryptoKey) {
  const data = new TextEncoder().encode(
    `pateat.sso.username.v1\0${normalizeSsoUsername(username)}`,
  );
  return toBase64Url(new Uint8Array(await crypto.subtle.sign("HMAC", key, data)));
}
/** Controls, format characters such as bidirectional overrides and zero-width joiners, and line or paragraph separators. */
const hasControl = (value: string) => /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(value);
export const validUsername = (value: string) => value.isWellFormed() && !hasControl(value);

/**
 * Strict concrete HTTP(S) URI, never a guessed host or a Regex URI. Any `@` in the
 * authority refuses, as in the Bitwarden matcher. A trailing-dot host keeps its dot, so
 * it names a different origin from the host without it, as browsers treat it.
 */
export function ssoUriOrigin(value: string): string | undefined {
  if (
    !/^https?:\/\//iu.test(value) ||
    /[\\\s]/u.test(value) ||
    hasControl(value) ||
    !value.isWellFormed() ||
    /^https?:\/\/[^/?#]*@/iu.test(value)
  )
    return undefined;
  const parsed = URL.parse(value);
  return parsed &&
    ["https:", "http:"].includes(parsed.protocol) &&
    parsed.hostname &&
    !parsed.username &&
    !parsed.password
    ? parsed.origin
    : undefined;
}

/**
 * The origin an IdP item's own URI rule permits, or undefined for a rule that can never
 * match a web page: another scheme such as `androidapp:` or `iosapp:`, or a malformed URI,
 * which the native matcher ignores too. A bare host is read as `https://` for a Domain or
 * Host rule, which match it on any scheme; a StartsWith or Exact rule compares the raw
 * text, which never begins a page URL.
 */
function ownUriOrigin(stored: string, mode: 0 | 1 | 2 | 3): string | undefined {
  const value = stored.trim();
  const scheme = /^([a-z][a-z0-9+.-]*):/iu.exec(value)?.[1]?.toLowerCase();
  const bareHostPort = /^([^/?#:@]+):[0-9]+(?:[/?#]|$)/u.exec(value)?.[1]?.includes(".") === true;
  if (scheme && scheme !== "http" && scheme !== "https" && !bareHostPort) return undefined;
  if (!value.includes("://")) {
    const host = /^[^/?#]*/u.exec(value)?.[0] ?? "";
    if ((mode !== 0 && mode !== 1) || !host.includes(".")) return undefined;
    return ssoUriOrigin(`https://${host}`);
  }
  const authority = /^https?:\/\/[^/\\?#]*/iu.exec(value)?.[0];
  return authority ? ssoUriOrigin(authority) : undefined;
}

/** The canonical `SSO` or `SSO <n>` a refusal names, never the stored spelling. */
function reportedField(name: string): string | undefined {
  const parsed = ssoMethodName(name);
  if (parsed) return parsed.automatic ? "SSO" : `SSO ${parsed.number}`;
  const digits = /^sso\s+0*([0-9]{1,16})$/iu.exec(name.normalize("NFKC").trim())?.[1];
  return digits === undefined ? undefined : `SSO ${digits}`;
}

/** The item's SSO methods. A caller that could not read an allowed field names it in `unreadable`. */
export async function ssoItemMethods(
  source: {
    snapshotId: string;
    fields: readonly SsoItemField[];
    unreadable: ReadonlySet<string>;
    hasPassword: boolean;
    username: string | null | undefined;
  },
  allowed: ReadonlySet<string>,
  key: CryptoKey,
): Promise<SsoResult> {
  const refused = (reason: SsoRefusal, field?: string): SsoResult => ({
    status: "refused",
    reason,
    ...(field ? { field } : {}),
  });
  const active = source.fields
    .map((field, index) => ({
      field,
      fieldId: `custom.${source.snapshotId}.${index}`,
    }))
    .filter(({ field, fieldId }) => isSsoFieldName(field.name) && allowed.has(fieldId));
  if (active.length > SSO_METHOD_LIMIT) return refused("too-many-methods");
  // One item never mixes the forms; check before a URL value is refused as an alternative.
  const forms = new Set(
    active
      .map(({ field }) => field.value?.trim())
      .filter((value) => value)
      .map((value) => value!.startsWith("[")),
  );
  if (forms.size > 1) return refused("mixed-forms");
  const methods: Extract<SsoResult, { status: "ready" }>["methods"] = [];
  const seen = new Set<number>();
  for (const { field, fieldId } of active) {
    const name = reportedField(field.name ?? "SSO");
    if (source.unreadable.has(fieldId)) return refused("field-unreadable", name);
    const parsedName = ssoMethodName(field.name);
    if (!parsedName) return refused("field-name", name);
    if (seen.has(parsedName.number)) return refused("duplicate-method", name);
    seen.add(parsedName.number);
    if (field.type !== 0 && field.type !== 1) return refused("field-type", name);
    if (
      field.value &&
      (field.value.length > 4096 || hasControl(field.value) || !field.value.isWellFormed())
    )
      return refused("invalid-value", name);
    const value = field.value?.trim();
    if (!value) return refused("invalid-value", name);
    let label: string | undefined;
    let username: string;
    let origin: string | undefined;
    if (value.startsWith("[")) {
      const match = /^\[([^\]\r\n[]+)\]\s+([^\r\n]+)$/u.exec(value);
      label = match?.[1]?.trim();
      username = match?.[2]?.trim() ?? "";
      if (
        !label ||
        label.length > 128 ||
        !username ||
        username.length > 1024 ||
        (username + label).includes("[") ||
        (username + label).includes("]") ||
        !validUsername(username + label)
      )
        return refused("invalid-value", name);
    } else {
      origin = ssoUriOrigin(value);
      if (!origin || !parsedName.automatic || active.length !== 1)
        return refused("invalid-value", name);
      if (source.hasPassword) return refused("url-needs-empty-password", name);
      if (source.unreadable.has("login.password") || source.unreadable.has("login.username"))
        return refused("field-unreadable", name);
      if (!allowed.has("login.username")) return refused("username-missing", name);
      username = source.username?.trim() ?? "";
      if (!username || username.length > 1024 || !validUsername(username))
        return refused("username-missing", name);
    }
    // oxlint-disable-next-line no-await-in-loop -- each bounded method is compared locally
    const proof = await usernameProof(username, key);
    methods.push({
      method: { number: parsedName.number },
      fieldId,
      automatic: parsedName.automatic,
      form: origin ? "url" : "bracket",
      ...(label ? { label } : {}),
      ...(origin ? { origin } : {}),
      usernameProof: proof,
    });
  }
  return { status: "ready", methods };
}

/**
 * Whether an account can be the IdP's, given its username already matched. An account that
 * itself signs in through an IdP is never one (ADR 0026, ADR 0085). Only a Text or Hidden SSO
 * field with a value counts, as in `signsInOnlyThroughProvider`: one in the URL form, enabled
 * or not, or an enabled one in the bracket form on an item with neither a password nor a
 * passkey of its own. A custom field that could not be read could be such a field, so it
 * leaves the account unknown.
 */
export function ssoIdpAnswer(
  source: {
    snapshotId: string;
    fields: readonly SsoItemField[];
    unreadable: ReadonlySet<string>;
    /** The item has a password or a passkey of its own. */
    ownCredential: boolean;
    uris: readonly { uri: string | null; match: number | null }[] | undefined;
    defaultMatch: number | "unavailable" | undefined;
  },
  allowed: ReadonlySet<string>,
): SsoIdpAnswer {
  if ([...source.unreadable].some((id) => id.startsWith("custom.")))
    return { origins: [], unavailable: "field-unreadable" };
  const nested = source.fields.some((field, index) => {
    const value = field.value?.trim();
    if (!isSsoFieldName(field.name) || (field.type !== 0 && field.type !== 1) || !value)
      return false;
    if (!value.startsWith("[")) return true;
    return allowed.has(`custom.${source.snapshotId}.${index}`) && !source.ownCredential;
  });
  if (nested) return { origins: [], unavailable: "signs-in-with-sso" };
  return ssoItemOrigins(source.uris, source.defaultMatch);
}

/** The origins that an item's own URI rules name, and whether one of them names none for sure. */
export function ssoItemOrigins(
  uris: readonly { uri: string | null; match: number | null }[] | undefined,
  defaultMatch: number | "unavailable" | undefined,
): SsoIdpAnswer {
  const origins = new Set<string>();
  let unavailable = false;
  if (!uris || uris.length > 1_000) unavailable = true;
  else
    for (const entry of uris) {
      const mode = entry.match ?? defaultMatch;
      if (mode === 5) continue;
      // A Regex rule, an unknown default and an unsupported mode are reported, never
      // treated as no match; a rule that can never match a web page is ignored.
      if (mode === 4 || mode === "unavailable" || mode === undefined || mode < 0 || mode > 5) {
        unavailable = true;
        continue;
      }
      const origin = entry.uri ? ownUriOrigin(entry.uri, mode as 0 | 1 | 2 | 3) : undefined;
      if (origin) origins.add(origin);
    }
  return {
    origins: [...origins].sort(),
    ...(unavailable ? { unavailable: "uri-unavailable" as const } : {}),
  };
}
