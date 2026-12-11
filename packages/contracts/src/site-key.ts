import { parse } from "tldts";

// A leaf module, importing no settings schema, so a schema may check sites with it.

/**
 * The registrable domain of an origin's host, as Bitwarden's Domain match compares it:
 * public and private suffixes from tldts, so each name under a private suffix such as
 * `github.io` is its own domain; the host itself for `localhost` or an IP address.
 * `undefined` for a bare public suffix or a value that is no URL.
 */
export function siteKey(value: string): string | undefined {
  const url = URL.parse(value);
  if (!url) return undefined;
  const hostname = url.hostname.replace(/\.$/u, "");
  if (hostname === "localhost" || hostname.startsWith("[")) return hostname;
  const result = parse(hostname, { extractHostname: false, allowPrivateDomains: true });
  return result.isIp ? hostname : (result.domain ?? undefined);
}
