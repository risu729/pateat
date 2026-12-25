import { Jwt } from "hono/utils/jwt";
import { signingKeys } from "./signing-keys";

const ID = /^[0-9a-f]{32}$/;
const TOKEN = /^[\w.-]{1,8192}$/;

/** An optional setting, undeclared in cloudflare.config.ts like `LUSTRET_OWNER_ID`. */
function idSetting(env: Env, name: string) {
  const value: unknown = Reflect.get(env, name);
  return typeof value === "string" && ID.test(value) ? value : undefined;
}

/**
 * Whether `token` names the deployed Worker whose ID is in `setting`. Cloudflare signs an
 * OIDC token for a Worker's own binding (`bindings.oidcToken`), and its `sub` names that
 * Worker. `unavailable` means that a setting is missing or the keys could not be read.
 * Never log, store or return a token.
 */
export async function checkCaller(
  env: Env,
  setting: "FUMI_WORKER_ID" | "LUSTRET_WORKER_ID",
  audience: string,
  token: unknown,
): Promise<"allowed" | "refused" | "unavailable"> {
  const account = idSetting(env, "CLOUDFLARE_ACCOUNT_ID");
  const worker = idSetting(env, setting);
  if (!account || !worker) return "unavailable";
  if (typeof token !== "string" || !TOKEN.test(token)) return "refused";

  const issuer = `https://oidc.cloudflare.com/accounts/${account}`;
  const keys = await signingKeys("Worker token", `${issuer}/.well-known/jwks.json`);
  if (!keys) return "unavailable";
  try {
    const payload = await Jwt.verifyWithJwks(token, {
      keys,
      allowedAlgorithms: ["ES256"],
      // A token is valid from the second it is issued in, and this machine's clock can be
      // behind the issuer's. Only the end of its 300 seconds counts.
      verification: { iss: issuer, aud: audience, iat: false, nbf: false },
    });
    // Hono accepts a token without `exp` and one for further audiences.
    const allowed =
      typeof payload.exp === "number" &&
      [payload.aud].flat().length === 1 &&
      payload["execution"] === "deployed" &&
      payload["sub"] === `worker:${worker}`;
    return allowed ? "allowed" : "refused";
  } catch (error) {
    console.warn("Worker token rejected", error instanceof Error ? error.name : "unknown");
    return "refused";
  }
}
