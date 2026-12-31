import { createExecutionContext } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { codeSourceDecisionPromptVersion, codeSourcePromptVersion } from "@pateat/inference";
import { describe, expect, it, vi } from "vitest";
import { LATE_CHECK_MS } from "../src/code-waits/model-check";
import { FumiOffer as FumiOfferClass, fumiReceipt, takeFumiOffer } from "../src/fumi/entrypoint";
import { fumiManifest, fumiManifestPublication } from "../src/fumi/manifest";
import {
  FumiOffer,
  bindings,
  fakes,
  fumiClaims,
  fumiOwner,
  hex,
  logRows,
  offer,
  opened,
  peek,
  receipt,
  register,
  rehash,
  request,
  result,
  rowsOf,
  sha256,
  sms,
  statusOf,
  useFakeModels,
  type Body,
  type Input,
  type WaitInput,
} from "./fumi-harness";
import { enrollOwner, type Device } from "./sync/harness";
import { signWorkerToken } from "./worker-tokens";

// fumi's owner offers to `FumiOffer` (ADR 0092 delivery 5), built as fumi's protocol
// describes them (`fumi-harness.ts`): synthetic mail and SMS of example domains and 0000
// numbers only, with the models answered locally.

const issuer = useFakeModels();

describe("FumiOffer: fumi's requests", () => {
  it("gives fumi's mail to the wait, with its To header and domain", async () => {
    const device = await fumiOwner();
    const wait = await register(device, { codeLength: 6 });
    const body = await request({
      signIn: { codes: [{ value: "482913", display: "482 913" }], links: [] },
    });
    expect(await offer(body)).toEqual(result(body, "handled"));
    expect(await opened(device, wait)).toEqual({
      kind: "code",
      value: "482913",
      recipient: "person@example.com",
      sender: "luma.com",
      channel: "email",
      via: "site",
    });
    expect(fakes.runs).toEqual([]);
    expect(await receipt(statusOf(body))).toMatchObject({ result: "handled" });
  });

  it("gives fumi's SMS to the wait, with its line and the phone's sender", async () => {
    const device = await fumiOwner();
    const wait = await register(device);
    const body = await sms("Your code is 482913.\n\n@luma.com #482913");
    expect(await offer(body)).toEqual(result(body, "handled"));
    expect(await opened(device, wait)).toEqual({
      kind: "code",
      value: "482913",
      recipient: "+810000000001",
      sender: "+810000000000",
      channel: "sms",
      via: "site",
    });
  });

  it("gives a link wait the sign-in link of the site's mail", async () => {
    const device = await fumiOwner();
    const wait = await register(device, { kind: "link" });
    const url = "https://luma.com/magic/abcdefghijklmnop1234";
    const body = await request({
      signIn: { codes: [], links: [{ url, host: "luma.com" }] },
    });
    expect(await offer(body)).toEqual(result(body, "handled"));
    expect(await opened(device, wait)).toMatchObject({ kind: "link", url });
  });

  // Owner, 2026-12-11 10:50 UTC: codes with letters are typed too.
  it.each([
    ["VXN4Y67L", "VXN4Y67L"],
    ["ABC-D1E", "ABCD1E"],
  ])("gives the code %s of letters and digits, typed as %s", async (written, typed) => {
    const device = await fumiOwner();
    const wait = await register(device, { codeLength: typed.length });
    const body = await request({
      signIn: { codes: [{ value: written, display: written }], links: [] },
    });
    expect(await offer(body)).toEqual(result(body, "handled"));
    expect(await opened(device, wait)).toMatchObject({ kind: "code", value: typed, via: "site" });
  });

  it.each(["ABCDE123456", "AB1", "12345é"])(
    "drops %s, a code that is not 4 to 10 letters and digits",
    async (value) => {
      const device = await fumiOwner();
      const wait = await register(device);
      const body = await request({ signIn: { codes: [{ value, display: value }], links: [] } });
      expect(await offer(body)).toEqual(result(body, "not_applicable"));
      expect(await peek(device, wait.id)).toEqual({ status: "waiting" });
    },
  );

  // fumi offers mail whose subject names a one-time code, though it found no code and no
  // link in it, as a code that is chosen from pictures.
  it.each<NonNullable<WaitInput["kind"]>>(["code", "link", "any"])(
    "leaves mail without a code or a link to the person while a wait of kind %s is open",
    async (kind) => {
      const device = await fumiOwner();
      const wait = await register(device, { kind });
      const body = await request({
        subject: "One-time password",
        text: "Choose these pictures:\nApple\nBridge\n3",
        signIn: { codes: [], links: [] },
      });
      expect(await offer(body)).toEqual(result(body, "not_applicable"));
      expect(await peek(device, wait.id)).toEqual({ status: "waiting" });
      expect(fakes.runs).toEqual([]);
      expect(await receipt(statusOf(body))).toMatchObject({ result: "not_applicable" });
    },
  );

  it("rejects a request whose body does not hash to its requestSha256", async () => {
    const device = await fumiOwner();
    const wait = await register(device);
    const body = await request();
    const changed = { ...body, input: { ...body.input, text: "Your sign-in code is 999999." } };
    expect(await offer(changed)).toEqual(result(body, "rejected"));
    expect(await peek(device, wait.id)).toEqual({ status: "waiting" });
    expect(await receipt(statusOf(body))).toMatchObject({ result: "not_found" });
  });

  it.each<[string, (body: Body) => Record<string, unknown>]>([
    [
      "an input field fumi did not grant",
      (body) => ({ ...body, input: { ...body.input, hasAttachments: false } }),
    ],
    ["no text", (body) => ({ ...body, input: { ...body.input, text: undefined } })],
    ["a notification request", (body) => ({ ...body, kind: "notification" })],
    ["another plugin", (body) => ({ ...body, pluginId: "kogane" })],
    ["an operation ID that is no SHA-256", (body) => ({ ...body, operationId: "op-1" })],
    ["no attempt", (body) => ({ ...body, attempt: undefined })],
    [
      "a link that is not https",
      (body) => ({
        ...body,
        input: {
          ...body.input,
          signIn: {
            codes: [],
            links: [{ url: "http://luma.com/magic/abcdefghijklmnop12", host: "luma.com" }],
          },
        },
      }),
    ],
  ])("rejects a request with %s", async (_, change) => {
    await fumiOwner();
    const body = await request();
    const changed = change(body);
    // The hash covers the change, so only the shape refuses it.
    expect(await offer(await rehash(changed))).toMatchObject({ result: "rejected" });
  });

  type Change = (input: Record<string, unknown>) => void;
  const withoutSignIn = (key: string) => (input: Record<string, unknown>) =>
    delete (input["signIn"] as Record<string, unknown>)[key];
  it.each<[string, "mail" | "sms", Change, WaitInput, string]>([
    [
      "an SMS without authenticatedDomain",
      "sms",
      (input) => delete input["authenticatedDomain"],
      {},
      "handled",
    ],
    [
      "mail without authenticatedDomain, as mail that passed no check",
      "mail",
      (input) => delete input["authenticatedDomain"],
      {},
      "not_applicable",
    ],
    ["signIn without links", "mail", withoutSignIn("links"), {}, "handled"],
    [
      "signIn without codes, for a link wait",
      "mail",
      withoutSignIn("codes"),
      { kind: "link" },
      "handled",
    ],
    [
      "an empty signIn",
      "mail",
      (input) => {
        input["signIn"] = {};
      },
      {},
      "not_applicable",
    ],
  ])("takes %s", async (_, channel, change, waitInput, expected) => {
    const device = await fumiOwner();
    await register(device, waitInput);
    const url = "https://luma.com/magic/abcdefghijklmnop1234";
    const body =
      channel === "sms"
        ? await sms("Your code is 482913.\n\n@luma.com #482913")
        : await request({
            signIn: {
              codes: [{ value: "482913", display: "482913" }],
              links: [{ url, host: "luma.com" }],
            },
          });
    const changed = structuredClone(body) as unknown as { input: Record<string, unknown> };
    change(changed.input);
    expect(await offer(await rehash(changed))).toMatchObject({ result: expected });
    expect(fakes.runs).toEqual([]);
  });

  it("rejects a null signIn list and a missing subject", async () => {
    await fumiOwner();
    const body = await request();
    const nullLinks = structuredClone(body) as unknown as { input: Record<string, unknown> };
    nullLinks.input["signIn"] = { codes: body.input.signIn.codes, links: null };
    expect(await offer(await rehash(nullLinks))).toMatchObject({ result: "rejected" });
    const noSubject = structuredClone(body) as unknown as { input: Record<string, unknown> };
    delete noSubject.input["subject"];
    expect(await offer(await rehash(noSubject))).toMatchObject({ result: "rejected" });
  });

  it.each([
    ["unset", ""],
    ["naming no owner", "fumi-test-owner-absent"],
  ])("answers not_applicable and keeps nothing while FUMI_OWNER_ID is %s", async (_, ownerId) => {
    const device = await enrollOwner();
    const wait = await register(device);
    bindings.FUMI_OWNER_ID = ownerId;
    const body = await request();
    expect(await offer(body)).toEqual(result(body, "not_applicable"));
    expect(await receipt(statusOf(body))).toMatchObject({ result: "not_found" });
    bindings.FUMI_OWNER_ID = device.ownerId;
    expect(await peek(device, wait.id)).toEqual({ status: "waiting" });
    expect(await receipt(statusOf(body))).toMatchObject({ result: "not_found" });
  });

  it("answers receipts and repeated offers from the object's store", async () => {
    const device = await fumiOwner();
    await register(device);
    const body = await request();
    const status = statusOf(body);
    expect(await receipt(status)).toEqual(result(body, "not_found"));
    expect(await offer(body)).toEqual(result(body, "handled"));
    expect(await offer(body)).toEqual(result(body, "handled"));
    expect(await receipt(status)).toEqual(result(body, "handled"));
    expect(await receipt({ ...status, requestSha256: hex("e") })).toMatchObject({
      result: "not_found",
    });
    expect(await receipt({ ...status, extra: true })).toMatchObject({ result: "rejected" });
    // The same operation with another body is refused, as fumi's protocol asks.
    const other = await request(
      { text: "Your sign-in code is 111111." },
      { operationId: body.operationId },
    );
    expect(await offer(other)).toEqual(result(other, "rejected"));
  });

  it("leaves no effect for an attempt fumi already gave up on", async () => {
    const device = await fumiOwner();
    const wait = await register(device);
    const body = await request({}, { expiresAt: Date.now() - 1 });
    expect(await offer(body)).toEqual(result(body, "retryable_error"));
    expect(await peek(device, wait.id)).toEqual({ status: "waiting" });
    expect(await receipt(statusOf(body))).toMatchObject({ result: "not_found" });
  });

  it("reads no request of a caller other than fumi's Worker", async () => {
    await register(await fumiOwner(), { codeLength: 6 });
    const signIn = { codes: [{ value: "482913", display: "482 913" }], links: [] };
    const body = await request({ signIn }, { expiresAt: Date.now() + 60_000 });
    const own = await signWorkerToken(fumiClaims);
    // Vitest counts a rejection on the binding's far side as unhandled, so these call the class.
    const direct = new FumiOfferClass(createExecutionContext(), env);
    const refusals = async (token: string | undefined, message: string) => {
      await expect(direct.offer(body, token)).rejects.toThrow(message);
      await expect(direct.receipt(statusOf(body), token)).rejects.toThrow(message);
    };
    const other = await signWorkerToken({ ...fumiClaims, sub: `worker:${"e".repeat(32)}` });
    const elsewhere = await signWorkerToken({ ...fumiClaims, aud: "pateat-api/device-v1" });
    await Promise.all(
      [undefined, "not a token", other, elsewhere].map((token) =>
        refusals(token, "Unexpected caller of FumiOffer"),
      ),
    );

    const unchecked = "The caller of FumiOffer cannot be checked";
    const worker = bindings.FUMI_WORKER_ID!;
    delete bindings.FUMI_WORKER_ID;
    await refusals(own, unchecked);
    bindings.FUMI_WORKER_ID = worker;
    const account = bindings.CLOUDFLARE_ACCOUNT_ID!;
    delete bindings.CLOUDFLARE_ACCOUNT_ID;
    await refusals(own, unchecked);
    bindings.CLOUDFLARE_ACCOUNT_ID = account;
    const working = issuer.keys;
    issuer.keys = () => new Response(null, { status: 500 });
    try {
      await refusals(own, unchecked);
    } finally {
      issuer.keys = working;
    }

    // None of them left a result or took the wait.
    expect(await FumiOffer.receipt(statusOf(body), own)).toMatchObject({ result: "not_found" });
    expect(await FumiOffer.offer(body, own)).toMatchObject({ result: "handled" });
  });

  it("publishes the manifest fumi pins", async () => {
    const publication = await FumiOffer.manifest();
    expect(JSON.parse(publication.json)).toEqual(fumiManifest);
    expect(publication.sha256).toBe(await sha256(publication.json));
    expect(new TextEncoder().encode(publication.json).byteLength).toBeLessThanOrEqual(8 * 1024);
    expect(fumiManifest.inputFields).toEqual(["channel"]);
    expect(fumiManifest.offerInputFields.toSorted()).toEqual([
      "authenticatedDomain",
      "channel",
      "from",
      "signIn",
      "subject",
      "text",
      "to",
    ]);
  });

  it("gives every published manifest its own version", async () => {
    // fumi pins new manifest bytes only under a `version` above the pinned one (fumi's
    // ADR 0015) and logs an error for new bytes under the same version. Versions are
    // positive integers, which JavaScript lists in numeric order, so the last key is the
    // highest. When the manifest changes, add the next integer with its SHA-256; never
    // edit an entry, since that version may be pinned already.
    const published: Record<string, string> = {
      "1": "211ebd67a80b885c607f6a400945b48eb5741120b02fc7b2745045a5cd7a4da3",
    };
    expect(fumiManifest.version).toMatch(/^[1-9]\d*$/u);
    expect(Object.keys(published).at(-1)).toBe(fumiManifest.version);
    expect((await fumiManifestPublication()).sha256).toBe(published[fumiManifest.version]);
  });
});

describe("FumiOffer: the model check", () => {
  /** A Claude wait and mail from anthropic.com, a domain that is not the site's. */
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

  it("matches mail of another domain on Clef's yes, and logs only the answer", async () => {
    const device = await fumiOwner();
    const wait = await claudeWait(device);
    const body = await anthropicMail();
    expect(await offer(body)).toEqual(result(body, "handled"));
    // Through the model: the extension learns the sender once the login completes. Clef
    // names no keywords, and Claude, asked beside it, named none either.
    const value = await opened(device, wait);
    expect(value).toMatchObject({ value: "482913", sender: "anthropic.com", via: "model" });
    expect(value).not.toHaveProperty("keywords");
    expect(fakes.runs).toHaveLength(1);
    const [row] = await rowsOf(device.ownerId, "cloudflare");
    expect(row).toMatchObject({
      role: "judge",
      prompt_version: await codeSourceDecisionPromptVersion(),
      origin: "https://claude.ai",
      outcome: "ok",
      result: JSON.stringify({ answer: "yes" }),
      answer: JSON.stringify({ probability: 0.95 }),
    });
    const kept = JSON.parse(String(row!["request"])) as { observation: unknown };
    expect(kept.observation).toEqual({
      check: "code-source",
      site: "claude.ai",
      title: "Claude",
      channel: "email",
    });
    const logged = JSON.stringify(await logRows(device.ownerId));
    for (const secret of ["482913", "anthropic.com", "magic", "sign in to Claude"])
      expect(logged).not.toContain(secret);
  });

  it.each([
    ["Claude's no after Clef's low probability", 0.05, "no"],
    ["Claude's no after Clef abstains", 0.5, "no"],
    ["Claude's unclear after Clef abstains", 0.5, "unclear"],
  ] as const)("does not match on %s", async (_, probability, answer) => {
    const device = await fumiOwner();
    const wait = await claudeWait(device);
    fakes.clef = probability;
    fakes.claude = answer;
    const body = await anthropicMail();
    expect(await offer(body)).toEqual(result(body, "not_applicable"));
    expect(await peek(device, wait.id)).toEqual({ status: "waiting" });
    // Claude, asked beside Clef, is asked once, and answers for Clef when it abstains.
    await vi.waitFor(async () => expect(await logRows(device.ownerId)).toHaveLength(2));
    expect(fakes.messages).toHaveLength(1);
  });

  it.each([
    ["beside Clef, while the site has no keyword", []],
    ["after Clef, once the site has one", ["Mizuho"]],
  ])("matches on Claude's yes %s, whatever Clef's low probability", async (_, email) => {
    const device = await fumiOwner();
    const senders = { email: [], sms: [], keywords: { email, sms: [] } };
    const wait = await claudeWait(device, { senders });
    // What Clef gave a source Claude said came from JAL (#2063).
    fakes.clef = 0.0952;
    const body = await anthropicMail();
    expect(await offer(body)).toEqual(result(body, "handled"));
    expect(await opened(device, wait)).toMatchObject({ value: "482913", via: "model" });
    expect(fakes.runs).toHaveLength(1);
    expect(fakes.messages).toHaveLength(1);
    const [row] = await rowsOf(device.ownerId, "cloudflare");
    expect(row).toMatchObject({
      outcome: "abstained",
      answer: JSON.stringify({ probability: 0.0952 }),
    });
  });

  it("asks Claude again when the calls beside Clef left it no slot", async () => {
    const device = await fumiOwner();
    // Three waits: their Clef calls and two of the Claude calls take the owner's five slots.
    const sites = ["first.example", "second.example", "third.example"];
    const waits = await Promise.all(sites.map((site) => register(device, { site, title: site })));
    fakes.clef = 0.05;
    fakes.claude = (asked) => (asked.includes("third.example") ? "yes" : "no");
    const body = await anthropicMail();
    expect(await offer(body)).toEqual(result(body, "handled"));
    expect(await opened(device, waits[2]!)).toMatchObject({ value: "482913", via: "model" });
    for (const site of sites)
      expect(fakes.messages.filter((message) => message.includes(site))).toHaveLength(1);
  });

  it("asks Claude when Clef abstains or fails, and matches on its yes", async () => {
    const device = await fumiOwner();
    const wait = await claudeWait(device);
    fakes.clef = "fail";
    const body = await anthropicMail();
    expect(await offer(body)).toEqual(result(body, "handled"));
    expect(await opened(device, wait)).toMatchObject({ value: "482913" });
    expect(fakes.messages).toHaveLength(1);
    // Clef's failed call is logged and charged, as for every role.
    const [clefRow] = await rowsOf(device.ownerId, "cloudflare");
    const [claudeRow] = await rowsOf(device.ownerId, "anthropic");
    expect([clefRow, claudeRow].map((row) => [row?.["prompt_version"], row?.["outcome"]])).toEqual([
      [await codeSourceDecisionPromptVersion(), "provider-error"],
      [await codeSourcePromptVersion(), "ok"],
    ]);
    expect(claudeRow).toMatchObject({ result: JSON.stringify({ answer: "yes" }) });
  });

  it("matches an SMS that names the site only in words on the model's yes", async () => {
    const device = await fumiOwner();
    const wait = await register(device, { site: "smbc.co.jp", title: "SMBC Direct" });
    const body = await sms("SMBCダイレクトのワンタイムパスワードは482913です。", { from: "SMBC" });
    expect(await offer(body)).toEqual(result(body, "handled"));
    expect(await opened(device, wait)).toMatchObject({
      value: "482913",
      sender: "SMBC",
      via: "model",
    });
    expect(fakes.runs).toHaveLength(1);
    expect(JSON.stringify(fakes.runs[0]!.input.state)).toContain("SMBC");
  });

  describe("a check that runs past its budget", () => {
    /** An offer whose budget and late limit the test ends, and what it left in `waitUntil`. */
    function cutShort() {
      const budget = new AbortController();
      const lateLimit = new AbortController();
      const kept: Promise<unknown>[] = [];
      const ctx = { exports, waitUntil: (promise: Promise<unknown>) => void kept.push(promise) };
      const clock = {
        now: () => Date.now(),
        deadline: (ms: number) => (ms === LATE_CHECK_MS ? lateLimit : budget).signal,
      };
      /** Ends once nothing the offer left behind runs any more. */
      const settled = async (): Promise<void> => {
        const count = kept.length;
        await Promise.all(kept);
        if (kept.length > count) await settled();
      };
      return { budget, lateLimit, kept, ctx, clock, settled };
    }
    const clefSays = (noul: number) => ({
      model: "clef",
      answers: { source: { type: "noul", noul } },
      usage: { input_tokens: 400, output_tokens: 0 },
    });
    /** Claude is asked, then the budget ends, and Claude answers once `release` is called. */
    function holdClaude(budget: AbortController) {
      const { promise, resolve } = Promise.withResolvers<void>();
      fakes.claudeHeld = promise;
      const asked = vi.waitFor(() => expect(fakes.messages).not.toEqual([]));
      return { cut: asked.then(() => budget.abort()), release: resolve };
    }

    it("gives the code once Clef says yes, though fumi was told it was not taken", async () => {
      const device = await fumiOwner();
      // A keyword of the site's mail, so Clef is asked alone.
      const senders = { email: [], sms: [], keywords: { email: ["Mizuho"], sms: [] } };
      const wait = await claudeWait(device, { senders });
      const { budget, ctx, clock, settled } = cutShort();
      const { promise: late, resolve } = Promise.withResolvers<unknown>();
      fakes.clef = () => {
        budget.abort();
        return late;
      };
      const body = await anthropicMail();
      expect(await takeFumiOffer(env, ctx, body, clock)).toEqual(result(body, "not_applicable"));
      expect(await peek(device, wait.id)).toEqual({ status: "waiting" });
      resolve(clefSays(0.95));
      await settled();
      expect(fakes.messages).toEqual([]);
      expect(await opened(device, wait)).toMatchObject({ value: "482913", via: "model" });
      // What fumi was told stays, also for a repeated offer.
      expect(await fumiReceipt(env, ctx, statusOf(body))).toMatchObject({
        result: "not_applicable",
      });
    });

    // United's SMS of 2026-12-31 (#2336): Clef 0.0516, Claude cut off after 2.6 seconds.
    it("gives an SMS's code and the keywords once Claude says yes", async () => {
      const device = await fumiOwner();
      const wait = await register(device, { site: "united.com", title: "United Airlines" });
      const { budget, ctx, clock, settled } = cutShort();
      fakes.clef = 0.0516;
      fakes.claudeKeywords = ["United"];
      const { cut, release } = holdClaude(budget);
      const body = await sms("Your United verification code is 482913.");
      const answered = takeFumiOffer(env, ctx, body, clock);
      await cut;
      expect(await answered).toEqual(result(body, "not_applicable"));
      expect(await peek(device, wait.id)).toEqual({ status: "waiting" });
      release();
      await settled();
      expect(await opened(device, wait)).toMatchObject({
        value: "482913",
        channel: "sms",
        via: "model",
        keywords: ["United"],
      });
      expect(fakes.messages).toHaveLength(1);
    });

    it("gives the code when the late yes comes while the offer is being matched", async () => {
      const device = await fumiOwner();
      const wait = await claudeWait(device);
      const { budget, kept, clock, settled } = cutShort();
      fakes.clef = 0.05;
      const { cut, release } = holdClaude(budget);
      const waits = exports.CodeWaits.get(exports.CodeWaits.idFromName(device.ownerId));
      // The object's answer to `offer` comes back only after Claude's.
      const CodeWaits = {
        idFromName: (name: string) => exports.CodeWaits.idFromName(name),
        get: () => ({
          modelQuestions: (...args: Parameters<typeof waits.modelQuestions>) =>
            waits.modelQuestions(...args),
          offerLate: (...args: Parameters<typeof waits.offerLate>) => waits.offerLate(...args),
          offer: async (...args: Parameters<typeof waits.offer>) => {
            const answer = await waits.offer(...args);
            release();
            await Promise.all(kept);
            await new Promise((resolve) => setTimeout(resolve));
            return answer;
          },
        }),
      };
      const ctx = {
        exports: { CodeWaits },
        waitUntil: (promise: Promise<unknown>) => void kept.push(promise),
      };
      const answered = takeFumiOffer(env, ctx, await anthropicMail(), clock);
      await cut;
      expect(await answered).toMatchObject({ result: "not_applicable" });
      await settled();
      expect(await opened(device, wait)).toMatchObject({ value: "482913", via: "model" });
    });

    it("takes the keywords Claude named in time with a late yes of Clef", async () => {
      const device = await fumiOwner();
      const wait = await claudeWait(device);
      const { budget, ctx, clock, settled } = cutShort();
      const { promise: late, resolve } = Promise.withResolvers<unknown>();
      fakes.clef = () => late;
      fakes.claudeKeywords = ["Anthropic"];
      const answered = takeFumiOffer(env, ctx, await anthropicMail(), clock);
      await vi.waitFor(async () =>
        expect(await rowsOf(device.ownerId, "anthropic")).toHaveLength(1),
      );
      budget.abort();
      expect(await answered).toMatchObject({ result: "not_applicable" });
      resolve(clefSays(0.95));
      await settled();
      expect(await opened(device, wait)).toMatchObject({
        value: "482913",
        keywords: ["Anthropic"],
      });
    });

    it("gives the code once when two attempts of one offer answer late", async () => {
      const device = await fumiOwner();
      const wait = await claudeWait(device);
      const { budget, ctx, clock, settled } = cutShort();
      fakes.clef = 0.05;
      const { promise, resolve } = Promise.withResolvers<void>();
      fakes.claudeHeld = promise;
      const body = await anthropicMail();
      const attempts = [1, 2].map(() => takeFumiOffer(env, ctx, body, clock));
      await vi.waitFor(() => expect(fakes.messages).toHaveLength(2));
      budget.abort();
      for (const receipted of await Promise.all(attempts))
        expect(receipted).toMatchObject({ result: "not_applicable" });
      resolve();
      await settled();
      expect(await opened(device, wait)).toMatchObject({ value: "482913" });
    });

    it("gives nothing when the late answer is no", async () => {
      const device = await fumiOwner();
      const wait = await claudeWait(device);
      const { budget, ctx, clock, settled } = cutShort();
      fakes.clef = 0.05;
      fakes.claude = "no";
      const { cut, release } = holdClaude(budget);
      const answered = takeFumiOffer(env, ctx, await anthropicMail(), clock);
      await cut;
      expect(await answered).toMatchObject({ result: "not_applicable" });
      release();
      await settled();
      expect(await logRows(device.ownerId)).toHaveLength(2);
      expect(await peek(device, wait.id)).toEqual({ status: "waiting" });
    });

    it("gives nothing once the late limit ended too", async () => {
      const device = await fumiOwner();
      const wait = await claudeWait(device);
      const { budget, lateLimit, ctx, clock, settled } = cutShort();
      fakes.clef = 0.05;
      const { cut, release } = holdClaude(budget);
      const answered = takeFumiOffer(env, ctx, await anthropicMail(), clock);
      await cut;
      expect(await answered).toMatchObject({ result: "not_applicable" });
      lateLimit.abort();
      release();
      await settled();
      expect(await peek(device, wait.id)).toEqual({ status: "waiting" });
    });

    it("takes Clef's yes at the budget's end, without Claude's keywords or its call", async () => {
      const device = await fumiOwner();
      const wait = await claudeWait(device);
      const { budget, kept, clock, settled } = cutShort();
      fakes.claudeKeywords = ["Claude"];
      const { promise: held, resolve } = Promise.withResolvers<void>();
      fakes.claudeHeld = held;
      const ctx = {
        exports,
        waitUntil: (promise: Promise<unknown>) => {
          // The first call kept is Clef's: the budget ends once its answer is in and Claude,
          // asked beside it, has the request.
          if (!kept.length)
            void Promise.all([
              promise,
              vi.waitFor(() => expect(fakes.messages).toHaveLength(1)),
            ]).then(() => setTimeout(() => budget.abort()));
          kept.push(promise);
        },
      };
      const body = await anthropicMail();
      expect(await takeFumiOffer(env, ctx, body, clock)).toEqual(result(body, "handled"));
      // Nothing can use Claude's answer now, so its call ends without one.
      await settled();
      expect(await rowsOf(device.ownerId, "anthropic")).toMatchObject([{ outcome: "cancelled" }]);
      resolve();
      const value = await opened(device, wait);
      expect(value).toMatchObject({ value: "482913", via: "model" });
      expect(value).not.toHaveProperty("keywords");
    });

    it("makes two waits ambiguous when both answers come late", async () => {
      const device = await fumiOwner();
      const first = await claudeWait(device);
      const second = await claudeWait(device);
      const { budget, ctx, clock, settled } = cutShort();
      fakes.clef = 0.05;
      const { promise, resolve } = Promise.withResolvers<void>();
      fakes.claudeHeld = promise;
      const answered = takeFumiOffer(env, ctx, await anthropicMail(), clock);
      await vi.waitFor(() => expect(fakes.messages).toHaveLength(2));
      budget.abort();
      expect(await answered).toMatchObject({ result: "not_applicable" });
      resolve();
      await settled();
      expect(await Promise.all([first, second].map(({ id }) => peek(device, id)))).toEqual([
        { status: "ambiguous" },
        { status: "ambiguous" },
      ]);
    });

    it("leaves a code given in time to its wait when another wait's yes comes late", async () => {
      const device = await fumiOwner();
      // A keyword of each site's mail, so Clef is asked alone about both.
      const senders = { email: [], sms: [], keywords: { email: ["Mizuho"], sms: [] } };
      const quick = await register(device, { site: "quick.example", title: "Quick", senders });
      const slow = await register(device, { site: "slow.example", title: "Slow", senders });
      const { budget, kept, ctx, clock, settled } = cutShort();
      const { promise: late, resolve } = Promise.withResolvers<unknown>();
      fakes.clef = (input) =>
        JSON.stringify(input).includes("slow.example") ? late : Promise.resolve(clefSays(0.95));
      const body = await anthropicMail();
      const answered = takeFumiOffer(env, ctx, body, clock);
      // Of the two calls only the quick wait's can end now.
      await vi.waitFor(() => expect(fakes.runs).toHaveLength(2));
      await Promise.race(kept);
      await new Promise((done) => setTimeout(done));
      budget.abort();
      expect(await answered).toEqual(result(body, "handled"));
      resolve(clefSays(0.95));
      await settled();
      expect(await opened(device, quick)).toMatchObject({ value: "482913" });
      expect(await peek(device, slow.id)).toEqual({ status: "waiting" });
    });
  });

  describe("the budget within fumi's attempt", () => {
    /** A clock `left` ms before the attempt expires, which records each budget it gives. */
    function clockBefore(expiresAt: number, left: number) {
      const budgets: number[] = [];
      return {
        budgets,
        now: () => expiresAt - left,
        deadline: (ms: number) => {
          budgets.push(ms);
          return new AbortController().signal;
        },
      };
    }
    const ctx = { exports, waitUntil: () => {} };

    it.each([
      ["3,500 ms while the attempt has time", 60_000, 3_500],
      ["what is left of the attempt less the claim's reserve", 1_400, 1_000],
    ])("gives the model %s", async (_, left, budget) => {
      const device = await fumiOwner();
      const wait = await claudeWait(device);
      const body = await anthropicMail();
      const clock = clockBefore(body.attempt.expiresAt, left);
      expect(await takeFumiOffer(env, ctx, body, clock)).toEqual(result(body, "handled"));
      expect(clock.budgets).toEqual([budget, LATE_CHECK_MS]);
      expect(fakes.runs).toHaveLength(1);
      expect(await opened(device, wait)).toMatchObject({ value: "482913" });
    });

    it.each([
      ["only the claim's reserve is left", 400],
      ["less than the claim's reserve is left", 300],
    ])("asks no model when %s", async (_, left) => {
      const device = await fumiOwner();
      const wait = await claudeWait(device);
      const body = await anthropicMail();
      const clock = clockBefore(body.attempt.expiresAt, left);
      expect(await takeFumiOffer(env, ctx, body, clock)).toEqual(result(body, "not_applicable"));
      expect(clock.budgets).toEqual([]);
      expect(fakes.runs).toEqual([]);
      expect(fakes.messages).toEqual([]);
      expect(await peek(device, wait.id)).toEqual({ status: "waiting" });
    });

    it("asks no model and answers retryable_error once the attempt has expired", async () => {
      const device = await fumiOwner();
      const wait = await claudeWait(device);
      const mail = await anthropicMail();
      const body = await request(mail.input as Partial<Input>, { expiresAt: Date.now() - 1 });
      const clock = clockBefore(body.attempt.expiresAt, 0);
      expect(await takeFumiOffer(env, ctx, body, clock)).toEqual(result(body, "retryable_error"));
      expect(clock.budgets).toEqual([]);
      expect(fakes.runs).toEqual([]);
      expect(await peek(device, wait.id)).toEqual({ status: "waiting" });
    });
  });

  it.each([
    ["split by a space", "482 913"],
    ["split by an ideographic space", "482\u3000913"],
    ["split by a no-break space", "482\u00a0913"],
    ["split by a spaced hyphen", "482 - 913"],
    ["written digit by digit", "4 8 2 9 1 3"],
    ["split by an en dash", "482\u2013913"],
    ["split by a full-width hyphen", "482\uff0d913"],
    ["split by a dot", "482.913"],
    ["split by a middle dot", "482\u30fb913"],
    ["in full-width digits", "\uff14\uff18\uff12\uff19\uff11\uff13"],
    [
      "in full-width digits split by an ideographic space",
      "\uff14\uff18\uff12\u3000\uff19\uff11\uff13",
    ],
  ])("never lets a code %s reach a model", async (_, written) => {
    const device = await fumiOwner();
    await claudeWait(device);
    fakes.clef = 0.5;
    const body = await request({
      from: "Anthropic <no-reply@anthropic.com>",
      subject: `Your Claude code: ${written}`,
      text: `Enter this code to sign in to Claude:\n${written}\n`,
      authenticatedDomain: "anthropic.com",
      signIn: { codes: [{ value: "482913", display: "482913" }], links: [] },
    });
    expect(await offer(body)).toMatchObject({ result: "handled" });
    expect(fakes.runs).toHaveLength(1);
    expect(fakes.messages).toHaveLength(1);
    for (const sent of [JSON.stringify(fakes.runs[0]!.input), fakes.messages[0]!]) {
      expect(sent).toContain("[code]");
      expect(sent).not.toContain(written);
      expect(sent).not.toContain(written.normalize("NFKC"));
      expect(sent).not.toMatch(/4\D{0,6}8\D{0,6}2\D{0,6}9\D{0,6}1\D{0,6}3/u);
    }
  });

  it("never lets a code or a URL reach a model", async () => {
    const device = await fumiOwner();
    await register(device, { site: "example.org", title: "Example - Sign in" });
    fakes.clef = 0.5;
    const body = await request({
      from: "Example <no-reply@mail.example.net>",
      subject: "Code 482-913 for Example",
      text: [
        "Your code: 482 913 (or 482913).",
        "Open https://mail.example.net/signin/abcdefghijklmnop1234?code=482913 or",
        "www.example.net/verify/482913 to continue.",
      ].join("\n"),
      authenticatedDomain: "mail.example.net",
      signIn: {
        codes: [{ value: "482913", display: "482-913" }],
        links: [
          {
            url: "https://mail.example.net/signin/abcdefghijklmnop1234?code=482913",
            host: "mail.example.net",
          },
        ],
      },
    });
    expect(await offer(body)).toMatchObject({ result: "handled" });
    expect(fakes.runs).toHaveLength(1);
    expect(fakes.messages).toHaveLength(1);
    for (const sent of [JSON.stringify(fakes.runs[0]!.input), fakes.messages[0]!]) {
      expect(sent).toContain("[code]");
      expect(sent).toContain("[link]");
      for (const secret of ["482", "913", "https://", "www.", "abcdefghijklmnop"])
        expect(sent).not.toContain(secret);
    }
  });

  it.each([
    ["no wait", async () => {}, anthropicMail],
    [
      "a wait for another code length",
      (device: Device) => claudeWait(device, { codeLength: 8 }),
      anthropicMail,
    ],
    ["a link wait", (device: Device) => claudeWait(device, { kind: "link" }), anthropicMail],
    ["an SMS wait", (device: Device) => claudeWait(device, { channel: "sms" }), anthropicMail],
    [
      "mail that passed no check",
      (device: Device) => claudeWait(device),
      () => request({ authenticatedDomain: null, text: "Claude code 482913" }),
    ],
    [
      "an SMS whose WebOTP line names another host",
      (device: Device) => claudeWait(device),
      () => sms("Claude code 482913\n\n@other.example #482913"),
    ],
    [
      "an SMS for a mail wait",
      (device: Device) => claudeWait(device, { channel: "email" }),
      () => sms("Your Claude code is 482913"),
    ],
    [
      "a source received before the wait",
      (device: Device) => claudeWait(device),
      async () => {
        const body = await anthropicMail();
        return request(body.input as Partial<Input>, {
          receivedAt: new Date(Date.now() - 60_000).toISOString(),
        });
      },
    ],
  ])("asks no model for %s", async (_, prepare, source) => {
    const device = await fumiOwner();
    await prepare(device);
    const body = await source();
    expect(await offer(body)).toEqual(result(body, "not_applicable"));
    expect(fakes.runs).toEqual([]);
    expect(fakes.messages).toEqual([]);
    expect(await logRows(device.ownerId)).toEqual([]);
  });

  it("asks no model for mail of the site's own domain beside a wait of another site", async () => {
    const device = await fumiOwner();
    await claudeWait(device, { codeLength: 8 });
    const luma = await register(device);
    const body = await request();
    expect(await offer(body)).toEqual(result(body, "handled"));
    expect(await opened(device, luma)).toMatchObject({ value: "482913" });
    expect(fakes.runs).toEqual([]);
  });

  it("makes two waits the model said yes for ambiguous", async () => {
    const device = await fumiOwner();
    const first = await claudeWait(device);
    const second = await register(device, { site: "claude.com", title: "Claude" });
    const body = await anthropicMail();
    expect(await offer(body)).toEqual(result(body, "not_applicable"));
    expect(fakes.runs).toHaveLength(2);
    expect(await peek(device, first.id)).toEqual({ status: "ambiguous" });
    expect(await peek(device, second.id)).toEqual({ status: "ambiguous" });
  });

  it("asks about a second wait beside a mechanical match, and its yes makes both ambiguous", async () => {
    const device = await fumiOwner();
    const luma = await register(device);
    const other = await claudeWait(device);
    const body = await request({ text: "Your Claude and Luma code is 482913." });
    expect(await offer(body)).toEqual(result(body, "not_applicable"));
    expect(fakes.runs).toHaveLength(1);
    expect(await peek(device, luma.id)).toEqual({ status: "ambiguous" });
    expect(await peek(device, other.id)).toEqual({ status: "ambiguous" });
  });

  it("gives the code to the one wait of two that the model said yes for", async () => {
    const device = await fumiOwner();
    const claudeAi = await claudeWait(device);
    const other = await register(device, { site: "example.org", title: "Bookshop" });
    // Clef gives the other wait a low probability, and Claude, which then decides, says no.
    const ofOther = (asked: string) => asked.includes("Bookshop");
    fakes.clef = async ({ state }) => ({
      model: "clef",
      answers: { source: { type: "noul", noul: ofOther(JSON.stringify(state)) ? 0.05 : 0.95 } },
      usage: { input_tokens: 400, output_tokens: 0 },
    });
    fakes.claude = (asked) => (ofOther(asked) ? "no" : "yes");
    const body = await anthropicMail();
    expect(await offer(body)).toEqual(result(body, "handled"));
    expect(await peek(device, claudeAi.id)).toMatchObject({ status: "ready" });
    expect(await peek(device, other.id)).toEqual({ status: "waiting" });
    // Clef and Claude are asked once for each.
    await vi.waitFor(async () => expect(await logRows(device.ownerId)).toHaveLength(4));
  });

  it("does not match while the owner has not set up Claude", async () => {
    const device = await enrollOwner();
    bindings.FUMI_OWNER_ID = device.ownerId;
    const wait = await claudeWait(device);
    const body = await anthropicMail();
    expect(await offer(body)).toEqual(result(body, "not_applicable"));
    expect(fakes.runs).toEqual([]);
    expect(await peek(device, wait.id)).toEqual({ status: "waiting" });
  });
});
