import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe, type LocalSettings, type LoginStep } from "@pateat/contracts";
import type { Runtime } from "../runtime/state";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
// Each runtime the harness creates, so a test can read the values it still holds.
const runtimes = vi.hoisted(() => [] as Runtime[]);
vi.mock("../runtime/state", async (original) => {
  const actual = await original<typeof import("../runtime/state")>();
  return {
    ...actual,
    createRuntimeState: (...args: Parameters<typeof actual.createRuntimeState>) => {
      const rt = actual.createRuntimeState(...args);
      runtimes.push(rt);
      return rt;
    },
  };
});
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, sender, target, recipe, savedBinding, harness, realTime } =
  createRuntimeTestHarness(fake);

// Chosen characters of a secret (ADR 0091): the page asks the worker for the characters at
// the positions it names (`login.characters`), and the worker answers only the running
// operation's own document, once per field, only for a password or a Hidden field, and
// never after the step. Synthetic recipe; the harness's value is "synthetic-secret".
type Operation = { attemptId: string; operationId: string; step: LoginStep };

const recipeOf = (slot: string, fields: { slot: string; value: string }[] = []) =>
  parseLoginRecipe({
    version: 1,
    // The saved binding's recipe.
    id: recipe.id,
    revision: 1,
    origin,
    pageKind: "sign-in",
    slots: [...fields.map((field) => field.slot), slot],
    steps: [
      {
        kind: "fill",
        path: "/signin",
        fields: [
          ...fields.map((field) => ({ slot: field.slot, target: target(field.value) })),
          { slot, target: target("pw1"), characters: 3 },
        ],
      },
      { kind: "click", path: "/signin", target: target("login"), purpose: "submit" },
    ],
    completion: [{ target: target("authenticated") }],
    maxSubmissions: 1,
  });

const executed = () =>
  fake.state.messages.filter((entry) => entry.type === "login.execute") as unknown as {
    operation: Operation & { signInFill?: true };
    values: { slot: string; value: string }[];
  }[];
const attempts = () =>
  (fake.state.storage["pateat.login-attempts.v5"] ?? []) as { state: string; stepIndex: number }[];

/** The page's request for the characters of `slot` at `positions`, as the content script sends it. */
function ask(
  h: ReturnType<typeof harness>,
  operation: Operation,
  positions: number[],
  overrides: { request?: Record<string, unknown>; sender?: Record<string, unknown> } = {},
) {
  return h.login.handle(
    {
      version: 1,
      type: "login.characters",
      token: "synthetic-token",
      attemptId: operation.attemptId,
      operationId: operation.operationId,
      slot: operation.step.kind === "fill" ? operation.step.fields.at(-1)!.slot : "password",
      positions,
      ...overrides.request,
    },
    sender(overrides.sender),
  );
}

/** Starts a login whose fill asks the worker with `page` while the fill runs. */
async function started(
  page: (h: ReturnType<typeof harness>, operation: Operation) => Promise<void>,
  options: {
    slot?: string;
    settings?: Partial<LocalSettings>;
    live?: Parameters<typeof harness>[1];
    fields?: { slot: string; value: string }[];
  } = {},
) {
  const h = harness(options.settings ?? {}, options.live ?? {});
  h.recipes.recipe.mockResolvedValue(recipeOf(options.slot ?? "password", options.fields));
  let asked = false;
  fake.state.onExecute = async (message) => {
    const operation = message["operation"] as Operation;
    if (operation.step.kind !== "fill" || asked) return;
    asked = true;
    await page(h, operation);
  };
  expect(await h.hello()).toEqual({ ok: true });
  await vi.waitFor(() => expect(asked).toBe(true));
  return h;
}

beforeEach(() => {
  realTime();
  Object.assign(fake.state, {
    storage: {},
    session: {},
    badges: {},
    reconnects: [],
    onReconnect: undefined,
    messages: [],
    granted: true,
    pageUrl: `${origin}/signin`,
    observedPath: "/signin",
    present: undefined,
    onExecute: undefined,
    tabUrls: {},
    incognito: new Set(),
    observed: ["unique", "missing"],
    unusable: new Set(),
    disabled: new Set(),
    unobservable: new Set(),
    awaited: { ok: true },
    onAwait: undefined,
    executeReply: undefined,
    gone: new Set(),
    extracted: {},
    loaded: true,
  });
});
afterEach(() => {
  for (const listener of fake.state.removed.splice(0)) for (const tab of [1, 2]) listener(tab);
  fake.state.replaced.length = 0;
});

describe("the worker's answer to a page's chosen characters request (ADR 0091)", () => {
  it("sends the page no value, gives the characters at the positions once, and refuses a second request", async () => {
    const answers: unknown[] = [];
    await started(async (h, operation) => {
      answers.push(await ask(h, operation, [2, 5, 9]), await ask(h, operation, [2, 5, 9]));
    });
    expect(executed()[0]!.values).toEqual([{ slot: "password", value: "", secret: "password" }]);
    expect(answers).toEqual([{ ok: true, characters: ["y", "h", "c"] }, { ok: false }]);
  });

  it("refuses another token, attempt, operation or document, which use up nothing", async () => {
    const answers: unknown[] = [];
    await started(async (h, operation) => {
      for (const overrides of [
        { request: { token: "other-token" } },
        { request: { attemptId: "other-attempt" } },
        { request: { operationId: "other-operation" } },
        { sender: { documentId: "other-document" } },
        { sender: { frameId: 1 } },
      ])
        // eslint-disable-next-line no-await-in-loop
        answers.push(await ask(h, operation, [1, 3, 4], overrides));
      answers.push(await ask(h, operation, [1, 3, 4]));
    });
    expect(answers).toEqual([
      ...Array(5).fill({ ok: false }),
      { ok: true, characters: ["s", "n", "t"] },
    ]);
  });

  it("refuses positions of another count than the field's, and a slot the step does not fill", async () => {
    const answers: unknown[] = [];
    await started(async (h, operation) => {
      answers.push(
        await ask(h, operation, [2, 5]),
        await ask(h, operation, [2, 5, 9, 11]),
        await ask(h, operation, [2, 5, 9], { request: { slot: "username" } }),
      );
    });
    expect(answers).toEqual([{ ok: false }, { ok: false }, { ok: false }]);
  });

  it("drops the value once the step ended, and refuses a request then", async () => {
    let filling: Operation | undefined;
    let held: Map<string, string> | undefined;
    const h = await started(async (_h, operation) => {
      filling = operation;
      held = runtimes.at(-1)!.chosenSecrets.values().next().value?.values;
    });
    // The fill answered and the click ran.
    await vi.waitFor(() => expect(attempts()).toMatchObject([{ stepIndex: 1 }]));
    // The worker held the value while the page filled, and holds nothing once it answered.
    expect(held).toBeDefined();
    expect(held!.size).toBe(0);
    expect(runtimes.at(-1)!.chosenSecrets.size).toBe(0);
    expect(await ask(h, filling!, [2, 5, 9])).toEqual({ ok: false });
  });

  it.each([
    ["a Hidden field", "hidden", { ok: true, characters: ["y", "h", "c"] }],
    ["a text field", "text", { ok: false }],
  ] as const)("answers for %s only as a password's or Hidden field's", async (_, kind, answer) => {
    const answers: unknown[] = [];
    await started(
      async (h, operation) => {
        answers.push(await ask(h, operation, [2, 5, 9]));
      },
      {
        slot: "security-code",
        settings: {
          bindings: [
            { ...savedBinding, slots: [{ slot: "security-code", field: { custom: "Code" } }] },
          ],
        },
        live: { custom: [{ name: "Code", kind }] },
      },
    );
    expect(answers).toEqual([answer]);
  });

  it("leaves a sign-in fill's chosen characters field out, so its page gets no characters", async () => {
    const answers: unknown[] = [];
    await started(
      async (h, operation) => {
        answers.push(
          await ask(h, operation, [2, 5, 9], { request: { slot: "password" } }),
          await ask(h, operation, [2, 5, 9], { request: { slot: "username" } }),
        );
      },
      {
        fields: [{ slot: "username", value: "email" }],
        settings: {
          pagePermissionDefaults: {
            "sign-in": "fill",
            confirm: "fill",
            "personal-details": "fill",
          },
          bindings: [
            {
              ...savedBinding,
              slots: [
                { slot: "username", field: "username" },
                { slot: "password", field: "password" },
              ],
            },
          ],
        },
        live: { username: true },
      },
    );
    expect(executed()[0]!.operation).toMatchObject({
      signInFill: true,
      step: { fields: [{ slot: "username" }] },
    });
    expect(answers).toEqual([{ ok: false }, { ok: false }]);
  });
});
