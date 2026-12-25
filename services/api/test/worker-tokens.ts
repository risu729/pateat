import { beforeAll, vi } from "vitest";
import { Jwt } from "hono/utils/jwt";
import type { HonoJsonWebKey } from "hono/utils/jwt/jws";
import type { JWTPayload } from "hono/utils/jwt/types";

// Cloudflare signs these tokens only for deployed Workers. Synthetic keys stand in for it.

export const ACCOUNT = "a".repeat(32);
const ISSUER = `https://oidc.cloudflare.com/accounts/${ACCOUNT}`;
const secrets: Partial<Record<"worker" | "impostor" | "rsa", HonoJsonWebKey>> = {};

async function signingKey(kid: string, alg: "ES256" | "RS256") {
  const algorithm =
    alg === "ES256"
      ? { name: "ECDSA", namedCurve: "P-256" }
      : {
          name: "RSASSA-PKCS1-v1_5",
          modulusLength: 2048,
          publicExponent: new Uint8Array([1, 0, 1]),
          hash: "SHA-256",
        };
  const pair = (await crypto.subtle.generateKey(algorithm, true, [
    "sign",
    "verify",
  ])) as CryptoKeyPair;
  const jwk = async (key: CryptoKey) => ({
    ...((await crypto.subtle.exportKey("jwk", key)) as JsonWebKey),
    kid,
    alg,
  });
  return { secret: await jwk(pair.privateKey), open: await jwk(pair.publicKey) };
}

/** Answers the issuer's key address for this file's tests with `keys`, which a test may replace. */
export function installWorkerKeys() {
  const issuer: { keys: () => Response | Promise<Response> } = {
    keys: () => new Response(null, { status: 500 }),
  };
  beforeAll(async () => {
    const worker = await signingKey("worker-test-key", "ES256");
    const rsa = await signingKey("worker-test-rsa", "RS256");
    secrets.worker = worker.secret;
    secrets.rsa = rsa.secret;
    secrets.impostor = (await signingKey("worker-test-key", "ES256")).secret;
    issuer.keys = () => Response.json({ keys: [rsa.open, worker.open] });
    const others = vi.mocked(globalThis.fetch).getMockImplementation()!;
    vi.mocked(globalThis.fetch).mockImplementation(async (input, init) =>
      input === `${ISSUER}/.well-known/jwks.json` ? issuer.keys() : others(input, init),
    );
  });
  return issuer;
}

export const now = () => Math.floor(Date.now() / 1000);

/** `claims` name at least the audience and the Worker. `undefined` leaves a claim out. */
export const signWorkerToken = (
  claims: Record<string, unknown>,
  key: keyof typeof secrets = "worker",
) =>
  Jwt.sign(
    {
      iss: ISSUER,
      execution: "deployed",
      iat: now(),
      nbf: now(),
      exp: now() + 300,
      ...claims,
    } as JWTPayload,
    secrets[key]!,
    "ES256",
  );
