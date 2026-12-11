import { cardFormRequestSchema } from "@pateat/contracts";
import { judgeCardForm } from "@pateat/generation";
import { Hono } from "hono";
import type { ApiEnv } from "../auth";
import { d1Backend } from "../recipes/backend";
import { jsonBody, requireJsonBody } from "../validation";

/**
 * A payment page's card judgement (ADR 0035 amendment of 2026-12-11), under the generation
 * routes' device authentication, request limit, owner lock and spend stops, with its own
 * daily count. Answers are 200 with a status; nothing is stored but the request log row.
 */
export const cardFormRoutes = new Hono<ApiEnv>().post(
  "/",
  requireJsonBody,
  jsonBody(cardFormRequestSchema),
  async (c) =>
    c.json(
      await judgeCardForm(d1Backend(c.env, c.get("scope"), c.get("trace")), c.req.valid("json")),
    ),
);
