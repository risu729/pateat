import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { takeFumiOffer } from "../src/fumi/entrypoint";
import {
  fakes,
  fumiOwner,
  logRows,
  offer,
  opened,
  peek,
  register,
  request,
  result,
  rowsOf,
  sms,
  useFakeModels,
  type WaitInput,
} from "./fumi-harness";
import type { Device } from "./sync/harness";

// The keywords that name a site (ADR 0092, Learned senders and keywords; owner, 2026-12-11
// 10:50 UTC) through `FumiOffer`: Claude asked beside Clef while the site has none on the
// source's channel, what is sealed, and a later source matched by one. Synthetic mail and
// SMS only, with the models answered locally.

useFakeModels();

/** Mail from anthropic.com, a domain that is not the waiting site's. */
const anthropicMail = (code = "482913") =>
  request({
    from: "Anthropic <no-reply@anthropic.com>",
    subject: `Your Claude sign-in code is ${code}`,
    text: `Enter this code to sign in to Claude: ${code}\nhttps://claude.ai/magic/abcdefghijklmnop1234`,
    authenticatedDomain: "anthropic.com",
    signIn: { codes: [{ value: code, display: code }], links: [] },
  });
const claudeWait = (device: Device, input: WaitInput = {}) =>
  register(device, { site: "claude.ai", title: "Claude", ...input });

describe("FumiOffer: keywords that name the site", () => {
  it("seals the words Claude named the site by with a code of letters, and logs their count", async () => {
    const device = await fumiOwner();
    const wait = await register(device, { site: "smbc.co.jp", title: "SMBC Direct" });
    fakes.clef = 0.5;
    // `SMBC` fakes.runs on into Katakana here, so it names `SMBCダイレクト`, not the bank alone.
    fakes.claudeKeywords = ["三井住友銀行", "SMBC", "ワンタイムパスワード", "[code]", "Mizuho"];
    const body = await sms("【三井住友銀行】SMBCダイレクトのワンタイムパスワード：VXN4-Y67L", {
      signIn: { codes: [{ value: "VXN4Y67L", display: "VXN4-Y67L" }], links: [] },
    });
    expect(await offer(body)).toEqual(result(body, "handled"));
    expect(await opened(device, wait)).toMatchObject({
      value: "VXN4Y67L",
      via: "model",
      keywords: ["三井住友銀行"],
    });
    expect(fakes.messages).toHaveLength(1);
    expect(fakes.messages[0]).not.toContain("VXN4");
    const [row] = await rowsOf(device.ownerId, "anthropic");
    expect(row).toMatchObject({ result: JSON.stringify({ answer: "yes", keywords: 1 }) });
    expect(JSON.stringify(await logRows(device.ownerId))).not.toContain("三井住友銀行");
  });

  it("matches a later SMS by a learned keyword without asking a model", async () => {
    const device = await fumiOwner();
    const wait = await register(device, {
      site: "smbc.co.jp",
      title: "SMBC Direct",
      senders: { email: [], sms: [], keywords: { email: [], sms: ["三井住友銀行"] } },
    });
    const body = await sms("【三井住友銀行】ワンタイムパスワード：482913", {
      from: "+810000000009",
    });
    expect(await offer(body)).toEqual(result(body, "handled"));
    expect(await opened(device, wait)).toMatchObject({ value: "482913", via: "learned" });
    expect(fakes.runs).toEqual([]);
    expect(fakes.messages).toEqual([]);
  });
});

describe("FumiOffer: Claude beside Clef, for the words that name the site", () => {
  it("seals Claude's keywords with a value Clef's yes matched", async () => {
    const device = await fumiOwner();
    const wait = await claudeWait(device);
    fakes.claudeKeywords = ["Claude", "Anthropic", "Enter this code"];
    const body = await anthropicMail();
    expect(await offer(body)).toEqual(result(body, "handled"));
    // `Anthropic` is in the sender, the mail's domain; `Enter this code` only in its text,
    // which a mail's keywords are never learned from.
    expect(await opened(device, wait)).toMatchObject({
      via: "model",
      keywords: ["Claude", "Anthropic"],
    });
    expect(fakes.runs).toHaveLength(1);
    expect(fakes.messages).toHaveLength(1);
    expect(await rowsOf(device.ownerId, "cloudflare")).toMatchObject([
      { result: JSON.stringify({ answer: "yes" }) },
    ]);
    expect(await rowsOf(device.ownerId, "anthropic")).toMatchObject([
      { result: JSON.stringify({ answer: "yes", keywords: 2 }) },
    ]);
  });

  it.each(["no", "unclear"])(
    "matches on Clef's yes with no keyword on Claude's %s",
    async (said) => {
      const device = await fumiOwner();
      const wait = await claudeWait(device);
      fakes.claude = said;
      fakes.claudeKeywords = ["Claude"];
      const body = await anthropicMail();
      expect(await offer(body)).toEqual(result(body, "handled"));
      const value = await opened(device, wait);
      expect(value).toMatchObject({ value: "482913", via: "model" });
      expect(value).not.toHaveProperty("keywords");
      expect(fakes.messages).toHaveLength(1);
    },
  );

  it("matches on Clef's yes with no keyword when Claude has not answered by the deadline", async () => {
    const device = await fumiOwner();
    const wait = await claudeWait(device);
    fakes.claudeKeywords = ["Claude"];
    const { promise: late, resolve } = Promise.withResolvers<void>();
    fakes.claudeHeld = late;
    const budget = new AbortController();
    const kept: Promise<unknown>[] = [];
    const ctx = {
      exports,
      waitUntil: (promise: Promise<unknown>) => {
        // The first call kept is Clef's: the budget ends once its answer is in, while
        // Claude's is held.
        if (!kept.length) void promise.then(() => setTimeout(() => budget.abort()));
        kept.push(promise);
      },
    };
    const body = await anthropicMail();
    const clock = { now: () => Date.now(), deadline: () => budget.signal };
    expect(await takeFumiOffer(env, ctx, body, clock)).toEqual(result(body, "handled"));
    const value = await opened(device, wait);
    expect(value).toMatchObject({ value: "482913", via: "model" });
    expect(value).not.toHaveProperty("keywords");
    resolve();
    await Promise.all(kept);
    expect(fakes.messages).toHaveLength(1);
  });

  it("does not match when Clef gives a low probability and Claude is late", async () => {
    const device = await fumiOwner();
    const wait = await claudeWait(device);
    fakes.clef = 0.05;
    const { promise: late, resolve } = Promise.withResolvers<void>();
    fakes.claudeHeld = late;
    const budget = new AbortController();
    const kept: Promise<unknown>[] = [];
    const ctx = {
      exports,
      waitUntil: (promise: Promise<unknown>) => {
        // As above: the first call kept is Clef's.
        if (!kept.length) void promise.then(() => setTimeout(() => budget.abort()));
        kept.push(promise);
      },
    };
    const body = await anthropicMail();
    const clock = { now: () => Date.now(), deadline: () => budget.signal };
    expect(await takeFumiOffer(env, ctx, body, clock)).toEqual(result(body, "not_applicable"));
    resolve();
    await Promise.all(kept);
    expect(fakes.messages).toHaveLength(1);
    expect(await peek(device, wait.id)).toEqual({ status: "waiting" });
  });

  it("asks no Claude beside Clef once the site has a keyword on the source's channel", async () => {
    const device = await fumiOwner();
    // Learned from mail, and not in this one, so the model is still asked.
    const keywords = { email: ["Mizuho"], sms: [] };
    const wait = await claudeWait(device, { senders: { email: [], sms: [], keywords } });
    fakes.claudeKeywords = ["Claude"];
    const body = await anthropicMail();
    expect(await offer(body)).toEqual(result(body, "handled"));
    const value = await opened(device, wait);
    expect(value).toMatchObject({ via: "model" });
    expect(value).not.toHaveProperty("keywords");
    expect(fakes.runs).toHaveLength(1);
    expect(fakes.messages).toEqual([]);
    expect(await rowsOf(device.ownerId, "anthropic")).toEqual([]);
  });

  it("still asks Claude beside Clef when the site's keywords are of the other channel", async () => {
    const device = await fumiOwner();
    const keywords = { email: [], sms: ["Mizuho"] };
    const wait = await claudeWait(device, { senders: { email: [], sms: [], keywords } });
    fakes.claudeKeywords = ["Claude"];
    const body = await anthropicMail();
    expect(await offer(body)).toEqual(result(body, "handled"));
    expect(await opened(device, wait)).toMatchObject({ keywords: ["Claude"] });
    expect(fakes.messages).toHaveLength(1);
  });
});
