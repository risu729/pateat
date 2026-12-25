import { cardChoiceRequestSchema } from "@pateat/contracts";
import { judgeCardChoice } from "@pateat/generation";
import { Hono } from "hono";
import type { ApiEnv } from "../auth";
import { d1Backend } from "../recipes/backend";
import { jsonBody, requireJsonBody } from "../validation";

/**
 * The card of a card verification form, chosen by the vault items' names (ADR 0035, second
 * card amendment of 2026-12-25), under the card judgement's authentication, limits and
 * daily count. Answers are 200 with a status; nothing is stored but the request log row.
 */
export const cardChoiceRoutes = new Hono<ApiEnv>().post(
  "/",
  requireJsonBody,
  jsonBody(cardChoiceRequestSchema),
  async (c) =>
    c.json(
      await judgeCardChoice(d1Backend(c.env, c.get("scope"), c.get("trace")), c.req.valid("json")),
    ),
);
