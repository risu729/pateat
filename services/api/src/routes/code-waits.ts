import {
  codeWaitHoldQuerySchema,
  codeWaitRequestSchema,
  type CodeWaitRemoved,
  type CodeWaitStatus,
} from "@pateat/contracts";
import { Hono } from "hono";
import * as v from "valibot";
import type { ApiEnv } from "../auth";
import type { CodeWaits } from "../code-waits/object";
import { apiError } from "../http";
import { jsonBody, requireJsonBody, validate } from "../validation";

/**
 * The Worker's `CodeWaits` namespace, from `ctx.exports`: no binding names it, because a
 * binding to a class that no deploy has provisioned yet refuses the version upload.
 */
export function codeWaitsNamespace(ctx: object): DurableObjectNamespace<CodeWaits> {
  return (ctx as { exports: Cloudflare.Exports }).exports.CodeWaits;
}

/** The owner's `CodeWaits` object; every wait of the owner's devices lives in it. */
export function codeWaitsOf(
  namespace: DurableObjectNamespace<CodeWaits>,
  ownerId: string,
): DurableObjectStub<CodeWaits> {
  return namespace.get(namespace.idFromName(ownerId));
}

/** Whether a Durable Object call failed for the runtime's reasons, not the object's. */
function holdCutShort(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  const flags = error as Error & { retryable?: unknown; overloaded?: unknown };
  return flags.retryable === true || flags.overloaded === true;
}

const waitParam = validate("param", v.strictObject({ id: v.pipe(v.string(), v.uuid()) }), {
  status: 404,
  error: "not_found",
});

const holdQuery = validate("query", codeWaitHoldQuerySchema, {
  status: 400,
  error: "bad_request",
});

/**
 * Waits for a code or sign-in link sent to the person (ADR 0092). Only the page's site
 * and title, the site's learned senders from the owner's synced settings and the wait's
 * public key arrive; a value leaves only encrypted to that key.
 * A wait is the registering device's: another device's ID answers 404.
 */
export const codeWaitRoutes = new Hono<ApiEnv>()
  .post("/", requireJsonBody, jsonBody(codeWaitRequestSchema), async (c) => {
    const { ownerId, deviceId } = c.get("scope");
    const created = await codeWaitsOf(codeWaitsNamespace(c.executionCtx), ownerId).register(
      deviceId,
      c.req.valid("json"),
    );
    if (created === "bad_key") return apiError(c, 400, { error: "bad_request" });
    if (created === "limit") return apiError(c, 429, { error: "code_wait_limit" });
    return c.json(created, 201);
  })
  /**
   * Held until the wait has something to report, or 25 seconds as the bound. A hold the
   * runtime cut short (the object restarted, was evicted or is overloaded) answers
   * `waiting`, as the bound would, and the extension asks again. `seen` names the last change
   * of the wait's candidate the device was given (ADR 0092 amendment of 2026-12-24).
   */
  .get("/:id", waitParam, holdQuery, async (c) => {
    const { ownerId, deviceId } = c.get("scope");
    let status: CodeWaitStatus | null;
    try {
      status = await codeWaitsOf(codeWaitsNamespace(c.executionCtx), ownerId).hold(
        deviceId,
        c.req.valid("param").id,
        undefined,
        c.req.valid("query").seen,
      );
    } catch (error) {
      if (!holdCutShort(error)) throw error;
      status = { status: "waiting" };
    }
    return status ? c.json(status) : apiError(c, 404, { error: "not_found" });
  })
  /** The device received the value; the object forgets it with the wait. */
  .post("/:id/ack", waitParam, async (c) => {
    const { ownerId, deviceId } = c.get("scope");
    const removed = await codeWaitsOf(codeWaitsNamespace(c.executionCtx), ownerId).remove(
      deviceId,
      c.req.valid("param").id,
    );
    return removed ? c.body(null, 204) : apiError(c, 404, { error: "not_found" });
  })
  /**
   * The login ended. Answers whether the service had given the wait a code or link, so a
   * device that stopped holding it as one came can tell the person.
   */
  .delete("/:id", waitParam, async (c) => {
    const { ownerId, deviceId } = c.get("scope");
    const removed = await codeWaitsOf(codeWaitsNamespace(c.executionCtx), ownerId).remove(
      deviceId,
      c.req.valid("param").id,
    );
    return removed
      ? c.json(removed satisfies CodeWaitRemoved)
      : apiError(c, 404, { error: "not_found" });
  });
