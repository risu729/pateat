import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseLoginRecipe } from "@pateat/contracts";
import type { LoginGeneration } from "../runtime/deps";
import type { LoginReport } from "../runtime/report";
const fake = await vi.hoisted(async () => (await import("./browser-fake")).createBrowserFake());
vi.mock("wxt/browser", () => ({ browser: fake.browser }));
vi.stubEnv("MODE", "production");
const { createRuntimeTestHarness } = await import("./harness");
const { origin, sender, target, recipe, harness } = createRuntimeTestHarness(fake);

// My Digital Connect (2026-11-21 19:45 UTC): the page the submit loads is signed in, but it
// keeps hidden copies of the sign-in fields. In a new document after the login's own step,
// a sign-in field counts only shown (ADR 0029 amendment of 2026-11-21).
describe("a sign-in form kept hidden after the submit (ADR 0029)", () => {
  afterEach(() => {
    for (const listener of fake.state.removed.splice(0))
      for (const tabId of [1, 2]) listener(tabId);
  });
  beforeEach(() => {
    fake.state.storage = {};
    fake.state.session = {};
    fake.state.badges = {};
    fake.state.reconnects = [];
    fake.state.onReconnect = undefined;
    fake.state.messages = [];
    fake.state.granted = true;
    fake.state.pageUrl = "https://login.example/signin";
    fake.state.onExecute = undefined;
    fake.state.tabUrls = {};
    fake.state.incognito = new Set();
    fake.state.observed = ["unique", "missing"];
    fake.state.observedPath = "/signin";
    fake.state.present = new Set(["password", "login"]);
    fake.state.unusable = new Set();
    fake.state.unobservable = new Set();
    fake.state.disabled = new Set();
    fake.state.hiddenInputs = new Set();
    fake.state.modal = false;
    fake.state.closedDialog = false;
    fake.state.awaited = { ok: true };
    fake.state.onAwait = undefined;
    fake.state.executeReply = undefined;
    fake.state.switchReply = { ok: true };
    fake.state.chosen = { ok: true, click: "entry" };
    fake.state.gone = new Set();
    fake.state.extracted = {};
    fake.state.signs = undefined;
    fake.state.loaded = true;
  });
  const status = () =>
    fake.state.storage["pateat.login-attempts.v5"] as Record<string, unknown>[] | undefined;
  const signedInPage = {
    ok: true,
    observation: {
      version: 1,
      origin,
      path: "/signin",
      language: "en",
      complete: true,
      candidates: [{ id: "c1", role: "button", target: target("logout"), label: "Sign out" }],
    },
  };
  const { completion: _completion, ...unmarked } = recipe;
  const withoutMarker = parseLoginRecipe(unmarked);
  const marked = parseLoginRecipe({
    ...unmarked,
    completion: [{ target: target("logout"), absent: [target("password")] }],
  });
  function start(
    chosen: typeof recipe,
    answer:
      | Awaited<ReturnType<LoginGeneration["judge"]>>
      | (() => Awaited<ReturnType<LoginGeneration["judge"]>>) = { verdict: "signed-in" },
  ) {
    const judge = vi.fn<LoginGeneration["judge"]>(async (...args) => {
      args[4]?.();
      return typeof answer === "function" ? answer() : answer;
    });
    const report = vi.fn<(report: LoginReport) => void>();
    const h = harness(
      {},
      {
        report,
        username: chosen.slots.includes("username"),
        generation: {
          available: vi.fn<LoginGeneration["available"]>(async () => "sent"),
          generate: vi.fn<LoginGeneration["generate"]>(async () => ({
            outcome: "skipped",
            reason: "sent",
          })),
          generateEntry: vi.fn<LoginGeneration["generateEntry"]>(),
          judge,
          slotFields: vi.fn<LoginGeneration["slotFields"]>(async () => undefined),
        },
      },
    );
    h.recipes.recipe.mockResolvedValue(chosen);
    return { h, judge, report };
  }
  /** Whether each judge request went with `rejudge`, its eleventh argument. */
  const rejudged = (judge: ReturnType<typeof start>["judge"]) =>
    judge.mock.calls.map((call) => (call as unknown[])[10] === true);
  /** On the submit, the page shows a sign-out button and keeps the password input hidden. */
  function signsIn(h: ReturnType<typeof harness>, newDocument: boolean) {
    fake.state.onExecute = async (message) => {
      const step = (message["operation"] as { step: { kind: string } }).step;
      if (step.kind !== "click") return;
      fake.state.present = new Set(["logout", "password"]);
      fake.state.hiddenInputs = new Set(["password"]);
      fake.state.extracted = { "signed-in": signedInPage };
      if (!newDocument) return;
      fake.state.gone.add("synthetic-document");
      setTimeout(() => void h.hello({ documentId: "signed-in" }, false), 0);
      throw new Error("Could not establish connection. Receiving end does not exist.");
    };
  }

  it.each([
    ["", false],
    [", with `rejudge` when it is in a closed dialog", true],
  ])(
    "sends the new page to the judge and completes on its answer%s",
    async (_label, dialog) => {
      // A page with no sign whose closed dialog keeps the form hidden is judged afresh (ADR
      // 0029 amendment of 2026-12-10); one hidden outside every dialog as before.
      fake.state.closedDialog = dialog;
      if (dialog)
        fake.state.signs = {
          password: false,
          code: false,
          captcha: false,
          invalid: false,
          alert: false,
        };
      const { h, judge } = start(withoutMarker);
      signsIn(h, true);
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(
        () =>
          expect(status()).toMatchObject([
            { state: "authenticated", document: { documentId: "signed-in" } },
          ]),
        { timeout: 6_000 },
      );
      expect(rejudged(judge)).toEqual([dialog]);
    },
    10_000,
  );

  it("asks for the judged page with the field the recipe locates by its form (ADR 0037)", async () => {
    const field = { by: "password-form-field", value: "password", button: "Log in" } as const;
    const { h, judge } = start(
      parseLoginRecipe({
        ...unmarked,
        slots: ["username", ...unmarked.slots],
        steps: unmarked.steps.map((step) =>
          step.kind === "fill"
            ? {
                ...step,
                fields: [
                  { slot: "username", target: target("user") },
                  { slot: "password", target: field },
                ],
              }
            : step,
        ),
      }),
    );
    fake.state.present!.add("user");
    signsIn(h, true);
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(judge).toHaveBeenCalledOnce(), { timeout: 6_000 });
    expect(fake.state.messages).toContainEqual(
      expect.objectContaining({ type: "login.extract", page: "signed-in", known: [field] }),
    );
  }, 10_000);

  it("completes on a marker whose field is only hidden in the new page, without the judge", async () => {
    const { h, judge } = start(marked);
    signsIn(h, true);
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(
      () =>
        expect(status()).toMatchObject([
          { state: "authenticated", document: { documentId: "signed-in" } },
        ]),
      { timeout: 6_000 },
    );
    expect(judge).not.toHaveBeenCalled();
  }, 10_000);

  it("completes such a page only on the judge's own signed-in, never undecided", async () => {
    // A failure page may keep its form hidden too: no sign shows, and the judge cannot
    // decide.
    fake.state.signs = {
      password: false,
      code: false,
      captcha: false,
      invalid: false,
      alert: false,
    };
    const { h, judge, report } = start(withoutMarker, {
      verdict: "unclear",
      reason: "daily-limit",
    });
    signsIn(h, true);
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(
      () =>
        expect(report).toHaveBeenCalledWith(
          expect.objectContaining({
            type: "judge",
            verdict: "unclear",
            notCompleted: "hidden-field",
          }),
        ),
      { timeout: 6_000 },
    );
    expect(judge).toHaveBeenCalledTimes(1);
    expect(status()).not.toMatchObject([{ state: "authenticated" }]);
  }, 10_000);

  it("keeps a watched login's later pages, which are the person's, on the earlier rule", async () => {
    let calls = 0;
    const { h, report } = start(marked, () =>
      (calls += 1) === 1 ? { verdict: "challenge" } : { verdict: "unclear" },
    );
    // The submit's page asks for something else: the login is left to the person.
    fake.state.onExecute = async (message) => {
      const step = (message["operation"] as { step: { kind: string } }).step;
      if (step.kind !== "click") return;
      fake.state.present = new Set();
      fake.state.extracted = {
        "signed-in": {
          ...signedInPage,
          observation: {
            ...signedInPage.observation,
            candidates: [{ id: "c1", role: "button", target: target("other"), label: "Continue" }],
          },
        },
      };
      fake.state.gone.add("synthetic-document");
      setTimeout(() => void h.hello({ documentId: "asked" }, false), 0);
      throw new Error("Could not establish connection. Receiving end does not exist.");
    };
    expect(await h.hello()).toEqual({ ok: true });
    await vi.waitFor(() => expect(status()).toMatchObject([{ state: "watching" }]), {
      timeout: 8_000,
    });
    // The person's own later page: the marker shows and the password input is only hidden.
    fake.state.present = new Set(["logout", "password"]);
    fake.state.hiddenInputs = new Set(["password"]);
    fake.state.extracted = { "signed-in": signedInPage };
    fake.state.gone.add("asked");
    fake.state.signs = {
      password: false,
      code: false,
      captcha: false,
      invalid: false,
      alert: false,
    };
    await h.hello({ documentId: "theirs" }, false);
    await vi.waitFor(
      () =>
        expect(report).toHaveBeenCalledWith(
          expect.objectContaining({ type: "judge", verdict: "not-sent", reason: "marker-shown" }),
        ),
      { timeout: 8_000 },
    );
    expect(status()).toMatchObject([{ state: "watching" }]);
  }, 20_000);

  it.each([
    ["sends it to the judge when it asks for a code", false],
    ["keeps it from the judge when it shows a CAPTCHA", true],
  ])(
    "a page whose own document hides the form: %s",
    async (_label, captcha) => {
      // Reddit (2026-11-22): the submit's document hides its sign-in form and asks for the
      // authenticator app's code in its place; a CAPTCHA beside the code input may answer a
      // failure instead (ADR 0029 amendment of 2026-11-22).
      fake.state.signs = {
        password: false,
        code: true,
        captcha,
        invalid: false,
        alert: false,
      };
      const { h, judge, report } = start(withoutMarker, { verdict: "challenge" });
      fake.state.onExecute = async (message) => {
        const step = (message["operation"] as { step: { kind: string } }).step;
        if (step.kind !== "click") return;
        fake.state.present = new Set(["password", "code"]);
        fake.state.hiddenInputs = new Set(["password"]);
        fake.state.extracted = {
          "signed-in": {
            ...signedInPage,
            observation: {
              ...signedInPage.observation,
              candidates: [
                { id: "c1", role: "text", target: target("code"), label: "Verification code" },
              ],
            },
          },
        };
      };
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(
        () =>
          expect(report).toHaveBeenCalledWith(
            expect.objectContaining(
              captcha
                ? { type: "judge", verdict: "not-sent", reason: "sign-in-shown" }
                : { type: "judge", verdict: "challenge" },
            ),
          ),
        { timeout: 15_000 },
      );
      expect(judge).toHaveBeenCalledTimes(captcha ? 0 : 1);
    },
    20_000,
  );

  it.each([
    ["", false],
    [" with a marker", true],
  ])(
    "still reads a form the submit's own document hides as the sign-in page%s",
    async (_label, withMarker) => {
      const { h, judge, report } = start(withMarker ? marked : withoutMarker);
      signsIn(h, false);
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(
        () =>
          expect(report).toHaveBeenCalledWith(
            expect.objectContaining({
              type: "judge",
              verdict: "not-sent",
              reason: "sign-in-shown",
            }),
          ),
        { timeout: 6_000 },
      );
      expect(status()).not.toMatchObject([{ state: "authenticated" }]);
      expect(judge).not.toHaveBeenCalled();
      // The result that settles says why, though no sign-in input shows (#1674).
      await vi.waitFor(
        () =>
          expect(report).toHaveBeenCalledWith(
            expect.objectContaining({
              type: "attempt",
              outcome: "unknown-submit",
              settled: true,
              cause: "sign-in-shown",
            }),
          ),
        { timeout: 6_000 },
      );
    },
    10_000,
  );

  describe("a modal dialog in front of the form its own document hid (#1674)", () => {
    // ANA (2026-12-09): the submit's document closed its sign-in dialog, whose inputs stay
    // hidden in it, and opened a modal dialog that asks to confirm the sign-in, with no
    // sign of ADR 0029 (ADR 0029 amendment of 2026-12-09).
    const confirmPage = {
      ...signedInPage,
      observation: {
        ...signedInPage.observation,
        candidates: [
          { id: "c1", role: "button", target: target("cancel"), label: "Cancel" },
          { id: "c2", role: "button", target: target("confirm"), label: "Log in" },
        ],
      },
    };
    function confirms(modal: boolean) {
      fake.state.signs = {
        password: false,
        code: false,
        captcha: false,
        invalid: false,
        alert: false,
      };
      fake.state.onExecute = async (message) => {
        const step = (message["operation"] as { step: { kind: string } }).step;
        if (step.kind !== "click") return;
        fake.state.present = new Set(["password", "cancel", "confirm"]);
        fake.state.hiddenInputs = new Set(["password"]);
        fake.state.modal = modal;
        fake.state.extracted = { "signed-in": confirmPage };
      };
    }

    it("sends the page to the judge, whose challenge leaves it to the person", async () => {
      confirms(true);
      const { h, judge, report } = start(withoutMarker, { verdict: "challenge" });
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() => expect(status()).toMatchObject([{ state: "watching" }]), {
        timeout: 15_000,
      });
      // Judged afresh, so no kept judgement of its path answers it, and none is kept (ADR
      // 0029 amendment of 2026-12-10).
      expect(rejudged(judge)).toEqual([true]);
      expect(report).toHaveBeenCalledWith(
        expect.objectContaining({ type: "judge", verdict: "challenge", rejudge: true }),
      );
      expect(report).not.toHaveBeenCalledWith(
        expect.objectContaining({ type: "judge", reason: "sign-in-shown" }),
      );
    }, 20_000);

    it("completes it only on the judge's own signed-in, never undecided", async () => {
      confirms(true);
      const { h, judge, report } = start(withoutMarker, {
        verdict: "unclear",
        reason: "daily-limit",
      });
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(
        () =>
          expect(report).toHaveBeenCalledWith(
            expect.objectContaining({
              type: "judge",
              verdict: "unclear",
              notCompleted: "hidden-field",
            }),
          ),
        { timeout: 15_000 },
      );
      expect(judge).toHaveBeenCalledTimes(1);
      expect(status()).not.toMatchObject([{ state: "authenticated" }]);
    }, 20_000);

    it.each([
      ["completes on the judge's signed-in", "signed-in", "authenticated", "authenticated"],
      ["marks a failure on the judge's rejected", "rejected", "reconciling", "unknown-submit"],
      [
        "ends challenge, not signed in, on the judge's optional",
        "optional",
        "watching",
        "challenge",
      ],
    ] as const)(
      "%s",
      async (_label, verdict, state, outcome) => {
        confirms(true);
        const { h, judge, report } = start(withoutMarker, { verdict });
        expect(await h.hello()).toEqual({ ok: true });
        await vi.waitFor(() => expect(status()).toMatchObject([{ state, outcome }]), {
          timeout: 15_000,
        });
        expect(judge).toHaveBeenCalledTimes(1);
        if (verdict === "optional")
          expect(report).toHaveBeenCalledWith(
            expect.objectContaining({ type: "judge", verdict, notCompleted: "hidden-field" }),
          );
      },
      20_000,
    );

    it.each([
      ["sends a watched login's later page with such a modal to the judge", true],
      [
        "keeps a watched login's later page whose form is hidden outside a dialog from the judge",
        false,
      ],
    ])(
      "%s",
      async (_label, modal) => {
        let calls = 0;
        const { h, judge, report } = start(withoutMarker, () =>
          (calls += 1) === 1 ? { verdict: "challenge" } : { verdict: "signed-in" },
        );
        confirms(true);
        expect(await h.hello()).toEqual({ ok: true });
        await vi.waitFor(() => expect(status()).toMatchObject([{ state: "watching" }]), {
          timeout: 15_000,
        });
        // The person's own later page keeps the closed sign-in dialog, with or without
        // another modal dialog open in front of it.
        fake.state.modal = modal;
        fake.state.gone.add("synthetic-document");
        await h.hello({ documentId: "theirs" }, false);
        if (modal) {
          await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
            timeout: 15_000,
          });
          expect(judge).toHaveBeenCalledTimes(2);
        } else {
          await vi.waitFor(
            () =>
              expect(report).toHaveBeenCalledWith(
                expect.objectContaining({
                  type: "judge",
                  verdict: "not-sent",
                  reason: "sign-in-shown",
                  watched: true,
                }),
              ),
            { timeout: 15_000 },
          );
          expect(judge).toHaveBeenCalledTimes(1);
          expect(status()).toMatchObject([{ state: "watching" }]);
        }
      },
      30_000,
    );

    it("sends the page with no modal and its form in a closed dialog with `rejudge`, and completes on signed-in", async () => {
      // ANA in real Chrome (2026-12-10): no confirmation showed, and the sign-in dialog, the
      // confirmation and the two-step dialog were all closed, the inputs hidden in the
      // first, while the page was signed in (ADR 0029 amendment of 2026-12-10).
      confirms(false);
      fake.state.closedDialog = true;
      const { h, judge } = start(withoutMarker);
      signsIn(h, false);
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
        timeout: 15_000,
      });
      expect(rejudged(judge)).toEqual([true]);
      // Nothing waits for a modal to close.
      expect(fake.state.messages.filter((entry) => entry.type === "login.extract.watch")).toEqual(
        [],
      );
    }, 20_000);

    it.each([
      ["unclear", undefined, undefined],
      ["optional", "watching", "challenge"],
      ["rejected", "reconciling", "unknown-submit"],
    ] as const)(
      "never completes the page with no modal and its form in a closed dialog on the judge's %s",
      async (verdict, state, outcome) => {
        // Judged afresh, it completes only on the judge's own `signed-in`, as a failure that
        // closes its dialog may keep the form hidden in it (ADR 0029 amendment of 2026-12-10).
        confirms(false);
        fake.state.closedDialog = true;
        const { h, judge, report } = start(withoutMarker, { verdict });
        expect(await h.hello()).toEqual({ ok: true });
        await vi.waitFor(
          () =>
            expect(report).toHaveBeenCalledWith(
              expect.objectContaining({ type: "judge", verdict, rejudge: true }),
            ),
          { timeout: 15_000 },
        );
        if (state)
          await vi.waitFor(() => expect(status()).toMatchObject([{ state, outcome }]), {
            timeout: 15_000,
          });
        if (verdict !== "rejected")
          expect(report).toHaveBeenCalledWith(
            expect.objectContaining({ type: "judge", verdict, notCompleted: "hidden-field" }),
          );
        expect(rejudged(judge)).toEqual([true]);
        expect(status()).not.toMatchObject([{ state: "authenticated" }]);
      },
      20_000,
    );

    it("keeps the page from the judge without such a modal, its form hidden outside a dialog", async () => {
      // A form hidden outside every dialog still counts, as a failure page may hide it.
      confirms(false);
      const { h, judge, report } = start(withoutMarker, { verdict: "challenge" });
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(
        () =>
          expect(report).toHaveBeenCalledWith(
            expect.objectContaining({
              type: "attempt",
              outcome: "unknown-submit",
              settled: true,
              cause: "sign-in-shown",
            }),
          ),
        { timeout: 15_000 },
      );
      expect(report).toHaveBeenCalledWith(
        expect.objectContaining({ type: "judge", verdict: "not-sent", reason: "sign-in-shown" }),
      );
      expect(judge).not.toHaveBeenCalled();
    }, 20_000);
  });

  describe("a watched login's page with its sign-in dialog closed (#1674)", () => {
    // ANA (2026-12-10, owner's "do not count a closed input frame"): once the person
    // pressed ログイン in the confirmation, the page shows no modal any more, but its closed
    // sign-in dialog keeps the route's inputs hidden, in the same document or in a later
    // one whose static HTML holds the dialog (ADR 0029 amendment of 2026-12-10).
    const confirmPage = {
      ...signedInPage,
      observation: {
        ...signedInPage.observation,
        candidates: [
          { id: "c1", role: "button", target: target("cancel"), label: "Cancel" },
          { id: "c2", role: "button", target: target("confirm"), label: "Log in" },
        ],
      },
    };
    const noSign = { password: false, code: false, captcha: false, invalid: false, alert: false };
    const watches = () =>
      fake.state.messages.filter((entry) => entry.type === "login.extract.watch");
    /** The submit closes the sign-in dialog and opens a confirmation in front of it. */
    function confirms() {
      fake.state.signs = noSign;
      fake.state.onExecute = async (message) => {
        const step = (message["operation"] as { step: { kind: string } }).step;
        if (step.kind !== "click") return;
        fake.state.present = new Set(["password", "cancel", "confirm"]);
        fake.state.hiddenInputs = new Set(["password"]);
        fake.state.modal = true;
        fake.state.extracted = { "signed-in": confirmPage };
      };
    }
    /** Starts a login the judge leaves to the person on the confirmation. */
    async function watched(
      later: Awaited<ReturnType<LoginGeneration["judge"]>>[] = [{ verdict: "signed-in" }],
    ) {
      let calls = 0;
      const started = start(withoutMarker, () =>
        (calls += 1) === 1 ? { verdict: "challenge" } : (later[calls - 2] ?? later.at(-1)!),
      );
      confirms();
      expect(await started.h.hello()).toEqual({ ok: true });
      await vi.waitFor(() => expect(status()).toMatchObject([{ state: "watching" }]), {
        timeout: 15_000,
      });
      return started;
    }
    /** The confirmation closed: no modal shows, the sign-in dialog stays closed. */
    function closes() {
      fake.state.modal = false;
      fake.state.closedDialog = true;
      fake.state.extracted = { "signed-in": signedInPage };
    }
    const described = (h: ReturnType<typeof harness>) =>
      h.login.handle(
        { version: 1, type: "login.document.described", token: "synthetic-token" },
        sender(),
      );

    it("asks the page to say once the modal in front of the form closes, for the watch's time", async () => {
      await watched();
      expect(watches()).toEqual([expect.objectContaining({ modals: true, timeoutMs: 600_000 })]);
    }, 20_000);

    it("reads the same document again once the modal closed and completes on signed-in", async () => {
      const { h, judge, report } = await watched();
      closes();
      await described(h);
      await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
        timeout: 15_000,
      });
      expect(judge).toHaveBeenCalledTimes(2);
      expect(judge.mock.calls[1]![3]).toEqual(signedInPage.observation);
      // Both pages keep the form in the closed dialog: both are judged afresh.
      expect(rejudged(judge)).toEqual([true, true]);
      expect(report).toHaveBeenCalledWith(
        expect.objectContaining({
          type: "judge",
          verdict: "signed-in",
          watched: true,
          rejudge: true,
        }),
      );
    }, 30_000);

    it("reads the page again when its modal closes while the judge is still answering", async () => {
      // The report comes while the first page is judged: the login reads the page once
      // it is watched, as the run's end does for a report it holds.
      const { h, judge } = start(withoutMarker);
      judge.mockImplementation(async (...args) => {
        args[4]?.();
        if (judge.mock.calls.length > 1) return { verdict: "signed-in" };
        closes();
        await described(h);
        return { verdict: "challenge" };
      });
      confirms();
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
        timeout: 15_000,
      });
      expect(judge).toHaveBeenCalledTimes(2);
      expect(judge.mock.calls[1]![3]).toEqual(signedInPage.observation);
      expect(rejudged(judge)).toEqual([true, true]);
    }, 30_000);

    it("reads a later document whose closed dialog keeps the form hidden and completes on signed-in", async () => {
      const { h, judge } = await watched();
      closes();
      fake.state.gone.add("synthetic-document");
      await h.hello({ documentId: "theirs" }, false);
      await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
        timeout: 15_000,
      });
      expect(judge).toHaveBeenCalledTimes(2);
      expect(rejudged(judge)).toEqual([true, true]);
      // No modal stood in front of the form there: nothing waits for one to close.
      expect(watches()).toHaveLength(1);
    }, 30_000);

    it("sends no `rejudge` for a later document off the route's sign-in paths", async () => {
      const { h, judge } = await watched();
      closes();
      const welcome = {
        ...signedInPage,
        observation: { ...signedInPage.observation, path: "/welcome" },
      };
      fake.state.extracted = { "signed-in": welcome };
      fake.state.observedPath = "/welcome";
      fake.state.gone.add("synthetic-document");
      await h.hello({ documentId: "theirs" }, false);
      await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
        timeout: 15_000,
      });
      expect(rejudged(judge)).toEqual([true, false]);
    }, 30_000);

    it.each([
      ["unclear", { verdict: "unclear", reason: "daily-limit" }, undefined],
      ["optional", { verdict: "optional" }, "hidden-field"],
    ] as const)(
      "completes it on nothing but signed-in: %s leaves it watched",
      async (_label, answer, notCompleted) => {
        const { h, judge, report } = await watched([answer]);
        closes();
        await described(h);
        await vi.waitFor(() => expect(judge).toHaveBeenCalledTimes(2), { timeout: 15_000 });
        await vi.waitFor(
          () =>
            expect(report).toHaveBeenCalledWith(
              expect.objectContaining({
                type: "judge",
                verdict: answer.verdict,
                watched: true,
                ...(notCompleted ? { notCompleted } : {}),
              }),
            ),
          { timeout: 15_000 },
        );
        await quiet();
        expect(status()).toMatchObject([{ state: "watching" }]);
      },
      30_000,
    );

    it.each([
      ["sends it with `rejudge` and completes on the judge's signed-in", true],
      ["keeps it from the judge, its form hidden outside a dialog", false],
    ])(
      "a watched page whose marker shows without proving the sign-in: %s",
      async (_label, closedDialog) => {
        let calls = 0;
        const { h, judge, report } = start(marked, () =>
          (calls += 1) === 1 ? { verdict: "challenge" } : { verdict: "signed-in" },
        );
        // The submit's page asks for something else on another path: the login is left to
        // the person, with no challenge on the sign-in path.
        fake.state.onExecute = async (message) => {
          const step = (message["operation"] as { step: { kind: string } }).step;
          if (step.kind !== "click") return;
          fake.state.present = new Set();
          fake.state.extracted = {
            "signed-in": {
              ...signedInPage,
              observation: { ...confirmPage.observation, path: "/verify" },
            },
          };
          fake.state.observedPath = "/verify";
          fake.state.gone.add("synthetic-document");
          setTimeout(() => void h.hello({ documentId: "asked" }, false), 0);
          throw new Error("Could not establish connection. Receiving end does not exist.");
        };
        expect(await h.hello()).toEqual({ ok: true });
        await vi.waitFor(() => expect(status()).toMatchObject([{ state: "watching" }]), {
          timeout: 15_000,
        });
        // The person's own later page: the marker shows, and the password input its
        // `absent` names is hidden, in the closed sign-in dialog or outside any dialog.
        fake.state.present = new Set(["logout", "password"]);
        fake.state.hiddenInputs = new Set(["password"]);
        fake.state.closedDialog = closedDialog;
        fake.state.extracted = { "signed-in": signedInPage };
        fake.state.signs = noSign;
        fake.state.observedPath = "/signin";
        fake.state.gone.add("asked");
        await h.hello({ documentId: "theirs" }, false);
        if (closedDialog) {
          await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
            timeout: 15_000,
          });
          expect(rejudged(judge)).toEqual([false, true]);
          expect(report).toHaveBeenCalledWith(
            expect.objectContaining({
              type: "judge",
              verdict: "signed-in",
              watched: true,
              rejudge: true,
            }),
          );
        } else {
          await vi.waitFor(
            () =>
              expect(report).toHaveBeenCalledWith(
                expect.objectContaining({
                  type: "judge",
                  verdict: "not-sent",
                  reason: "marker-shown",
                }),
              ),
            { timeout: 15_000 },
          );
          expect(judge).toHaveBeenCalledTimes(1);
          expect(status()).toMatchObject([{ state: "watching" }]);
        }
      },
      30_000,
    );

    it("leaves such a page watched on the judge's undecided answer", async () => {
      let calls = 0;
      const { h, judge, report } = start(marked, () =>
        (calls += 1) === 1 ? { verdict: "challenge" } : { verdict: "unclear", reason: "busy" },
      );
      confirms();
      expect(await h.hello()).toEqual({ ok: true });
      await vi.waitFor(() => expect(status()).toMatchObject([{ state: "watching" }]), {
        timeout: 15_000,
      });
      closes();
      fake.state.present = new Set(["logout", "password"]);
      await described(h);
      await vi.waitFor(() => expect(judge).toHaveBeenCalledTimes(2), { timeout: 15_000 });
      await vi.waitFor(
        () =>
          expect(report).toHaveBeenCalledWith(
            expect.objectContaining({ type: "judge", verdict: "unclear", rejudge: true }),
          ),
        { timeout: 15_000 },
      );
      await quiet();
      expect(status()).toMatchObject([{ state: "watching" }]);
    }, 30_000);

    it.each([
      ["sends it with `rejudge` and completes on signed-in", true],
      ["keeps it from the judge, its form hidden outside a dialog", false],
    ])(
      "an unwatched login's page whose marker shows without proving the sign-in: %s",
      async (_label, closedDialog) => {
        // Watched or not, a page whose form a closed dialog keeps hidden is judged afresh
        // (ADR 0029 amendment of 2026-12-10).
        fake.state.signs = noSign;
        const { h, judge, report } = start(marked);
        fake.state.onExecute = async (message) => {
          const step = (message["operation"] as { step: { kind: string } }).step;
          if (step.kind !== "click") return;
          fake.state.present = new Set(["logout", "password"]);
          fake.state.hiddenInputs = new Set(["password"]);
          fake.state.closedDialog = closedDialog;
          fake.state.extracted = { "signed-in": signedInPage };
        };
        expect(await h.hello()).toEqual({ ok: true });
        if (closedDialog) {
          await vi.waitFor(() => expect(status()).toMatchObject([{ state: "authenticated" }]), {
            timeout: 15_000,
          });
          expect(rejudged(judge)).toEqual([true]);
          return;
        }
        await vi.waitFor(
          () =>
            expect(report).toHaveBeenCalledWith(
              expect.objectContaining({
                type: "judge",
                verdict: "not-sent",
                reason: "marker-shown",
              }),
            ),
          { timeout: 15_000 },
        );
        expect(judge).not.toHaveBeenCalled();
        expect(status()).not.toMatchObject([{ state: "authenticated" }]);
      },
      20_000,
    );

    it("asks one document at most three times in all", async () => {
      const { h, judge } = await watched();
      // The modal stays open, and each reading of the page fails to describe it, so no
      // page of the watch is spent.
      fake.state.extracted = { "signed-in": { ok: false, reason: "extract-error" } };
      for (const count of [2, 3]) {
        // eslint-disable-next-line no-await-in-loop
        await described(h);
        // eslint-disable-next-line no-await-in-loop
        await vi.waitFor(() => expect(watches()).toHaveLength(count), { timeout: 15_000 });
      }
      await described(h);
      await quiet(4_000);
      await described(h);
      await quiet(4_000);
      expect(watches()).toHaveLength(3);
      expect(judge).toHaveBeenCalledTimes(1);
      expect(status()).toMatchObject([{ state: "watching" }]);
    }, 60_000);
  });
});

/** Lets a report that would read the page again run, if it did. */
async function quiet(ms = 500): Promise<void> {
  await new Promise((resolve) => setTimeout(resolve, ms));
}
