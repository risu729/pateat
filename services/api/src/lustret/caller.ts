import { createMiddleware } from "hono/factory";
import { Jwt } from "hono/utils/jwt";
import type { ApiEnv } from "../auth";
import { apiError } from "../http";
import { signingKeys } from "../signing-keys";

/** The audience for which Lustret's private Worker asks Cloudflare for a token. */
export const AUDIENCE = "pateat-api/device-v1";

const ID = /^[0-9a-f]{32}$/;
const BEARER = /^Bearer ([\w.-]{1,8192})$/;

/** An optional setting, undeclared in cloudflare.config.ts like `LUSTRET_OWNER_ID`. */
function idSetting(env: Env, name: "CLOUDFLARE_ACCOUNT_ID" | "LUSTRET_WORKER_ID") {
  const value: unknown = Reflect.get(env, name);
  return typeof value === "string" && ID.test(value) ? value : undefined;
}

/**
 * Lets only the deployed Worker `LUSTRET_WORKER_ID` through. Cloudflare signs an OIDC
 * token for a Worker's own binding (`bindings.oidcToken`), and its `sub` names that
 * Worker. Never log, store or return a token.
 */
export const requireLustret = createMiddleware<ApiEnv>(async (c, next) => {
  const account = idSetting(c.env, "CLOUDFLARE_ACCOUNT_ID");
  const worker = idSetting(c.env, "LUSTRET_WORKER_ID");
  if (!account || !worker) return apiError(c, 503, { error: "internal_error" });
  const [, token] = BEARER.exec(c.req.header("Authorization") ?? "") ?? [];
  if (!token) return apiError(c, 403, { error: "forbidden" });

  const issuer = `https://oidc.cloudflare.com/accounts/${account}`;
  const keys = await signingKeys("Worker token", `${issuer}/.well-known/jwks.json`);
  if (!keys) return apiError(c, 503, { error: "internal_error" });
  let caller: unknown;
  try {
    const payload = await Jwt.verifyWithJwks(token, {
      keys,
      allowedAlgorithms: ["ES256"],
      // A token is valid from the second it is issued in, and this machine's clock can be
      // behind the issuer's. Only the end of its 300 seconds counts.
      verification: { iss: issuer, aud: AUDIENCE, iat: false, nbf: false },
    });
    // Hono accepts a token without `exp` and one for further audiences.
    if (
      typeof payload.exp === "number" &&
      [payload.aud].flat().length === 1 &&
      payload["execution"] === "deployed"
    )
      caller = payload["sub"];
  } catch (error) {
    console.warn("Worker token rejected", error instanceof Error ? error.name : "unknown");
  }
  if (caller !== `worker:${worker}`) return apiError(c, 403, { error: "forbidden" });
  return next();
});
