import { codeWaitRequestSchema } from "@pateat/contracts";
import { runDurableObjectAlarm, runInDurableObject } from "cloudflare:test";
import { exports } from "cloudflare:workers";
import * as v from "valibot";
import { afterEach, describe, expect, it, vi } from "vitest";
import { chosenIn } from "../src/code-waits/choices";
import type { CodeOffer } from "../src/code-waits/offer";
import { openValue } from "../src/code-waits/seal";
import { codeWaitsOf } from "../src/routes/code-waits";
import { api, enrollOwner, type Device } from "./sync/harness";

// A mailed one-time password that is words, chosen among a page's pictures or checkboxes (ADR
// 0092 amendment of 2026-12-31). Synthetic pages, mail and words only.

const choices = [
  "Kite",
  "Lamp",
  "Boat",
  "Drum",
  "ノコギリ",
  "トマト",
  "One",
  "Two",
  "Three",
  "Four",
];
const at = (...names: string[]) => names.map((name) => choices.indexOf(name));

/** The two forms real mail has: words on lines of their own, in blocks, and one quoted line. */
const lines = `Hello,

■One-time password
＜Pictures＞
Lamp
ノコギリ

＜Numbers＞
Two
Four

※It is valid for 24 hours.
https://bank.example/help`;
const quoted = `Hello,

◆One-time password
🏮🥁⛵
「Lamp」 「Drum」 「Boat」

◆One-time password valid until
2026/12/31 12:00:00

※Ask for another after that time.
<Contact>
0570-000-000 (toll)`;

const end = "\n\nThank you for using our service.";

describe("the words a mail names", () => {
  it("reads words on lines of their own, in several blocks", () => {
    expect(chosenIn(lines, choices)).toEqual(at("Lamp", "ノコギリ", "Two", "Four"));
    expect(chosenIn(lines.replaceAll("\n", "\r\n"), choices)).toHaveLength(4);
  });

  it("reads one line of quoted words", () => {
    expect(chosenIn(quoted, choices)).toEqual(at("Lamp", "Drum", "Boat"));
    for (const [open, close] of ["\u{201C}\u{201D}", '""', "『』", "【】"].map((pair) => [...pair]))
      expect(chosenIn(quoted.replaceAll("「", open!).replaceAll("」", close!), choices)).toEqual(
        at("Lamp", "Drum", "Boat"),
      );
    expect(chosenIn("Your code:\n[Kite], [Lamp]", choices)).toEqual(at("Kite", "Lamp"));
  });

  it.each([
    ["width and case", "This is your code.\n\nＬＡＭＰ\nkite", ["Lamp", "Kite"]],
    ["a heading that ends with a colon", "Code:\nLamp\nKite", ["Lamp", "Kite"]],
    ["bullets", "Code:\n・Lamp\n- Kite\n1. Boat", ["Lamp", "Kite", "Boat"]],
    ["the reader's name above", "Taro\n\n■Code\nLamp\nKite", ["Lamp", "Kite"]],
    ["a rule between", "Code:\nLamp\n----\nKite\n----\n\nBye, and see you again", ["Lamp", "Kite"]],
  ])("allows %s", (_name, text, names) => {
    expect(chosenIn(text, choices)).toEqual(at(...names));
  });

  it.each([
    ["one word alone", "Code:\nLamp"],
    ["a word the page does not show", lines.replace("ノコギリ", "Anchor")],
    ["one in quotation marks", quoted.replace("Drum", "Anchor")],
    ["one in the last block", lines.replace("Two\nFour", "Two\nAnchor")],
    ["a short line after the words", "Code:\n\nLamp\n\nKite\n\nHorn\n\nThanks for using it"],
    ["a word given twice", lines.replace("Four", "Two")],
    ["a sentence among the words", "Code:\nLamp\nand also this one\nKite"],
    ["a sentence between the blocks", lines.replace("＜Numbers＞", "Then choose the numbers.")],
    ["words inside a sentence", "Choose Lamp and Kite on the page."],
    ["two quoted lines", `${quoted}\n「One」 「Two」`],
    ["both forms", `${quoted}\n\nKite\nTwo`],
    ["a quoted line that wraps to one word", "Code\n「Kite」「Lamp」「Boat」\n「Drum」"],
    ["quoted words on two lines", "Password: 「Kite」「Lamp」\n「Boat」「Drum」"],
    ["a second quoted line of other words", "Code\n\n「Kite」「Lamp」\n\n「Fish」「Horn」"],
    ["one quoted word below the lines", "Code:\nKite\nLamp\n\n[Boat]"],
    ["a short line before the words", "Code\n\nHorn\n\nKite\nLamp"],
    [
      "a headed part of other words after them",
      "＜Pictures＞\nKite\nLamp\n\n＜Numbers＞\nNo.7\nNo.8\n\nThank you for using our service.",
    ],
    [
      "a headed part of other words before them",
      "＜Pictures＞\nHorn\nFish\n\n＜Numbers＞\nOne\nTwo",
    ],
    [
      "a note right under words the page does not show",
      "＜Pictures＞\nKite\nLamp\n\n＜Numbers＞\nNo.7\nNo.8\n※Valid for 24 hours from now.",
    ],
    [
      "longer words after them",
      `＜Pictures＞\nKite\nLamp\n\n＜Numbers＞\nNumber 7\nNumber 8${end}`,
    ],
    [
      "other words under a sentence before them",
      `Here are the pictures to choose.\nHorn\nFish\n\nKite\nLamp${end}`,
    ],
    ["two short lines above the heading", `Horn\nFish\n\n＜Numbers＞\nOne\nTwo${end}`],
    ["bracketed words after them", `Code:\nKite\nLamp\n\n[Fish]\n[Horn]${end}`],
    ["marked words after them", `Code:\nKite\nLamp\n\n■Numbers\n■7\n■8${end}`],
    ["a bracketed word above them", `Code:\n[Fish]\nKite\nLamp${end}`],
    ["a marked word above them", `Code:\n●Fish\n・Kite\n・Lamp${end}`],
    ["quoted words under another heading", "「Kite」「Lamp」\nNumbers:\n「No.7」「No.8」"],
    ["quoted words in other marks", "「Kite」「Lamp」\n『Fish』『Horn』"],
    ["a bare word beside the quoted ones", "「Kite」「Lamp」\nHorn"],
    ["a sign among the words", "Code:\nKite\n☆\nLamp"],
    ["a word in brackets among them", "Code:\nKite\n[Fish]\nLamp"],
    ["another bullet among them", "Code:\n・Kite\n●Fish\n・Lamp"],
    ["no word", "Hello,\n\nYour statement is ready."],
    ["an empty mail", ""],
  ])("reads none with %s", (_name, text) => {
    expect(chosenIn(text, choices)).toEqual([]);
  });
});

async function register(device: Device, extra: Record<string, unknown> = {}) {
  const pair = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, [
    "deriveBits",
  ])) as CryptoKeyPair;
  const response = await api(device, "/v1/code-waits", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      site: "bank.example",
      title: "",
      channel: "email",
      kind: "choice",
      choices,
      sentWithinMs: 30_000,
      publicKey: await crypto.subtle.exportKey("jwk", pair.publicKey),
      ...extra,
    }),
  });
  expect(response.status).toBe(201);
  const { id } = await response.json<{ id: string }>();
  return { id, privateKey: pair.privateKey };
}
const other = { kind: "code", choices: undefined, sentWithinMs: undefined };
const mail = (overrides: Partial<CodeOffer> = {}): CodeOffer => ({
  operationId: crypto.randomUUID(),
  requestSha256: "a".repeat(64),
  channel: "mail",
  receivedAt: new Date(Date.now() + 1000).toISOString(),
  recipient: "person@example.com",
  sender: "info@mail.bank.example",
  authenticatedDomain: "mail.bank.example",
  subject: "Your one-time password",
  text: lines,
  codes: [],
  links: [],
  ...overrides,
});
const waits = (device: Device) => codeWaitsOf(exports.CodeWaits, device.ownerId);
const state = async (device: Device, { id }: { id: string }) =>
  (await waits(device).hold(device.deviceId, id, 0))?.status;

describe("a wait for a page's choices", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("takes the site's mail that names them and gives their places alone", async () => {
    const device = await enrollOwner();
    const wait = await register(device);
    expect(await waits(device).offer(mail())).toBe("handled");
    const status = await waits(device).hold(device.deviceId, wait.id, 0);
    if (status?.status !== "ready") throw new Error("not ready");
    expect(await openValue(wait.privateKey, wait.id, status.value)).toEqual({
      kind: "choice",
      chosen: at("Lamp", "ノコギリ", "Two", "Four"),
      recipient: "person@example.com",
      sender: "info@mail.bank.example",
      channel: "email",
      via: "site",
    });
  });

  it.each([
    ["mail of another domain", { authenticatedDomain: "other.example" }],
    ["mail nothing authenticates", { authenticatedDomain: null }],
    ["mail that holds a code", { codes: [{ value: "482913", display: "482913" }] }],
    ["mail without such words", { text: "Your statement is ready." }],
    ["mail without a text", { text: undefined }],
    ["older mail", { receivedAt: new Date(Date.now() - 60_000).toISOString() }],
    ["an SMS", { channel: "sms", authenticatedDomain: null }],
  ] satisfies [string, Partial<CodeOffer>][])("leaves %s to the person", async (_name, source) => {
    const device = await enrollOwner();
    const wait = await register(device);
    const offered = mail(source);
    expect(await waits(device).modelQuestions(offered)).toEqual([]);
    expect(await waits(device).offer(offered)).toBe("not_applicable");
    expect(await state(device, wait)).toBe("waiting");
  });

  it("takes mail of a learned sender, but not by a learned keyword", async () => {
    const device = await enrollOwner();
    const senders = { email: ["notice.example"], sms: [], keywords: { email: ["Bank"], sms: [] } };
    const wait = await register(device, { senders });
    const word = mail({ authenticatedDomain: "third.example", subject: "Bank password" });
    expect(await waits(device).offer(word)).toBe("not_applicable");
    expect(await waits(device).offer(mail({ authenticatedDomain: "notice.example" }))).toBe(
      "handled",
    );
    expect(await state(device, wait)).toBe("ready");
  });

  it("stands beside a code's wait of the site, each with its own mail", async () => {
    const device = await enrollOwner();
    const choice = await register(device);
    const code = await register(device, other);
    expect(await waits(device).offer(mail())).toBe("handled");
    expect([await state(device, choice), await state(device, code)]).toEqual(["ready", "waiting"]);
    const typed = mail({ text: "482913", codes: [{ value: "482913", display: "482913" }] });
    expect(await waits(device).offer(typed)).toBe("handled");
    expect([await state(device, choice), await state(device, code)]).toEqual(["ready", "ready"]);
  });

  it("wins over a wait that would take a link of the same mail", async () => {
    const device = await enrollOwner();
    const link = await register(device, { ...other, kind: "any", channel: "any" });
    const choice = await register(device);
    const links = [{ url: "https://bank.example/login", host: "bank.example" }];
    expect(await waits(device).offer(mail({ links }))).toBe("handled");
    expect([await state(device, choice), await state(device, link)]).toEqual(["ready", "waiting"]);
  });

  it("is ambiguous when two pages show the words", async () => {
    const device = await enrollOwner();
    const both = [await register(device), await register(device)];
    expect(await waits(device).offer(mail())).toBe("not_applicable");
    expect(await Promise.all(both.map((wait) => state(device, wait)))).toEqual([
      "ambiguous",
      "ambiguous",
    ]);
  });

  it("forgets the names once it expired", async () => {
    const device = await enrollOwner();
    await register(device);
    const names = () =>
      runInDurableObject(waits(device), (_object, context) =>
        context.storage.sql.exec("SELECT choices FROM waits").one(),
      );
    expect(await names()).toEqual({ choices: JSON.stringify(choices) });
    await runInDurableObject(waits(device), (_object, context) =>
      context.storage.sql.exec("UPDATE waits SET expires = ?", Date.now() - 1),
    );
    await runDurableObjectAlarm(waits(device));
    expect(await names()).toEqual({ choices: null });
  });
});

describe("the request", () => {
  const key = { kty: "EC", crv: "P-256", x: "a".repeat(43), y: "b".repeat(43) };
  const request = { site: "bank.example", title: "", channel: "email", kind: "choice", choices };
  const valid = (extra: Record<string, unknown>) =>
    v.is(codeWaitRequestSchema, { ...request, publicKey: key, ...extra });
  it("holds the names of a choice's wait alone", () => {
    expect(valid({})).toBe(true);
    expect(valid({ choices: undefined })).toBe(false);
    expect(valid({ kind: "code" })).toBe(false);
    expect(valid({ channel: "any" })).toBe(false);
    expect(valid({ codeLength: 6 })).toBe(false);
  });
  it("refuses few, many, long, empty and equal names", () => {
    expect(valid({ choices: choices.slice(0, 3) })).toBe(false);
    expect(valid({ choices: Array.from({ length: 61 }, (_, index) => `n${index}`) })).toBe(false);
    expect(valid({ choices: [...choices, "x".repeat(61)] })).toBe(false);
    expect(valid({ choices: [...choices, " "] })).toBe(false);
    expect(valid({ choices: [...choices, "ｋｉｔｅ"] })).toBe(false);
  });
});
