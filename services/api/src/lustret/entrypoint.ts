import { WorkerEntrypoint } from "cloudflare:workers";
import { eq, sql } from "drizzle-orm";
import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import { Hono } from "hono";
import { createMiddleware } from "hono/factory";
import { HTTPException } from "hono/http-exception";
import { deviceApi } from "../app";
import { createDeviceToken, hashDeviceToken, renewDevice, type ApiEnv } from "../auth";
import { devices, owners, profiles } from "../db/schema";
import { handlerRoute, unhandledError } from "../error-log";
import { API_HEADERS, apiError } from "../http";
import { limitBy } from "../limits";
import { ensureProfile } from "../profile-store";
import { requireLustret } from "./caller";
import { managedDeviceId } from "./device-id";

/** What Lustret's Service Binding sets. The token says which Worker calls (`requireLustret`). */
const CONSUMER = "lustret-runtime";
const SCOPE = "device-v1";

/**
 * The secret `LUSTRET_OWNER_ID`, or `undefined` while the owner has not set it. Like
 * `FUMI_OWNER_ID` it is not declared in cloudflare.config.ts, because declaring a secret
 * the Worker does not hold fails every release.
 */
function lustretOwnerSecret(env: Env): string | undefined {
  const value: unknown = Reflect.get(env, "LUSTRET_OWNER_ID");
  return typeof value === "string" && value !== "" ? value : undefined;
}

const managedDevice = (db: DrizzleD1Database, ownerId: string) =>
  db
    .select({
      id: devices.id,
      profileId: devices.profileId,
      lastUsedAt: devices.lastUsedAt,
      revokedAt: devices.revokedAt,
    })
    .from(devices)
    .where(eq(devices.id, managedDeviceId(ownerId)))
    .limit(1);

/**
 * Creates the row on the first request, in the owner's first profile. Its ID follows from
 * the owner's, so simultaneous requests create one row and a revoked row is never replaced.
 * Nobody holds the token whose hash it stores: the public host accepts none for this device.
 */
async function createManagedDevice(env: Env, db: DrizzleD1Database, ownerId: string) {
  await ensureProfile(env.DB, ownerId);
  const now = Date.now();
  await db
    .insert(devices)
    .select(
      // Positional: the schema's column order.
      sql`SELECT ${managedDeviceId(ownerId)}, ${profiles.ownerId}, ${profiles.id},
        ${await hashDeviceToken(createDeviceToken())}, ${"Lustret"}, ${now}, ${now}, NULL, NULL
        FROM ${profiles} WHERE ${profiles.ownerId} = ${ownerId} AND ${profiles.deletedAt} IS NULL
        ORDER BY ${profiles.id} LIMIT 1`,
    )
    .onConflictDoNothing();
}

/** Stands in for `requireDevice`: `requireLustret` has checked who calls. */
const requireManagedDevice = createMiddleware<ApiEnv>(async (c, next) => {
  const ownerId = lustretOwnerSecret(c.env);
  const db = drizzle(c.env.DB);
  const [owner] = ownerId
    ? await db.select({ id: owners.id }).from(owners).where(eq(owners.id, ownerId)).limit(1)
    : [];
  if (!owner) return apiError(c, 503, { error: "internal_error" });
  let [device] = await managedDevice(db, owner.id);
  if (!device) {
    await createManagedDevice(c.env, db, owner.id);
    [device] = await managedDevice(db, owner.id);
  }
  if (!device) throw new Error("Managed device was not recorded");
  if (device.revokedAt !== null) return apiError(c, 401, { error: "device_revoked" });
  // No idle limit: it ends an unused credential, and there is none here.
  await renewDevice(db, device, Date.now());
  c.set("scope", { ownerId: owner.id, deviceId: device.id, profileId: device.profileId });
  return next();
});

/** Counted apart from the owner's other devices, so neither uses up the other's minute. */
const limitManaged = limitBy(
  (env) => env.OWNER_LIMITER,
  (c) => `lustret:${c.get("scope").ownerId}`,
);

const managedApi = new Hono<ApiEnv>()
  .use(async (c, next) => {
    await next();
    for (const [name, value] of Object.entries(API_HEADERS)) c.header(name, value);
  })
  .use(requireLustret)
  // One browser signing out would end every managed browser for good.
  .delete("/v1/device", (c) => apiError(c, 404, { error: "not_found" }))
  .route("/", deviceApi(requireManagedDevice, limitManaged))
  .notFound((c) => apiError(c, 404, { error: "not_found" }))
  .onError((error, c) => {
    if (error instanceof HTTPException && error.status === 400)
      return apiError(c, 400, { error: "bad_request" });
    console.error(unhandledError(error), { method: c.req.method, route: handlerRoute(c) });
    return apiError(c, 500, { error: "internal_error" });
  });

export function managedRequest(
  props: unknown,
  request: Request,
  env: Env,
  ctx: ExecutionContext,
): Response | Promise<Response> {
  const caller = (props ?? {}) as { consumer?: unknown; scope?: unknown };
  if (caller.consumer !== CONSUMER || caller.scope !== SCOPE)
    throw new Error("Unexpected caller of ManagedBrowser");
  return managedApi.fetch(request, env, ctx);
}

/**
 * Lustret's entrypoint (ADR 0093): the `/v1` routes for Pateat in a managed browser, reached
 * only through a Service Binding of the same account and answering only the Worker
 * `LUSTRET_WORKER_ID`. Lustret checks the container, the
 * launch and the extension's origin before it forwards a request.
 */
export class ManagedBrowser extends WorkerEntrypoint<Env> {
  override fetch(request: Request) {
    return managedRequest(this.ctx.props, request, this.env, this.ctx);
  }
}
