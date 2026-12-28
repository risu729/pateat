import { createExecutionContext, runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { env, exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import { hostsOfSite } from "../src/code-waits/match";
import { FumiLoginNotice as FumiLoginNoticeClass } from "../src/login-notices/entrypoint";
import { LOGIN_NOTICE_PLUGIN_ID } from "../src/login-notices/manifest";
import {
  claimSignIn,
  keepSignIn,
  SIGN_IN_KEPT_MS,
  SIGN_IN_LATE_MS,
  SIGN_IN_WINDOW_MS,
  type SignInNotice,
} from "../src/login-notices/store";
import { codeWaitsOf } from "../src/routes/code-waits";
import {
  bindings,
  FumiLoginNotice,
  fumiClaims,
  fumiOwner,
  hex,
  ownerRequest,
  register,
  rehash,
  request,
  result,
  statusOf,
  useFakeModels,
} from "./fumi-harness";
import { addDevice, api, enrollOwner, type Device } from "./sync/harness";
import { signWorkerToken } from "./worker-tokens";

// The sites' notices of Pateat's own sign-ins (ADR 0095), offered to `FumiLoginNotice` as
// fumi's protocol describes them: synthetic owners, mail and example sites only. Only a
// notice that one of Pateat's sign-ins explains may answer `handled`, since that closes the
// mail without telling the person.

useFakeModels();

const SITE = "workspace.example";
const MINUTE = 60 * 1000;

type NoticeInput = { subject: string; text: string; authenticatedDomain: string | null };
/** A notice of a sign-in to `SITE`, received now unless `extra` says otherwise. */
const notice = (input: Partial<NoticeInput> = {}, extra: Parameters<typeof ownerRequest>[2] = {}) =>
  ownerRequest<NoticeInput>(
    LOGIN_NOTICE_PLUGIN_ID,
    {
      subject: "New sign-in to your Example account",
      text: "We noticed a new sign-in to your account.",
      authenticatedDomain: SITE,
      ...input,
    },
    { receivedAt: at(0), ...extra },
  );
/** The time `ms` from now, as fumi names a mail's receipt. */
const at = (ms: number) => new Date(Date.now() + ms).toISOString();

const offer = async (body: unknown) =>
  (await FumiLoginNotice.offer(body, await signWorkerToken(fumiClaims))) as { result: string };
const receipt = async (body: unknown) =>
  FumiLoginNotice.receipt(body, await signWorkerToken(fumiClaims));
/** What a new notice is answered. */
const answer = async (...args: Parameters<typeof notice>) =>
  (await offer(await notice(...args))).result;

/** Pateat signs in to `host` on the device now, in a login of its own unless `login` names it. */
async function signIn(device: Device, host = SITE, login: string = crypto.randomUUID()) {
  const response = await api(device, "/v1/sign-ins", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ version: 1, login, origin: `https://${host}` }),
  });
  expect(response.status).toBe(204);
}

const waitsOf = (device: Device) => codeWaitsOf(exports.CodeWaits, device.ownerId);
type SignInRow = { host: string; first_at: number; last_at: number; claimed_by: string | null };
const kept = (device: Device) =>
  runInDurableObject(waitsOf(device), (_, state) =>
    state.storage.sql
      .exec<SignInRow>("SELECT host, first_at, last_at, claimed_by FROM sign_ins ORDER BY first_at")
      .toArray(),
  );
/** Lets `ms` pass for the sign-ins kept so far. */
const age = (device: Device, ms: number) =>
  runInDurableObject(waitsOf(device), (_, state) => {
    state.storage.sql.exec(
      "UPDATE sign_ins SET first_at = first_at - ?1, last_at = last_at - ?1",
      ms,
    );
  });

/** A login record of the owner's at `host` (ADR 0055). */
const loginRecord = (ownerId: string, host: string) =>
  env.DB.prepare(
    "INSERT INTO login_timings (id, owner_id, recipe_id, branch, revision, origin, outcome, extension_build, total_ms, service_ms, network_ms, person_ms, page_ms, created_at) VALUES (?, ?, 'gen-synthetic', '', 1, ?, 'authenticated', 'development', 4000, 0, 0, 0, 0, ?)",
  )
    .bind(crypto.randomUUID(), ownerId, `https://${host}`, Date.now())
    .run();

describe("FumiLoginNotice: a sign-in explains one notice", () => {
  it("closes the notice of Pateat's sign-in, and tells its receipt", async () => {
    const device = await fumiOwner();
    await signIn(device);
    const body = await notice();
    expect(await receipt(statusOf(body))).toEqual(result(body, "not_found"));
    expect(await offer(body)).toEqual(result(body, "handled"));
    expect(await receipt(statusOf(body))).toEqual(result(body, "handled"));
    expect(await receipt({ ...statusOf(body), requestSha256: hex("e") })).toMatchObject({
      result: "not_found",
    });
    expect(await receipt({ ...statusOf(body), extra: true })).toMatchObject({ result: "rejected" });
    expect(await kept(device)).toMatchObject([{ claimed_by: body.operationId }]);
  });

  it("leaves a second notice of the same site to the person", async () => {
    const device = await fumiOwner();
    await signIn(device);
    expect(await answer()).toBe("handled");
    const second = await notice();
    expect(await offer(second)).toEqual(result(second, "not_applicable"));
    expect(await receipt(statusOf(second))).toEqual(result(second, "not_applicable"));
  });

  it("closes only one of two notices offered at once", async () => {
    const device = await fumiOwner();
    await signIn(device);
    const answers = await Promise.all([answer(), answer()]);
    expect(answers.toSorted()).toEqual(["handled", "not_applicable"]);
  });

  it("repeats an operation's stored result without taking another sign-in", async () => {
    const device = await fumiOwner();
    const unexplained = await notice();
    expect(await offer(unexplained)).toMatchObject({ result: "not_applicable" });
    await signIn(device);
    // The sign-in that exists now changes nothing about it.
    expect(await offer(unexplained)).toMatchObject({ result: "not_applicable" });
    const body = await notice();
    expect(await offer(body)).toMatchObject({ result: "handled" });
    await signIn(await addDevice(device.ownerId));
    expect(await offer(body)).toEqual(result(body, "handled"));
    // The second sign-in is still free for its own notice.
    expect(await answer()).toBe("handled");
  });

  it("rejects a known operation with another body", async () => {
    const device = await fumiOwner();
    const first = await notice();
    expect(await offer(first)).toMatchObject({ result: "not_applicable" });
    await signIn(device);
    const other = await notice({ text: "Another text." }, { operationId: first.operationId });
    expect(await offer(other)).toEqual(result(other, "rejected"));
    expect(await receipt(statusOf(first))).toMatchObject({ result: "not_applicable" });
    expect(await answer()).toBe("handled");
  });

  it("stores nothing of the mail", async () => {
    const device = await fumiOwner();
    await signIn(device);
    await answer({ text: "synthetic-text", subject: "New sign-in to synthetic-subject" });
    const stored = await runInDurableObject(waitsOf(device), (_, state) => [
      ...state.storage.sql.exec("SELECT * FROM sign_ins").toArray(),
      ...state.storage.sql.exec("SELECT * FROM receipts").toArray(),
    ]);
    expect(stored).toHaveLength(2);
    expect(JSON.stringify(stored)).not.toMatch(/synthetic-/u);
  });
});

describe("FumiLoginNotice: notices no sign-in explains", () => {
  it("answers not_applicable without a sign-in", async () => {
    await fumiOwner();
    expect(await answer()).toBe("not_applicable");
  });

  it("answers not_applicable for a sign-in to another site or of another owner", async () => {
    const device = await fumiOwner();
    await signIn(device, "bank.example");
    await signIn(await enrollOwner());
    expect(await answer()).toBe("not_applicable");
    expect(await kept(device)).toMatchObject([{ host: "bank.example", claimed_by: null }]);
  });

  it("takes a sign-in up to five minutes before the receipt, and no older one", async () => {
    const device = await fumiOwner();
    await signIn(device);
    await age(device, 5 * MINUTE + 5000);
    expect(await answer()).toBe("not_applicable");
    // The same sign-in, for a mail received ten seconds sooner.
    expect(await answer({}, { receivedAt: at(-10_000) })).toBe("handled");
  });

  it("takes a sign-in reported up to 30 seconds after the receipt, and no later one", async () => {
    const device = await fumiOwner();
    await signIn(device);
    expect(await answer({}, { receivedAt: at(-40_000) })).toBe("not_applicable");
    expect(await answer({}, { receivedAt: at(-20_000) })).toBe("handled");
  });

  it.each<[string, Partial<NoticeInput>, { receivedAt?: null }]>([
    ["without a time of receipt", {}, { receivedAt: null }],
    ["of a domain that was not authenticated", { authenticatedDomain: null }, {}],
    ["of an authenticated domain that is no site", { authenticatedDomain: "192.0.2.10" }, {}],
    ["of a longer domain", { authenticatedDomain: "myworkspace.example" }, {}],
    ["of a domain under another site", { authenticatedDomain: "workspace.example.net" }, {}],
    ["of a hyphenated domain", { authenticatedDomain: "workspace-example.com" }, {}],
    ["that is no sign-in notice", { subject: "Reset your password" }, {}],
    ["with a sign-in code", { subject: "Your sign-in code is 482913" }, {}],
    ["that names a sign-in in its text alone", { subject: "Security alert" }, {}],
  ])("answers not_applicable for mail %s, and takes no sign-in", async (_, input, extra) => {
    const device = await fumiOwner();
    await signIn(device);
    const body = await notice(input, extra);
    expect(await offer(body)).toEqual(result(body, "not_applicable"));
    expect(await receipt(statusOf(body))).toMatchObject({ result: "not_applicable" });
    expect(await answer()).toBe("handled");
  });

  it("answers not_applicable for a request without authenticatedDomain", async () => {
    const device = await fumiOwner();
    await signIn(device);
    const { authenticatedDomain: _, ...input } = (await notice()).input;
    expect(await answerOf({ ...(await notice()), input })).toBe("not_applicable");
  });

  it.each(["mail.workspace.example", "accounts.mail.workspace.example", "WORKSPACE.example"])(
    "takes mail of %s as the site's",
    async (authenticatedDomain) => {
      await signIn(await fumiOwner(), "login.workspace.example");
      expect(await answer({ authenticatedDomain })).toBe("handled");
    },
  );
});

/** What `offer` answers a changed body with its hash made again, as fumi would send it. */
const answerOf = async (changed: Record<string, unknown>) =>
  (await offer(await rehash(changed))).result;

describe("FumiLoginNotice: fumi's requests", () => {
  it("takes no sign-in for an attempt fumi already gave up on", async () => {
    const device = await fumiOwner();
    await signIn(device);
    const body = await notice({}, { expiresAt: Date.now() - 1 });
    expect(await offer(body)).toEqual(result(body, "retryable_error"));
    expect(await receipt(statusOf(body))).toMatchObject({ result: "not_found" });
    expect(await kept(device)).toMatchObject([{ claimed_by: null }]);
    // A later attempt of the same operation is taken.
    const again = { ...body, attempt: { generation: 2, expiresAt: Date.now() + 5000 } };
    expect(await offer(again)).toEqual(result(body, "handled"));
  });

  it.each<[string, (body: Awaited<ReturnType<typeof notice>>) => Record<string, unknown>]>([
    [
      "an input field the manifest does not ask for",
      (body) => ({
        ...body,
        input: { ...body.input, from: "Example <no-reply@workspace.example>" },
      }),
    ],
    ["no subject", (body) => ({ ...body, input: { ...body.input, subject: undefined } })],
    ["no text", (body) => ({ ...body, input: { ...body.input, text: undefined } })],
    ["an extra field", (body) => ({ ...body, extra: "x" })],
    ["the first owner's plugin", (body) => ({ ...body, pluginId: "pateat" })],
    ["another plugin", (body) => ({ ...body, pluginId: "kogane" })],
    ["a notification request", (body) => ({ ...body, kind: "notification" })],
    ["an operation ID that is no SHA-256", (body) => ({ ...body, operationId: "op-1" })],
    ["no attempt", (body) => ({ ...body, attempt: undefined })],
    [
      "a receipt that is no timestamp",
      (body) => ({
        ...body,
        source: { ...body.source, receivedAt: "yesterday" },
      }),
    ],
  ])("rejects a request with %s, and takes no sign-in", async (_, change) => {
    const device = await fumiOwner();
    await signIn(device);
    // The hash covers the change, so only the shape refuses it.
    expect(await answerOf(change(await notice()))).toBe("rejected");
    expect(await kept(device)).toMatchObject([{ claimed_by: null }]);
  });

  it("rejects what is no request at all, and FumiOffer's own requests", async () => {
    await signIn(await fumiOwner());
    expect(await offer(null)).toMatchObject({ operationId: "", result: "rejected" });
    expect(await offer("mail")).toMatchObject({ operationId: "", result: "rejected" });
    const code = await request();
    expect(await offer(code)).toEqual(result(code, "rejected"));
  });

  it("rejects a body that does not hash to its requestSha256", async () => {
    const device = await fumiOwner();
    await signIn(device);
    const body = await notice({ authenticatedDomain: "bank.example" });
    const changed = { ...body, input: { ...body.input, authenticatedDomain: SITE } };
    expect(await offer(changed)).toEqual(result(body, "rejected"));
    expect(await receipt(statusOf(body))).toMatchObject({ result: "not_found" });
    expect(await kept(device)).toMatchObject([{ claimed_by: null }]);
  });

  it.each([
    ["unset", ""],
    ["naming no owner", "fumi-test-owner-absent"],
  ])("answers not_applicable and keeps nothing while FUMI_OWNER_ID is %s", async (_, ownerId) => {
    const device = await fumiOwner();
    await signIn(device);
    bindings.FUMI_OWNER_ID = ownerId;
    const body = await notice();
    expect(await offer(body)).toEqual(result(body, "not_applicable"));
    expect(await receipt(statusOf(body))).toMatchObject({ result: "not_found" });
    bindings.FUMI_OWNER_ID = device.ownerId;
    expect(await receipt(statusOf(body))).toMatchObject({ result: "not_found" });
    expect(await offer(body)).toEqual(result(body, "handled"));
  });

  it("reads no request of a caller other than fumi's Worker", async () => {
    const device = await fumiOwner();
    await signIn(device);
    const body = await notice({}, { expiresAt: Date.now() + MINUTE });
    const own = await signWorkerToken(fumiClaims);
    // Vitest counts a rejection on the binding's far side as unhandled, so these call the class.
    const direct = new FumiLoginNoticeClass(createExecutionContext(), env);
    const refusals = async (token: string | undefined, message: string) => {
      await expect(direct.offer(body, token)).rejects.toThrow(message);
      await expect(direct.receipt(statusOf(body), token)).rejects.toThrow(message);
    };
    const other = await signWorkerToken({ ...fumiClaims, sub: `worker:${"e".repeat(32)}` });
    const elsewhere = await signWorkerToken({ ...fumiClaims, aud: "pateat-api/device-v1" });
    await Promise.all(
      [undefined, "not a token", other, elsewhere].map((token) =>
        refusals(token, "Unexpected caller of FumiLoginNotice"),
      ),
    );
    const worker = bindings.FUMI_WORKER_ID!;
    delete bindings.FUMI_WORKER_ID;
    await refusals(own, "The caller of FumiLoginNotice cannot be checked");
    bindings.FUMI_WORKER_ID = worker;
    // None of them left a result or took the sign-in.
    expect(await receipt(statusOf(body))).toMatchObject({ result: "not_found" });
    expect(await FumiLoginNotice.offer(body, own)).toMatchObject({ result: "handled" });
  });
});

describe("the reports of one login", () => {
  const login = "0198a1c2-0000-7000-8000-000000000001";

  it("are one sign-in, also after a notice took it and long after its first one", async () => {
    const device = await fumiOwner();
    await signIn(device, SITE, login);
    await signIn(device, SITE, login);
    expect(await kept(device)).toHaveLength(1);
    expect(await answer()).toBe("handled");
    await age(device, 6 * MINUTE);
    await signIn(device, SITE, login);
    expect(await kept(device)).toHaveLength(1);
    expect(await answer()).toBe("not_applicable");
  });

  it("are one sign-in on every host of the site it moves over", async () => {
    const device = await fumiOwner();
    await signIn(device, `login.${SITE}`, login);
    await signIn(device, `accounts.${SITE}`, login);
    expect(await answer()).toBe("handled");
    expect(await answer()).toBe("not_applicable");
    // A host it reaches only then is the same sign-in too.
    await signIn(device, `www.${SITE}`, login);
    expect(await answer()).toBe("not_applicable");
    expect((await kept(device)).every((row) => row.claimed_by !== null)).toBe(true);
  });

  it("explain a notice of each site it signs in to", async () => {
    const device = await fumiOwner();
    await signIn(device, SITE, login);
    await signIn(device, "bank.example", login);
    expect(await answer()).toBe("handled");
    expect(await answer({ authenticatedDomain: "bank.example" })).toBe("handled");
    expect(await answer({ authenticatedDomain: "bank.example" })).toBe("not_applicable");
  });

  it("are another sign-in for another login or another device", async () => {
    const device = await fumiOwner();
    await signIn(device, SITE, login);
    await signIn(device);
    await signIn(await addDevice(device.ownerId), SITE, login);
    expect([await answer(), await answer(), await answer(), await answer()]).toEqual([
      "handled",
      "handled",
      "handled",
      "not_applicable",
    ]);
  });

  it("explain the notice of a login that took long, by its first or latest report", async () => {
    const device = await fumiOwner();
    await signIn(device, SITE, login);
    await age(device, 20 * MINUTE);
    // The person typed a code meanwhile.
    await signIn(device, SITE, login);
    // Between its reports, someone else's notice is not explained.
    expect(await answer({}, { receivedAt: at(-10 * MINUTE) })).toBe("not_applicable");
    expect(await answer()).toBe("handled");
  });
});

describe("a site of workspaces", () => {
  const [a, b, c] = ["alpha", "beta", "gamma"].map((name) => `${name}.${SITE}`) as [
    string,
    string,
    string,
  ];
  const naming = (...hosts: string[]) => ({
    text: `New sign-in.\n${hosts.map((host) => `https://${host}/account`).join("\n")}`,
  });

  it("explains each workspace's notice by its own sign-in", async () => {
    const device = await fumiOwner();
    await signIn(device, a);
    await signIn(device, b);
    // The latest sign-in is b's, which a's notices never take.
    expect(await answer(naming(a))).toBe("handled");
    expect(await answer(naming(a))).toBe("not_applicable");
    expect((await kept(device)).filter((row) => row.claimed_by).map((row) => row.host)).toEqual([
      a,
    ]);
    expect(await answer(naming(b, `www.${SITE}`))).toBe("handled");
    expect(await answer(naming(b))).toBe("not_applicable");
  });

  it("leaves the notice of a workspace the owner logs in to, but not now", async () => {
    const device = await fumiOwner();
    await loginRecord(device.ownerId, c);
    await signIn(device, a);
    expect(await answer(naming(c))).toBe("not_applicable");
    expect(await answer(naming(c, `help.${SITE}`))).toBe("not_applicable");
    expect(await answer(naming(a))).toBe("handled");
  });

  it("does not count another owner's login record", async () => {
    const device = await fumiOwner();
    await loginRecord((await enrollOwner()).ownerId, c);
    await signIn(device, a);
    expect(await answer(naming(c))).toBe("handled");
  });

  it.each([
    ["the site's page", `www.${SITE}`],
    ["its help pages", `help.${SITE}`],
    ["another site's host", "alpha.bank.example"],
  ])("takes a notice that names only %s, which no login has", async (_, host) => {
    const device = await fumiOwner();
    await loginRecord(device.ownerId, "alpha.bank.example");
    await signIn(device, a);
    expect(await answer(naming(host))).toBe("handled");
  });

  it("takes the latest sign-in for a notice that names none", async () => {
    const device = await fumiOwner();
    await signIn(device, a);
    await age(device, MINUTE);
    await signIn(device, b);
    expect(await answer()).toBe("handled");
    expect(await kept(device)).toMatchObject([
      { host: a, claimed_by: null },
      { host: b, claimed_by: expect.any(String) },
    ]);
  });

  it("leaves the notice of such a workspace also where its text names many hosts first", async () => {
    const device = await fumiOwner();
    await loginRecord(device.ownerId, c);
    await signIn(device, a);
    const many = Array.from({ length: 150 }, (_, index) => `h${index}.${SITE}`);
    expect(await answer(naming(...many, c))).toBe("not_applicable");
  });

  it("reads the site's whole host names of a text, each once", () => {
    const text = `Go to https://Alpha.${SITE}/x, alpha.${SITE}. or mail help@mail.${SITE}\n${SITE}`;
    expect(hostsOfSite(text, SITE)).toEqual([a, `mail.${SITE}`, SITE]);
    expect(
      hostsOfSite(`my${SITE} x_${SITE} ${SITE}.net ${SITE}-x.net alpha.bank.example`, SITE),
    ).toEqual([]);
  });
});

describe("the exact bounds of a sign-in's times", () => {
  const start = 1_800_000_000_000;
  const seen = (received: number, changed: Partial<SignInNotice> = {}): SignInNotice => ({
    site: SITE,
    named: [],
    loginHosts: [],
    received,
    ...changed,
  });
  const inStore = async <T>(run: (sql: SqlStorage) => T) =>
    runInDurableObject(waitsOf(await enrollOwner()), (_, state) => run(state.storage.sql));
  it.each([
    ["the end of its five minutes", start + SIGN_IN_WINDOW_MS, true],
    ["a millisecond after them", start + SIGN_IN_WINDOW_MS + 1, false],
    ["30 seconds before its report", start - SIGN_IN_LATE_MS, true],
    ["a millisecond sooner", start - SIGN_IN_LATE_MS - 1, false],
  ])("bounds the notices a sign-in explains: one received at %s", async (_, received, expected) => {
    const claimed = await inStore((sql) => {
      keepSignIn(sql, { deviceId: "device-1", login: "login-1", site: SITE, host: SITE }, start);
      return claimSignIn(sql, seen(received), "operation-1");
    });
    expect(claimed).toBe(expected);
  });
});

describe("how long sign-ins are kept", () => {
  const alarm = (device: Device) =>
    runInDurableObject(waitsOf(device), (_, state) => state.storage.getAlarm());

  it("deletes a sign-in by alarm an hour after its latest report, and not before", async () => {
    const device = await enrollOwner();
    await signIn(device);
    const [first] = await kept(device);
    expect(await alarm(device)).toBe(first!.last_at + SIGN_IN_KEPT_MS);
    await age(device, 59 * MINUTE);
    expect(await runDurableObjectAlarm(waitsOf(device))).toBe(true);
    const [still] = await kept(device);
    expect(still).toMatchObject({ host: SITE });
    expect(await alarm(device)).toBe(still!.last_at + SIGN_IN_KEPT_MS);
    await age(device, MINUTE);
    expect(await runDurableObjectAlarm(waitsOf(device))).toBe(true);
    expect(await kept(device)).toEqual([]);
    expect(await alarm(device)).toBeNull();
  });

  it("explains a mail that fumi offers late, by when it was received", async () => {
    const device = await fumiOwner();
    await signIn(device);
    await age(device, 50 * MINUTE);
    expect(await answer({}, { receivedAt: at(-49 * MINUTE) })).toBe("handled");
  });

  it("leaves a wait's sooner alarm, and the wait, as they are", async () => {
    const device = await enrollOwner();
    await register(device);
    const waitEnds = await alarm(device);
    await signIn(device);
    expect(await alarm(device)).toBe(waitEnds);
    await age(device, 60 * MINUTE);
    expect(await runDurableObjectAlarm(waitsOf(device))).toBe(true);
    expect(await kept(device)).toEqual([]);
    expect(await alarm(device)).toBe(waitEnds);
  });
});
