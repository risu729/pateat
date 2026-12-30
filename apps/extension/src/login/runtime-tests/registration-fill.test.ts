// A page that registers an account (ADR 0018 amendment of 2026-12-30): the saved password goes
// into both of its password inputs once, and nothing is pressed.
import * as v from "valibot";
import { describe, expect, it, vi } from "vitest";
import { DEFAULT_PAGE_PERMISSIONS } from "@pateat/contracts";
import type { LoginReport } from "../runtime/report";
import { manualOfferResponseSchema } from "../manual-wire";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { pickFixture } = await import("./confirmation-pick-fixture");
const {
  origin,
  itemId,
  otherItemId,
  connectionId,
  popup,
  executes,
  uris,
  both,
  start,
  settled,
  startsOf,
  recipe,
  sender,
  target,
  liveItemPolicy,
  liveDefault,
  setPause,
  generation,
  readsWithPage,
} = pickFixture(fake);

type H = ReturnType<typeof start>["h"];
const registration = [
  { by: "name", value: "tbx_Password" },
  { by: "name", value: "tbx_Password_R" },
];
const password = "login.password";
const listed = { repromptSites: [{ hostname: "login.example", includeSubdomains: false }] };

/** The page's announcement, with its two password inputs unless `inputs` is false. */
const tells = (h: H, inputs = true, from: Record<string, unknown> = {}) =>
  h.login.handle(
    {
      version: 1,
      type: "login.document.ready",
      token: "synthetic-token",
      signIn: { path: "/register", ...(inputs ? { registration } : {}) },
    },
    sender(from),
  );

/** A tab on the site's registration page, on a site without a recipe. */
function page(
  settings: Parameters<typeof start>[0] = {},
  live: NonNullable<Parameters<typeof start>[1]> = {},
) {
  const { service, answer } = generation();
  answer.resolve({ outcome: "failed", reason: "invalid-output" });
  const { h, reports } = start(
    { siteDefaults: [], ...settings },
    { uris, username: true, custom: [], generation: service, ...live },
  );
  h.fields.mockImplementation(async (read) =>
    read.fieldId === "login.username" ? "first-user" : "synthetic-secret",
  );
  h.recipes.recipe.mockResolvedValue(undefined);
  h.recipes.routes.mockResolvedValue([]);
  h.recipes.starts.mockResolvedValue(startsOf([]));
  fake.state.pageUrl = `${origin}/register`;
  fake.state.observedPath = "/register";
  fake.state.extracted = {
    login: {
      ok: true,
      registrationPage: true,
      observation: {
        version: 1,
        origin,
        path: "/register",
        language: "en",
        complete: true,
        candidates: [
          { id: "c1", role: "password", target: target("password"), label: "Password" },
          { id: "c2", role: "button", target: target("login"), label: "Next" },
        ],
      },
    },
  };
  const ends = () =>
    reports.flatMap((entry: LoginReport) =>
      entry.type === "refused" && entry.registrationFill ? [[entry.detail, entry.stoppedAt]] : [],
    );
  const status = () => h.login.handle({ version: 1, type: "login.status.get", tabId: 1 }, popup);
  return { h, reports, service, ends, status };
}
const passwordReads = (h: H) =>
  h.fields.mock.calls
    .filter(([read]) => read.fieldId === "login.password")
    .map(([read]) => read.account.itemId);

describe("a registration page's fill", () => {
  it("fills both password inputs once, presses nothing and asks no model", async () => {
    const { h, service, ends, status } = page();
    expect(await tells(h)).toMatchObject({ ok: false, reason: "confirm-fill" });
    await vi.waitFor(() => expect(ends()).toEqual([["registration-filled", undefined]]));
    await settled(h);
    expect(executes()).toHaveLength(1);
    expect(executes()[0]).toMatchObject({
      operation: {
        attemptId: "confirm:registration",
        signInFill: true,
        step: {
          kind: "fill",
          effect: "prepare",
          path: "/register",
          fields: registration.map((entry) => ({ target: entry })),
        },
      },
      values: [
        { slot: "password", secret: "password" },
        { slot: "password-repeated", secret: "password" },
      ],
    });
    expect(passwordReads(h)).toEqual([itemId]);
    expect(await status()).toMatchObject({ page: { reason: "registration-filled" } });
    // The page announces again, as after the worker asked it to: it is neither filled nor sent.
    expect(await tells(h)).toMatchObject({ reason: "confirm-fill" });
    expect(await tells(h, false)).toMatchObject({ reason: "confirm-fill" });
    expect(await h.hello({}, false)).not.toHaveProperty("generate");
    await settled(h);
    expect(executes()).toHaveLength(1);
    expect(service.generate).not.toHaveBeenCalled();
    expect(ends()).toHaveLength(1);
  });

  it("types the same password twice", async () => {
    const typed: unknown[] = [];
    const { h, ends } = page();
    fake.state.onExecute = async (message) => {
      typed.push(structuredClone(message["values"]));
    };
    await tells(h);
    await vi.waitFor(() => expect(ends()).toHaveLength(1));
    expect(typed).toEqual([
      ["password", "password-repeated"].map((slot) => ({
        slot,
        value: "synthetic-secret",
        secret: "password",
      })),
    ]);
  });

  it("names its page with each read of the vault", async () => {
    const { h, ends } = page();
    const pages = readsWithPage(h, { "login.username": "first-user" });
    await tells(h);
    await vi.waitFor(() => expect(ends()).toEqual([["registration-filled", undefined]]));
    expect(pages.map(([field, read]) => [field, read.url, read.attemptId])).toEqual(
      ["login.password", "login.username"].map((field) => [
        field,
        `${origin}/register`,
        "confirm:registration",
      ]),
    );
  });

  it("fills a page that the model is not asked about again yet", async () => {
    const { h, service, ends } = page();
    service.available.mockResolvedValue("sent");
    expect(await h.hello({}, false)).not.toHaveProperty("generate");
    await tells(h);
    await vi.waitFor(() => expect(ends()).toEqual([["registration-filled", undefined]]));
    expect(service.generate).not.toHaveBeenCalled();
  });

  it("has the page look for later inputs only where an item matches and none was filled", async () => {
    const matched = page();
    // A page that may be sent is watched for its first sign-in input anyway.
    expect(await matched.h.hello({}, false)).not.toHaveProperty("registration");
    matched.service.available.mockResolvedValue("sent");
    expect(await matched.h.hello({}, false)).toMatchObject({
      reason: "recipe-not-found",
      registration: true,
    });
    await tells(matched.h);
    await vi.waitFor(() => expect(matched.ends()).toHaveLength(1));
    fake.state.pageUrl = `${origin}/register/done`;
    expect(await matched.h.hello({}, false)).not.toHaveProperty("registration");

    const none = async (id: string, url: string) => {
      const found = await both(id, url);
      return { ...found, data: { ...found.data, candidates: [] } };
    };
    const other = page({}, { uris: none });
    other.service.available.mockResolvedValue("sent");
    expect(await other.h.hello({}, false)).toEqual({ ok: false, reason: "recipe-not-found" });
    expect(await tells(other.h, false)).not.toHaveProperty("registration");
  });

  it("uses the saved default of several accounts", async () => {
    const { h, ends } = page(
      { siteDefaults: [liveDefault({ itemId: otherItemId })] },
      { uris: both, otherUsername: true },
    );
    await tells(h);
    await vi.waitFor(() => expect(ends()).toEqual([["registration-filled", undefined]]));
    expect(passwordReads(h)).toEqual([otherItemId]);
  });

  it.each<[string, Parameters<typeof page>[0], Parameters<typeof page>[1]]>([
    ["several accounts match and none is chosen", {}, { uris: both }],
    ["the item holds no password", {}, { password: "empty" }],
    [
      "the item's password is excluded",
      { itemPolicies: [liveItemPolicy(itemId, { excludedFields: [password] })] },
      {},
    ],
    [
      "filling a page after a login is turned off",
      { pagePermissionDefaults: { ...DEFAULT_PAGE_PERMISSIONS, confirm: "off" } },
      {},
    ],
  ])("fills nothing where %s", async (_why, settings, live) => {
    const { h, service, ends } = page(settings, live);
    await tells(h);
    // The page goes on as any other: the model is asked, and the page is named.
    await vi.waitFor(() => expect(service.generate).toHaveBeenCalledTimes(1));
    await settled(h);
    expect(executes()).toEqual([]);
    expect(passwordReads(h)).toEqual([]);
    expect(ends()).toEqual([]);
  });

  it("fills nothing from an item that asks for the master password, and opens no window", async () => {
    const askMasterPassword = vi.fn(async () => "closed" as const);
    const { h, ends } = page(listed, { reprompt: true, askMasterPassword });
    await tells(h);
    await settled(h);
    expect(executes()).toEqual([]);
    expect(passwordReads(h)).toEqual([]);
    expect(ends()).toEqual([]);
    expect(askMasterPassword).not.toHaveBeenCalled();
  });

  it("fills nothing on a paused site", async () => {
    const { h, service, ends } = page();
    expect(await setPause(h, true)).toMatchObject({ ok: true });
    await tells(h);
    await settled(h);
    expect(executes()).toEqual([]);
    expect(passwordReads(h)).toEqual([]);
    expect(ends()).toEqual([]);
    expect(service.generate).not.toHaveBeenCalled();
  });

  it("opens no window and reads nothing while the vault is locked", async () => {
    const { h, ends } = page(
      {},
      { uris: async () => ({ ok: false as const, error: { code: "vault-locked" as const } }) },
    );
    await tells(h);
    await settled(h);
    expect(executes()).toEqual([]);
    expect(h.fields).not.toHaveBeenCalled();
    expect(ends()).toEqual([]);
  });

  it("fills nothing on the page right after a submitted sign-in form", async () => {
    const { h, ends } = page();
    fake.state.pageUrl = `${origin}/signin`;
    await h.hello({ documentId: "sign-in" }, false);
    await h.login.handle(
      { version: 1, type: "login.document.submitted", token: "synthetic-token" },
      sender({ documentId: "sign-in" }),
    );
    fake.state.pageUrl = `${origin}/register`;
    await tells(h);
    await settled(h);
    expect(executes()).toEqual([]);
    expect(ends()).toEqual([]);
  });

  it("leaves a page with a recipe on its path to that recipe", async () => {
    const { h, ends } = page();
    h.recipes.starts.mockResolvedValue(startsOf([{ ...recipe.steps[0]!, path: "/register" }]));
    await tells(h);
    await settled(h);
    expect(executes()).toEqual([]);
    expect(ends()).toEqual([]);
  });

  it("fills no frame", async () => {
    const { h, ends } = page();
    await h.hello({}, false);
    await tells(h, true, { frameId: 7, documentId: "frame" });
    await settled(h);
    expect(executes()).toEqual([]);
    expect(ends()).toEqual([]);
  });

  it("delivers nothing once the site is paused meanwhile", async () => {
    const { h, ends } = page();
    h.fields.mockImplementation(async () => {
      await setPause(h, true);
      return "synthetic-secret";
    });
    await tells(h);
    await vi.waitFor(() => expect(ends()).toEqual([["registration-fill-stopped", "changed"]]));
    await settled(h);
    expect(executes()).toEqual([]);
  });

  it("does not try again after the page refused the fill", async () => {
    const { h, ends, status } = page();
    fake.state.executeReply = { ok: false, reason: "cancelled", detail: "field-changed" };
    await tells(h);
    await vi.waitFor(() => expect(ends()).toEqual([["registration-fill-stopped", "delivery"]]));
    expect(await status()).toMatchObject({ page: { reason: "registration-fill-stopped" } });
    await tells(h);
    await settled(h);
    expect(executes()).toHaveLength(1);
  });

  it("ends a one-time request on a page it filled, without asking the model", async () => {
    const { h, service, ends } = page();
    await tells(h);
    await vi.waitFor(() => expect(ends()).toHaveLength(1));
    const offer = async () =>
      v.parse(
        manualOfferResponseSchema,
        await h.login.handle({ version: 1, type: "login.manual.get", tabId: 1 }, popup),
      );
    const offered = await offer();
    if (!offered.ok) throw new Error("No page");
    fake.state.onReconnect = () => h.hello({}, false);
    await h.login.handle(
      {
        version: 1,
        type: "login.manual.start",
        requestId: "synthetic-request",
        document: offered.targets[0]!.document,
        scope: offered.targets[0]!.scope,
        connectionId,
        itemId,
      },
      popup,
    );
    await vi.waitFor(async () =>
      expect(await offer()).toMatchObject({ status: { reason: "registration-filled" } }),
    );
    expect(service.generate).not.toHaveBeenCalled();
  });
});
