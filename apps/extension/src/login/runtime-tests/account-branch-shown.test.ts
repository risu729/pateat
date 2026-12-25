import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  parseLoginRecipe,
  type LoginChooserRecipe,
  type LoginHandler,
  type LoginStep,
} from "@pateat/contracts";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, itemId, otherItemId, target, uriMatch, harness, liveDefault } =
  createRuntimeTestHarness(fake);

const id = "gen-synthetic-chooser";
const other = { by: "text" as const, value: "Use another account" };
const press = (value: string, purpose: "advance" | "submit"): LoginStep => ({
  kind: "click",
  path: "/signin",
  target: target(value),
  purpose,
});
const fill = (slot: string, value: string): LoginStep => ({
  kind: "fill",
  path: "/signin",
  fields: [{ slot, target: target(value) }],
  effect: "prepare",
});
const branch = (slot: string, ...steps: LoginStep[]) =>
  parseLoginRecipe({
    version: 1,
    id,
    revision: 1,
    origin,
    layout: "1000",
    pageKind: "sign-in",
    slots: [slot],
    steps,
    maxSubmissions: 1,
  });
const afterAccount = branch("password", fill("password", "password"), press("login", "submit"));
const afterOther = branch("username", fill("username", "email"), press("next", "advance"));
/** As Microsoft's list of accounts: its button, and the page after each of its clicks. */
const listed: LoginChooserRecipe = {
  version: 1,
  id,
  revision: 1,
  origin,
  layout: "1000",
  chooser: { path: "/signin", other, afterAccount, afterOther },
};

describe("the page after a list's account shown without the list (ADR 0028)", () => {
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.messages = [];
    fake.state.chosen = { ok: true, click: "entry" };
    fake.state.siteAccount = { ok: true, index: 1 };
  });
  afterEach(() => {
    fake.state.siteAccount = { ok: false };
    fake.state.awaitReply = undefined;
    fake.state.present = undefined;
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });
  const sent = (type: string) => fake.state.messages.filter((entry) => entry.type === type);
  const attempts = () => fake.state.storage["pateat.login-attempts.v5"];
  const executed = () =>
    sent("login.execute").map((entry) => {
      const { step } = (entry as unknown as { operation: { step: LoginStep } }).operation;
      if (step.kind === "fill") return step.fields.map((field) => field.target.value).join();
      return step.kind === "click" ? step.target.value : step.kind;
    });
  /** Shows `elements`, and the list where `list` is set. */
  const shows = (elements: string[], list = false) => {
    const shown = new Set(elements);
    fake.state.present = shown;
    fake.state.awaitReply = (readiness) => {
      const { targets, accounts } = readiness as unknown as {
        targets: { value: string }[];
        accounts?: true;
      };
      return { ok: accounts ? list : targets.every(({ value }) => shown.has(value)) };
    };
  };
  function page(
    settings: Parameters<typeof harness>[0] = {},
    items = [itemId, otherItemId],
    live: Parameters<typeof harness>[1] = {},
  ) {
    const reports: LoginReport[] = [];
    const h = harness(
      { siteDefaults: [], bindings: [], ...settings },
      {
        allowedOrigins: [],
        username: true,
        otherUsername: true,
        report: (entry) => reports.push(entry),
        uris: async () => ({
          ok: true,
          data: uriMatch({
            candidates: items.map((item) => ({
              itemId: item,
              matches: [{ uriIndex: 0, match: 0 as const }],
            })),
          }),
        }),
        ...live,
      },
    );
    h.recipes.recipe.mockResolvedValue(undefined);
    h.recipes.chooser.mockResolvedValue(listed);
    h.recipes.starts.mockResolvedValue([
      {
        path: "/signin",
        steps: [afterOther.steps[0]!],
        alone: [afterAccount.steps[0]!],
        list: [other],
      },
    ]);
    return { h, start: () => reports.find((entry) => entry.type === "start") };
  }

  it("logs in with the account the page names, without a click on the list", async () => {
    shows(["password", "login"]);
    const { h, start } = page();
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(executed()).toEqual(["password", "login"]));
    expect(sent("login.site.account")).toEqual([
      expect.objectContaining({ targets: [], beside: [target("password")] }),
    ]);
    expect(sent("login.choose")).toEqual([]);
    expect(attempts()).toMatchObject([
      { account: { itemId: otherItemId }, chooser: { click: "account-shown" }, layout: "1000" },
    ]);
    expect(start()).toMatchObject({ click: "account-shown", account: "site-value" });
  });

  it("asks where several accounts match and the page names none", async () => {
    fake.state.siteAccount = { ok: false, spent: true };
    shows(["password", "login"]);
    expect(await page().h.hello()).toEqual({ ok: false, reason: "account-ambiguous" });
    expect(attempts()).toBeUndefined();
  });

  it.each([
    ["the saved default", { siteDefaults: [liveDefault()] }, [itemId, otherItemId]],
    ["the only account", {}, [itemId]],
  ])("logs in with %s", async (_name, settings, items) => {
    shows(["password", "login"]);
    expect(await page(settings, items).h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(executed()).toEqual(["password", "login"]));
    expect(attempts()).toMatchObject([
      { account: { itemId }, chooser: { click: "account-shown" } },
    ]);
  });

  it("clicks on the list while it shows", async () => {
    shows(["password", "login"], true);
    await page({}, [itemId]).h.hello();
    await vi.waitFor(() => expect(attempts()).toMatchObject([{ chooser: { click: "entry" } }]));
  });

  it("starts on the other branch where the page asks for the account", async () => {
    shows(["email", "next", "password"]);
    await page({}, [itemId]).h.hello();
    await vi.waitFor(() =>
      expect(attempts()).toMatchObject([{ chooser: { click: "other-shown" } }]),
    );
  });

  it.each([
    ["at once for an item with a passkey", false, "key"],
    ["not before the click on a list that shows", true, "[account]"],
  ])("presses the passkey button %s", async (_name, list, first) => {
    const button: LoginHandler = { kind: "passkey", path: "/signin", target: target("key") };
    const passkeys = async () => ({ passkey: true, discoverable: true });
    shows(["password", "login", "key"], list);
    const { h } = page({}, [itemId], { passkeys });
    h.recipes.chooser.mockResolvedValue({
      ...listed,
      chooser: { ...listed.chooser, afterAccount: { ...afterAccount, handlers: [button] } },
    });
    await h.hello();
    await vi.waitFor(() => expect(executed()[0]).toBe(first));
  });

  it.each([
    ["starts at the later step of a form on the same path", [], { startStep: 2 }],
    ["starts nothing where that form's page is signed in", ["avatar"], undefined],
  ])("%s", async (_name, markers, started) => {
    const form = parseLoginRecipe({
      ...afterAccount,
      layout: "2000",
      slots: ["username", "password"],
      steps: [...afterOther.steps, ...afterAccount.steps],
      maxSubmissions: 2,
      completion: [{ target: target("avatar") }],
    });
    shows(["password", "login", ...markers]);
    const { h, start } = page({}, [itemId]);
    h.recipes.recipe.mockResolvedValue(form);
    Object.assign(h.recipes, { later: async () => [form] });
    await h.hello();
    if (!started) {
      expect(start()).toBeUndefined();
      return;
    }
    await vi.waitFor(() => expect(start()).toMatchObject(started));
    expect(start()).not.toHaveProperty("click");
  });

  it("types nothing after the person's own click on a list that lacks the account", async () => {
    const miss = {
      username: "email",
      entries: 1,
      masked: 0,
      sameDomain: 1,
      fits: 0,
      beside: 0,
      other: "none",
      continue: "none",
    };
    fake.state.chosen = { ok: true, click: "none", miss };
    shows([], true);
    const { h } = page({ siteDefaults: [liveDefault()] });
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() =>
      expect(attempts()).toMatchObject([{ state: "blocked", outcome: "account-not-listed" }]),
    );
    shows(["password", "login"]);
    expect(await h.hello()).toEqual({ ok: false, reason: "duplicate-document" });
    expect(executed()).toEqual([]);
  });
});
