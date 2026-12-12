import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { matchOffer, needsModelCheck, type MatchedWait } from "../src/code-waits/match";
import type { CodeOffer } from "../src/code-waits/offer";
import { openValue } from "../src/code-waits/seal";
import { codeWaitsOf } from "../src/routes/code-waits";
import { api, enrollOwner, type Device } from "./sync/harness";

// Learned keywords (ADR 0092, Learned senders and keywords; owner, 2026-12-11 10:50 UTC) and
// codes with letters: synthetic owners, sites, mail and SMS only.

const soon = () => new Date(Date.now() + 1000).toISOString();

function mail(overrides: Partial<CodeOffer> = {}): CodeOffer {
  return {
    operationId: crypto.randomUUID(),
    requestSha256: "a".repeat(64),
    channel: "mail",
    receivedAt: soon(),
    recipient: "person@example.com",
    sender: "mailer.example",
    authenticatedDomain: "mailer.example",
    subject: "Example Bank: your one-time password",
    text: "Your one-time password is 482913.",
    codes: [{ value: "482913", display: "482913" }],
    links: [],
    ...overrides,
  };
}

function sms(text: string, overrides: Partial<CodeOffer> = {}): CodeOffer {
  return mail({
    channel: "sms",
    recipient: "+810000000000",
    sender: "+810000000001",
    authenticatedDomain: null,
    subject: undefined,
    text,
    ...overrides,
  });
}

/** A wait's learned keywords of each channel, with no learned sender. */
const keywords = (email: string[] = [], smsKeywords: string[] = []) => ({
  email: [],
  sms: [],
  keywords: { email, sms: smsKeywords },
});

const wait = (overrides: Partial<MatchedWait> = {}): MatchedWait => ({
  site: "bank.example",
  channel: "any",
  kind: "code",
  codeLength: null,
  since: 0,
  expires: Number.MAX_SAFE_INTEGER,
  senders: keywords(["Example Bank"], ["三井住友銀行", "EXBANK"]),
  ...overrides,
});

describe("matching by a learned keyword", () => {
  it("matches mail and SMS that hold a keyword of the channel, with no model call", () => {
    const fromMail = mail();
    expect(needsModelCheck(wait(), fromMail)).toBe(false);
    expect(matchOffer(wait(), fromMail)).toEqual({ kind: "code", value: "482913", via: "learned" });
    const fromSms = sms("【三井住友銀行】ワンタイムパスワード：482913");
    expect(needsModelCheck(wait(), fromSms)).toBe(false);
    expect(matchOffer(wait(), fromSms)).toMatchObject({ value: "482913", via: "learned" });
    // The SMS sender counts as the SMS's text does.
    expect(matchOffer(wait(), sms("Code 482913", { sender: "EXBANK" }))).toMatchObject({
      via: "learned",
    });
    // A mail's text does not count: any mail may quote a name there.
    const inText = mail({ subject: "Sign-in code", text: "Example Bank code 482913" });
    expect(matchOffer(wait(), inText)).toBeUndefined();
    expect(needsModelCheck(wait(), inText)).toBe(true);
  });

  it("never matches a keyword that runs on into a longer name", () => {
    const named = wait({ senders: keywords(["SMBC"], ["楽天", "住友"]) });
    expect(matchOffer(named, mail({ subject: "【SMBC日興証券】ログインコード" }))).toBeUndefined();
    expect(matchOffer(named, sms("【楽天銀行】認証コード 482913"))).toBeUndefined();
    expect(matchOffer(named, sms("住友生命 認証コード 482913"))).toBeUndefined();
    expect(matchOffer(named, mail({ subject: "【SMBC】ログインコード" }))).toMatchObject({
      via: "learned",
    });
    expect(matchOffer(named, sms("楽天からのお知らせ 482913"))).toMatchObject({ via: "learned" });
  });

  it("reads the keyword after NFKC and ignoring letter case, as a whole word", () => {
    expect(matchOffer(wait(), mail({ subject: "ＥＸＡＭＰＬＥ　ＢＡＮＫ code" }))).toMatchObject({
      via: "learned",
    });
    expect(matchOffer(wait(), sms("exbankからのお知らせ 482913"))).toMatchObject({
      via: "learned",
    });
    const partOfAWord = sms("EXBANKS code 482913");
    expect(matchOffer(wait(), partOfAWord)).toBeUndefined();
    expect(needsModelCheck(wait(), partOfAWord)).toBe(true);
  });

  it("uses a keyword only on the channel it was learned on", () => {
    // `Example Bank` was learned from mail, `EXBANK` from SMS.
    expect(matchOffer(wait(), sms("Example Bank code 482913"))).toBeUndefined();
    expect(
      matchOffer(wait(), mail({ subject: "EXBANK", sender: "exbank.example" })),
    ).toBeUndefined();
  });

  it("never finds a keyword inside a link or a code", () => {
    const linked = mail({
      subject: "Code at https://phish.example/Example%20Bank/Example-Bank",
    });
    expect(matchOffer(wait(), linked)).toBeUndefined();
    const coded = wait({ senders: keywords([], ["EXBANK1"]) });
    expect(
      matchOffer(coded, sms("Code EXBANK1", { codes: [{ value: "EXBANK1", display: "EXBANK1" }] })),
    ).toBeUndefined();
  });

  it("never gives a link through a keyword, and gives an any wait the code alone", () => {
    const verify = { url: "https://bank.example/verify?t=synthetic", host: "bank.example" };
    // Mail of another domain whose text names the site.
    const linked = mail({ links: [verify] });
    expect(matchOffer(wait({ kind: "link" }), linked)).toBeUndefined();
    expect(needsModelCheck(wait({ kind: "link" }), linked)).toBe(false);
    expect(matchOffer(wait({ kind: "any" }), linked)).toEqual({
      kind: "any",
      value: "482913",
      url: null,
      via: "learned",
    });
    expect(matchOffer(wait({ kind: "any" }), mail({ codes: [], links: [verify] }))).toBeUndefined();
  });

  it("never matches an SMS whose WebOTP line names another host", () => {
    const text = "三井住友銀行 482913\n\n@other.example #482913";
    expect(matchOffer(wait(), sms(text))).toBeUndefined();
  });

  it("still asks the model about a source with no learned keyword", () => {
    const none = wait({ senders: { email: [], sms: [] } });
    expect(needsModelCheck(none, mail())).toBe(true);
    expect(matchOffer(none, mail())).toBeUndefined();
  });

  it("matches a code of letters by its characters", () => {
    const letters = mail({
      codes: [{ value: "ABCD1E", display: "ABC-D1E" }],
      text: "Your code: ABC-D1E",
    });
    expect(matchOffer(wait({ codeLength: 6 }), letters)).toMatchObject({ value: "ABCD1E" });
    expect(matchOffer(wait({ codeLength: 7 }), letters)).toBeUndefined();
  });
});

async function register(device: Device, senders: unknown) {
  const key = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ])) as CryptoKeyPair;
  const response = await api(device, "/v1/code-waits", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      site: "bank.example",
      title: "Example Bank",
      channel: "any",
      kind: "code",
      senders,
      publicKey: await crypto.subtle.exportKey("jwk", key.publicKey),
    }),
  });
  return { response, privateKey: key.privateKey };
}

async function opened(device: Device, id: string, privateKey: CryptoKey) {
  const status = await codeWaitsOf(exports.CodeWaits, device.ownerId).hold(device.deviceId, id, 0);
  if (status?.status !== "ready") return status?.status;
  return openValue(privateKey, id, status.value);
}

describe("a wait's keywords and the model's", () => {
  it("registers a wait with its learned keywords and matches by them", async () => {
    const device = await enrollOwner();
    const { response, privateKey } = await register(device, keywords(["Example Bank"]));
    expect(response.status).toBe(201);
    const { id } = await response.json<{ id: string }>();
    const waits = codeWaitsOf(exports.CodeWaits, device.ownerId);
    const source = mail();
    expect(await waits.modelQuestions(source)).toEqual([]);
    expect(await waits.offer(source)).toBe("handled");
    const value = await opened(device, id, privateKey);
    expect(value).toMatchObject({ value: "482913", via: "learned" });
    expect(value).not.toHaveProperty("keywords");
  });

  it.each([
    ["a number", keywords([], ["2468"])],
    ["a mask", keywords(["[code]"])],
    ["one letter", keywords(["L"])],
  ])("refuses a wait with %s as a keyword", async (_, senders) => {
    const device = await enrollOwner();
    expect((await register(device, senders)).response.status).toBe(400);
  });

  it("takes a wait with a word no longer learned, read by its shape alone", async () => {
    const device = await enrollOwner();
    expect((await register(device, keywords(["code", "Lu"]))).response.status).toBe(201);
  });

  it("seals the model's keywords the contract takes with a value it matched", async () => {
    const device = await enrollOwner();
    const { response, privateKey } = await register(device, undefined);
    const { id } = await response.json<{ id: string }>();
    const waits = codeWaitsOf(exports.CodeWaits, device.ownerId);
    const source = mail();
    expect(await waits.modelQuestions(source)).toEqual([
      { waitId: id, site: "bank.example", title: "Example Bank", learnKeywords: true },
    ]);
    expect(
      await waits.offer(source, {
        modelSaidYes: [id],
        modelKeywords: { [id]: ["Example Bank", "example bank", "code", "[code]", "Lu", "Your"] },
      }),
    ).toBe("handled");
    expect(await opened(device, id, privateKey)).toMatchObject({
      value: "482913",
      via: "model",
      sender: "mailer.example",
      keywords: ["Example Bank"],
    });
  });

  it("asks the model without learning keywords once the channel has one", async () => {
    const device = await enrollOwner();
    const { response } = await register(device, keywords(["Mizuho"], []));
    const { id } = await response.json<{ id: string }>();
    const waits = codeWaitsOf(exports.CodeWaits, device.ownerId);
    expect(await waits.modelQuestions(mail())).toEqual([
      { waitId: id, site: "bank.example", title: "Example Bank", learnKeywords: false },
    ]);
    // An SMS's channel has none, so Claude is asked beside Clef for its words.
    expect(await waits.modelQuestions(sms("EXBANK: code 482913"))).toMatchObject([
      { waitId: id, learnKeywords: true },
    ]);
  });

  it("seals no keywords with a value that came through the site or without them", async () => {
    const device = await enrollOwner();
    const { response, privateKey } = await register(device, undefined);
    const { id } = await response.json<{ id: string }>();
    const waits = codeWaitsOf(exports.CodeWaits, device.ownerId);
    const own = mail({ authenticatedDomain: "bank.example", sender: "bank.example" });
    expect(
      await waits.offer(own, { modelSaidYes: [id], modelKeywords: { [id]: ["Example Bank"] } }),
    ).toBe("handled");
    const value = await opened(device, id, privateKey);
    expect(value).toMatchObject({ via: "site" });
    expect(value).not.toHaveProperty("keywords");
  });
});
