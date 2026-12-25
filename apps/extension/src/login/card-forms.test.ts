import { createDefaultSettings, type LoginObservation } from "@pateat/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { CardFormOutcome } from "../service/card-form";

vi.mock("wxt/browser", () => ({ browser: { tabs: {}, runtime: {} } }));

const { ADS, catalog, judgedFrame, judgedTop, observation, page, PAY, setup, SHOP, TAB } =
  await import("./card-forms-fixture");
const {
  hasAllowedCard,
  MAX_CALLS_PER_PATH,
  MAX_LOOKS_PER_RUN,
  MAX_SENDS_PER_DOCUMENT,
  PATH_CALL_WINDOW_MS,
} = await import("./card-forms");

// ADR 0035 amendment of 2026-12-11: which payment pages the worker sends, when, what it
// keeps and what each tab's state tells the popup. Synthetic tabs, pages and judgements.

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
      verifies: false,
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
          purpose: "payment",
          meaning: expect.stringMatching(/^[0-9a-f]{8}$/u),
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

  it("logs why a frame it lets be filled is not judged, and keeps the page's counts", async () => {
    // A payment frame without inputs of its own, as one whose card inputs are in a frame
    // of another origin inside it, which is not described (ADR 0035 "Limits").
    const test = setup();
    test.page({
      ...page(),
      frames: [{ frameId: 3, documentId: "pay-1", origin: PAY, name: "card", inputs: [] }],
    });
    await test.hint();
    expect(test.judge.mock.calls.map(([request]) => request.document)).toEqual(["top"]);
    expect(test.lines).toEqual(
      expect.arrayContaining([
        {
          tabId: TAB,
          trigger: "page",
          origin: PAY,
          document: "frame",
          outcome: "not-sent",
          reason: "no-inputs",
        },
        expect.objectContaining({ outcome: "page", documents: 1, frames: 1, complete: false }),
      ]),
    );
    // The tab's state gets no entry for the frame.
    expect((await test.state())?.documents.map((entry) => entry.document)).toEqual(["top"]);
  });

  it("logs a frame's failed description and a frame that moved to another origin", async () => {
    const test = setup();
    const answer = test.send.getMockImplementation()!;
    let frameAnswer: unknown = { ok: false, reason: "unsupported-page" };
    test.send.mockImplementation(async (target) =>
      target.documentId === "pay-1" ? (frameAnswer as never) : answer(target),
    );
    test.page({ ...page(), frames: [page().frames[0]!] });
    await test.hint();
    expect(test.lines).toContainEqual(
      expect.objectContaining({
        origin: PAY,
        document: "frame",
        outcome: "not-sent",
        reason: "unsupported-page",
      }),
    );
    frameAnswer = undefined;
    await test.hint();
    expect(test.lines).toContainEqual(
      expect.objectContaining({ origin: PAY, document: "frame", reason: "no-answer" }),
    );
    frameAnswer = {
      ok: true,
      document: "frame",
      observation: observation(ADS, ["cardnumber"], "/elements"),
    };
    await test.hint();
    expect(test.lines).toContainEqual(
      expect.objectContaining({ origin: PAY, document: "frame", reason: "frame-moved" }),
    );
    // Only the top page was sent.
    expect(test.judge.mock.calls.map(([request]) => request.document)).toEqual(["top"]);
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

  it("logs which check refused the model's answer", async () => {
    const test = setup({
      judge: () => ({ outcome: "failed", reason: "invalid-output", rejection: "parts" }),
    });
    await test.hint();
    expect(test.lines).toContainEqual(
      expect.objectContaining({
        outcome: "failed",
        reason: "invalid-output",
        rejection: "parts",
        document: "top",
      }),
    );
    expect((await test.state())?.documents[0]?.judgement).toEqual({
      outcome: "failed",
      reason: "invalid-output",
    });
  });

  it("joins an expiry date's month and year judged in frames of their own", async () => {
    // Rakuten's shape: the number, the month select and the year select each in a frame
    // of one payment origin, the holder name in the top page.
    const frames = (months: number) => [
      { frameId: 3, documentId: "number-1", origin: PAY, name: "number", inputs: ["cardnumber"] },
      ...Array.from({ length: months }, (_, at) => ({
        frameId: 4 + at,
        documentId: `month-${at + 1}`,
        origin: PAY,
        name: "month",
        inputs: ["month"],
      })),
      { frameId: 9, documentId: "year-1", origin: PAY, name: "year", inputs: ["year"] },
    ];
    const judge = (request: { document: string; observation?: LoginObservation }) => {
      if (request.document === "top")
        return judgedTop({
          number: "payment-provider",
          month: "payment-provider",
          year: "payment-provider",
        })(request);
      const [candidate] = request.observation!.candidates;
      const value = candidate!.target.value;
      return value === "cardnumber"
        ? judgedFrame(request as never)
        : ({
            outcome: "judged",
            details: [
              value === "month"
                ? { candidate: candidate!.id, field: "card-expiry", part: "month", format: "mm" }
                : { candidate: candidate!.id, field: "card-expiry", part: "year", format: "yyyy" },
            ],
          } as CardFormOutcome);
    };
    const test = setup({ judge });
    test.page(page({ frames: frames(1) }));
    await test.hint();
    expect(test.judge).toHaveBeenCalledTimes(4);
    expect(await test.state()).toMatchObject({ complete: true });
    // The month judged in two frames would be two forms.
    const twice = setup({ judge });
    twice.page(page({ frames: frames(2) }));
    await twice.hint();
    expect(twice.judge).toHaveBeenCalledTimes(5);
    expect(await twice.state()).toMatchObject({ complete: false });
  });

  it("keeps the roles of frames that share a key on a later look, when all were judged alike", async () => {
    // Rakuten's card form (2026-12-23): its three frames of one payment origin carry no
    // id, name or title that tells them apart; a later look kept the top page's judgement
    // but no frame role, so the page read as incomplete.
    const frames = ["cardnumber", "month", "year"].map((input, at) => ({
      frameId: 3 + at,
      documentId: `${input}-1`,
      origin: PAY,
      name: "pv",
      inputs: [input],
    }));
    const judge = (request: { document: string; observation?: LoginObservation }) => {
      if (request.document === "top") return judgedTop({ pv: "payment-provider" })(request);
      const [candidate] = request.observation!.candidates;
      const value = candidate!.target.value;
      return value === "cardnumber"
        ? judgedFrame(request as never)
        : ({
            outcome: "judged",
            details: [
              value === "month"
                ? { candidate: candidate!.id, field: "card-expiry", part: "month", format: "mm" }
                : { candidate: candidate!.id, field: "card-expiry", part: "year", format: "yy" },
            ],
          } as CardFormOutcome);
    };
    const test = setup({ judge });
    test.page(page({ frames }));
    await test.hint();
    expect(test.judge).toHaveBeenCalledTimes(4);
    expect(await test.state()).toMatchObject({ complete: true });
    // The look the popup or a page's report starts keeps every judgement, frames' roles
    // included, without a call.
    await test.hint();
    expect(test.judge).toHaveBeenCalledTimes(4);
    const state = await test.state();
    expect(state).toMatchObject({ complete: true });
    expect(state?.frames?.filter((frame: { fillable: boolean }) => frame.fillable)).toHaveLength(3);
  });

  it("keeps a failed call's outcome and calls across a locked vault, also in a new worker", async () => {
    let locked = false;
    const store = { value: undefined as unknown };
    const options = {
      store,
      vaults: () => (locked ? catalog(true, "locked") : catalog()),
      judge: (): CardFormOutcome => ({ outcome: "failed", reason: "timeout" }),
    };
    const test = setup(options);
    await test.hint();
    expect(test.judge).toHaveBeenCalledTimes(1);
    // The vault locks: the page's hint is not sent, and its state keeps the outcome.
    locked = true;
    await test.hint();
    expect(await test.state()).toMatchObject({
      blocked: "vault-locked",
      complete: false,
      documents: [{ sends: 1, judgement: { outcome: "failed", reason: "timeout" } }],
    });
    // The popup, which names no top document before the page is asked, leaves none.
    await test.forms.handle({ version: 1, type: "card.ensure", tabId: TAB }, {} as never);
    expect((await test.state())?.documents).toEqual([]);
    // Unlocked, the unchanged page is not sent again: the worker kept its outcome.
    locked = false;
    await test.hint();
    expect(test.judge).toHaveBeenCalledTimes(1);
    expect((await test.state())?.documents[0]).toMatchObject({
      sends: 1,
      judgement: { outcome: "failed", reason: "timeout" },
    });
    // A new worker reads it from the state a blocked look of the same document left.
    locked = true;
    await test.hint();
    locked = false;
    const restarted = setup(options);
    await restarted.hint();
    expect(restarted.judge).not.toHaveBeenCalled();
    // A changed page is sent again.
    test.page({ ...page(), inputs: ["holder", "code"] });
    await test.hint();
    expect(test.judge).toHaveBeenCalledTimes(2);
  });

  it("keeps an unclear frame's outcome across a description that did not answer", async () => {
    const test = setup({
      judge: (request) =>
        request.document === "top"
          ? judgedTop({ card: "unclear", ad: "unrelated" })(request)
          : judgedFrame(request as never),
    });
    await test.hint();
    expect(test.judge).toHaveBeenCalledTimes(1);
    const frames = (await test.state())?.frames;
    test.send.mockResolvedValueOnce(undefined);
    await test.hint();
    expect(await test.state()).toMatchObject({ blocked: "no-answer", frames });
    await test.hint();
    expect(test.judge).toHaveBeenCalledTimes(1);
    expect(await test.state()).toMatchObject({ frames });
    expect((await test.state())?.blocked).toBeUndefined();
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

  it("gives the popup a look of its own when it asks during a run's last look", async () => {
    let loads = 0;
    let hold: (() => void) | undefined;
    const held = new Promise<void>((resolve) => (hold = resolve));
    const test = setup({
      judge: async () => {
        loads += 1;
        // Each call, the page reloads with other inputs and reports a hint again.
        test.page({ ...page(), documentId: `top-${loads + 1}`, inputs: [`input-${loads}`] });
        void test.forms.handle(
          { version: 1, type: "card.page", hint: true },
          test.topSender() as never,
        );
        if (loads === MAX_LOOKS_PER_RUN) await held;
        return { outcome: "failed", reason: "timeout" };
      },
    });
    await test.forms.handle(
      { version: 1, type: "card.page", hint: true },
      test.topSender() as never,
    );
    await vi.waitFor(() => expect(loads).toBe(MAX_LOOKS_PER_RUN));
    // The popup opens during the run's last look.
    const ensured = test.forms.handle({ version: 1, type: "card.ensure", tabId: TAB }, {} as never);
    hold?.();
    expect(await ensured).toMatchObject({
      ok: true,
      state: { trigger: "popup", top: { documentId: `top-${MAX_LOOKS_PER_RUN + 1}` } },
    });
    expect(loads).toBe(MAX_LOOKS_PER_RUN + 1);
    // The report heard during the popup's look is let go.
    await test.settle();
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
    expect(test.lines).toEqual([
      { tabId: TAB, trigger: "popup", origin: SHOP, outcome: "not-sent", reason: "no-report" },
    ]);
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
