import type { CodeSourceAnswer } from "@pateat/inference";
import { WorkerEntrypoint } from "cloudflare:workers";
import { eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/d1";
import * as v from "valibot";
import { maskSource } from "../code-waits/mask";
import { askCodeSource, LATE_CHECK_MS, MODEL_CHECK_MS } from "../code-waits/model-check";
import { codeOfferSchema, type CodeOfferResult } from "../code-waits/offer";
import { owners } from "../db/schema";
import { codeWaitsNamespace, codeWaitsOf } from "../routes/code-waits";
import { fumiManifestPublication } from "./manifest";
import {
  codeOfferOf,
  fumiOfferRequestSchema,
  fumiReceiptRequestSchema,
  requestDigest,
  type FumiOfferResult,
  type FumiReceipt,
} from "./request";

/**
 * The secret `FUMI_OWNER_ID`, or `undefined` while the owner has not set it. It is not
 * declared in cloudflare.config.ts, so the generated `Env` has no field for it: a release
 * sends each declared secret as an `inherit` binding, which the API refuses for a secret
 * the Worker does not hold, so declaring it would fail every release until it is set. cf
 * deploy keeps the secrets a Worker already holds (`keepSecrets`), so once set it stays.
 */
function fumiOwnerSecret(env: Env): string | undefined {
  const value: unknown = Reflect.get(env, "FUMI_OWNER_ID");
  return typeof value === "string" && value !== "" ? value : undefined;
}

/** The owner whose `CodeWaits` fumi's offers go to, or `undefined` when none exists. */
export async function fumiOwner(env: Env): Promise<string | undefined> {
  const ownerId = fumiOwnerSecret(env);
  if (ownerId === undefined) return undefined;
  const [row] = await drizzle(env.DB)
    .select({ id: owners.id })
    .from(owners)
    .where(eq(owners.id, ownerId))
    .limit(1);
  return row?.id;
}

/**
 * A receipt that echoes the request's identity: its operation, `""` when that is not a
 * string, and its `requestSha256` when it carries one as a string.
 */
export function receiptOf(request: unknown, result: FumiOfferResult): FumiReceipt {
  const text = (key: string) => {
    const value: unknown =
      typeof request === "object" && request !== null ? Reflect.get(request, key) : undefined;
    return typeof value === "string" ? value : undefined;
  };
  const requestSha256 = text("requestSha256");
  return {
    schemaVersion: 1,
    operationId: text("operationId") ?? "",
    ...(requestSha256 === undefined ? {} : { requestSha256 }),
    result,
  };
}

/**
 * How long fumi waits for an offer's answer: it stops 5 seconds after its call
 * (risu729/fumi#814). A request without fumi's `attempt` counts it from its arrival.
 */
export const FUMI_WAIT_MS = 5000;

/** What `takeFumiOffer` needs of the entrypoint's context. */
export type OfferContext = {
  exports: object;
  waitUntil(promise: Promise<unknown>): void;
};

/**
 * What the model check leaves of fumi's attempt for the claim: the owner's `CodeWaits`
 * call that matches, seals and stores after the answers came.
 */
export const CLAIM_RESERVE_MS = 400;

/** A wait and what the model check answered for it. */
type WaitAnswer = readonly [waitId: string, answer: CodeSourceAnswer | undefined];

/** The waits answered `yes` for and their keywords, as `CodeWaits` takes them. */
function saidYes(answers: readonly WaitAnswer[]) {
  const modelSaidYes: string[] = [];
  const modelKeywords: Record<string, string[]> = {};
  for (const [waitId, answer] of answers) {
    if (answer?.answer !== "yes") continue;
    modelSaidYes.push(waitId);
    if (answer.keywords.length) modelKeywords[waitId] = answer.keywords;
  }
  return { modelSaidYes, modelKeywords };
}

/** The clock of `takeFumiOffer`: the time, and a signal that aborts after `ms`. */
export type OfferClock = { now(): number; deadline(ms: number): AbortSignal };

const workerClock: OfferClock = {
  now: () => Date.now(),
  deadline: (ms) => AbortSignal.timeout(ms),
};

/**
 * One fumi offer (ADR 0092 delivery 5). A request that fails fumi's protocol, or whose
 * body does not hash to the `requestSha256` it carries, is `rejected`. While `FUMI_OWNER_ID` names
 * no existing owner the offer is `not_applicable` and nothing is stored. Otherwise the
 * offer is mapped onto `CodeOffer` and given to the owner's `CodeWaits`: the object first
 * names the waits that need the model check, which is asked about each of them at once
 * within one budget, made when the first check starts: `MODEL_CHECK_MS`, or less when
 * fumi stops waiting sooner, less `CLAIM_RESERVE_MS` for the claim. fumi stops at its
 * `attempt.expiresAt`, or `FUMI_WAIT_MS` after the request arrived when it sends no attempt. The
 * subject, text and sender are masked (`maskSource`). A wait whose site has no learned
 * keyword on the source's channel has Claude asked beside Clef (`learnKeywords`). Then it
 * matches with the waits the model answered `yes` for, sealing the keywords the model named
 * the site by with a value it matched (ADR 0092, Learned senders and keywords), and claims,
 * and stores the result. An attempt already expired asks no model and goes straight to the
 * object, which answers its stored result or `retryable_error`; one with no budget left
 * asks no model either, so no wait matches by the model check.
 *
 * A check the budget cut short goes on after the answer, up to `LATE_CHECK_MS`. When fumi was
 * told `not_applicable` and such a check then says `yes`, the code still goes to its wait
 * (`CodeWaits.offerLate`; ADR 0092, amendment of 2026-12-31).
 */
export async function takeFumiOffer(
  env: Env,
  ctx: OfferContext,
  request: unknown,
  clock: OfferClock = workerClock,
): Promise<FumiReceipt> {
  const arrived = clock.now();
  const parsed = v.safeParse(fumiOfferRequestSchema, request);
  const digest = parsed.success ? await requestDigest(request as object) : undefined;
  if (!parsed.success || digest === undefined) return receiptOf(request, "rejected");
  const offer = parsed.output;
  const source = codeOfferOf(offer, digest);
  // A link that is not https, or a host past the bound, breaks fumi's own rules.
  if (!v.is(codeOfferSchema, source)) return receiptOf(request, "rejected");
  const ownerId = await fumiOwner(env);
  if (ownerId === undefined) return receiptOf(request, "not_applicable");
  const waits = codeWaitsOf(codeWaitsNamespace(ctx), ownerId);
  const expiresAt = offer.attempt?.expiresAt ?? arrived + FUMI_WAIT_MS;
  const questions = clock.now() < expiresAt ? await waits.modelQuestions(source) : [];
  const inTime: WaitAnswer[] = [];
  const late: Promise<WaitAnswer>[] = [];
  /** Ends the calls whose answer nothing can use any more. */
  const unneeded = new AbortController();
  const budget = Math.min(MODEL_CHECK_MS, expiresAt - clock.now() - CLAIM_RESERVE_MS);
  if (questions.length && budget > 0) {
    const signal = clock.deadline(budget);
    const lateDeadline = AbortSignal.any([clock.deadline(LATE_CHECK_MS), unneeded.signal]);
    const masked = (text: string) => maskSource(text, offer.input.signIn);
    const mail = source.channel === "mail";
    const checks = await Promise.all(
      questions.map((question) =>
        askCodeSource(
          env,
          ownerId,
          {
            site: question.site,
            title: question.title,
            channel: mail ? "email" : "sms",
            sender: masked(source.sender ?? ""),
            ...(mail ? { subject: masked(source.subject ?? "") } : {}),
            text: masked(source.text ?? ""),
          },
          {
            deadline: signal,
            lateDeadline,
            waitUntil: (promise) => ctx.waitUntil(promise),
            learnKeywords: question.learnKeywords,
          },
        ),
      ),
    );
    questions.forEach(({ waitId }, index) => {
      const check = checks[index];
      if (check?.late) late.push(check.late.then((answer) => [waitId, answer] as const));
      else inTime.push([waitId, check?.answer]);
    });
  }
  const result: CodeOfferResult = await waits.offer(source, {
    ...saidYes(inTime),
    expiresAt,
  });
  if (late.length && result === "not_applicable") {
    const giveLate = async () => {
      const answers = await Promise.all(late);
      if (!answers.some(([, answer]) => answer?.answer === "yes")) return;
      try {
        await waits.offerLate(source, saidYes([...inTime, ...answers]));
      } catch {
        // The code stays with the person, who has fumi's notice. No error's message is logged.
        console.error("Late code offer failed");
      }
    };
    ctx.waitUntil(giveLate());
  } else unneeded.abort();
  return receiptOf(request, result);
}

/**
 * fumi's status lookup: the stored result of an operation, or `not_found`. A request that
 * names a `requestSha256` finds only an offer of that digest.
 */
export async function fumiReceipt(env: Env, ctx: OfferContext, request: unknown) {
  const parsed = v.safeParse(fumiReceiptRequestSchema, request);
  if (!parsed.success) return receiptOf(request, "rejected");
  const ownerId = await fumiOwner(env);
  if (ownerId === undefined) return receiptOf(request, "not_found");
  const { operationId, requestSha256 } = parsed.output;
  const result = await codeWaitsOf(codeWaitsNamespace(ctx), ownerId).receipt(
    operationId,
    requestSha256,
  );
  return receiptOf(request, result);
}

/**
 * fumi's owner entrypoint (fumi ADR 0014: the named RPC owner `pateat`, Worker
 * `pateat-api`, entrypoint `FumiOffer`), reached only through a Service Binding of the same
 * account. No token of the caller is asked for any more: any Worker of the account that
 * binds this entrypoint can call it (ADR 0092, amendment of 2027-01-02). It never logs a
 * request: codes, links, subjects and texts stay in memory.
 */
export class FumiOffer extends WorkerEntrypoint<Env> {
  /** The owner manifest fumi's administrator reads, checks and pins before adopting it. */
  manifest() {
    return fumiManifestPublication();
  }

  /** A fumi of before risu729/fumi#814 also sends a token, which is not read. */
  async offer(request: unknown): Promise<FumiReceipt> {
    return takeFumiOffer(this.env, this.ctx, request);
  }

  async receipt(request: unknown): Promise<FumiReceipt> {
    return fumiReceipt(this.env, this.ctx, request);
  }
}
