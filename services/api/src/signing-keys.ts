import type { HonoJsonWebKey } from "hono/utils/jwt/jws";
import * as v from "valibot";

/** How long one fetch of an issuer's public keys may take before the request fails. */
const KEYS_TIMEOUT_MS = 5_000;

const keySetSchema = v.object({ keys: v.array(v.looseObject({ kty: v.string() })) });

/**
 * An issuer's public signing keys, or null when they cannot be fetched. An outage is not
 * a refused token: the request fails without verifying anything. `name` stands for the
 * issuer in the log.
 */
export async function signingKeys(name: string, url: string): Promise<HonoJsonWebKey[] | null> {
  const unavailable = (reason: unknown) => {
    console.warn(`${name} signing keys unavailable`, reason);
    return null;
  };
  try {
    const response = await fetch(url, {
      signal: AbortSignal.timeout(KEYS_TIMEOUT_MS),
      // Edge-cache the public keys briefly instead of fetching them on every request.
      // A rotated key may be refused for up to this long after first use.
      cf: { cacheTtl: 300, cacheEverything: true },
    });
    if (!response.ok) {
      await response.body?.cancel();
      return unavailable(response.status);
    }
    const parsed = v.safeParse(keySetSchema, await response.json());
    return parsed.success ? (parsed.output.keys as HonoJsonWebKey[]) : unavailable("malformed");
  } catch (error) {
    return unavailable(error instanceof Error ? error.name : "unknown");
  }
}
