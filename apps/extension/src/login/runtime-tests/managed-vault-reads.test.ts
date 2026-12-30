import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe } from "@pateat/contracts";
import { passkey } from "../../vault/__fixtures__/recludat";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
const { createRecludatLogin, HELD_MS } = await import("../../vault/recludat-login");
const { createRuntimeTestHarness } = await import("./harness");

const tools = createRuntimeTestHarness(fake);
const { origin, connectionId, itemId, userId, recipe, target } = tools;
const { createHeldFixture } = await import("./managed-held-fixture");
const { fixture, loginItem, recorded, sent, ask, pageAsks, reset } = createHeldFixture(
  fake,
  tools,
  createRecludatLogin,
);
type Live = NonNullable<Parameters<typeof fixture>[1]>;

describe("the reads of a managed vault in one login", () => {
  beforeEach(reset);
  afterEach(() => {
    for (const listener of fake.state.removed.splice(0)) listener(1);
  });

  it("reads the vault at the start, for each value and before each step is sent", async () => {
    const h = fixture();
    await h.hello();
    await vi.waitFor(() => expect(recorded()).toMatchObject([{ state: "authenticated" }]));
    // The password, and the username that the page is compared with.
    expect(h.vault.field.mock.calls.map(([, , slot]) => slot)).toEqual([
      "login.password",
      "login.username",
    ]);
    // The start, the fill and the press. Reading the page takes none.
    expect(h.vault.scan).toHaveBeenCalledTimes(3);
    expect(h.heldSettings).toHaveBeenCalledTimes(7);
  });

  it("reads it no more for a page that asks at once before it runs each step", async () => {
    const h = fixture();
    const page = pageAsks(h);
    await h.hello();
    await vi.waitFor(() => expect(recorded()).toMatchObject([{ state: "authenticated" }]));
    expect(page).toEqual({ answers: [true, true], ran: ["fill", "click"] });
    expect(h.vault.field).toHaveBeenCalledTimes(2);
    expect(h.vault.scan).toHaveBeenCalledTimes(3);
  });

  it.each([
    ["wait", { timeoutMs: 1_000 }],
    ["assert", {}],
  ])("reads it once for a step that does nothing but %s", async (kind, more) => {
    const h = fixture();
    const [fill, press] = recipe.steps;
    const step = { kind, path: "/signin", target: target("login"), present: true, ...more };
    h.recipes.recipe.mockResolvedValue(parseLoginRecipe({ ...recipe, steps: [fill, step, press] }));
    const page = pageAsks(h);
    const scans: number[] = [];
    const run = fake.state.onExecute!;
    fake.state.onExecute = async (...args) => {
      scans.push(h.vault.scan.mock.calls.length);
      await run(...args);
    };
    await h.hello();
    await vi.waitFor(() => expect(recorded()).toMatchObject([{ state: "authenticated" }]));
    expect(page).toEqual({ answers: [true, true, true], ran: ["fill", kind, "click"] });
    expect(scans).toEqual([2, 3, 4]);
    expect(h.vault.scan).toHaveBeenCalledTimes(4);
  });

  /**
   * A login whose page shows a CAPTCHA after the press, once it has read the page often: the
   * page's reading changes all the time, so each of its waits for the CAPTCHA ends at once.
   */
  async function waiting() {
    fake.state.present = new Set(["password", "login"]);
    fake.state.signs = {
      password: true,
      code: false,
      captcha: true,
      captchaUnsolved: true,
      invalid: false,
      alert: false,
    };
    let changes = 0;
    fake.state.pageChanges = () => (changes += 1);
    const h = fixture();
    await h.hello();
    const states = () => fake.state.messages.filter(({ type }) => type === "login.state").length;
    await vi.waitFor(() => expect(states()).toBeGreaterThan(20));
    return { ...h, states };
  }

  it("reads the vault only every 30 seconds while it waits for its page", async () => {
    const h = await waiting();
    const scans = h.vault.scan.mock.calls.length;
    const states = h.states();
    // The clock of these tests jumps from one timer to the next.
    await new Promise((resolve) => setTimeout(resolve, 4 * HELD_MS));
    expect(h.states() - states).toBeGreaterThan(100);
    const reads = h.vault.scan.mock.calls.length - scans;
    expect(reads).toBeGreaterThanOrEqual(3);
    expect(reads).toBeLessThanOrEqual(5);
  });

  it("ends a wait within 30 seconds once its item was removed", async () => {
    const h = await waiting();
    const from = Date.now();
    h.vault.change([]);
    await vi.waitFor(() => expect(recorded()).toMatchObject([{ outcome: "policy-changed" }]), {
      timeout: 2 * HELD_MS,
    });
    expect(Date.now() - from).toBeLessThan(HELD_MS + 2_000);
  });

  describe("beside other tabs", () => {
    const page = {
      document: { tabId: 2, frameId: 0, documentId: "other", origin },
      topDocumentId: "other",
      url: `${origin}/signin`,
      topUrl: `${origin}/signin`,
      incognito: false,
    };
    /** The client sends one request at a time, and each takes `takes` ms. */
    function slow(h: ReturnType<typeof fixture>, takes: number) {
      let running = 0;
      const request =
        <Args extends unknown[], T>(answer: (...args: Args) => Promise<T>) =>
        async (...args: Args) => {
          running += 1;
          expect(running).toBe(1);
          await new Promise((resolve) => setTimeout(resolve, takes));
          running -= 1;
          return answer(...args);
        };
      h.vault.scan.mockImplementation(request(h.vault.scan.getMockImplementation()!));
      h.vault.field.mockImplementation(request(h.vault.field.getMockImplementation()!));
      h.vault.usernames.mockImplementation(request(h.vault.usernames.getMockImplementation()!));
    }
    /** The clock of these tests jumps to the next timer, so this ends within a request. */
    const pass = (ms = 500) => new Promise((resolve) => setTimeout(resolve, ms));
    const get = async (h: ReturnType<typeof fixture>) => {
      const answer = await h.stored.handle({ version: 1, type: "settings.get" });
      const connection = answer.ok ? answer.catalog.connections[0] : undefined;
      expect(connection).toMatchObject({ state: "ready" });
      return connection!;
    };
    /** Another tab, which reads the settings with the vault and a value, three times. */
    async function tab(h: ReturnType<typeof fixture>) {
      for (let round = 0; round < 3; round += 1) {
        // eslint-disable-next-line no-await-in-loop
        const connection = await get(h);
        // eslint-disable-next-line no-await-in-loop
        const names = await h.managed.usernames([{ connection, itemId }], { page: () => page });
        expect(names).toEqual([`synthetic ${connectionId} ${itemId}`]);
      }
    }
    /** The page asks whether each step still holds before it runs it, as the real one does. */
    function authorizes(h: ReturnType<typeof fixture>) {
      const taken: number[] = [];
      fake.state.onExecute = async (message) => {
        const { expiresAt } = message["operation"] as { expiresAt: number };
        const from = Date.now();
        expect(await ask(h, message)).toBe(true);
        taken.push(Date.now() - from);
        expect(Date.now()).toBeLessThan(expiresAt);
      };
      return taken;
    }

    it.each([2_000, 6_000])(
      "signs in without a retry while eight tabs read a vault that takes %i ms for each request",
      async (takes) => {
        const h = fixture();
        slow(h, takes);
        const taken = authorizes(h);
        const others = Promise.all(Array.from({ length: 8 }, () => tab(h)));
        await h.hello();
        await vi.waitFor(
          () => expect(recorded()).toMatchObject([{ state: "authenticated", retries: 0 }]),
          { timeout: 900_000 },
        );
        expect(taken).toHaveLength(2);
        await others;
      },
    );

    it("types a one-time code soon after it was read, not after the values of eight tabs", async () => {
      const h = fixture([loginItem({ totp: true })]);
      const { completion: _completion, ...steps } = recipe;
      h.recipes.recipe.mockResolvedValue(
        parseLoginRecipe({
          ...steps,
          completion: [{ target: target("logout") }],
          handlers: [
            {
              kind: "totp",
              path: "/two-factor",
              field: target("app-code"),
              target: target("verify"),
            },
          ],
        }),
      );
      const answer = h.vault.field.getMockImplementation()!;
      let readAt = 0;
      h.vault.field.mockImplementation(async (...args) => {
        if (args[2] !== "login.totp-code") return answer(...args);
        readAt = Date.now();
        const validUntilMs = (Math.floor(readAt / 30_000) + 1) * 30_000;
        return { kind: "otp", value: "012345", validUntilMs, period: 30 };
      });
      slow(h, 2_000);
      fake.state.observedPath = "/signin";
      fake.state.present = new Set(["password", "login"]);
      const signedIn = new AbortController();
      let others: Promise<unknown> = Promise.resolve();
      const ages: number[] = [];
      fake.state.onExecute = async (message) => {
        const { operation, values } = message as unknown as {
          operation: { step: { target?: { value: string } } };
          values?: { slot: string }[];
        };
        if (values?.some(({ slot }) => slot === "totp")) ages.push(Date.now() - readAt);
        const pressed = operation.step.target?.value;
        if (pressed === "login") {
          fake.state.observedPath = "/two-factor";
          fake.state.present = new Set(["app-code", "verify"]);
          const busy = async () => {
            // eslint-disable-next-line no-await-in-loop
            while (!signedIn.signal.aborted) await tab(h);
          };
          others = Promise.all(Array.from({ length: 8 }, busy));
        } else if (pressed === "verify") {
          fake.state.observedPath = "/home";
          fake.state.present = new Set(["logout"]);
        }
      };
      try {
        await h.hello();
        await vi.waitFor(
          () => expect(recorded()).toMatchObject([{ state: "authenticated", retries: 0 }]),
          { timeout: 900_000 },
        );
      } finally {
        signedIn.abort();
        await others;
        fake.state.observedPath = "/signin";
      }
      // At most one value of another tab and one read of the metadata came in between.
      expect(ages).toHaveLength(1);
      expect(ages[0]).toBeLessThanOrEqual(6_500);
      expect(h.vault.field.mock.calls.map(([, , slot]) => slot).slice(-2)).toEqual([
        "login.username",
        "login.totp-code",
      ]);
    });

    it("lets tabs that ask for the settings together share a read of the vault", async () => {
      const h = fixture();
      slow(h, 2_000);
      const first = get(h);
      await pass();
      expect(h.vault.scan).toHaveBeenCalledTimes(1);
      await Promise.all([first, ...Array.from({ length: 8 }, () => get(h))]);
      expect(h.vault.scan).toHaveBeenCalledTimes(2);
    });

    it("reads a value while a save of the settings waits for the vault's metadata", async () => {
      const h = fixture();
      slow(h, 2_000);
      const connection = await get(h);
      const value = h.managed.usernames([{ connection, itemId }], { page: () => page });
      await pass();
      expect(h.vault.usernames).toHaveBeenCalledTimes(1);
      const saved = h.stored.handle({
        version: 1,
        type: "settings.save",
        expectedRevision: h.settings.revision,
        settings: structuredClone(h.settings.settings),
      });
      expect(await value).toEqual([`synthetic ${connectionId} ${itemId}`]);
      expect(await saved).toMatchObject({ ok: true });
    });

    it("lets the metadata wait for one value at most, and a value for one read of it", async () => {
      const h = fixture();
      slow(h, 2_000);
      const connection = await get(h);
      const order: string[] = [];
      const value = (name: string) =>
        h.managed
          .usernames([{ connection, itemId }], { page: () => page })
          .then(() => order.push(name));
      const metadata = (name: string) => get(h).then(() => order.push(name));
      const values = [value("value 1"), value("value 2"), value("value 3")];
      await pass();
      expect(h.vault.usernames).toHaveBeenCalledTimes(1);
      const again = metadata("metadata 1").then(() => metadata("metadata 2"));
      await Promise.all([...values, again]);
      expect(order).toEqual(["value 1", "metadata 1", "value 2", "metadata 2", "value 3"]);
    });

    it("takes a passkey request that ended out of the queue at once", async () => {
      const h = fixture();
      slow(h, 2_000);
      const connection = await get(h);
      const running = get(h);
      await pass();
      expect(h.vault.scan).toHaveBeenCalledTimes(2);
      const ended = new AbortController();
      const queued = h.managed.passkeys
        .usernames(connection, [itemId], ended.signal, {
          document: { tabId: 1, documentId: "document", origin },
          url: `${origin}/signin`,
          incognito: false,
          rpId: new URL(origin).hostname,
        } as Parameters<typeof h.managed.passkeys.usernames>[3])
        .catch(() => "refused");
      await pass(100);
      ended.abort();
      // Before the running read ends.
      expect(await Promise.race([queued, pass(100)])).toBe("refused");
      await running;
      expect(h.vault.usernames).not.toHaveBeenCalled();
      await get(h);
    });
  });

  describe("when it answers its page's own passkey request", () => {
    /** A login on the `passkey` route, and what its page's request is told. */
    function asked() {
      const h = fixture(
        [loginItem({ credentials: [{ ...passkey, rpId: new URL(origin).hostname }] })],
        {
          passkeys: async () => ({ passkey: true, discoverable: true }),
        },
      );
      const request = h.login.conditionalRequest({
        tabId: 1,
        origin,
        documentId: "synthetic-document",
        signal: new AbortController().signal,
      });
      return { ...h, request };
    }
    /** Whether the answer's intent is not recorded yet, though its login has started. */
    const beforeIntent = () => recorded()[0]?.["state"] === "ready";

    it("reads the vault for the request, at the start and once before the answer", async () => {
      const h = asked();
      const checked = vi.fn();
      h.afterCheck(() => checked(h.vault.scan.mock.calls.length), beforeIntent);
      expect(await h.hello()).toEqual({ ok: true });
      const decision = await h.request;
      expect(decision).toMatchObject({ kind: "answer", item: { connectionId, itemId } });
      expect(recorded()).toMatchObject([
        { route: "passkey", state: "submit-intent", submissions: 1 },
      ]);
      // The check before the intent uses the start's read; the one after it reads anew.
      expect(checked.mock.calls).toEqual([[2]]);
      expect(h.vault.scan).toHaveBeenCalledTimes(3);
      fake.state.present = new Set(["authenticated"]);
      if (decision.kind === "answer") decision.answered(true);
      await vi.waitFor(() => expect(recorded()).toMatchObject([{ state: "authenticated" }]));
      expect(sent()).toEqual([]);
    });

    it("reads no vault for whether the site asks every time while metadata is held", async () => {
      const h = fixture();
      await h.stored.handle({ version: 1, type: "settings.get" });
      const scans = h.vault.scan.mock.calls.length;
      const controller = new AbortController();
      const request = h.login.conditionalRequest({
        tabId: 1,
        origin,
        documentId: "synthetic-document",
        signal: controller.signal,
      });
      // The request then waits for the login of its page, which never starts here.
      await new Promise((resolve) => setTimeout(resolve, 100));
      controller.abort();
      await request;
      expect(h.heldSettings).toHaveBeenCalled();
      expect(h.vault.scan).toHaveBeenCalledTimes(scans);
    });

    it("stops without an answer when its item was deleted between the two checks", async () => {
      const h = asked();
      const deleted = vi.fn(() => h.vault.change([]));
      h.afterCheck(deleted, beforeIntent);
      await h.hello();
      expect(await h.request).toMatchObject({ kind: "delegate" });
      expect(deleted).toHaveBeenCalledOnce();
      await vi.waitFor(() => expect(recorded()).toMatchObject([{ outcome: "policy-changed" }]));
      expect(h.vault.scan).toHaveBeenCalledTimes(3);
      expect(sent()).toEqual([]);
    });
  });

  it("goes on with a vault that changed elsewhere before the step", async () => {
    const h = fixture();
    h.afterCheck(() => h.vault.change([loginItem(), loginItem({ id: userId, uris: [] })]));
    await h.hello();
    await vi.waitFor(() => expect(recorded()).toMatchObject([{ state: "authenticated" }]));
    expect(sent()).toHaveLength(2);
  });

  it.each([
    ["was deleted", []],
    ["no longer matches the page", [loginItem({ uris: [] })]],
  ])("types nothing once the item %s, though the held catalog has it", async (_how, items) => {
    const h = fixture();
    h.afterCheck(() => h.vault.change(items));
    await h.hello();
    await vi.waitFor(() => expect(recorded()).toMatchObject([{ outcome: "policy-changed" }]));
    expect(h.vault.released).toEqual([]);
    expect(sent()).toEqual([]);
  });

  it("reads the password again when the vault changed while it was read", async () => {
    const h = fixture();
    const answer = h.vault.field.getMockImplementation()!;
    h.vault.field.mockImplementationOnce(async (...args) => {
      h.vault.change([loginItem()]);
      return answer(...args);
    });
    await h.hello();
    await vi.waitFor(() => expect(recorded()).toMatchObject([{ state: "authenticated" }]));
    // What was read of the replaced vault is dropped before the page is asked to fill it.
    expect(h.vault.field.mock.calls.map(([, , slot]) => slot)).toEqual([
      "login.password",
      "login.username",
      "login.password",
      "login.username",
    ]);
    expect(sent()).toHaveLength(2);
  });

  it("asks the host anew once it refused a value, which may be a revocation", async () => {
    const h = fixture();
    h.vault.field.mockImplementationOnce(async () => {
      h.vault.scan.mockRejectedValue(new Error("revoked"));
      throw new Error("revoked");
    });
    await h.hello();
    await vi.waitFor(() => expect(recorded()).toMatchObject([{ outcome: "policy-changed" }]));
    expect(await h.managed.heldCatalog(structuredClone(h.settings))).toBeUndefined();
    expect(sent()).toEqual([]);
  });

  it("stops at a value that the host refuses though the vault is the same", async () => {
    const h = fixture();
    h.vault.field.mockRejectedValueOnce(new Error("refused"));
    await h.hello();
    await vi.waitFor(() => expect(recorded()).toMatchObject([{ outcome: "policy-changed" }]));
    expect(h.vault.field).toHaveBeenCalledTimes(1);
    expect(sent()).toEqual([]);
  });

  it("holds nothing before a read, after a failed one or for a launch that is not ready", async () => {
    const h = fixture();
    const held = () => h.managed.heldCatalog(structuredClone(h.settings));
    const read = () => h.managed.metadata.catalog(structuredClone(h.settings));
    expect(await held()).toBeUndefined();
    const catalog = await read();
    expect(await held()).toEqual(catalog);
    h.launch.ready = false;
    expect(await held()).toBeUndefined();
    h.launch.ready = true;
    expect(await held()).toEqual(catalog);
    h.vault.scan.mockRejectedValueOnce(new Error("revoked"));
    await read();
    expect(await held()).toBeUndefined();
    h.vault.change([]);
    expect(await read()).toMatchObject({ connections: [{ items: [] }] });
    expect(await held()).toMatchObject({ connections: [{ items: [] }] });
  });

  describe("before a login's first fill, with SSO and code waits on", () => {
    const sso = { name: "SSO", type: 0 as const, linkedId: null, code: false };
    const popup = {
      id: "synthetic-extension",
      url: "chrome-extension://synthetic-extension/popup.html",
    } as never;
    const offered = { connectionId, itemId, origin };
    const secondId = "80000000-0000-4000-8000-000000000002";
    const thirdId = "80000000-0000-4000-8000-000000000003";
    /** Time for a read to begin after an announcement, and an announcement after a read. */
    const later = () => new Promise((resolve) => setTimeout(resolve, 1_000));

    /** `held` off: a login runtime that is told of no held metadata. */
    function services(items = [loginItem()], { held = true, asks = false } = {}) {
      const describeSso = vi.fn<NonNullable<Live["sso"]>["describe"]>(async () => ({
        ok: false,
        reason: "sso-metadata-invalid",
      }));
      const registerCodeWait = vi.fn<NonNullable<Live["codeWaits"]>["registerCodeWait"]>(
        async () => ({ kind: "unavailable", reason: "no-site" }),
      );
      const h = fixture(
        items,
        {
          sso: { describe: describeSso, candidates: vi.fn(), validate: vi.fn() },
          codeWaits: {
            registerCodeWait,
            awaitCodeWait: vi.fn(),
            ackCodeWait: vi.fn(),
            removeCodeWait: vi.fn(async () => false),
            removeLeftoverCodeWaits: vi.fn(async () => []),
          },
          ...(held ? {} : { heldSettings: async () => undefined }),
        },
        asks ? { siteDefaults: [], bindings: [] } : {},
      );
      const scans = () => h.vault.scan.mock.calls.length;
      /** The reads of the metadata before the first value was read. */
      const before: number[] = [];
      const answer = h.vault.field.getMockImplementation()!;
      h.vault.field.mockImplementation(async (...args) => {
        before.push(scans());
        return answer(...args);
      });
      const choice = () =>
        h.login.handle({ version: 1, type: "login.choice.get", tabId: 1 }, popup);
      return { ...h, describeSso, registerCodeWait, scans, before, choice };
    }
    const signedIn = () =>
      vi.waitFor(() => expect(recorded()).toMatchObject([{ state: "authenticated" }]));

    it.each([
      // The offer of SSO and the start; then one before each of the two steps is sent.
      ["with held metadata", true, 2, 4],
      ["without any", false, 5, 12],
    ])("counts the reads of a login of an item without SSO %s", async (_n, held, first, all) => {
      const h = services(undefined, { held });
      expect(await h.hello()).toEqual({ ok: true });
      await signedIn();
      expect(h.before[0]).toBe(first);
      expect(h.scans()).toBe(all);
      expect(h.registerCodeWait).toHaveBeenCalled();
      expect(h.describeSso).not.toHaveBeenCalled();
    });

    it("looks a document up once, however often it announces itself", async () => {
      const h = services();
      expect(await h.hello({}, false)).toMatchObject({ reason: "form-not-ready", codes: {} });
      expect(h.scans()).toBe(1);
      await later();
      expect(await h.hello({}, false)).toMatchObject({ reason: "form-not-ready", codes: {} });
      expect(h.scans()).toBe(1);
      await later();
      // Its form is ready now: only the start reads the vault before the fill's values.
      expect(await h.hello()).toEqual({ ok: true });
      expect(h.scans()).toBe(2);
      await signedIn();
      expect(h.before[0]).toBe(2);
    });

    it("looks a new document up in a vault that was edited since the last read", async () => {
      const h = services();
      await h.hello({}, false);
      await later();
      h.vault.change([loginItem({ fields: [sso] })]);
      const answer = await h.hello({ documentId: "next-document" }, false);
      expect(answer).toMatchObject({ ok: false, reason: "sso-metadata-invalid" });
      expect(h.describeSso.mock.calls).toEqual([[offered]]);
      expect(h.scans()).toBe(2);
    });

    it("asks for an item's SSO methods only by a new read of the vault", async () => {
      const h = services([loginItem({ fields: [sso] })]);
      expect(await h.hello({}, false)).toMatchObject({ reason: "sso-metadata-invalid" });
      expect(h.describeSso).toHaveBeenCalledTimes(1);
      const scans = h.scans();
      await later();
      expect(await h.hello({}, false)).toMatchObject({ reason: "sso-metadata-invalid" });
      expect(h.describeSso).toHaveBeenCalledTimes(2);
      expect(h.scans()).toBe(scans + 1);
      // The held metadata still has the SSO method that the vault has no more.
      h.vault.change([loginItem()]);
      await later();
      expect(await h.hello({}, false)).toMatchObject({ reason: "form-not-ready" });
      expect(h.describeSso).toHaveBeenCalledTimes(2);
      expect(h.scans()).toBe(scans + 2);
    });

    it("lists the accounts of a page only from a new read of the vault", async () => {
      const several = (...ids: string[]) =>
        ids.map((id) => loginItem({ id, name: `Synthetic ${id}`, fields: [sso] }));
      const listed = (...ids: string[]) => ({
        ok: true,
        candidates: ids.map((id) => expect.objectContaining({ itemId: id })),
      });
      const h = services(several(itemId, secondId), { asks: true });
      await h.hello({}, false);
      expect(await h.choice()).toMatchObject(listed(itemId, secondId));
      await later();
      h.vault.change(several(itemId, secondId, thirdId));
      await h.hello({}, false);
      expect(await h.choice()).toMatchObject(listed(itemId, secondId, thirdId));
      await later();
      // Only one is left, so there is nothing to choose and its own methods are asked for.
      expect(h.describeSso).not.toHaveBeenCalled();
      h.vault.change(several(secondId));
      await h.hello({}, false);
      expect(h.describeSso.mock.calls).toEqual([[{ ...offered, itemId: secondId }]]);
    });
  });
});
