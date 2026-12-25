import { createMiddleware } from "hono/factory";
import type { ApiEnv } from "../auth";
import { checkCaller } from "../calling-worker";
import { apiError } from "../http";

/** The audience for which Lustret's private Worker asks Cloudflare for a token. */
export const AUDIENCE = "pateat-api/device-v1";

/** Lets only the deployed Worker `LUSTRET_WORKER_ID` through. */
export const requireLustret = createMiddleware<ApiEnv>(async (c, next) => {
  const [, token] = /^Bearer (.+)$/.exec(c.req.header("Authorization") ?? "") ?? [];
  const caller = await checkCaller(c.env, "LUSTRET_WORKER_ID", AUDIENCE, token);
  if (caller === "unavailable") return apiError(c, 503, { error: "internal_error" });
  if (caller === "refused") return apiError(c, 403, { error: "forbidden" });
  return next();
});
