import {
  createDefaultSettings,
  type LocalSettings,
  type LoginObservation,
  type VaultCatalog,
} from "@pateat/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CardFormOutcome } from "../service/card-form";

vi.mock("wxt/browser", () => ({ browser: { tabs: {}, runtime: {} } }));

const { createCardFrameReports } = await import("./card-form-describe");
const { createCardFormCache } = await import("./card-form-cache");
const { createCardTabStore } = await import("./card-form-state");
const {
  createCardForms,
  hasAllowedCard,
  MAX_CALLS_PER_PATH,
  MAX_LOOKS_PER_RUN,
  MAX_SENDS_PER_DOCUMENT,
  PATH_CALL_WINDOW_MS,
} = await import("./card-forms");
type CardFormLine = import("./card-forms").CardFormLine;
type CardTabState = import("./card-form-state").CardTabState;
type PauseState = import("./pause").PauseState;

// ADR 0035 amendment of 2026-12-11: which payment pages the worker sends, when, what it
// keeps and what each tab's state tells the popup. Synthetic tabs, pages and judgements.

const TAB = 7;
const SHOP = "https://shop.example.test";
const PAY = "https://js.pay.example";
const ADS = "https://ads.example";

const catalog = (withCard = true, state?: "locked"): VaultCatalog => ({
  connections: [
    {
      id: "personal",
      label: "Synthetic vault",
      provider: "dummy",
      server: "cloud-us",
      ...(state ? { state } : { userId: "synthetic-account" }),
      groups: [],
      items: state
        ? []
        : [
            {
              id: "card-1",
              label: "Synthetic card",
              allowedOrigins: [],
              groupIds: [],
              fields: [
                {
                  id: withCard ? "card.number" : "login.username",
                  label: "Number",
                  name: null,
                  kind: "text",
                },
              ],
            },
          ],
    },
  ],
});

const observation = (origin: string, ids: string[], path = "/checkout"): LoginObservation => ({
  version: 1,
  origin,
  path,
  language: "en",
  complete: true,
  candidates: ids.map((value, at) => ({
    id: `c${at + 1}`,
    role: "text",
    target: { by: "id", value },
  })),
});

type FrameDoc = {
  frameId: number;
  documentId: string;
  origin: string | undefined;
  name: string;
  inputs: string[];
};

/** A synthetic tab: its top document's inputs and frames, each with its own inputs. */
function page(options: { url?: string; inputs?: string[]; frames?: FrameDoc[] } = {}) {
  return {
    url: options.url ?? `${SHOP}/checkout?order=1`,
    documentId: "top-1",
    inputs: options.inputs ?? ["holder"],
    frames: options.frames ?? [
      { frameId: 3, documentId: "pay-1", origin: PAY, name: "card", inputs: ["cardnumber", "exp"] },
      { frameId: 4, documentId: "ad-1", origin: ADS, name: "ad", inputs: ["email"] },
    ],
  };
}
type Page = ReturnType<typeof page>;

/** What each call answers: the top page's roles by frame name, and each frame's details. */
const judgedTop = (roles: Record<string, string> = { card: "payment-provider", ad: "unrelated" }) =>
  ((request: { observation: LoginObservation; frames?: { id: string; name?: string }[] }) => ({
    outcome: "judged",
    details: request.observation.candidates
      .filter((candidate) => candidate.target.value === "holder")
      .map((candidate) => ({ candidate: candidate.id, field: "card-name" })),
    frames: (request.frames ?? []).map((frame) => ({
      frame: frame.id,
      role: roles[frame.name ?? ""] ?? "unclear",
    })),
  })) as (request: unknown) => CardFormOutcome;
const judgedFrame = (request: { observation: LoginObservation }): CardFormOutcome => ({
  outcome: "judged",
  details: request.observation.candidates.flatMap(
    (candidate): Extract<CardFormOutcome, { outcome: "judged" }>["details"] =>
      candidate.target.value === "cardnumber"
        ? [{ candidate: candidate.id, field: "card-number" }]
        : candidate.target.value === "exp"
          ? [{ candidate: candidate.id, field: "card-expiry", format: "mm/yy" }]
          : [],
  ),
});

function setup(
  options: {
    settings?: Partial<LocalSettings>;
    catalog?: VaultCatalog;
    pause?: unknown;
    connected?: boolean;
    judge?: (request: { document: string }) => Promise<CardFormOutcome> | CardFormOutcome;
    store?: { value: unknown };
    cache?: { value: unknown };
    now?: () => number;
  } = {},
) {
  let tab: Page = page();
  const reports = createCardFrameReports();
  const lines: CardFormLine[] = [];
  const sessionStore = options.store ?? { value: undefined };
  const cacheStore = options.cache ?? { value: undefined };
  const vaults = options.catalog ?? catalog();
  const settings = { ...createDefaultSettings(vaults), ...options.settings };
  const judge = vi.fn(async (request: { document: string }) =>
    options.judge
      ? options.judge(request)
      : request.document === "top"
        ? judgedTop()(request)
        : judgedFrame(request as never),
  );
  const ask = vi.fn(async (tabId: number) => {
    queueMicrotask(
      () =>
        void forms.handle(
          { version: 1, type: "card.page", hint: false, asked: true },
          topSender(tabId) as never,
        ),
    );
    return true;
  });
  const topSender = (tabId = TAB) => ({
    id: "synthetic-extension",
    tab: { id: tabId, incognito: false },
    frameId: 0,
    documentId: tab.documentId,
    url: tab.url,
    origin: new URL(tab.url).origin,
  });
  const frameSender = (frame: FrameDoc) => ({
    id: "synthetic-extension",
    tab: { id: TAB, incognito: false },
    frameId: frame.frameId,
    documentId: frame.documentId,
    url: frame.origin ? `${frame.origin}/elements` : "about:blank",
    ...(frame.origin ? { origin: frame.origin } : {}),
  });
  const send = vi.fn(async (target: { documentId: string }) => {
    if (target.documentId === tab.documentId) {
      const shown = tab.frames.map((frame, at) => ({
        id: `frame:${at + 1}`,
        name: frame.name,
        box: { x: 0, y: 80 * at, width: 400, height: 60 },
        nonce: crypto.randomUUID(),
      }));
      shown.forEach((frame, at) =>
        reports.report(
          { version: 1, type: "card.frame", nonce: frame.nonce },
          frameSender(tab.frames[at]!) as never,
        ),
      );
      return {
        ok: true,
        document: "top",
        observation: observation(new URL(tab.url).origin, tab.inputs),
        ...(shown.length ? { frames: shown } : {}),
      };
    }
    const frame = tab.frames.find((entry) => entry.documentId === target.documentId);
    if (!frame?.origin) return undefined;
    return frame.inputs.length
      ? {
          ok: true,
          document: "frame",
          observation: observation(frame.origin, frame.inputs, "/elements"),
        }
      : { ok: false, reason: "nothing" };
  });
  const pause = vi.fn(
    async (_live: unknown, _kinds: { private?: false }) => options.pause as PauseState | undefined,
  );
  const forms = createCardForms({
    reports,
    settings: {
      handle: async () =>
        options.settings === null
          ? { version: 1, ok: false, error: { code: "storage-unavailable", message: "x" } }
          : ({
              version: 1,
              ok: true,
              snapshot: { version: 1, revision: 1, settings },
              catalog: vaults,
            } as never),
    },
    pause,
    connected: async () => options.connected ?? true,
    judge: judge as never,
    cache: createCardFormCache({
      read: async () => cacheStore.value,
      write: async (value) => void (cacheStore.value = structuredClone(value)),
    }),
    tabs: createCardTabStore({
      getValue: async () => sessionStore.value,
      setValue: async (value) => void (sessionStore.value = structuredClone(value)),
    }),
    report: (line) => lines.push(line),
    send: send as never,
    ask,
    tab: async () => ({ url: tab.url, incognito: false }),
    boundMs: 200,
    ...(options.now ? { now: options.now } : {}),
  });
  /** The top document's hint, and the runs it started. */
  const hint = async (from: "top" | FrameDoc = "top") => {
    await forms.handle(
      { version: 1, type: "card.page", hint: true },
      (from === "top" ? topSender() : frameSender(from)) as never,
    );
    await settle();
  };
  const settle = async () => {
    for (let at = 0; at < 50; at += 1)
      // oxlint-disable-next-line no-await-in-loop -- one task after another
      await new Promise((resolve) => setTimeout(resolve, 0));
  };
  const state = async () =>
    (
      (await forms.handle({ version: 1, type: "card.state", tabId: TAB }, {} as never)) as {
        state?: CardTabState;
      }
    ).state;
  return {
    forms,
    judge,
    ask,
    pause,
    send,
    lines,
    hint,
    settle,
    state,
    sessionStore,
    cacheStore,
    topSender,
    page: (next: Page) => (tab = next),
    current: () => tab,
  };
}

beforeEach(() => {
  vi.restoreAllMocks();
});

describe("sending a payment page for the card judgement (ADR 0035 amendment of 2026-12-11)", () => {
  it("sends the top page when it shows a hint, then each frame it lets be filled", async () => {
    const test = setup();
    await test.hint();
    // The top page, then the payment service's frame; the advertisement's frame is not.
    expect(test.judge.mock.calls.map(([request]) => request.document)).toEqual(["top", "frame"]);
    expect(test.judge.mock.calls[1]![0]).toMatchObject({
      observation: { origin: PAY },
    });
    const state = await test.state();
    expect(state).toMatchObject({
      top: { documentId: "top-1", page: `${SHOP}/checkout` },
      trigger: "page",
      pending: false,
      complete: true,
      frames: [
        {
          id: "frame:1",
          frameId: 3,
          origin: PAY,
          judged: "payment-provider",
          role: "payment-provider",
          fillable: true,
        },
        {
          id: "frame:2",
          frameId: 4,
          origin: ADS,
          judged: "unrelated",
          role: "unrelated",
          fillable: false,
          reason: "unrelated",
        },
      ],
    });
    expect(state?.documents).toEqual([
      expect.objectContaining({
        document: "top",
        documentId: "top-1",
        sends: 1,
        judgement: {
          outcome: "judged",
          source: "call",
          details: [{ candidate: "c1", field: "card-name", target: { by: "id", value: "holder" } }],
        },
      }),
      expect.objectContaining({
        document: "frame",
        frame: "frame:1",
        documentId: "pay-1",
        origin: PAY,
        path: "/elements",
        judgement: expect.objectContaining({ outcome: "judged", source: "call" }),
      }),
    ]);
    // The log names outcomes and counts, never a value or a page text.
    expect(test.lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          document: "top",
          outcome: "judged",
          source: "call",
          details: 1,
          frames: 2,
        }),
        expect.objectContaining({ document: "frame", outcome: "judged", details: 2 }),
        expect.objectContaining({ outcome: "page", documents: 2, frames: 1, complete: true }),
      ]),
    );
    expect(JSON.stringify(test.lines)).not.toMatch(/holder|cardnumber/u);
  });

  it("asks the top page to report itself when a frame shows the hint", async () => {
    const test = setup();
    await test.hint(test.current().frames[0]!);
    expect(test.ask).toHaveBeenCalledWith(TAB);
    expect(test.judge).toHaveBeenCalledTimes(2);
    expect((await test.state())?.top.documentId).toBe("top-1");
  });

  it("ignores a top page's report without a hint until the worker asked it", async () => {
    const test = setup({
      judge: (request) =>
        request.document === "top"
          ? judgedTop({ card: "payment-provider", "card-two": "payment-provider" })(request)
          : judgedFrame(request as never),
    });
    await test.forms.handle({ version: 1, type: "card.page", hint: false }, {
      id: "synthetic-extension",
      tab: { id: TAB },
      frameId: 0,
      documentId: "top-1",
    } as never);
    await test.settle();
    expect(test.judge).not.toHaveBeenCalled();
    // Once judged, the same report says a frame was added: the page is looked at again.
    await test.hint();
    test.page({
      ...page(),
      frames: [
        ...page().frames,
        { frameId: 5, documentId: "pay-2", origin: PAY, name: "card-two", inputs: ["cvc"] },
      ],
    });
    await test.forms.handle({ version: 1, type: "card.page", hint: false }, {
      id: "synthetic-extension",
      tab: { id: TAB },
      frameId: 0,
      documentId: "top-1",
    } as never);
    await test.settle();
    // The new frame is no frame the judgement described, so the top page goes again.
    expect(test.judge.mock.calls.map(([request]) => request.document)).toEqual([
      "top",
      "frame",
      "top",
      "frame",
    ]);
  });

  it("keeps judgements on the device, so a page loaded again is not sent", async () => {
    const test = setup();
    await test.hint();
    expect(test.judge).toHaveBeenCalledTimes(2);
    test.page({
      ...page(),
      documentId: "top-2",
      frames: page().frames.map((frame) => ({ ...frame, documentId: `${frame.documentId}-again` })),
    });
    await test.hint();
    expect(test.judge).toHaveBeenCalledTimes(2);
    const state = await test.state();
    expect(state?.complete).toBe(true);
    expect(state?.documents.map((entry) => entry.judgement)).toEqual([
      expect.objectContaining({ outcome: "judged", source: "cache" }),
      expect.objectContaining({ outcome: "judged", source: "cache" }),
    ]);
    expect(test.cacheStore.value).toMatchObject({ version: 1 });
  });

  it("does not keep an unclear frame, and judges the page again when it changes", async () => {
    const test = setup({
      judge: (request) =>
        request.document === "top"
          ? judgedTop({ card: "unclear", ad: "unrelated" })(request)
          : judgedFrame(request as never),
    });
    await test.hint();
    // Nothing goes into an unclear frame, and its own page is not sent.
    expect(test.judge).toHaveBeenCalledTimes(1);
    const state = await test.state();
    expect(state?.frames[0]).toMatchObject({ role: "unclear", fillable: false, reason: "unclear" });
    expect(state?.complete).toBe(false);
    // The same document reports again with the same inputs and frames: it is not judged
    // again, and its frames keep the roles the judgement named.
    await test.hint();
    expect(test.judge).toHaveBeenCalledTimes(1);
    expect((await test.state())?.frames).toEqual(state?.frames);
    // The same document reports a new input: the page is judged again.
    test.page({ ...page(), inputs: ["holder", "postal"] });
    await test.hint();
    expect(test.judge).toHaveBeenCalledTimes(2);
    // Loaded again, the page is judged again, since the unclear frame was not kept.
    test.page({ ...page(), documentId: "top-2" });
    await test.hint();
    expect(test.judge).toHaveBeenCalledTimes(3);
  });

  it("sends no frame, a same-site one included, unless the top page is judged", async () => {
    const test = setup({
      judge: (request) =>
        request.document === "top"
          ? { outcome: "abstained", reason: "no-card-form" }
          : judgedFrame(request as never),
    });
    test.page({
      ...page(),
      frames: [
        { frameId: 3, documentId: "own-1", origin: SHOP, name: "card", inputs: ["cardnumber"] },
      ],
    });
    await test.hint();
    expect(test.judge.mock.calls.map(([request]) => request.document)).toEqual(["top"]);
    expect((await test.state())?.frames).toEqual([
      expect.objectContaining({
        origin: SHOP,
        role: "same-site",
        fillable: false,
        reason: "no-role",
      }),
    ]);
  });

  it("records a failed call and sends again only once the page changed", async () => {
    const test = setup({ judge: () => ({ outcome: "failed", reason: "timeout" }) });
    await test.hint();
    await test.hint();
    expect(test.judge).toHaveBeenCalledTimes(1);
    expect((await test.state())?.documents[0]?.judgement).toEqual({
      outcome: "failed",
      reason: "timeout",
    });
    expect(test.lines).toContainEqual(
      expect.objectContaining({ outcome: "failed", reason: "timeout", document: "top" }),
    );
    test.page({ ...page(), inputs: ["holder", "code"] });
    await test.hint();
    expect(test.judge).toHaveBeenCalledTimes(2);
  });

  it("stops calls at the daily count until the next UTC day, and still shows kept judgements", async () => {
    let at = Date.UTC(2026, 11, 11, 12);
    const test = setup({
      now: () => at,
      judge: (request) =>
        request.document === "frame"
          ? judgedFrame(request as never)
          : (request as unknown as { observation: LoginObservation }).observation.candidates.some(
                (candidate) => candidate.target.value === "other",
              )
            ? { outcome: "unavailable", reason: "card-form-limit" }
            : judgedTop()(request),
    });
    await test.hint();
    test.page({ ...page(), documentId: "top-2", inputs: ["other"] });
    await test.hint();
    expect(test.judge).toHaveBeenCalledTimes(3);
    expect((await test.state())?.documents[0]?.judgement).toEqual({
      outcome: "unavailable",
      reason: "card-form-limit",
    });
    // A page the device judged before still shows its judgement: the count is no condition.
    test.page({
      ...page(),
      documentId: "top-3",
      frames: page().frames.map((frame) => ({ ...frame, documentId: `${frame.documentId}-3` })),
    });
    await test.hint();
    expect(test.judge).toHaveBeenCalledTimes(3);
    const kept = await test.state();
    expect(kept?.blocked).toBeUndefined();
    expect(kept).toMatchObject({ complete: true });
    expect(kept?.documents.map((entry) => entry.judgement.outcome)).toEqual(["judged", "judged"]);
    // One the device has no judgement of is not sent.
    test.page({ ...page(), documentId: "top-4", inputs: ["fresh"] });
    await test.hint();
    expect(test.judge).toHaveBeenCalledTimes(3);
    expect((await test.state())?.documents[0]?.judgement).toEqual({
      outcome: "not-sent",
      reason: "card-form-limit",
    });
    // The next UTC day, it is (its payment frame's judgement is the device's).
    at = Date.UTC(2026, 11, 12, 0, 1);
    test.page({ ...page(), documentId: "top-5", inputs: ["fresh"] });
    await test.hint();
    expect(test.judge).toHaveBeenCalledTimes(4);
    expect((await test.state())?.documents[0]?.judgement).toMatchObject({ outcome: "judged" });
  });

  it("makes at most a few calls for one origin and path an hour, whatever its documents", async () => {
    let at = Date.UTC(2026, 11, 11, 12);
    const test = setup({ now: () => at, judge: () => ({ outcome: "failed", reason: "timeout" }) });
    for (let load = 0; load < MAX_CALLS_PER_PATH + 1; load += 1) {
      // Each reload is a new document, which the calls per document do not bound.
      test.page({ ...page(), documentId: `top-${load}` });
      // oxlint-disable-next-line no-await-in-loop -- one reload after another
      await test.hint();
    }
    expect(test.judge).toHaveBeenCalledTimes(MAX_CALLS_PER_PATH);
    expect((await test.state())?.documents[0]?.judgement).toEqual({
      outcome: "not-sent",
      reason: "path-limit",
    });
    expect(test.lines).toContainEqual(
      expect.objectContaining({ outcome: "not-sent", reason: "path-limit", document: "top" }),
    );
    at += PATH_CALL_WINDOW_MS;
    test.page({ ...page(), documentId: "top-later" });
    await test.hint();
    expect(test.judge).toHaveBeenCalledTimes(MAX_CALLS_PER_PATH + 1);
  });

  it("makes at most a few calls for one document", async () => {
    const test = setup({ judge: () => ({ outcome: "failed", reason: "timeout" }) });
    for (let at = 0; at < MAX_SENDS_PER_DOCUMENT + 2; at += 1) {
      test.page({ ...page(), inputs: [`input-${at}`] });
      // oxlint-disable-next-line no-await-in-loop -- one page change after another
      await test.hint();
    }
    expect(test.judge).toHaveBeenCalledTimes(MAX_SENDS_PER_DOCUMENT);
    expect((await test.state())?.documents[0]?.judgement).toEqual({
      outcome: "not-sent",
      reason: "send-limit",
    });
  });

  it("keeps a document's judgement past its calls, and only logs the send limit", async () => {
    let calls = 0;
    const test = setup({
      judge: (request) => {
        if (request.document === "frame") return judgedFrame(request as never);
        calls += 1;
        return calls < MAX_SENDS_PER_DOCUMENT
          ? { outcome: "failed", reason: "timeout" }
          : judgedTop()(request);
      },
    });
    for (let at = 0; at < MAX_SENDS_PER_DOCUMENT + 1; at += 1) {
      test.page({ ...page(), inputs: ["holder", `input-${at}`] });
      // oxlint-disable-next-line no-await-in-loop -- one page change after another
      await test.hint();
    }
    expect(calls).toBe(MAX_SENDS_PER_DOCUMENT);
    const state = await test.state();
    expect(state?.documents[0]).toMatchObject({
      sends: MAX_SENDS_PER_DOCUMENT,
      judgement: { outcome: "judged", source: "call" },
    });
    // Its frames keep their roles, and the payment frame stays filled.
    expect(state).toMatchObject({ complete: true, frames: [{ fillable: true }, {}] });
    expect(test.lines.at(-2)).toMatchObject({
      document: "top",
      outcome: "not-sent",
      reason: "send-limit",
    });
  });

  it("keeps an abstention, so the page is not sent again", async () => {
    const test = setup({ judge: () => ({ outcome: "abstained", reason: "no-card-form" }) });
    await test.hint();
    test.page({ ...page(), documentId: "top-2" });
    await test.hint();
    expect(test.judge).toHaveBeenCalledTimes(1);
    expect((await test.state())?.documents[0]?.judgement).toEqual({
      outcome: "abstained",
      source: "cache",
      reason: "no-card-form",
    });
  });

  it("joins a call already running for the document", async () => {
    let answer: (outcome: CardFormOutcome) => void = () => undefined;
    const test = setup({
      judge: (request) =>
        request.document === "top"
          ? new Promise((resolve) => (answer = resolve))
          : judgedFrame(request as never),
    });
    await test.hint();
    // While the call runs, the popup sees it pending.
    expect(await test.state()).toMatchObject({
      pending: true,
      documents: [{ document: "top", judgement: { outcome: "pending" } }],
    });
    const ensured = test.forms.handle({ version: 1, type: "card.ensure", tabId: TAB }, {} as never);
    await test.hint();
    expect(test.judge).toHaveBeenCalledTimes(1);
    answer(judgedTop()({ observation: observation(SHOP, ["holder"]), frames: [] } as never));
    // The popup's request looks once more when the running look ended, and finds the page
    // judged: the popup's trigger stands for that look.
    expect(await ensured).toMatchObject({ ok: true, state: { pending: false, trigger: "popup" } });
    await test.settle();
    expect(test.judge.mock.calls.filter(([request]) => request.document === "top")).toHaveLength(1);
  });

  it("answers the popup after the look it started, and ends a run that never settles", async () => {
    let loads = 0;
    let reporting = true;
    const test = setup({
      judge: async (request) => {
        loads += 1;
        if (!reporting) return { outcome: "failed", reason: "timeout" };
        // Each call, the page reloads with other inputs and reports a hint again.
        test.page({ ...page(), documentId: `top-${loads + 1}`, inputs: [`input-${loads}`] });
        void test.forms.handle(
          { version: 1, type: "card.page", hint: true },
          test.topSender() as never,
        );
        await new Promise((resolve) => setTimeout(resolve, 0));
        return request.document === "top"
          ? { outcome: "failed", reason: "timeout" }
          : judgedFrame(request as never);
      },
    });
    await test.forms.handle(
      { version: 1, type: "card.page", hint: true },
      test.topSender() as never,
    );
    const ensured = test.forms.handle({ version: 1, type: "card.ensure", tabId: TAB }, {} as never);
    expect(await ensured).toMatchObject({ ok: true });
    // The look running when the popup asked, then the popup's own; not the ones after it.
    expect(loads).toBeLessThan(MAX_LOOKS_PER_RUN);
    await test.settle();
    // The run stops after its looks; the report heard during the last one is let go.
    expect(test.judge).toHaveBeenCalledTimes(MAX_LOOKS_PER_RUN);
    // The page's next report starts a new run.
    reporting = false;
    await test.hint();
    expect(test.judge).toHaveBeenCalledTimes(MAX_LOOKS_PER_RUN + 1);
  });
});

describe("the popup's card.ensure (trigger B)", () => {
  it("judges a page without a hint that shows inputs, and answers its state", async () => {
    const test = setup();
    const answer = await test.forms.handle(
      { version: 1, type: "card.ensure", tabId: TAB },
      {} as never,
    );
    expect(test.ask).toHaveBeenCalledWith(TAB);
    expect(answer).toMatchObject({
      version: 1,
      ok: true,
      state: { trigger: "popup", complete: true },
    });
    // Opened again on the judged page, it sends nothing more.
    await test.forms.handle({ version: 1, type: "card.ensure", tabId: TAB }, {} as never);
    expect(test.judge).toHaveBeenCalledTimes(2);
  });

  it("answers no state once the tab moved to another page", async () => {
    const test = setup();
    await test.hint();
    test.page({ ...page(), url: `${SHOP}/thanks` });
    expect(await test.state()).toBeUndefined();
    await test.forms.tabUpdated(TAB, `${SHOP}/thanks`);
    expect(test.sessionStore.value).toEqual([]);
  });

  it("answers no state for a page whose top document does not answer", async () => {
    const test = setup();
    test.ask.mockRejectedValueOnce(new Error("no receiver"));
    expect(
      await test.forms.handle({ version: 1, type: "card.ensure", tabId: TAB }, {} as never),
    ).toEqual({ version: 1, ok: true });
    expect(test.judge).not.toHaveBeenCalled();
  });

  it("says why a page with neither inputs nor frames is not sent", async () => {
    const test = setup();
    test.page({ ...page(), inputs: [], frames: [] });
    expect(
      await test.forms.handle({ version: 1, type: "card.ensure", tabId: TAB }, {} as never),
    ).toMatchObject({ state: { blocked: "nothing", documents: [] } });
  });
});

describe("the send conditions", () => {
  const blocked = async (options: Parameters<typeof setup>[0], expected: string, url?: string) => {
    const test = setup(options);
    if (url) test.page({ ...page(), url });
    await test.hint();
    expect(test.judge).not.toHaveBeenCalled();
    expect((await test.state())?.blocked).toBe(expected);
    expect(test.lines).toContainEqual(
      expect.objectContaining({ outcome: "not-sent", reason: expected }),
    );
  };

  it("needs a card item the synced policy allows", async () => {
    await blocked({ catalog: catalog(false) }, "no-card");
    await blocked({ catalog: catalog(true, "locked") }, "vault-locked");
  });

  it("counts only an active card item with a number", () => {
    const vaults = catalog();
    const settings = createDefaultSettings(vaults);
    expect(hasAllowedCard(settings, vaults)).toBe(true);
    const item = vaults.connections[0]!.items[0]!;
    const inactive = structuredClone(vaults);
    inactive.connections[0]!.items[0] = { ...item, inactive: true };
    expect(hasAllowedCard(settings, inactive)).toBe(false);
    const empty = structuredClone(vaults);
    empty.connections[0]!.items[0] = { ...item, fields: [{ ...item.fields[0]!, empty: true }] };
    expect(hasAllowedCard(settings, empty)).toBe(false);
    // A connection the synced policy does not use gives no card.
    expect(hasAllowedCard({ ...settings, accountPolicies: [] }, vaults)).toBe(false);
  });

  it("needs an https top page of an allowed site that is not excluded or paused", async () => {
    await blocked({}, "not-https", "http://shop.example.test/checkout");
    await blocked(
      {
        settings: { excludedSites: [{ hostname: "shop.example.test", includeSubdomains: false }] },
      },
      "site-excluded",
    );
    await blocked(
      {
        settings: {
          allowedSitesEnabled: true,
          allowedSites: [{ hostname: "other.example", includeSubdomains: false }],
        },
      },
      "site-not-allowed",
    );
    await blocked({ pause: { until: Date.now() + 60_000 } }, "site-paused");
    await blocked({ pause: { private: true } }, "private-window");
    await blocked({ pause: { unreadable: true } }, "pause-unreadable");
  });

  it("answers the person's popup in a private window, where a page's hint is not sent", async () => {
    const test = setup({ pause: { private: true } });
    test.pause.mockImplementation(async (_live: unknown, kinds: { private?: false }) =>
      kinds.private === false ? undefined : { private: true },
    );
    await test.forms.handle({ version: 1, type: "card.ensure", tabId: TAB }, {} as never);
    expect(test.judge).toHaveBeenCalled();
    // A page's report there afterwards leaves what the popup found as it was.
    const found = await test.state();
    expect(found).toMatchObject({ trigger: "popup", complete: true });
    await test.hint();
    await test.hint(test.current().frames[0]!);
    expect(await test.state()).toEqual(found);
    expect(test.lines).toContainEqual(
      expect.objectContaining({ trigger: "page", outcome: "not-sent", reason: "private-window" }),
    );
  });

  it("looks again for the popup that opens while a page's look runs in a private window", async () => {
    let release: () => void = () => undefined;
    const test = setup();
    test.pause.mockImplementation(async (_live: unknown, kinds: { private?: false }) => {
      if (kinds.private === false) return undefined;
      await new Promise<void>((resolve) => (release = resolve));
      return { private: true };
    });
    const hinted = test.forms.handle(
      { version: 1, type: "card.page", hint: true },
      test.topSender() as never,
    );
    await test.settle();
    const ensured = test.forms.handle({ version: 1, type: "card.ensure", tabId: TAB }, {} as never);
    release();
    await hinted;
    expect(await ensured).toMatchObject({ state: { trigger: "popup", complete: true } });
    expect((await test.state())?.blocked).toBeUndefined();
  });

  it("asks the page nothing while a send condition fails", async () => {
    const test = setup({
      settings: { excludedSites: [{ hostname: "shop.example.test", includeSubdomains: false }] },
    });
    expect(
      await test.forms.handle({ version: 1, type: "card.ensure", tabId: TAB }, {} as never),
    ).toMatchObject({ state: { blocked: "site-excluded", top: { page: `${SHOP}/checkout` } } });
    await test.hint(test.current().frames[0]!);
    expect(test.ask).not.toHaveBeenCalled();
    expect((await test.state())?.top.documentId).toBeUndefined();
  });

  it("needs personal details allowed for the top page's host and each frame's", async () => {
    await blocked(
      {
        settings: {
          sitePagePermissions: [
            {
              hostname: "shop.example.test",
              includeSubdomains: false,
              permissions: { "personal-details": "off" },
            },
          ],
        },
      },
      "personal-details-off",
    );
    const test = setup({
      settings: {
        sitePagePermissions: [
          {
            hostname: "js.pay.example",
            includeSubdomains: false,
            permissions: { "personal-details": "off" },
          },
        ],
      },
    });
    await test.hint();
    expect(test.judge.mock.calls.map(([request]) => request.document)).toEqual(["top"]);
    expect((await test.state())?.documents[1]).toMatchObject({
      document: "frame",
      origin: PAY,
      judgement: { outcome: "not-sent", reason: "personal-details-off" },
    });
  });

  it("needs a pairing or a key of the device's own, and readable settings", async () => {
    await blocked({ connected: false }, "not-connected");
    await blocked({ settings: null as never }, "settings-unavailable");
  });
});

describe("each tab's card state across a worker restart", () => {
  it("keeps judged documents, and the calls the stopped worker was making as interrupted", async () => {
    let answer: (outcome: CardFormOutcome) => void = () => undefined;
    const store = { value: undefined as unknown };
    const first = setup({
      store,
      judge: () => new Promise((resolve) => (answer = resolve)),
    });
    await first.hint();
    expect((await first.state())?.pending).toBe(true);
    // A new worker reads the state back: the call it was making is lost, so it is sent
    // again at the next look, counted with the lost one.
    const second = setup({ store });
    const restored = await second.state();
    expect(restored).toMatchObject({
      pending: false,
      documents: [{ sends: 1, judgement: { outcome: "failed", reason: "interrupted" } }],
    });
    await second.hint();
    expect(second.judge).toHaveBeenCalledTimes(2);
    expect((await second.state())?.documents[0]?.sends).toBe(2);
    answer({ outcome: "failed", reason: "timeout" });
  });

  it("forgets a closed tab's state, and a look still running leaves none", async () => {
    const test = setup();
    await test.hint();
    await test.forms.tabRemoved(TAB);
    expect(await test.state()).toBeUndefined();
    let answer: (outcome: CardFormOutcome) => void = () => undefined;
    test.judge.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    test.page({ ...page(), documentId: "top-2", inputs: ["other"] });
    await test.hint();
    await test.forms.tabRemoved(TAB);
    answer({ outcome: "failed", reason: "timeout" });
    await test.settle();
    expect(test.sessionStore.value).toEqual([]);
  });

  it("publishes nothing of a look whose tab moved to another page, kept state or not", async () => {
    let release: () => void = () => undefined;
    const test = setup();
    test.pause.mockImplementation(
      () => new Promise((resolve) => (release = () => resolve(undefined))),
    );
    await test.hint();
    // The tab moves on before the look kept any state for the page it started on.
    expect(test.sessionStore.value).toBeUndefined();
    test.page({ ...page(), url: `${SHOP}/thanks` });
    await test.forms.tabUpdated(TAB, `${SHOP}/thanks`);
    release();
    await test.settle();
    expect(test.sessionStore.value ?? []).toEqual([]);
    // A move within the page (its query) changes nothing.
    test.pause.mockImplementation(async () => undefined);
    test.page({ ...page(), url: `${SHOP}/thanks?step=2` });
    await test.hint();
    await test.forms.tabUpdated(TAB, `${SHOP}/thanks?step=2#done`);
    expect((await test.state())?.top.page).toBe(`${SHOP}/thanks`);
  });

  it("answers the fill only a state of the top document it names", async () => {
    const test = setup();
    await test.hint();
    expect(await test.forms.state(TAB, "top-1")).toMatchObject({ top: { documentId: "top-1" } });
    expect(await test.forms.state(TAB, "top-2")).toBeUndefined();
  });
});
