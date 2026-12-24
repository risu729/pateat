import type { CodeWaitCandidate } from "@pateat/contracts";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import { describe, expect, it } from "vitest";
import {
  linkCandidate,
  matchOffer,
  needsModelCheck,
  type MatchedWait,
} from "../src/code-waits/match";
import { MAX_CANDIDATE_CHANGES } from "../src/code-waits/object";
import type { CodeOffer } from "../src/code-waits/offer";
import { openValue } from "../src/code-waits/seal";
import { codeWaitsOf } from "../src/routes/code-waits";
import { api, enrollOwner, type Device } from "./sync/harness";

// Sign-in links from another domain than the site's (ADR 0092 amendment of 2026-12-24):
// the candidate the person is asked about, and a domain they always open. Synthetic owners,
// waits and mail only.

const link = "https://app.site.example/magic-link#synthetic-token:cGVyc29u";
const since = Date.parse("2026-12-24T06:00:00Z");
const waitOf = (overrides: Partial<MatchedWait> = {}): MatchedWait => ({
  site: "site.example",
  channel: "email",
  kind: "link",
  codeLength: null,
  since,
  expires: since + 600_000,
  senders: { email: [], sms: [] },
  ...overrides,
});
const mail = (overrides: Partial<CodeOffer> = {}): CodeOffer => ({
  operationId: crypto.randomUUID(),
  requestSha256: "a".repeat(64),
  channel: "mail",
  receivedAt: new Date(since + 1000).toISOString(),
  recipient: "person@example.com",
  sender: "mail.sender.example",
  authenticatedDomain: "mail.sender.example",
  codes: [],
  links: [{ url: link, host: "app.site.example" }],
  ...overrides,
});
const code = [{ value: "482913", display: "482913" }];
const linksOf = (...urls: string[]) =>
  urls.map((url) => ({ url, host: URL.parse(url)?.hostname ?? "" }));
const always = (...links: string[]) => ({ senders: { email: [], sms: [], links } });

describe("linkCandidate", () => {
  it("takes the one link to the site in mail of another domain, its fragment kept", () => {
    const found = { url: link, domain: "mail.sender.example" };
    expect(linkCandidate(waitOf(), mail())).toEqual(found);
    expect(linkCandidate(waitOf({ kind: "any", channel: "any" }), mail())).toEqual(found);
    // A link of the sender's own, as for support, is not the site's and does not count.
    const support = "https://support.sender.example/help";
    expect(linkCandidate(waitOf(), mail({ links: linksOf(link, support) }))).toEqual(found);
    // The domain is compared and shown as a host name.
    expect(linkCandidate(waitOf(), mail({ authenticatedDomain: "Mail.Sender.example." }))).toEqual(
      found,
    );
  });

  it.each<[string, Partial<MatchedWait>, Partial<CodeOffer>]>([
    ["the site's own mail", {}, { authenticatedDomain: "mail.site.example" }],
    [
      "a learned sender's",
      { senders: { email: ["mail.sender.example"], sms: [] } },
      { links: linksOf("https://other.example/x") },
    ],
    ["a domain the person always opens", always("mail.sender.example"), {}],
    ["mail that authenticated as nothing", {}, { authenticatedDomain: null }],
    ["mail of an IP address", {}, { authenticatedDomain: "192.0.2.1" }],
    ["a code wait", { kind: "code" }, {}],
    ["an SMS wait", { kind: "any", channel: "sms" }, {}],
    ["mail before the wait", {}, { receivedAt: new Date(since - 1).toISOString() }],
    ["mail after the wait", {}, { receivedAt: new Date(since + 600_000).toISOString() }],
    ["mail without a receive time", {}, { receivedAt: null }],
    ["no link", {}, { links: [] }],
    ["two links to the site", {}, { links: linksOf(link, "https://site.example/other") }],
    ["a link to the sender's host alone", {}, { links: linksOf("https://sender.example/x") }],
    ["a look-alike host", {}, { links: linksOf("https://site.example.evil.test/x") }],
    ["a link with user info", {}, { links: linksOf("https://site.example@evil.test/x") }],
    ["user info on the site", {}, { links: linksOf("https://user:pass@site.example/x") }],
    ["a link that is not https", {}, { links: linksOf("http://site.example/x") }],
    ["an SMS", {}, { channel: "sms", authenticatedDomain: null }],
  ])("is none for %s", (_, wait, source) => {
    expect(linkCandidate(waitOf(wait), mail(source))).toBeUndefined();
  });
});

describe("a domain the person always opens", () => {
  it("lets the link through, marked, and no code", () => {
    const wait = waitOf(always("mail.sender.example"));
    expect(matchOffer(wait, mail())).toEqual({
      kind: "link",
      url: link,
      chosen: true,
      via: "learned",
    });
    const any = { ...wait, kind: "any" as const };
    const both = mail({ codes: code });
    expect(matchOffer(any, both)).toEqual({
      kind: "any",
      value: null,
      url: link,
      chosen: true,
      via: "learned",
    });
    // Its code still needs the model check, as before the choice.
    expect(needsModelCheck(any, both)).toBe(true);
    expect(matchOffer(any, both, true)).toEqual({
      kind: "any",
      value: "482913",
      url: link,
      chosen: true,
      via: "model",
    });
    expect(matchOffer({ ...wait, kind: "code" }, both)).toBeUndefined();
  });

  it("is exact, for the site's own links only, and leaves the other steps as they are", () => {
    for (const domain of ["sender.example", "other.sender.example", "x.mail.sender.example"])
      expect(
        matchOffer(waitOf(always("mail.sender.example")), mail({ authenticatedDomain: domain })),
      ).toBeUndefined();
    // Unlike a learned sender's, its own domain is no link host.
    expect(
      matchOffer(
        waitOf(always("sender.example")),
        mail({
          authenticatedDomain: "sender.example",
          links: linksOf("https://sender.example/magic"),
        }),
      ),
    ).toBeUndefined();
    expect(
      matchOffer(waitOf(always("mail.sender.example")), mail({ links: linksOf(link, `${link}x`) })),
    ).toBeUndefined();
    const learned = { email: ["mail.sender.example"], sms: [], links: ["mail.sender.example"] };
    expect(matchOffer(waitOf({ senders: learned }), mail())).toEqual({
      kind: "link",
      url: link,
      via: "learned",
    });
  });
});

type Registered = { id: string; privateKey: CryptoKey };

async function register(device: Device, input: Record<string, unknown> = {}): Promise<Registered> {
  const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ])) as CryptoKeyPair;
  const response = await api(device, "/v1/code-waits", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      site: "site.example",
      title: "Synthetic sign in",
      channel: "email",
      kind: "link",
      publicKey: await crypto.subtle.exportKey("jwk", pair.publicKey),
      ...input,
    }),
  });
  expect(response.status).toBe(201);
  return { ...(await response.json<{ id: string }>()), privateKey: pair.privateKey };
}

const stubOf = (device: Device) => codeWaitsOf(exports.CodeWaits, device.ownerId);
/** Mail received `ms` after now, in the live wait. */
const live = (overrides: Partial<CodeOffer> = {}, ms = 1000) =>
  mail({ receivedAt: new Date(Date.now() + ms).toISOString(), ...overrides });
const siteMail = () => live({ authenticatedDomain: "site.example", sender: "site.example" });
const peek = (device: Device, id: string, seen = 0) =>
  stubOf(device).hold(device.deviceId, id, 0, seen);
/** The candidate the wait reports past `seen`, opened, or how it answers without one. */
async function candidateOf(device: Device, wait: Registered, seen = 0) {
  const status = await peek(device, wait.id, seen);
  if (status?.status !== "waiting" || !status.candidate) return status?.status;
  const { seq, value } = status.candidate;
  const opened =
    value && ((await openValue(wait.privateKey, wait.id, value)) as unknown as CodeWaitCandidate);
  return { seq, opened };
}
const opened = (url = link) => ({
  kind: "candidate",
  url,
  recipient: "person@example.com",
  domain: "mail.sender.example",
});

describe("a wait's candidate", () => {
  it("answers the held GET at once, and fumi `not_applicable`", async () => {
    const device = await enrollOwner();
    const wait = await register(device);
    const path = `/v1/code-waits/${wait.id}`;
    const holding = api(device, path);
    await stubOf(device).whenHeld(wait.id);
    const source = live();
    expect(await stubOf(device).offer(source)).toBe("not_applicable");
    const first = await (await holding).json<{ status: string; candidate: { seq: number } }>();
    expect(first).toMatchObject({ status: "waiting", candidate: { seq: 1 } });
    expect(await candidateOf(device, wait)).toEqual({ seq: 1, opened: opened() });
    expect(await stubOf(device).receipt(source.operationId, source.requestSha256)).toBe(
      "not_applicable",
    );
    // Seen, the GET is held again, until the site's own link comes.
    const again = api(device, `${path}?seen=1`);
    await stubOf(device).whenHeld(wait.id);
    expect(await stubOf(device).offer(siteMail())).toBe("handled");
    expect(await (await again).json()).toMatchObject({ status: "ready" });
    expect((await api(device, `${path}?seen=x`)).status).toBe(400);
  });

  it("is sealed, with only its domain in the clear until the wait's end", async () => {
    const device = await enrollOwner();
    await register(device);
    await stubOf(device).offer(live());
    const rows = () =>
      runInDurableObject(stubOf(device), (_, state) =>
        state.storage.sql.exec("SELECT * FROM waits").toArray(),
      );
    const dump = JSON.stringify(await rows());
    expect(dump).toContain("ciphertext");
    for (const clear of ["synthetic-token", "magic-link", "person@example.com"])
      expect(dump).not.toContain(clear);
    expect(await rows()).toMatchObject([{ candidate_domain: "mail.sender.example" }]);
    await runInDurableObject(stubOf(device), (_, state) => {
      state.storage.sql.exec("UPDATE waits SET since = since - 660000, expires = expires - 660000");
    });
    expect(await runDurableObjectAlarm(stubOf(device))).toBe(true);
    expect(await rows()).toMatchObject([
      { candidate: null, candidate_domain: null, candidate_received: null },
    ]);
  });

  it("is the newest mail's of one domain, whatever order fumi offers them in", async () => {
    const device = await enrollOwner();
    const wait = await register(device);
    await stubOf(device).offer(live({}, 2000));
    const later = `${link}-resent`;
    await stubOf(device).offer(live({ links: linksOf(later) }, 3000));
    expect(await candidateOf(device, wait, 1)).toEqual({ seq: 2, opened: opened(later) });
    await stubOf(device).offer(live({ links: linksOf(`${link}-older`) }, 1000));
    expect(await candidateOf(device, wait, 2)).toBe("waiting");
  });

  it("is withdrawn by mail of a second domain, and none is offered after", async () => {
    const device = await enrollOwner();
    const wait = await register(device);
    await stubOf(device).offer(live());
    const other = { authenticatedDomain: "other.example", sender: "other.example" };
    expect(await stubOf(device).offer(live(other))).toBe("not_applicable");
    expect(await candidateOf(device, wait, 1)).toEqual({ seq: 2, opened: null });
    expect(await stubOf(device).offer(live())).toBe("not_applicable");
    expect(await candidateOf(device, wait, 2)).toBe("waiting");
    // The site's own link is still given.
    expect(await stubOf(device).offer(siteMail())).toBe("handled");
    expect(await peek(device, wait.id)).toMatchObject({ status: "ready" });
  });

  it("is none for mail that fits two waits, which withdraws an earlier one", async () => {
    const device = await enrollOwner();
    const wait = await register(device);
    await stubOf(device).offer(live());
    const second = await register(device);
    expect(await stubOf(device).offer(live())).toBe("not_applicable");
    expect(await candidateOf(device, wait, 1)).toEqual({ seq: 2, opened: null });
    expect(await candidateOf(device, second)).toBe("waiting");
    // Once one login ended, a resent mail is the other's again.
    await stubOf(device).remove(device.deviceId, wait.id);
    await stubOf(device).offer(live());
    expect(await candidateOf(device, second)).toEqual({ seq: 1, opened: opened() });
  });

  it("goes with the wait's value, and none comes once the wait holds one", async () => {
    const device = await enrollOwner();
    const wait = await register(device);
    await stubOf(device).offer(live());
    await stubOf(device).offer(siteMail());
    const candidate = () =>
      runInDurableObject(stubOf(device), (_, state) =>
        state.storage.sql.exec("SELECT candidate, candidate_domain FROM waits").one(),
      );
    expect(await candidate()).toEqual({ candidate: null, candidate_domain: null });
    expect(await stubOf(device).offer(live())).toBe("not_applicable");
    expect(await candidate()).toEqual({ candidate: null, candidate_domain: null });
    expect(await peek(device, wait.id)).toMatchObject({ status: "ready" });
  });

  it("is given at once from a domain the wait names, which fumi reads as `handled`", async () => {
    const device = await enrollOwner();
    const wait = await register(device, always("mail.sender.example"));
    expect(await stubOf(device).offer(live())).toBe("handled");
    const status = await peek(device, wait.id);
    if (status?.status !== "ready") throw new Error("The wait got no link");
    expect(await openValue(wait.privateKey, wait.id, status.value)).toEqual({
      kind: "link",
      url: link,
      chosen: true,
      via: "learned",
      recipient: "person@example.com",
      sender: "mail.sender.example",
      channel: "email",
    });
  });

  const otherSite = { site: "other.example", ...always("mail.sender.example") };
  const otherLink = "https://other.example/magic-link";
  const both = () => live({ links: linksOf(link, otherLink) });

  it("gives an always-open link to no wait when the mail is another wait's candidate too", async () => {
    const device = await enrollOwner();
    const chosen = await register(device, always("mail.sender.example"));
    const asked = await register(device, { site: "other.example" });
    // The other wait's earlier candidate goes too, as nothing tells whose the mail is.
    await stubOf(device).offer(live({ links: linksOf(otherLink) }));
    expect(await candidateOf(device, asked)).toEqual({ seq: 1, opened: opened(otherLink) });
    const source = both();
    expect(await stubOf(device).offer(source)).toBe("not_applicable");
    expect(await stubOf(device).receipt(source.operationId, source.requestSha256)).toBe(
      "not_applicable",
    );
    expect(await candidateOf(device, chosen)).toBe("waiting");
    expect(await candidateOf(device, asked, 1)).toEqual({ seq: 2, opened: null });
    // Both go on: mail that fits one alone is given or asked about as before.
    expect(await stubOf(device).offer(live())).toBe("handled");
    expect(await peek(device, chosen.id)).toMatchObject({ status: "ready" });
  });

  it("gives an always-open link to neither of two waits, which both go on", async () => {
    const device = await enrollOwner();
    const first = await register(device, always("mail.sender.example"));
    const second = await register(device, otherSite);
    const third = await register(device, always("mail.sender.example"));
    expect(await stubOf(device).offer(both())).toBe("not_applicable");
    expect(await stubOf(device).offer(live())).toBe("not_applicable");
    expect(
      await Promise.all([first, second, third].map((wait) => candidateOf(device, wait))),
    ).toEqual(["waiting", "waiting", "waiting"]);
    // Once one login of the site ended, a resent mail is the other's.
    await stubOf(device).remove(device.deviceId, first.id);
    expect(await stubOf(device).offer(live())).toBe("handled");
    expect(await peek(device, third.id)).toMatchObject({ status: "ready" });
  });

  it("leaves another wait's own match alone when an always-open link fits too", async () => {
    const device = await enrollOwner();
    const chosen = await register(device, always("mail.sender.example"));
    // The sender was learned for the other site's codes, so its mail matches there.
    const learned = await register(device, {
      site: "other.example",
      kind: "any",
      senders: { email: ["mail.sender.example"], sms: [] },
    });
    expect(await stubOf(device).offer(live({ codes: code }))).toBe("handled");
    const status = await peek(device, learned.id);
    if (status?.status !== "ready") throw new Error("The wait lost its own code");
    expect(await openValue(learned.privateKey, learned.id, status.value)).toMatchObject({
      kind: "any",
      value: "482913",
      url: null,
      via: "learned",
    });
    expect(await candidateOf(device, chosen)).toBe("waiting");
  });

  it("still gives the code that met its own step beside an always-open link it leaves out", async () => {
    const device = await enrollOwner();
    const wait = await register(device, { kind: "any", ...always("mail.sender.example") });
    const asked = await register(device, { site: "other.example" });
    const source = live({ codes: code, links: linksOf(link, otherLink) });
    expect(await stubOf(device).offer(source, { modelSaidYes: [wait.id] })).toBe("handled");
    const status = await peek(device, wait.id);
    if (status?.status !== "ready") throw new Error("The wait got no code");
    const value = await openValue(wait.privateKey, wait.id, status.value);
    expect(value).toMatchObject({ kind: "any", value: "482913", url: null, via: "model" });
    expect(value).not.toHaveProperty("chosen");
    expect(await candidateOf(device, asked)).toBe("waiting");
  });

  it("asks about none once it changed too often, and its own link still comes", async () => {
    const device = await enrollOwner();
    const wait = await register(device);
    const numbered = (index: number) =>
      stubOf(device).offer(live({ links: linksOf(`${link}-${index}`) }, 1000 + index));
    for (let index = 1; index <= MAX_CANDIDATE_CHANGES; index += 1)
      // oxlint-disable-next-line no-await-in-loop -- one mail after another
      expect(await numbered(index)).toBe("not_applicable");
    expect(await candidateOf(device, wait, MAX_CANDIDATE_CHANGES - 1)).toEqual({
      seq: MAX_CANDIDATE_CHANGES,
      opened: opened(`${link}-${MAX_CANDIDATE_CHANGES}`),
    });
    await numbered(MAX_CANDIDATE_CHANGES + 1);
    const last = MAX_CANDIDATE_CHANGES + 1;
    expect(await candidateOf(device, wait, MAX_CANDIDATE_CHANGES)).toEqual({
      seq: last,
      opened: null,
    });
    // No later mail of the domain, or of two waits, answers the held GET again.
    await numbered(MAX_CANDIDATE_CHANGES + 2);
    expect(await candidateOf(device, wait, last)).toBe("waiting");
    expect(await stubOf(device).offer(siteMail())).toBe("handled");
    expect(await peek(device, wait.id, last)).toMatchObject({ status: "ready" });
  });

  it("asks nothing when the link cannot be sealed, and the wait goes on", async () => {
    const device = await enrollOwner();
    const wait = await register(device);
    await runInDurableObject(stubOf(device), (_, state) => {
      state.storage.sql.exec("UPDATE waits SET public_key = '{}'");
    });
    expect(await stubOf(device).offer(live())).toBe("not_applicable");
    expect(await candidateOf(device, wait)).toBe("waiting");
  });
});
