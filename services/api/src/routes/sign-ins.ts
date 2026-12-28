import { signInReportSchema } from "@pateat/contracts";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import type { ApiEnv } from "../auth";
import { siteOf } from "../code-waits/match";
import { apiError } from "../http";
import { jsonBody, requireJsonBody } from "../validation";
import { codeWaitsNamespace, codeWaitsOf } from "./code-waits";

const MAX_SIGN_IN_BYTES = 512;

/**
 * A sign-in Pateat makes on a device now (ADR 0095), kept for an hour in the owner's
 * `CodeWaits` so the site's notice of it can be closed. An origin without a registrable
 * domain, as an IP address, sends no mail of its own and is not kept.
 */
export const signInRoutes = new Hono<ApiEnv>().post(
  "/",
  bodyLimit({
    maxSize: MAX_SIGN_IN_BYTES,
    onError: (c) => apiError(c, 413, { error: "payload_too_large" }),
  }),
  requireJsonBody,
  jsonBody(signInReportSchema),
  async (c) => {
    const { ownerId, deviceId } = c.get("scope");
    const { login, origin } = c.req.valid("json");
    const host = new URL(origin).hostname;
    const site = siteOf(host);
    if (site !== undefined)
      await codeWaitsOf(codeWaitsNamespace(c.executionCtx), ownerId).signedIn({
        deviceId,
        login,
        site,
        host,
      });
    return c.body(null, 204);
  },
);
