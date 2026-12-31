import { devicePairRequestSchema } from "@pateat/contracts";
import { Hono, type Context, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { HTTPException } from "hono/http-exception";
import { timing } from "hono/timing";
import {
  requireAccess,
  requireAccessApi,
  requireEditorExtension,
  requirePairingOrigin,
  requireSameOrigin,
} from "./access";
import { requireDevice, type ApiEnv } from "./auth";
import { handlerRoute, unhandledError } from "./error-log";
import { API_HEADERS, apiError } from "./http";
import { limitIdentity, limitOwner } from "./limits";
import { message } from "./pages";
import { traceRequest } from "./request-timing";
import { cardChoiceRoutes } from "./routes/card-choices";
import { cardFormRoutes } from "./routes/card-forms";
import { codeWaitRoutes } from "./routes/code-waits";
import { deviceRoutes } from "./routes/device";
import { manageApiRoutes } from "./routes/manage-api";
import { manageClaudeRoutes } from "./routes/manage-claude";
import { oidcRoutes } from "./routes/oidc";
import { createPairedDevice, pairLimit } from "./routes/pair";
import { createProfileEditorRoutes } from "./routes/profile-editor";
import { recipeRoutes } from "./routes/recipes";
import { signInRoutes } from "./routes/sign-ins";
import { settingsRoutes } from "./routes/settings";
import { jsonBody, requireJsonBody } from "./validation";
import { appAsset, appPage } from "./web-app";

const MAX_BODY_BYTES = 128 * 1024;
/** A settings write carries the whole document (`MAX_SETTINGS_DOCUMENT_BYTES`) and its envelope. */
const MAX_SETTINGS_BODY_BYTES = 776 * 1024;
const MAX_PAIR_BYTES = 4 * 1024;

function methodNotAllowed(allow: string) {
  return (c: Context) => apiError(c, 405, { error: "method_not_allowed" }, { Allow: allow });
}

const bodyLimitOf = (maxSize: number) =>
  bodyLimit({ maxSize, onError: (c) => apiError(c, 413, { error: "payload_too_large" }) });
const limitUsualBody = bodyLimitOf(MAX_BODY_BYTES);
const limitSettingsBody = bodyLimitOf(MAX_SETTINGS_BODY_BYTES);
/** The routes that write a whole settings document: a device's and the two profile editors'. */
const SETTINGS_PATH = /^\/(?:v1|(?:manage\/api|extension)\/profiles\/[^/]+)\/settings$/u;
/** The body limit of a mount's requests, larger for a settings write. */
const limitBody: MiddlewareHandler<ApiEnv> = (c, next) =>
  (SETTINGS_PATH.test(c.req.path) ? limitSettingsBody : limitUsualBody)(c, next);

/**
 * The routes of a device's own requests, behind whatever says which device calls:
 * `requireDevice` on the public host, and Lustret's entrypoint for its managed browsers.
 */
export function deviceApi(
  authenticate: MiddlewareHandler<ApiEnv>,
  limit: MiddlewareHandler<ApiEnv>,
) {
  return new Hono<ApiEnv>()
    // Authenticate and count the request against its owner before reading bodies;
    // unauthenticated requests are never parsed. Timing starts first, so `Server-Timing`'s
    // `total` and the request log's times cover these too; no Timing-Allow-Origin is sent.
    .use("/v1/*", timing(), traceRequest, authenticate, limit, limitBody)
    .route("/v1/device", deviceRoutes)
    .all("/v1/device", methodNotAllowed("GET, DELETE"))
    .all("/v1/device/problems", methodNotAllowed("POST"))
    .route("/v1/code-waits", codeWaitRoutes)
    .all("/v1/code-waits", methodNotAllowed("POST"))
    .all("/v1/code-waits/:id", methodNotAllowed("GET, DELETE"))
    .all("/v1/code-waits/:id/ack", methodNotAllowed("POST"))
    .route("/v1/sign-ins", signInRoutes)
    .all("/v1/sign-ins", methodNotAllowed("POST"))
    .route("/v1/card-forms", cardFormRoutes)
    .all("/v1/card-forms", methodNotAllowed("POST"))
    .route("/v1/card-choices", cardChoiceRoutes)
    .all("/v1/card-choices", methodNotAllowed("POST"))
    .route("/v1/settings", settingsRoutes)
    .all("/v1/settings", methodNotAllowed("GET, PUT"))
    .route("/v1/recipes", recipeRoutes)
    .all("/v1/recipes", methodNotAllowed("GET"))
    .all("/v1/recipes/generate", methodNotAllowed("POST"))
    .all("/v1/recipes/logout", methodNotAllowed("POST"))
    .all("/v1/recipes/:recipeId", methodNotAllowed("PUT"))
    .all("/v1/recipes/:recipeId/completion", methodNotAllowed("POST"))
    .all("/v1/recipes/:recipeId/outcome", methodNotAllowed("POST"))
    .all("/v1/recipes/:recipeId/logins", methodNotAllowed("POST"))
    .all("/v1/recipes/:recipeId/use", methodNotAllowed("POST"))
    .all("/v1/recipes/:recipeId/page-sample", methodNotAllowed("POST"));
}

/** No CORS headers: cross-origin access is not authentication and is not offered. */
export const app = new Hono<ApiEnv>()
  .use(async (c, next) => {
    await next();
    for (const [name, value] of Object.entries(API_HEADERS)) c.header(name, value);
  })
  .on(["GET", "HEAD"], "/health", (c) => {
    const body = { status: "ok", service: "pateat-api", revision: PATEAT_BUILD_REVISION };
    return c.req.method === "HEAD"
      ? c.body(null, 200, { "Content-Type": "application/json; charset=utf-8" })
      : c.json(body);
  })
  .all("/health", methodNotAllowed("GET, HEAD"))
  // Anonymous issuer metadata for Anthropic's Workload Identity Federation (ADR 0015).
  .route("/.well-known", oidcRoutes)
  .all("/.well-known/openid-configuration", methodNotAllowed("GET, HEAD"))
  .all("/.well-known/jwks.json", methodNotAllowed("GET, HEAD"))
  // The owner web UI: its JSON API, its pages and its built assets all need Access.
  // The API answers its own pages only; Access and the per-identity request limit run
  // before any body read.
  .use("/manage/api/*", requireAccessApi, limitIdentity, requireSameOrigin, limitBody)
  .route("/manage/api", manageApiRoutes)
  .route("/manage/api/claude", manageClaudeRoutes)
  .all("/manage/api/dashboard", methodNotAllowed("GET"))
  .all("/manage/api/logins", methodNotAllowed("GET"))
  .all("/manage/api/devices", methodNotAllowed("GET"))
  .all("/manage/api/profiles", methodNotAllowed("GET, POST"))
  .all("/manage/api/profiles/:profileId", methodNotAllowed("PATCH, DELETE"))
  .all("/manage/api/profiles/:profileId/settings", methodNotAllowed("GET, PUT"))
  .all("/manage/api/devices/:deviceId/profile", methodNotAllowed("POST"))
  .all("/manage/api/devices/:deviceId/revoke", methodNotAllowed("POST"))
  .all("/manage/api/recipes", methodNotAllowed("GET"))
  .all("/manage/api/recipes/:recipeId/revoke", methodNotAllowed("POST"))
  .all("/manage/api/request-log", methodNotAllowed("GET, DELETE"))
  .all("/manage/api/models", methodNotAllowed("GET, PUT"))
  .all("/manage/api/preferences", methodNotAllowed("GET, PUT"))
  .all("/manage/api/claude", methodNotAllowed("GET, PUT"))
  .all("/manage/api/claude/test", methodNotAllowed("POST"))
  .all("/manage/api/problems", methodNotAllowed("GET"))
  .get("/manage/assets/*", requireAccess, appAsset)
  // Each page the app renders; any other path under /manage is not found.
  .get("/manage", requireAccess, appPage)
  .all("/manage", methodNotAllowed("GET"))
  .get("/manage/dashboard", requireAccess, appPage)
  .all("/manage/dashboard", methodNotAllowed("GET"))
  .get("/manage/request-log", requireAccess, appPage)
  .all("/manage/request-log", methodNotAllowed("GET"))
  .get("/manage/claude", requireAccess, appPage)
  .all("/manage/claude", methodNotAllowed("GET"))
  .get("/manage/profiles", requireAccess, appPage)
  .all("/manage/profiles", methodNotAllowed("GET"))
  .get("/manage/problems", requireAccess, appPage)
  .all("/manage/problems", methodNotAllowed("GET"))
  .get("/manage/sites", requireAccess, appPage)
  .all("/manage/sites", methodNotAllowed("GET"))
  // One site's page, for the origin `<scheme>://<host>`; the app checks the host.
  .get("/manage/sites/:scheme{https?}/:host", requireAccess, appPage)
  .all("/manage/sites/:scheme{https?}/:host", methodNotAllowed("GET"))
  .get("/manage/vaults", requireAccess, appPage)
  .all("/manage/vaults", methodNotAllowed("GET"))
  // Editing any profile from the extension's settings page (ADR 0076), with the same
  // host-wide Access session as pairing and management (ADR 0030). Writes only from
  // an extension the pairing allowlist names, reads
  // also from any extension with host access. A device credential grants no access here.
  .use("/extension/profiles/*", requireAccessApi, requireEditorExtension, limitIdentity, limitBody)
  .route("/extension/profiles", createProfileEditorRoutes("not_found"))
  .all("/extension/profiles", methodNotAllowed("GET"))
  .all("/extension/profiles/:profileId/settings", methodNotAllowed("GET, PUT"))
  // The tab the profile editor opens to sign in: Access signs the browser in on the way.
  .get("/extension/signed-in", requireAccess, (c) =>
    message(c, 200, "Signed in", "Close this tab and go back to Pateat's settings page."),
  )
  .all("/extension/signed-in", methodNotAllowed("GET"))
  // Direct pairing from an allowed extension with the owner's login session (ADR 0020).
  // Access and the Origin check run before the per-identity limit and any body read.
  // No CORS headers: extension contexts with host access skip CORS; pages cannot read it.
  .post(
    "/pair",
    requireAccessApi,
    requirePairingOrigin,
    pairLimit,
    bodyLimitOf(MAX_PAIR_BYTES),
    requireJsonBody,
    jsonBody(devicePairRequestSchema),
    createPairedDevice,
  )
  .all("/pair", methodNotAllowed("POST"))
  // The tab the extension opens when pairing needs a sign-in. Access signs the browser
  // in on the way; the settings page retries pairing once it is shown again.
  .get("/pair/signed-in", requireAccess, (c) =>
    message(c, 200, "Signed in", "Close this tab and go back to Pateat's settings page."),
  )
  .all("/pair/signed-in", methodNotAllowed("GET"))
  .route("/", deviceApi(requireDevice, limitOwner))
  .notFound((c) => apiError(c, 404, { error: "not_found" }))
  .onError((error, c) => {
    const ownerPage =
      c.req.path === "/pair/signed-in" ||
      (/^\/manage(?:\/|$)/.test(c.req.path) && !/^\/manage\/api(?:\/|$)/.test(c.req.path));
    if (error instanceof HTTPException && error.status === 400)
      return ownerPage
        ? message(c, 400, "Invalid request", "The request was malformed.")
        : apiError(c, 400, { error: "bad_request" });
    console.error(unhandledError(error), { method: c.req.method, route: handlerRoute(c) });
    return ownerPage
      ? message(c, 500, "Something went wrong", "Try again later.")
      : apiError(c, 500, { error: "internal_error" });
  });
