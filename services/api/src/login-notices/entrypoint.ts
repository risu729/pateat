import { WorkerEntrypoint } from "cloudflare:workers";
import { and, eq, sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as v from "valibot";
import { hostsOfSite, siteOf } from "../code-waits/match";
import { loginTimings } from "../db/schema";
import {
  FUMI_WAIT_MS,
  fumiOwner,
  fumiReceipt,
  receiptOf,
  type OfferContext,
} from "../fumi/entrypoint";
import { publicationOf } from "../fumi/manifest";
import { mailFields, ownerRequestSchema, requestDigest, type FumiReceipt } from "../fumi/request";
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
 * are checked and answered as `takeFumiOffer` does; `arrived` is when the request came, from
 * which fumi's `FUMI_WAIT_MS` count.
 */
export async function takeLoginNotice(
  env: Env,
  ctx: Pick<OfferContext, "exports">,
  request: unknown,
  arrived = Date.now(),
): Promise<FumiReceipt> {
  const parsed = v.safeParse(loginNoticeRequestSchema, request);
  const digest = parsed.success ? await requestDigest(request as object) : undefined;
  if (!parsed.success || digest === undefined) return receiptOf(request, "rejected");
  const ownerId = await fumiOwner(env);
  if (ownerId === undefined) return receiptOf(request, "not_applicable");
  const { operationId } = parsed.output;
  const result = await codeWaitsOf(codeWaitsNamespace(ctx), ownerId).closeNotice(
    {
      operationId,
      requestSha256: digest,
      expiresAt: arrived + FUMI_WAIT_MS,
    },
    await noticeOf(env, ownerId, parsed.output),
  );
  return receiptOf(request, result);
}

/**
 * fumi's second owner entrypoint of this Worker (the named RPC owner `pateat-login`), for the
 * plugin `pateat-login-notice`: it asks its caller for no token, as `FumiOffer` does not,
 * and never logs a request.
 */
export class FumiLoginNotice extends WorkerEntrypoint<Env> {
  /** The owner manifest fumi's administrator reads, checks and pins before adopting it. */
  manifest() {
    return publicationOf(loginNoticeManifestJson);
  }

  async offer(request: unknown): Promise<FumiReceipt> {
    return takeLoginNotice(this.env, this.ctx, request);
  }

  async receipt(request: unknown): Promise<FumiReceipt> {
    return fumiReceipt(this.env, this.ctx, request);
  }
}
