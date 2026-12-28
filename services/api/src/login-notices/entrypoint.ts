import { WorkerEntrypoint } from "cloudflare:workers";
import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as v from "valibot";
import { hostsOfSite, siteOf } from "../code-waits/match";
import { loginTimings } from "../db/schema";
import {
  fumiOwner,
  fumiReceipt,
  receiptOf,
  requireFumi,
  type OfferContext,
} from "../fumi/entrypoint";
import { publicationOf } from "../fumi/manifest";
import {
  mailFields,
  ownerRequestSchema,
  requestHashMatches,
  type FumiReceipt,
} from "../fumi/request";
import { codeWaitsNamespace, codeWaitsOf } from "../routes/code-waits";
import { LOGIN_NOTICE_PLUGIN_ID, loginNoticeManifestJson } from "./manifest";
import type { SignInNotice } from "./store";
import { isSignInNotice } from "./subject";

const loginNoticeRequestSchema = ownerRequestSchema(
  LOGIN_NOTICE_PLUGIN_ID,
  v.strictObject(mailFields),
);
type LoginNoticeRequest = v.InferOutput<typeof loginNoticeRequestSchema>;

/** The hosts of `site` that the owner's login records (ADR 0055) name as a login's origin. */
async function recordedHosts(env: Env, ownerId: string, site: string) {
  const rows = await drizzle(env.DB)
    .selectDistinct({ origin: loginTimings.origin })
    .from(loginTimings)
    .where(and(eq(loginTimings.ownerId, ownerId), sql`instr(${loginTimings.origin}, ${site}) > 0`));
  return rows.map(({ origin }) => new URL(origin).hostname);
}

/**
 * What the choice of a sign-in reads of the mail, or `undefined` when the mail is no sign-in
 * notice of a domain Cloudflare authenticated, or fumi names no time of its receipt.
 */
async function noticeOf(
  env: Env,
  ownerId: string,
  { input, source }: LoginNoticeRequest,
): Promise<SignInNotice | undefined> {
  if (source.receivedAt === null || input.authenticatedDomain === null) return undefined;
  const site = siteOf(input.authenticatedDomain);
  if (site === undefined || !isSignInNotice(input.subject)) return undefined;
  const named = hostsOfSite(input.text, site);
  return {
    site,
    named,
    loginHosts: named.length ? await recordedHosts(env, ownerId, site) : [],
    received: Date.parse(source.receivedAt),
  };
}

/**
 * One mail fumi offers as a possible sign-in notice (ADR 0095): `handled`, which closes it
 * without telling the person, only when one of Pateat's own sign-ins explains it. Requests
 * are checked and answered as `takeFumiOffer` does.
 */
export async function takeLoginNotice(
  env: Env,
  ctx: Pick<OfferContext, "exports">,
  request: unknown,
): Promise<FumiReceipt> {
  const parsed = v.safeParse(loginNoticeRequestSchema, request);
  if (
    !parsed.success ||
    !(await requestHashMatches(request as object, parsed.output.requestSha256))
  )
    return receiptOf(request, "rejected");
  const ownerId = await fumiOwner(env);
  if (ownerId === undefined) return receiptOf(request, "not_applicable");
  const { operationId, requestSha256, attempt } = parsed.output;
  const result = await codeWaitsOf(codeWaitsNamespace(ctx), ownerId).closeNotice(
    { operationId, requestSha256, expiresAt: attempt.expiresAt },
    await noticeOf(env, ownerId, parsed.output),
  );
  return receiptOf(request, result);
}

/**
 * fumi's second owner entrypoint of this Worker (the named RPC owner `pateat-login`), for the
 * plugin `pateat-login-notice`: it answers fumi's Worker only, as `FumiOffer` does, and never
 * logs a request.
 */
export class FumiLoginNotice extends WorkerEntrypoint<Env> {
  /** The owner manifest fumi's administrator reads, checks and pins before adopting it. */
  manifest() {
    return publicationOf(loginNoticeManifestJson);
  }

  async offer(request: unknown, token?: unknown): Promise<FumiReceipt> {
    await requireFumi(this.env, token, "FumiLoginNotice");
    return takeLoginNotice(this.env, this.ctx, request);
  }

  async receipt(request: unknown, token?: unknown): Promise<FumiReceipt> {
    await requireFumi(this.env, token, "FumiLoginNotice");
    return fumiReceipt(this.env, this.ctx, request);
  }
}
