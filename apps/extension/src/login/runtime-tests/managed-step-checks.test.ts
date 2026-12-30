import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  handlerStartSteps,
  holdsOrigin,
  parseLoginRecipe,
  type LoginAttemptMetadata,
  type LoginChooserRecipe,
  type LoginStep,
} from "@pateat/contracts";
import { login as managedItem } from "../../vault/__fixtures__/recludat";
import type { CodeWaits } from "../../service/code-waits";
import { handlerReadiness } from "../wire";
import { snapshotOf } from "./managed-host";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
const { createRecludatLogin, HELD_MS } = await import("../../vault/recludat-login");
const { createRuntimeTestHarness } = await import("./harness");
const { createHeldFixture } = await import("./managed-held-fixture");

const tools = createRuntimeTestHarness(fake);
const { origin, recipe, target, sender } = tools;
const {
  fixture: unnamed,
  loginItem,
  recorded,
  sent,
  ask,
  pageAsks,
  reset,
} = createHeldFixture(fake, tools, createRecludatLogin);

type Fixture = ReturnType<typeof unnamed>;
const [before, after] = [snapshotOf(1), snapshotOf(2)];

/** The username that a vault of this generation has. */
const person = (snapshotId: string) => `person-${snapshotId.at(-1)}@example.com`;
/** A login whose vault gives values that name the generation they were read from. */
function fixture(...args: Parameters<typeof unnamed>) {
  const h = unnamed(...args);
  h.vault.field.mockImplementation(async ({ snapshotId }, _id, slot) => {
    const digit = snapshotId.at(-1);
    if (slot === "login.totp-code") {
      const validUntilMs = (Math.floor(Date.now() / 30_000) + 1) * 30_000;
      return { kind: "otp", value: `00000${digit}`, validUntilMs, period: 30 };
    }
    if (slot === "identity.phone") return { kind: "text", value: `+81 90-0000-000${digit}` };
    if (slot === "login.username") return { kind: "text", value: person(snapshotId) };
    return { kind: "text", value: `${slot} ${snapshotId}` };
  });
  h.vault.usernames.mockImplementation(async ({ snapshotId }, ids) =>
    ids.map(() => ({ kind: "text", value: `login.username ${snapshotId}` })),
  );
  return h;
}
/** Runs `event` once, right after the login was given the value of `fieldId` while `due`. */
function afterValue(h: Fixture, fieldId: string, event: () => void, due = () => true) {
  let done = false;
  h.fields.mockImplementation(async (request, scope) => {
    const value = await h.managed.fields(request, scope);
    if (!done && request.fieldId === fieldId && due()) {
      done = true;
      event();
    }
    return value;
  });
}
/** Whether the step in flight is of this kind and its intent is recorded. */
const intended = (kind: "fill" | "click") => () => {
  const [attempt] = recorded();
  return (
    ["executing", "submit-intent"].includes(String(attempt?.["state"])) &&
    attempt?.["mutationIntent"] === true &&
    attempt["operationKind"] === kind
  );
};
const ends = (attempt: Record<string, unknown>) =>
  vi.waitFor(() => expect(recorded()).toMatchObject([attempt]), { timeout: 60_000 });
const typed = () =>
  sent().flatMap(({ values = [] }) => values.map(({ slot, value }) => [slot, value]));
const clicked = () =>
  sent().flatMap((message) => {
    const { step } = (message as unknown as { operation: { step: LoginStep } }).operation;
    return step.kind === "click" ? [step.target.value] : [];
  });

/** The person turns the account off, as the settings page saves it. */
const turnOff = (h: Fixture) => {
  h.settings.settings.accountPolicies = [];
  h.settings.revision += 1;
};

beforeEach(reset);
afterEach(() => {
  reset();
  fake.state.onAwait = undefined;
  fake.state.destinations = new Set();
  fake.state.destinationOption = { ok: true, recipient: "unknown" };
  for (const listener of fake.state.removed.splice(0)) listener(1);
});

describe("a fill of a managed vault that changed since its last read", () => {
  it("is tried again when the vault refuses its values, with those of the new vault", async () => {
    const h = fixture();
    h.afterCheck(() => h.vault.change([loginItem()]), intended("fill"));
    await h.hello();
    await ends({ state: "authenticated", retries: 1 });
    expect(h.vault.field.mock.calls[0]![0].snapshotId).toBe(before);
    expect(h.vault.released).toEqual([
      { snapshotId: after, slot: "login.password" },
      { snapshotId: after, slot: "login.username" },
    ]);
    expect(typed()).toEqual([["password", `login.password ${after}`]]);
    expect(sent()[0]).toMatchObject({ account: { username: person(after) } });
    expect(clicked()).toEqual(["login"]);
  });

  it("is tried again when its values were read already, and sends none of those", async () => {
    const h = fixture();
    afterValue(h, "login.username", () => h.vault.change([loginItem()]));
    await h.hello();
    await ends({ state: "authenticated", retries: 1 });
    expect(h.vault.released.map(({ snapshotId }) => snapshotId)).toEqual([
      before,
      before,
      after,
      after,
    ]);
    expect(typed()).toEqual([["password", `login.password ${after}`]]);
  });

  it.each([
    ["30 seconds old is read anew first", HELD_MS, [after, after], 0],
    ["younger is refused by the vault", HELD_MS - 1_000, [before, after, after], 1],
  ])("whose held metadata is %s", async (_name, ms, asked, retries) => {
    const h = fixture();
    let waited = false;
    fake.state.onAwait = () => (waited = true);
    // After the last check before the fill is prepared.
    h.afterCheck(
      async () => {
        await new Promise((resolve) => setTimeout(resolve, ms));
        h.vault.change([loginItem()]);
      },
      () => waited,
    );
    await h.hello();
    await ends({ state: "authenticated", retries });
    expect(h.vault.field.mock.calls.map(([{ snapshotId }]) => snapshotId)).toEqual(asked);
    expect(typed()).toEqual([["password", `login.password ${after}`]]);
  });
});

describe("a press after the managed vault or the settings changed", () => {
  it.each([
    ["was deleted", []],
    ["no longer matches the page", [loginItem({ uris: [] })]],
  ])("is not sent once the item %s", async (_how, items) => {
    const credentialSent = vi.fn();
    const h = fixture(undefined, { credentialSent });
    const page = pageAsks(h, ({ kind }) => {
      if (kind === "fill") h.vault.change(items);
    });
    await h.hello();
    await ends({ state: "blocked", outcome: "policy-changed", submissions: 0 });
    // The held metadata still has the item, so only the read before delivery stops the press.
    expect(page).toEqual({ answers: [true], ran: ["fill"] });
    expect(sent()).toHaveLength(1);
    expect(clicked()).toEqual([]);
    expect(credentialSent).not.toHaveBeenCalled();
    expect(holdsOrigin(recorded()[0] as unknown as LoginAttemptMetadata)).toBe(false);
  });

  it("is not prepared once the account was turned off", async () => {
    const h = fixture();
    const page = pageAsks(h, ({ kind }) => {
      if (kind === "fill") turnOff(h);
    });
    await h.hello();
    await ends({ outcome: "policy-changed" });
    expect(page).toEqual({ answers: [true], ran: ["fill"] });
    expect(clicked()).toEqual([]);
  });
  it("is not sent once the account was turned off while it was prepared", async () => {
    const h = fixture();
    const page = pageAsks(h);
    h.afterCheck(() => turnOff(h), intended("click"));
    await h.hello();
    await ends({ outcome: "policy-changed" });
    expect(page).toEqual({ answers: [true], ran: ["fill"] });
    expect(clicked()).toEqual([]);
  });
});

describe("the page's question about a step that it was sent", () => {
  /** Runs `event` when the page was sent its first step of this kind. Counts vault reads. */
  function onStep(
    h: Fixture,
    kind: "fill" | "click",
    event: (asks: () => Promise<[answer: unknown, scans: number]>) => Promise<void>,
  ) {
    const over = Promise.withResolvers<void>();
    let done = false;
    fake.state.onExecute = async (message) => {
      if (done || (message["operation"] as { step: LoginStep }).step.kind !== kind) return;
      done = true;
      const asks = async (): Promise<[unknown, number]> => {
        const from = h.vault.scan.mock.calls.length;
        const answer = await ask(h, message);
        return [answer, h.vault.scan.mock.calls.length - from];
      };
      await event(asks).then(over.resolve, over.reject);
    };
    return over.promise;
  }
  const kinds = [["fill"], ["click"]] as const;

  it.each(kinds)("is answered once by the read before a %s was sent", async (kind) => {
    const h = fixture();
    const over = onStep(h, kind, async (asks) => {
      h.vault.change([]);
      expect(await asks()).toEqual([true, 0]);
      expect(await asks()).toEqual([false, 1]);
    });
    await h.hello();
    await over;
    await ends({ outcome: "policy-changed" });
  });

  it.each(kinds)("is answered by a new read when it asks late about a %s", async (kind) => {
    const h = fixture();
    const over = onStep(h, kind, async (asks) => {
      h.vault.change([]);
      await new Promise((resolve) => setTimeout(resolve, 1_001));
      expect(await asks()).toEqual([false, 1]);
    });
    await h.hello();
    await over;
    await ends({ outcome: "policy-changed" });
  });

  it("is never answered by the read for another step", async () => {
    const h = fixture();
    let sentAt = 0;
    // The page does not ask about the fill, so its read answered nothing yet.
    fake.state.onExecute = async () => void (sentAt ||= Date.now());
    const answers: unknown[] = [];
    h.afterCheck(async () => {
      expect(Date.now() - sentAt).toBeLessThan(1_000);
      h.vault.change([]);
      const scans = h.vault.scan.mock.calls.length;
      const [{ id: attemptId, operationId } = {}] = recorded();
      answers.push(await ask(h, { operation: { attemptId, operationId } }));
      answers.push(h.vault.scan.mock.calls.length - scans);
    }, intended("click"));
    await h.hello();
    await ends({ outcome: "policy-changed" });
    expect(answers).toEqual([false, 1]);
    expect(clicked()).toEqual([]);
  });

  it.each(kinds)("is refused once the account was turned off after a %s was sent", async (kind) => {
    const h = fixture();
    const over = onStep(h, kind, async (asks) => {
      turnOff(h);
      // The vault read still counts, so only the settings refuse it.
      expect(await asks()).toEqual([false, 0]);
    });
    await h.hello();
    await over;
    await ends({ outcome: "policy-changed" });
  });

  it.each([
    ["is allowed while the item is there", [loginItem()], true],
    ["is refused once the item is gone", [], false],
  ])("reads the vault anew after a failed read and %s", async (_how, items, answer) => {
    const h = fixture();
    const over = onStep(h, "fill", async (asks) => {
      h.vault.scan.mockRejectedValueOnce(new Error("unavailable"));
      await h.managed.metadata.catalog(structuredClone(h.settings));
      h.vault.change(items);
      expect(await asks()).toEqual([answer, 1]);
    });
    await h.hello();
    await over;
    await ends(answer ? { state: "authenticated" } : { outcome: "policy-changed" });
  });
});

/** Shows the page that each click leads to. */
const leads = (pages: Record<string, [path: string, ...present: string[]]>) => {
  fake.state.onExecute = async (message) => {
    const { step } = message["operation"] as { step: LoginStep };
    const next = step.kind === "click" ? pages[step.target.value] : undefined;
    if (!next) return;
    [fake.state.observedPath] = next;
    fake.state.present = new Set(next.slice(1));
  };
};
const { completion: _completion, ...unlearned } = recipe;
const home = [{ target: target("logout") }];
const noPasskey = async () => ({ passkey: false, discoverable: false });

describe("a press that is compared with a username of a managed vault", () => {
  /** What the page was given to compare the press with. */
  const compared = () => {
    const press = sent().at(-1) as unknown as Record<string, { username?: string } | undefined>;
    return (press["account"] ?? press["destination"] ?? press["list"])?.username;
  };
  /** Runs `event` once, right after the usernames of a list were read for its click. */
  const listed: { event?: (() => void) | undefined } = {};
  type Options = Parameters<typeof unnamed>;
  type Case = {
    live?: NonNullable<Options[1]>;
    settings?: NonNullable<Options[2]>;
    start(h: Fixture): Promise<unknown>;
    /** Whether the page that the press is on shows. */
    shown(): boolean;
    press: string;
    /** The username compared, where it is not the one of a single read. */
    username?: string;
  };

  const passkey: Case = {
    live: { passkeys: async () => ({ passkey: true, discoverable: false }) },
    async start(h) {
      const verify = target("verify");
      const used = parseLoginRecipe({
        ...unlearned,
        completion: home,
        handlers: [{ kind: "passkey", path: "/signin", target: verify }],
      });
      fake.state.present = new Set(["verify"]);
      leads({ verify: ["/home", "logout"] });
      h.recipes.recipe.mockResolvedValue(used);
      const handlers = handlerStartSteps(used).map(handlerReadiness);
      h.recipes.starts.mockResolvedValue([
        { path: "/signin", steps: [used.steps[0]!], handlers },
      ] as never);
      Object.assign(h.recipes, { handlers: async () => [used] });
      const start = { path: "/signin", handler: "passkey" };
      const type = "login.document.ready";
      return h.login.handle({ version: 1, type, token: "synthetic-token", start }, sender());
    },
    shown: () => true,
    press: "verify",
  };

  const waits: CodeWaits = {
    registerCodeWait: async ({ channel, kind }) => ({
      kind: "registered",
      handle: {
        id: "synthetic-wait",
        expires: Date.now() + 600_000,
        site: "login.example",
        channel,
        kind,
      },
    }),
    awaitCodeWait: () => new Promise(() => {}),
    ackCodeWait: async () => undefined,
    removeCodeWait: async () => false,
    removeLeftoverCodeWaits: async () => [],
  };
  const destination: Case = {
    live: { passkeys: noPasskey, codeWaits: waits },
    async start(h) {
      h.recipes.recipe.mockResolvedValue(
        parseLoginRecipe({
          ...unlearned,
          completion: home,
          handlers: [
            {
              kind: "code-destination",
              path: "/address",
              target: target("next"),
              channel: "email",
            },
            {
              kind: "sent-code",
              path: "/verify",
              field: target("code"),
              target: target("confirm"),
              channel: "email",
            },
          ],
        }),
      );
      fake.state.present = new Set(["password", "login"]);
      fake.state.destinations = new Set(["next"]);
      fake.state.destinationOption = { ok: true, channel: "email", recipient: "uncompared" };
      leads({ login: ["/address", "next"], next: ["/verify", "code", "confirm"] });
      return h.hello();
    },
    shown: () => fake.state.observedPath === "/address",
    press: "next",
  };

  const other = { by: "text" as const, value: "Sign in with another profile" };
  const list: Case = {
    settings: { bindings: [] },
    async start(h) {
      const chooser: LoginChooserRecipe = {
        version: 1,
        id: "gen-synthetic-chooser",
        revision: 1,
        origin,
        layout: "1000",
        chooser: { path: "/signin", other },
      };
      fake.state.present = new Set();
      h.recipes.recipe.mockResolvedValue(undefined);
      h.recipes.chooser.mockResolvedValue(chooser);
      h.recipes.starts.mockResolvedValue([{ path: "/signin", steps: [], list: [other] }]);
      return h.hello();
    },
    shown: () => true,
    press: "[account]",
    username: `login.username ${after}`,
  };

  function begin({ live, settings }: Case) {
    const h = fixture(
      undefined,
      {
        ...live,
        usernames: async (...args) => {
          const names = await h.managed.usernames(...args);
          if (listed.event && intended("click")()) {
            listed.event();
            listed.event = undefined;
          }
          return names;
        },
      },
      settings,
    );
    return h;
  }
  const cases: [string, Case][] = [
    ["of a login that started at a passkey handler", passkey],
    ["that has a code sent", destination],
    ["on an account list", list],
  ];
  afterEach(() => {
    listed.event = undefined;
  });

  it.each(cases)("takes the username from a new read of the vault, %s", async (_name, used) => {
    const h = begin(used);
    let waited = false;
    fake.state.onAwait = () => (waited ||= used.shown());
    // After the last check before the press is prepared, so what is held is of the old vault.
    h.afterCheck(
      () => h.vault.change([loginItem()]),
      () => waited,
    );
    expect(await used.start(h)).toEqual({ ok: true });
    await vi.waitFor(() => expect(clicked()).toContain(used.press));
    expect(compared()).toBe(used.username ?? person(after));
  });

  it.each(cases)("is not sent when the vault changed after it, %s", async (_name, used) => {
    const h = begin(used);
    const change = () => h.vault.change([loginItem()]);
    listed.event = change;
    afterValue(h, "login.username", change, intended("click"));
    expect(await used.start(h)).toEqual({ ok: true });
    await ends({ outcome: "policy-changed" });
    expect(h.vault.released.at(-1)).toEqual({ snapshotId: before, slot: "login.username" });
    expect(clicked()).not.toContain(used.press);
  });
});

describe("a later page's fill from a managed vault that changed since its last read", () => {
  const code = {
    slot: "totp",
    value: "000002",
    first: "login.username",
    last: "login.totp-code",
    handler: { kind: "totp", path: "/more", field: target("extra"), target: target("confirm") },
  };
  const phone = {
    slot: "detail",
    value: "0002",
    first: "identity.phone",
    last: "login.username",
    handler: {
      kind: "detail",
      path: "/more",
      fields: [{ detail: "phone-last-4", target: target("extra") }],
      target: target("confirm"),
    },
  };
  const identity = managedItem({
    id: "80000000-0000-4000-8000-000000000005",
    type: 4,
    username: false,
    password: false,
    totp: false,
    reprompt: false,
    uris: [],
    fields: [],
    credentials: [],
    filled: ["identity.phone"],
  });
  const items = () => [loginItem({ totp: true }), identity];

  it.each([
    ["a one-time code", "before its values were read", code, undefined],
    ["a one-time code", "between them", code, code.first],
    ["a one-time code", "after they were read", code, code.last],
    ["a detail", "before its values were read", phone, undefined],
    ["a detail", "between them", phone, phone.first],
    ["a detail", "after they were read", phone, phone.last],
  ])("sends %s of the new vault alone: changed %s", async (_what, _when, used, read) => {
    const h = fixture(items(), { passkeys: noPasskey });
    h.recipes.recipe.mockResolvedValue(
      parseLoginRecipe({ ...unlearned, completion: home, handlers: [used.handler] }),
    );
    fake.state.present = new Set(["password", "login"]);
    leads({ login: ["/more", "extra", "confirm"], confirm: ["/home", "logout"] });
    const due = () => fake.state.observedPath === "/more" && intended("fill")();
    let given = Infinity;
    const change = () => {
      given = h.vault.released.length;
      h.vault.change(items());
    };
    if (read) afterValue(h, read, change, due);
    else h.afterCheck(change, due);
    await h.hello();
    await ends({ state: "authenticated", retries: 1 });
    expect(typed()).toEqual([
      ["password", `login.password ${before}`],
      [used.slot, used.value],
    ]);
    const later = h.vault.released.slice(given);
    expect(new Set(later.map(({ slot }) => slot))).toEqual(new Set([used.first, used.last]));
    expect(new Set(later.map(({ snapshotId }) => snapshotId))).toEqual(new Set([after]));
  });

  it("takes one retry at most, however often the vault changes without harm", async () => {
    const h = fixture(items(), { passkeys: noPasskey });
    h.recipes.recipe.mockResolvedValue(
      parseLoginRecipe({ ...unlearned, completion: home, handlers: [code.handler] }),
    );
    fake.state.present = new Set(["password", "login"]);
    leads({ login: ["/more", "extra", "confirm"], confirm: ["/home", "logout"] });
    let changes = 0;
    const change = () => {
      changes += 1;
      h.vault.change(items());
    };
    // The vault changes at every wait for the page, so what is held before each fill is old.
    fake.state.onAwait = change;
    await h.hello();
    await ends({ state: "authenticated", retries: 1 });
    expect(changes).toBeGreaterThanOrEqual(4);
    expect(typed().map(([slot]) => slot)).toEqual(["password", "totp"]);
    expect(clicked()).toEqual(["login", "confirm"]);
  });
});
