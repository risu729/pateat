import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type DetailLink, type LocalSettings } from "@pateat/contracts";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, connectionId, itemId, snapshotId, target, recipe, userId, harness } =
  createRuntimeTestHarness(fake);

// A secret question's answer and a whole phone number go in without a link that the person
// confirmed, each once (ADR 0061 amendment of 2026-12-30). Synthetic values only.

type Options = NonNullable<Parameters<typeof harness>[1]>;
type Items = NonNullable<Options["extraItems"]>;
const QUESTION = "母親の旧姓は？";
const ANSWER = "synthetic-answer";
const NUMBER = "+819000001234";
const identityId = "80000000-0000-4000-8000-000000000003";
const secondId = "80000000-0000-4000-8000-000000000004";
const noteId = "80000000-0000-4000-8000-000000000005";
const phone = { id: "identity.phone", label: "Phone number", kind: "text" as const };
const own = (index: number) => `custom.${snapshotId}.${index}`;

const { completion: _unlearned, ...unlearned } = recipe;
const asking = (detail: "secret-answer" | "phone-number", changes: Record<string, unknown> = {}) =>
  parseLoginRecipe({
    ...unlearned,
    completion: [{ target: target("logout") }],
    handlers: [
      {
        kind: "detail",
        path: "/signin",
        fields: [{ detail, target: target("wanted") }],
        target: target("confirm"),
      },
    ],
    ...changes,
  });
const link = (
  detail: DetailLink["detail"],
  source: DetailLink["source"],
  question?: string,
): DetailLink => ({
  origin,
  provider: "bitwarden",
  server: "cloud-us",
  userId,
  itemId,
  detail,
  source,
  ...(question ? { question } : {}),
});

afterEach(() => {
  vi.useRealTimers();
  for (const listener of fake.state.removed.splice(0)) for (const tabId of [1, 2]) listener(tabId);
});
beforeEach(() => {
  vi.useFakeTimers();
  fake.state.storage = {};
  fake.state.session = {};
  fake.state.messages = [];
  fake.state.tabUrls = {};
  fake.state.pageUrl = `${origin}/signin`;
  fake.state.observedPath = "/signin";
  fake.state.onExecute = undefined;
  fake.state.executeReply = undefined;
  fake.state.present = new Set(["password", "login"]);
  fake.state.unusable = new Set();
  fake.state.gone = new Set();
  fake.state.extracted = {};
  fake.state.question = undefined;
});

const attempt = () =>
  (
    fake.state.storage["pateat.login-attempts.v5"] as
      | { state: string; outcome?: string }[]
      | undefined
  )?.[0];
async function until(check: () => boolean) {
  for (let spent = 0; !check(); spent += 100) {
    if (spent > 20_000) throw new Error("Condition not reached in fake time");
    // eslint-disable-next-line no-await-in-loop
    await vi.advanceTimersByTimeAsync(100);
  }
}
const signedIn = () => attempt()?.state === "authenticated";
const left = () => attempt()?.state === "watching" && attempt()?.outcome === "challenge";
const fills = () =>
  fake.state.messages.flatMap((entry) =>
    entry.type === "login.execute"
      ? (entry.values ?? []).filter((value) => value.slot === "detail")
      : [],
  );
/** What a press of each button shows next. */
const presses = (pages: Record<string, string[]>) => {
  fake.state.onExecute = async (message) => {
    const { step } = message["operation"] as { step: { kind: string; target?: { value: string } } };
    const next = step.kind === "click" && step.target && pages[step.target.value];
    if (!next) return;
    fake.state.present = new Set(next);
    if (next.includes("logout")) fake.state.observedPath = "/home";
  };
};
/** The site loads the page that asked again: it refused the value. */
async function refused(h: { hello: ReturnType<typeof harness>["hello"] }) {
  await until(() => fills().length === 1 && fake.state.present?.has("confirm") === true);
  await until(() => clicks() === 1);
  await h.hello({ documentId: "again" }, false);
  await until(left);
}
const clicks = () =>
  fake.state.messages.filter(
    (entry) =>
      entry.type === "login.execute" &&
      (entry as unknown as { operation: { step: { target?: { value: string } } } }).operation.step
        .target?.value === "confirm",
  ).length;
const accepting = { login: ["wanted", "confirm"], confirm: ["logout"] };
const refusing = { login: ["wanted", "confirm"], confirm: ["wanted", "confirm"] };

/** Another browser of the owner, which knows of a login only what the settings hold. */
function anotherBrowser() {
  for (const listener of fake.state.removed.splice(0)) listener(1);
  fake.state.storage = {};
  fake.state.session = {};
  fake.state.messages = [];
}

async function start(
  chosen: ReturnType<typeof asking>,
  options: Pick<Options, "custom" | "extraItems" | "username">,
  values: Record<string, string>,
  settings: Partial<LocalSettings> = {},
  from: Record<string, unknown> = {},
) {
  const report = vi.fn<(report: LoginReport) => void>();
  const h = harness(settings, {
    passkeys: async () => ({ passkey: false, discoverable: false }),
    report,
    ...options,
  });
  h.fields.mockImplementation(
    async ({ fieldId, account }) =>
      values[`${account.itemId} ${fieldId}`] ?? values[fieldId] ?? "synthetic-secret",
  );
  h.recipes.recipe.mockResolvedValue(chosen);
  expect(await h.hello(from)).toEqual({ ok: true });
  const outcomes = () =>
    report.mock.calls.flatMap(([value]) =>
      value.type === "handler" ? [{ outcome: value.outcome, details: value.details }] : [],
    );
  const reads = () => h.fields.mock.calls.map(([request]) => request.fieldId);
  return { ...h, outcomes, reads };
}

describe("a secret question's answer from the login item's field named as the question", () => {
  const custom = (...names: string[]) => names.map((name) => ({ name, kind: "hidden" as const }));
  beforeEach(() => {
    fake.state.question = `秘密の質問：${QUESTION}`;
  });

  it("fills the hidden field, presses the button and keeps no link", async () => {
    presses(accepting);
    const h = await start(
      asking("secret-answer"),
      { custom: custom("Other", QUESTION) },
      { [own(1)]: ANSWER },
    );
    await until(signedIn);
    expect(fills()).toEqual([
      { slot: "detail", value: ANSWER, secret: "answer", question: { whole: QUESTION } },
    ]);
    expect(h.outcomes().map(({ outcome }) => outcome)).toEqual(["entered"]);
    expect(h.settings.settings.detailLinks ?? []).toEqual([]);
    expect(h.settings.settings.refusedDetailValues).toBeUndefined();
  });

  it.each([
    ["a field named as part of the question", custom("旧姓は")],
    ["a field named as any question's label", custom("秘密の質問")],
    ["two fields named as the question", custom(QUESTION, "母親の旧姓は")],
  ])("fills nothing from %s, and names the missing detail at once", async (_name, fields) => {
    presses(accepting);
    const h = await start(asking("secret-answer"), { custom: fields }, {});
    await until(left);
    expect(fills()).toEqual([]);
    expect(h.reads()).not.toContain(own(0));
    expect(h.outcomes()).toEqual([{ outcome: "detail-unlinked", details: ["secret-answer"] }]);
  });

  it("never reads another item's field of that name", async () => {
    presses(accepting);
    const h = await start(
      asking("secret-answer"),
      { extraItems: [{ id: identityId, builtin: [phone], custom: custom(QUESTION) }] },
      {},
    );
    await until(left);
    expect(fills()).toEqual([]);
    expect(h.reads()).not.toContain(own(0));
  });

  it("takes the person's confirmed link before a field named as the question", async () => {
    presses(accepting);
    await start(
      asking("secret-answer"),
      { custom: custom("Mother", QUESTION) },
      { [own(0)]: "linked-answer", [own(1)]: ANSWER },
      {
        detailLinks: [
          link("secret-answer", { itemId, field: { custom: "Mother" } }, "母親の旧姓は"),
        ],
      },
    );
    await until(signedIn);
    expect(fills()).toMatchObject([{ value: "linked-answer" }]);
  });

  it("sends a refused answer never again, from another browser either, until the item changes", async () => {
    presses(refusing);
    const options = { custom: custom("Other", QUESTION) };
    const values = { [own(1)]: ANSWER };
    const h = await start(asking("secret-answer"), options, values);
    await refused(h);
    expect(fills()).toHaveLength(1);
    expect(h.outcomes()).toEqual([
      { outcome: "entered", details: undefined },
      { outcome: "detail-forgotten", details: undefined },
      { outcome: "shown-again", details: ["secret-answer"] },
    ]);
    const kept = h.settings.settings.refusedDetailValues;
    expect(kept).toMatchObject([
      { origin, userId, itemId, detail: "secret-answer", source: { itemId, field: 1 } },
    ]);
    // Neither the answer nor the question leaves the device.
    expect(JSON.stringify(h.settings.settings)).not.toContain(ANSWER);
    expect(JSON.stringify(kept)).not.toContain("旧姓");

    // Another browser of the owner knows it from the synced settings alone.
    const again = async (refusedDetailValues: typeof kept) => {
      for (const listener of fake.state.removed.splice(0)) listener(1);
      fake.state.storage = {};
      fake.state.session = {};
      fake.state.messages = [];
      fake.state.present = new Set(["password", "login"]);
      presses(accepting);
      return start(asking("secret-answer"), options, values, {
        refusedDetailValues: refusedDetailValues!,
      });
    };
    const second = await again(kept);
    await until(left);
    expect(fills()).toEqual([]);
    expect(second.reads()).not.toContain(own(1));
    expect(second.outcomes()).toEqual([{ outcome: "detail-unlinked", details: ["secret-answer"] }]);
    // The item was saved since: its field may hold another answer.
    await again(
      kept!.map((entry) => ({
        ...entry,
        source: { ...entry.source, revisionDate: "2020-01-01T00:00:00.000Z" },
      })),
    );
    await until(signedIn);
    expect(fills()).toHaveLength(1);
  });

  it("removes a confirmed link the site refuses, and does not send its value by the name", async () => {
    presses(refusing);
    const options = { custom: custom(QUESTION) };
    const h = await start(
      asking("secret-answer"),
      options,
      { [own(0)]: ANSWER },
      { detailLinks: [link("secret-answer", { itemId, field: { custom: QUESTION } })] },
    );
    await refused(h);
    expect(h.settings.settings.detailLinks).toEqual([]);
    expect(h.settings.settings.refusedDetailValues).toMatchObject([{ source: { field: 0 } }]);
    fake.state.messages = [];
    fake.state.present = new Set(["password", "login"]);
    for (const listener of fake.state.removed.splice(0)) listener(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await h.hello({ documentId: "later" })).toEqual({ ok: true });
    await until(() => h.outcomes().at(-1)?.outcome === "detail-unlinked");
    expect(fills()).toEqual([]);
  });

  it("keeps a refusal that could not be written in this browser, and writes it later", async () => {
    presses(refusing);
    const options = { custom: custom(QUESTION) };
    const h = await start(asking("secret-answer"), options, { [own(0)]: ANSWER });
    const write = h.store.update.getMockImplementation()!;
    h.store.update.mockRejectedValue(new Error("synthetic storage failure"));
    await refused(h);
    expect(h.outcomes().map(({ outcome }) => outcome)).toContain("detail-kept");
    expect(h.settings.settings.refusedDetailValues).toBeUndefined();
    h.store.update.mockImplementation(write);
    fake.state.messages = [];
    fake.state.present = new Set(["password", "login"]);
    for (const listener of fake.state.removed.splice(0)) listener(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await h.hello({ documentId: "later" })).toEqual({ ok: true });
    await until(() => h.outcomes().at(-1)?.outcome === "detail-unlinked");
    expect(fills()).toEqual([]);
    // The person answers, and the write is tried again as that login ends.
    fake.state.present = new Set(["logout"]);
    fake.state.observedPath = "/home";
    fake.state.pageUrl = `${origin}/home`;
    await h.hello({ documentId: "home" }, false);
    await until(() => h.settings.settings.refusedDetailValues?.length === 1);
  });

  it("refuses the answer too when its page stays as it was after the press", async () => {
    presses(refusing);
    const h = await start(
      asking("secret-answer"),
      { custom: custom(QUESTION) },
      { [own(0)]: ANSWER },
    );
    await until(() => clicks() === 1);
    // A page that answers in place may take a while: the press is waited for.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(h.settings.settings.refusedDetailValues).toBeUndefined();
    await vi.advanceTimersByTimeAsync(70_000);
    expect(left()).toBe(true);
    expect(clicks()).toBe(1);
    expect(h.outcomes().at(-1)).toEqual({ outcome: "shown-again", details: ["secret-answer"] });
    expect(h.settings.settings.refusedDetailValues).toHaveLength(1);
  });

  it("does not take the item's next question for a refusal of the first answer", async () => {
    presses(refusing);
    const h = await start(
      asking("secret-answer"),
      { custom: custom(QUESTION, "はじめて飼ったペットは？") },
      { [own(0)]: ANSWER, [own(1)]: "synthetic-pet" },
    );
    await until(() => clicks() === 1);
    fake.state.question = "はじめて飼ったペットは？";
    await h.hello({ documentId: "again" }, false);
    await until(left);
    expect(fills()).toMatchObject([{ value: ANSWER }]);
    expect(h.outcomes().map(({ outcome }) => outcome)).toEqual(["entered", "shown-again"]);
    expect(h.settings.settings.refusedDetailValues).toBeUndefined();
  });

  it.each([
    ["a heading above it", "メールアドレス", `メールアドレスの確認\n${QUESTION}`],
    ["the answer's own label", "秘密の質問のこたえ", `秘密の質問のこたえ：${QUESTION}`],
  ])("refuses the answer though a field is named as %s", async (_name, name, shown) => {
    fake.state.question = shown;
    presses(refusing);
    const h = await start(
      asking("secret-answer"),
      { custom: custom(name, QUESTION) },
      { [own(1)]: ANSWER },
    );
    await refused(h);
    expect(fills()).toMatchObject([{ value: ANSWER }]);
    expect(h.outcomes().map(({ outcome }) => outcome)).toContain("detail-forgotten");
    expect(h.settings.settings.refusedDetailValues).toMatchObject([{ source: { field: 1 } }]);
  });

  it.each([
    ["named as the question", QUESTION],
    ["named as a part of it", "母親の旧"],
  ])("removes a refused link to a field %s below such a heading", async (_name, name) => {
    fake.state.question = `メールアドレスの確認\n秘密のこたえ：${QUESTION}`;
    presses(refusing);
    const h = await start(
      asking("secret-answer"),
      { custom: custom("メールアドレス", "秘密のこたえ", name) },
      { [own(2)]: ANSWER },
      { detailLinks: [link("secret-answer", { itemId, field: { custom: name } })] },
    );
    await refused(h);
    expect(fills()).toMatchObject([{ value: ANSWER }]);
    expect(h.settings.settings.detailLinks).toEqual([]);
    expect(h.settings.settings.refusedDetailValues).toMatchObject([{ source: { field: 2 } }]);
  });

  it("lifts the refusal of a field the person fills from the popup, once signed in", async () => {
    presses(accepting);
    const refusedField = {
      ...link("secret-answer", { itemId, field: { custom: QUESTION } }),
      detail: "secret-answer" as const,
      source: { itemId, field: 0 },
      refusedAt: "2026-12-30T06:04:00.000Z",
    };
    const h = await start(
      asking("secret-answer"),
      { custom: custom(QUESTION) },
      { [own(0)]: ANSWER },
      { refusedDetailValues: [refusedField] },
    );
    await until(left);
    expect(fills()).toEqual([]);
    const popup = {
      id: "synthetic-extension",
      url: "chrome-extension://synthetic-extension/popup.html",
    } as never;
    expect(
      await h.login.handle(
        {
          version: 1,
          type: "login.detail.fill",
          tabId: 1,
          documentId: "synthetic-document",
          detail: "secret-answer",
          connectionId,
          itemId,
          fieldId: own(0),
        },
        popup,
      ),
    ).toEqual({ ok: true, pressed: true });
    fake.state.present = new Set(["logout"]);
    fake.state.observedPath = "/home";
    fake.state.pageUrl = `${origin}/home`;
    await h.hello({ documentId: "home" }, false);
    await until(signedIn);
    await until(() => (h.settings.settings.detailLinks ?? []).length === 1);
    expect(h.settings.settings.refusedDetailValues).toBeUndefined();
  });
});

describe("a whole phone number without a link", () => {
  const identity = (id = identityId): Items[number] => ({ id, builtin: [phone], custom: [] });
  const PHONE = { name: "電話番号", kind: "text" as const };

  it("fills the login item's own phone field, and reads no identity", async () => {
    presses(accepting);
    const h = await start(
      asking("phone-number"),
      { custom: [PHONE], extraItems: [identity()] },
      { [own(0)]: "090-0000-1234", "identity.phone": "080-0000-9999" },
    );
    await until(signedIn);
    expect(fills()).toEqual([{ slot: "detail", value: NUMBER, secret: "phone-number" }]);
    expect(h.reads()).not.toContain("identity.phone");
    expect(h.settings.settings.detailLinks ?? []).toEqual([]);
  });

  it("fills the identity's number when the login item has none", async () => {
    presses(accepting);
    await start(
      asking("phone-number"),
      { extraItems: [identity()] },
      { "identity.phone": "+81 90-0000-1234" },
    );
    await until(signedIn);
    expect(fills()).toMatchObject([{ value: NUMBER }]);
  });

  it.each([
    [
      "two identities that hold different numbers",
      { extraItems: [identity(), identity(secondId)] },
      {
        [`${identityId} identity.phone`]: "090-0000-1234",
        [`${secondId} identity.phone`]: "090-0000-5678",
      },
    ],
    [
      "a phone field with only four digits",
      { custom: [{ name: "電話番号下4桁", kind: "text" as const }] },
      { [own(0)]: "1234" },
    ],
    ["no field", {}, {}],
    [
      "a secure note",
      {
        extraItems: [
          {
            id: noteId,
            builtin: [{ id: "notes", label: "Notes", kind: "text" as const }],
            custom: [PHONE],
          },
        ],
      },
      { [own(0)]: "090-0000-1234" },
    ],
  ] satisfies [string, Pick<Options, "custom" | "extraItems">, Record<string, string>][])(
    "fills nothing from %s, and names the missing detail at once",
    async (_name, options, values) => {
      presses(accepting);
      const h = await start(asking("phone-number"), options, values);
      await until(left);
      expect(fills()).toEqual([]);
      expect(h.outcomes()).toEqual([{ outcome: "detail-unlinked", details: ["phone-number"] }]);
    },
  );

  /** A login whose site asks for the number between the username and the password. */
  function numberBeforePassword(
    passwordPath: string,
    afterLogin = ["logout"],
    changes: Record<string, unknown> = {},
  ) {
    const steps = [
      { kind: "fill", path: "/signin", fields: [{ slot: "username", target: target("user") }] },
      { kind: "click", path: "/signin", target: target("next"), purpose: "advance" },
      {
        kind: "fill",
        path: passwordPath,
        fields: [{ slot: "password", target: target("password") }],
      },
      { kind: "click", path: passwordPath, target: target("login"), purpose: "submit" },
    ];
    fake.state.present = new Set(["user", "next"]);
    presses({
      next: ["wanted", "confirm"],
      confirm: ["password", "login"],
      login: afterLogin,
    });
    const press = fake.state.onExecute!;
    fake.state.onExecute = async (message, tabId) => {
      await press(message, tabId);
      if (clicks() > 0 && fake.state.observedPath === "/signin")
        fake.state.observedPath = passwordPath;
    };
    fake.state.observedPath = "/signin";
    return asking("phone-number", {
      slots: ["username", "password"],
      steps,
      maxSubmissions: 3,
      ...changes,
    });
  }
  const sent = () =>
    fake.state.messages.flatMap((entry) =>
      entry.type === "login.execute" ? (entry.values ?? []).map(({ slot }) => slot) : [],
    );
  const account = { username: true, extraItems: [identity()] };
  const number = { "identity.phone": "090-0000-1234" };

  it.each([
    ["on another path", "/password"],
    ["on the same path", "/signin"],
  ])("goes on with the password after it: %s", async (_name, passwordPath) => {
    await start(numberBeforePassword(passwordPath), account, number);
    await until(signedIn);
    expect(sent()).toEqual(["username", "detail", "password"]);
  });

  it.each<[string, DetailLink[]]>([
    ["without a link", []],
    ["from a link", [link("phone-number", { itemId: identityId, field: "identity.phone" })]],
  ])("sends an accepted number again after a wrong password, %s", async (_name, detailLinks) => {
    const rejection = { rejection: target("rejected") };
    const wrong = ["user", "next", "rejected"];
    const h = await start(numberBeforePassword("/password", wrong, rejection), account, number, {
      detailLinks,
    });
    await until(() => (attempt() as { failureShown?: true } | undefined)?.failureShown === true);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(sent()).toEqual(["username", "detail", "password"]);
    // The site took the number: only the password was refused.
    expect(h.outcomes().map(({ outcome }) => outcome)).toEqual(["entered"]);
    expect(h.settings.settings.refusedDetailValues).toBeUndefined();
    expect(h.settings.settings.detailLinks ?? []).toEqual(detailLinks);
    // Asked again once the person went on, in a new document, it was not refused either.
    fake.state.present = new Set(["wanted", "confirm"]);
    fake.state.observedPath = "/signin";
    await h.hello({ documentId: "again" }, false);
    await vi.advanceTimersByTimeAsync(10_000);
    expect(h.settings.settings.refusedDetailValues).toBeUndefined();
    expect(h.settings.settings.detailLinks ?? []).toEqual(detailLinks);

    const { settings } = h.settings;
    anotherBrowser();
    await start(numberBeforePassword("/password"), account, number, {
      detailLinks: settings.detailLinks!,
    });
    await until(signedIn);
    expect(sent()).toEqual(["username", "detail", "password"]);
  });

  it("refuses the number when the failure shows right after it", async () => {
    const rejection = { rejection: target("rejected") };
    presses({ login: ["wanted", "confirm"], confirm: ["rejected"] });
    const h = await start(asking("phone-number", rejection), account, number);
    await until(() => h.settings.settings.refusedDetailValues?.length === 1);
    expect(h.outcomes().map(({ outcome }) => outcome)).toEqual(["entered", "detail-forgotten"]);
  });

  it("sends a refused number never again, from another browser either", async () => {
    presses(refusing);
    const options = { extraItems: [identity()] };
    const values = { "identity.phone": "090-0000-1234" };
    const h = await start(asking("phone-number"), options, values);
    await refused(h);
    expect(fills()).toHaveLength(1);
    const { refusedDetailValues } = h.settings.settings;
    expect(refusedDetailValues).toMatchObject([
      { detail: "phone-number", source: { itemId: identityId, field: "identity.phone" } },
    ]);
    expect(JSON.stringify(h.settings.settings)).not.toMatch(/0000-?1234/u);
    for (const listener of fake.state.removed.splice(0)) listener(1);
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.messages = [];
    fake.state.present = new Set(["password", "login"]);
    presses(accepting);
    await start(asking("phone-number"), options, values, {
      refusedDetailValues: refusedDetailValues!,
    });
    await until(left);
    expect(fills()).toEqual([]);
  });

  it("leaves a page whose input takes the number in no form to the person", async () => {
    presses(accepting);
    fake.state.executeReply = undefined;
    const press = fake.state.onExecute!;
    fake.state.onExecute = async (message, tabId) => {
      const { step } = message["operation"] as { step: { kind: string } };
      if (step.kind === "fill" && fake.state.present?.has("wanted"))
        fake.state.executeReply = {
          ok: false,
          reason: "value-mismatch",
          detail: "phone-country",
          mutation: "none",
        } as never;
      return press(message, tabId);
    };
    const h = await start(
      asking("phone-number"),
      { extraItems: [identity()] },
      { "identity.phone": "090-0000-1234" },
    );
    await until(left);
    expect(h.outcomes()).toContainEqual({ outcome: "detail-unfit", details: ["phone-number"] });
    expect(h.settings.settings.refusedDetailValues).toBeUndefined();
  });
});

describe("a value refused in a private window", () => {
  const extraItems: Items = [{ id: identityId, builtin: [phone], custom: [] }];
  const privately = { tab: { id: 1, incognito: true } };

  it.each<[string, DetailLink[]]>([
    ["without a link", []],
    ["from a link", [link("phone-number", { itemId: identityId, field: "identity.phone" })]],
  ])("is kept in this browser session alone, %s", async (_name, detailLinks) => {
    presses(refusing);
    const h = await start(
      asking("phone-number"),
      { extraItems },
      { "identity.phone": "090-0000-1234" },
      { detailLinks },
      privately,
    );
    const { revision } = h.settings;
    await until(() => clicks() === 1);
    await h.hello({ ...privately, documentId: "again" }, false);
    await until(left);
    expect(h.outcomes().map(({ outcome }) => outcome)).toEqual([
      "entered",
      "detail-kept",
      "shown-again",
    ]);
    // A later login, in a normal window too, does not send it again, nor sync it as it ends.
    fake.state.messages = [];
    fake.state.present = new Set(["password", "login"]);
    for (const listener of fake.state.removed.splice(0)) listener(1);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(await h.hello({ documentId: "later" })).toEqual({ ok: true });
    await until(() => h.outcomes().at(-1)?.outcome === "detail-unlinked");
    expect(fills()).toEqual([]);
    fake.state.present = new Set(["logout"]);
    fake.state.observedPath = "/home";
    fake.state.pageUrl = `${origin}/home`;
    await h.hello({ documentId: "home" }, false);
    await until(signedIn);
    await vi.advanceTimersByTimeAsync(1_000);
    expect(h.settings.settings.refusedDetailValues).toBeUndefined();
    expect(h.settings.settings.detailLinks ?? []).toEqual(detailLinks);
    expect(h.settings.revision).toBe(revision);
  });
});
