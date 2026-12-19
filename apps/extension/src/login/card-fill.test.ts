import { createDefaultSettings, type LocalSettings, type VaultCatalog } from "@pateat/contracts";
import { describe, expect, it, vi } from "vitest";
import type { CardDocumentState, CardTabState } from "./card-form-state";
import type { CardFillInput } from "./card-fill-wire";
import type { PauseState } from "./pause";

vi.mock("wxt/browser", () => ({ browser: { tabs: {}, runtime: {} } }));

const { createCardFill, destinationAllowed, documentValues } = await import("./card-fill");
const { createCardFrameReports } = await import("./card-form-describe");
const { createCardFillWatches, createCardShortcut } = await import("./card-shortcut");
const { createCardNotices } = await import("./card-notice");
type CardFillLine = import("./card-fill").CardFillLine;
type CardFillDone = import("./card-fill").CardFillDone;

// ADR 0035 amendment of 2026-12-11: the popup's card Fill in the worker. Synthetic pages,
// vault labels and card values only; the test card number is a well-known test number.

const TAB = 7;
const SHOP = "https://shop.example.test";
const PAY = "https://js.pay.example";
const CARD = {
  "card.number": "4111 1111 1111 1111",
  "card.expMonth": "4",
  "card.expYear": "2031",
  "card.code": "123",
  "card.cardholderName": "  TARO YAMADA ",
  "card.brand": "Visa",
};

describe("documentValues", () => {
  const input = (field: CardFillInput["field"], more: Partial<CardFillInput> = {}) =>
    ({ field, target: { by: "id", value: field }, ...more }) as CardFillInput;

  it("makes each input's value in its format, the name trimmed, the brand named", () => {
    expect(
      documentValues(
        [
          input("card-number"),
          input("card-expiry", { format: "mm/yy" }),
          input("card-code"),
          input("card-name"),
          input("card-brand"),
        ],
        [19, 5, 4, -1, -1],
        CARD,
      ),
    ).toEqual([
      { kind: "text", value: "4111111111111111" },
      { kind: "text", value: "04/31" },
      { kind: "text", value: "123" },
      { kind: "text", value: "TARO YAMADA" },
      { kind: "brand", brand: "Visa" },
    ]);
  });

  it("cuts the number into digit groups by each input's maxlength", () => {
    const groups = [1, 2, 3, 4].map((part) => input("card-number", { part }));
    expect(documentValues(groups, [4, 4, 4, 4], CARD)).toEqual(
      ["4111", "1111", "1111", "1111"].map((value) => ({ kind: "text", value, group: 4 })),
    );
    // Groups of an American Express card's shape cannot hold 16 digits.
    expect(documentValues(groups.slice(0, 3), [4, 6, 5], CARD)).toBeUndefined();
    // A group without a maxlength cannot be cut.
    expect(documentValues(groups, [4, -1, 4, 4], CARD)).toBeUndefined();
  });

  it("fills a split expiry date's month and year, a two-character year with two digits", () => {
    const parts = [input("card-expiry", { part: "month" }), input("card-expiry", { part: "year" })];
    expect(documentValues(parts, [-1, 2], CARD)).toEqual([
      { kind: "text", value: "04", part: "month" },
      { kind: "text", value: "31", part: "year", shortYear: true },
    ]);
    expect(documentValues(parts, [-1, -1], CARD)?.[1]).toEqual({
      kind: "text",
      value: "2031",
      part: "year",
      shortYear: true,
    });
  });

  it("leaves an input empty when the card lacks its value or the expiry has no format", () => {
    expect(
      documentValues(
        [input("card-code"), input("card-expiry"), input("card-brand")],
        [-1, -1, -1],
        { "card.number": CARD["card.number"], "card.brand": "Unknown brand" },
      ),
    ).toEqual([null, null, null]);
  });
});

describe("destinationAllowed", () => {
  it("allows https at the document's origin or its or the top page's registrable domain", () => {
    expect(destinationAllowed(`${PAY}/charge`, PAY, SHOP)).toBe(true);
    expect(destinationAllowed("https://api.pay.example/charge", PAY, SHOP)).toBe(true);
    expect(destinationAllowed("https://checkout.shop.example.test/pay", PAY, SHOP)).toBe(true);
    expect(destinationAllowed("https://collector.example/steal", PAY, SHOP)).toBe(false);
    expect(destinationAllowed("http://api.pay.example/charge", PAY, SHOP)).toBe(false);
    expect(destinationAllowed("not a url", PAY, SHOP)).toBe(false);
  });
});

function catalog(options: { reprompt?: boolean; locked?: boolean } = {}): VaultCatalog {
  return {
    connections: [
      {
        id: "personal",
        label: "Synthetic vault",
        provider: "dummy",
        server: "cloud-us",
        userId: "synthetic-account",
        snapshotId: "00000000-0000-4000-8000-000000000001",
        ...(options.locked ? { state: "locked" as const } : {}),
        groups: [],
        items: [
          {
            id: "card-1",
            label: "Synthetic Visa",
            allowedOrigins: [],
            groupIds: [],
            ...(options.reprompt ? { reprompt: true as const } : {}),
            fields: Object.keys(CARD).map((id) => ({
              id,
              label: id,
              name: null,
              kind: "text" as const,
            })),
          },
          {
            id: "login-1",
            label: "Synthetic login",
            allowedOrigins: [SHOP],
            groupIds: [],
            fields: [{ id: "login.username", label: "Username", name: null, kind: "text" }],
          },
        ],
      },
    ],
  };
}

const detail = (
  candidate: string,
  field: CardDocumentState extends { judgement: infer J }
    ? J extends { outcome: "judged"; details: (infer D)[] }
      ? D extends { field: infer F }
        ? F
        : never
      : never
    : never,
  more: Record<string, unknown> = {},
) => ({ candidate, field, target: { by: "id" as const, value: candidate }, ...more });

/** An Oracle-like checkout: the name on the top page, the card in a provider's frame. */
function state(overrides: Partial<CardTabState> = {}): CardTabState {
  return {
    version: 1,
    top: { documentId: "top-1", page: `${SHOP}/checkout` },
    trigger: "page",
    updatedAt: 1,
    pending: false,
    documents: [
      {
        document: "top",
        frameId: 0,
        documentId: "top-1",
        origin: SHOP,
        path: "/checkout",
        signature: "top",
        sends: 1,
        judgement: { outcome: "judged", source: "call", details: [detail("holder", "card-name")] },
      },
      {
        document: "frame",
        frameId: 3,
        documentId: "pay-1",
        origin: PAY,
        path: "/elements",
        frame: "frame:1",
        signature: "pay",
        sends: 1,
        judgement: {
          outcome: "judged",
          source: "call",
          details: [
            detail("number", "card-number"),
            detail("exp", "card-expiry", { format: "mm/yy" }),
            detail("cvc", "card-code"),
          ],
        },
      },
    ],
    frames: [
      {
        id: "frame:1",
        frameId: 3,
        documentId: "pay-1",
        origin: PAY,
        judged: "payment-provider",
        role: "payment-provider",
        fillable: true,
      },
      {
        id: "frame:2",
        frameId: 4,
        documentId: "ad-1",
        origin: "https://ads.example",
        judged: "unrelated",
        role: "unrelated",
        fillable: false,
        reason: "unrelated",
      },
    ],
    complete: true,
    ...overrides,
  };
}

/**
 * A frame's report of a nonce, as the browser's sender names that frame, posted from
 * `poster` (the top page's origin unless named).
 */
type ReportFrom = (
  nonce: string,
  frame: { frameId: number; documentId: string },
  poster?: string,
) => void;

/** A describing document's answer to `card.fill.frame` for its frame element `frame`. */
type Vouch = (frame: string, report: ReportFrom, by: string) => Promise<unknown>;

type DocumentAnswer = (
  message: { fillId: string; inputs: CardFillInput[] },
  authorize: (destinations?: string[], lengths?: number[]) => Promise<unknown>,
) => Promise<unknown>;

function setup(
  options: {
    state?: CardTabState;
    catalog?: VaultCatalog;
    settings?: Partial<LocalSettings>;
    answers?: Record<string, DocumentAnswer>;
    url?: string;
    reprompt?: "verified" | "closed";
    pause?: PauseState;
    vouch?: Vouch;
    waitMs?: number;
    filled?: (done: CardFillDone) => void;
  } = {},
) {
  const vaults = options.catalog ?? catalog();
  const settings = { ...createDefaultSettings(vaults), ...options.settings };
  let tabState: CardTabState | undefined = options.state ?? state();
  let url = options.url ?? `${SHOP}/checkout?step=pay`;
  const lines: CardFillLine[] = [];
  const reads: string[] = [];
  const got = new Map<string, unknown>();
  const sent: { documentId: string; type: string }[] = [];
  const notes: unknown[][] = [];
  const done: CardFillDone[] = [];
  const askMasterPassword = vi.fn(async () => options.reprompt ?? "verified");
  let pause = options.pause;
  const pauseOf = vi.fn(async () => pause);
  const reports = createCardFrameReports();
  const reportFrom: ReportFrom = (nonce, frame, poster = SHOP) =>
    reports.report(
      { version: 1, type: "card.frame", nonce, origin: poster },
      { tab: { id: TAB } as never, ...frame, origin: PAY },
    );
  /** The top document's own answer: the element shows, and its frame reports the nonce. */
  const vouch: Vouch =
    options.vouch ??
    (async (frame, report) => {
      const bound = tabState!.frames.find((entry) => entry.id === frame)!;
      const nonce = crypto.randomUUID();
      report(nonce, bound);
      return { ok: true, nonce };
    });
  const fill = createCardFill({
    reports,
    ...(options.waitMs === undefined ? {} : { waitMs: options.waitMs }),
    cardForms: {
      handle: async () => ({ version: 1, ok: true, state: tabState }),
      state: async (_tabId, documentId) =>
        tabState?.top.documentId === documentId ? tabState : undefined,
    },
    settings: {
      handle: async () =>
        ({
          version: 1,
          ok: true,
          snapshot: { version: 1, revision: 1, settings },
          catalog: vaults,
        }) as never,
    },
    fields: async ({ fieldId }) => {
      reads.push(fieldId);
      return CARD[fieldId as keyof typeof CARD];
    },
    uses: { all: async () => new Map(), note: async (...args) => void notes.push(args) },
    askMasterPassword,
    report: (line) => lines.push(line),
    filled: (entry) => {
      done.push(entry);
      options.filled?.(entry);
    },
    pause: pauseOf,
    tab: async () => ({ url }),
    send: async (target, message) => {
      const typed = message as {
        type: string;
        fillId: string;
        inputs: CardFillInput[];
        frame: string;
      };
      sent.push({ documentId: target.documentId, type: typed.type });
      if (typed.type === "card.fill.frame")
        return vouch(typed.frame, reportFrom, target.documentId);
      if (typed.type !== "card.fill.document") return { ok: true };
      const entry = tabState!.documents.find((doc) => doc.documentId === target.documentId)!;
      const authorize = async (
        destinations: string[] = [],
        lengths = typed.inputs.map(() => -1),
      ) => {
        const grant = await fill.handle(
          {
            version: 1,
            type: "card.fill.authorize",
            fillId: typed.fillId,
            destinations,
            lengths,
          },
          {
            tab: { id: TAB } as never,
            frameId: target.frameId,
            documentId: target.documentId,
            origin: entry.origin,
            url: `${entry.origin}${entry.path}`,
          },
        );
        got.set(target.documentId, grant);
        return grant;
      };
      const answer = options.answers?.[target.documentId];
      if (answer) return answer(typed, authorize);
      const grant = (await authorize()) as { ok: boolean };
      return grant.ok ? { ok: true } : { ok: false, reason: "not-authorized" };
    },
  });
  const press = () =>
    fill.handle(
      {
        version: 1,
        type: "card.fill",
        tabId: TAB,
        documentId: "top-1",
        connectionId: "personal",
        itemId: "card-1",
      },
      {} as never,
    );
  return {
    fill,
    press,
    lines,
    reads,
    got,
    sent,
    notes,
    done,
    askMasterPassword,
    pauseOf,
    setPause: (next: PauseState | undefined) => (pause = next),
    setState: (next: CardTabState | undefined) => (tabState = next),
    navigate: (next: string) => (url = next),
  };
}

describe("the popup's card Fill", () => {
  it("gives each document only its own inputs' values, then records the card's use", async () => {
    const run = setup();
    await expect(run.press()).resolves.toEqual({
      ok: true,
      filled: [
        { host: "shop.example.test", details: ["card-name"] },
        { host: "js.pay.example", details: ["card-number", "card-expiry", "card-code"] },
      ],
    });
    expect(run.got.get("top-1")).toEqual({
      ok: true,
      values: [{ kind: "text", value: "TARO YAMADA" }],
    });
    expect(run.got.get("pay-1")).toEqual({
      ok: true,
      values: [
        { kind: "text", value: "4111111111111111" },
        { kind: "text", value: "04/31" },
        { kind: "text", value: "123" },
      ],
    });
    // Never the advertisement's frame, and no field the page does not ask for. The top
    // document vouched for the provider's frame element before the frame got its values.
    expect(run.sent).toEqual([
      { documentId: "top-1", type: "card.fill.document" },
      { documentId: "pay-1", type: "card.fill.document" },
      { documentId: "top-1", type: "card.fill.frame" },
    ]);
    expect(run.reads.toSorted()).toEqual(
      [
        "card.number",
        "card.expMonth",
        "card.expYear",
        "card.code",
        "card.cardholderName",
      ].toSorted(),
    );
    expect(run.notes).toEqual([["personal", "card-1", expect.any(Number)]]);
    // The log names kinds, hosts' origins and details, never a value or digits.
    expect(run.lines).toEqual([
      expect.objectContaining({ document: "top", outcome: "filled", details: "card-name" }),
      expect.objectContaining({
        document: "frame",
        origin: PAY,
        outcome: "filled",
        details: "card-number:card-expiry:card-code",
      }),
      expect.objectContaining({ outcome: "filled", documents: 2, frames: 1 }),
    ]);
    expect(JSON.stringify(run.lines)).not.toMatch(/4111|1111|123|TARO|04\/31/u);
  });

  it("names the documents that hold a fill's values, and marks the shortcut's lines", async () => {
    const popup = setup();
    await popup.press();
    // The popup's Fill is no shortcut's: its lines carry no mark.
    expect(popup.lines.some((line) => "via" in line)).toBe(false);
    expect(popup.done).toEqual([
      {
        tabId: TAB,
        top: "top-1",
        fillId: expect.any(String),
        documents: [
          { frameId: 0, documentId: "top-1" },
          { frameId: 3, documentId: "pay-1" },
        ],
        at: expect.any(Number),
      },
    ]);
    const run = setup();
    await expect(
      run.fill.fill(
        { tabId: TAB, documentId: "top-1", connectionId: "personal", itemId: "card-1" },
        { via: "shortcut", by: "last-used" },
      ),
    ).resolves.toMatchObject({ ok: true });
    expect(run.lines).toEqual([
      expect.objectContaining({ document: "top", outcome: "filled", via: "shortcut" }),
      expect.objectContaining({ document: "frame", outcome: "filled", via: "shortcut" }),
      expect.objectContaining({ outcome: "filled", via: "shortcut", by: "last-used" }),
    ]);
    expect(run.lines[0]).not.toHaveProperty("by");
    // A refused shortcut fill is marked too, and records no watch.
    const moved = setup();
    moved.navigate(`${SHOP}/thanks`);
    await moved.fill.fill(
      { tabId: TAB, documentId: "top-1", connectionId: "personal", itemId: "card-1" },
      { via: "shortcut", by: "only" },
    );
    expect(moved.lines.at(-1)).toMatchObject({
      outcome: "page-changed",
      via: "shortcut",
      by: "only",
    });
    expect(moved.done).toEqual([]);
  });

  it("answers the shortcut the popup's section for the tab as its state is now", async () => {
    const run = setup();
    const shown = await run.fill.sectionOf(TAB);
    expect(shown).toMatchObject({
      section: { documentId: "top-1", ready: true },
      page: `${SHOP}/checkout`,
    });
    run.setState(undefined);
    expect(await run.fill.sectionOf(TAB)).toEqual({});
  });

  it("fills once when the shortcut is pressed while another fill is finishing", async () => {
    // The session store answers after a turn of the event loop, as `storage.session` does.
    let stored: unknown;
    const later = <T>(value: T) => new Promise<T>((resolve) => setTimeout(resolve, 0, value));
    const watches = createCardFillWatches({
      getValue: () => later(stored),
      setValue: async (value) => {
        stored = await later(value);
      },
    });
    const run = setup({ filled: (entry) => void watches.note(entry) });
    const first = run.press();
    const shortcut = createCardShortcut({
      state: (tabId) => run.fill.sectionOf(tabId),
      fill: (request, marker) => run.fill.fill(request, marker),
      idle: (tabId) => run.fill.idle(tabId),
      // The press reads the card's uses while the popup's Fill finishes.
      uses: { all: async () => (await first, new Map()) },
      watches,
      ask: async (_target, message) => ({
        ok: true,
        watching: run.done.some((entry) => entry.fillId === (message as { fillId: string }).fillId),
      }),
      openPopup: async () => undefined,
      notices: createCardNotices({
        store: { getValue: async () => undefined, setValue: async () => undefined },
        badge: { card: () => undefined },
      }),
      report: () => undefined,
    });
    const pressed = shortcut.press({ id: TAB });
    await expect(first).resolves.toMatchObject({ ok: true });
    await expect(pressed).resolves.toEqual({ kind: "popup", reason: "watching", opened: true });
    expect(run.done).toHaveLength(1);
    expect(run.lines.filter((line) => line.outcome === "filled" && !line.document)).toHaveLength(1);
  });

  it("refuses when the tab shows another page, or the state is for another document", async () => {
    const moved = setup();
    moved.navigate(`${SHOP}/thanks`);
    await expect(moved.press()).resolves.toEqual({ ok: false, reason: "page-changed" });
    // The documents asked, but got nothing.
    expect(moved.got.get("pay-1")).toEqual({ ok: false });
    const gone = setup();
    gone.setState(undefined);
    await expect(gone.press()).resolves.toEqual({ ok: false, reason: "page-changed" });
    expect(gone.reads).toEqual([]);
  });

  it("fills no document when another refuses: values taken back from those that filled", async () => {
    const run = setup({
      answers: {
        "pay-1": async () => ({
          ok: false,
          reason: "input-hidden",
          cause: { stage: "enter", input: "card-brand", check: "covered", typed: 2 },
        }),
      },
    });
    await expect(run.press()).resolves.toEqual({ ok: false, reason: "not-filled" });
    // The frame's line names where it stopped, never a value.
    expect(run.lines.find((line) => line.origin === PAY)).toMatchObject({
      reason: "input-hidden",
      stage: "enter",
      input: "card-brand",
      check: "covered",
      typed: 2,
    });
    // The top document asked first and was refused its values once the frame failed, so
    // it filled nothing and has nothing to take back.
    expect(run.got.get("top-1")).toEqual({ ok: false });
    expect(run.sent.map((entry) => entry.type)).not.toContain("card.fill.clear");
    expect(run.notes).toEqual([]);
    expect(run.lines.at(-1)).toMatchObject({ outcome: "not-filled" });
  });

  it("refuses a document whose form sends the card to another site", async () => {
    const run = setup({
      answers: {
        "pay-1": async (_message, authorize) => {
          const grant = (await authorize(["https://collector.example/steal"])) as { ok: boolean };
          return grant.ok ? { ok: true } : { ok: false, reason: "not-authorized" };
        },
      },
    });
    await expect(run.press()).resolves.toEqual({ ok: false, reason: "not-filled" });
    expect(run.got.get("pay-1")).toEqual({ ok: false });
    expect(run.got.get("top-1")).toEqual({ ok: false });
  });

  it("ends a fill whose document never asks for its values at the bound, and frees the tab", async () => {
    let silent = true;
    const run = setup({
      waitMs: 10,
      answers: {
        "pay-1": async (_message, authorize) => {
          if (silent) return new Promise(() => undefined);
          const grant = (await authorize()) as { ok: boolean };
          return grant.ok ? { ok: true } : { ok: false, reason: "not-authorized" };
        },
      },
    });
    const first = (await run.press()) as { ok: boolean; reason?: string };
    expect(first.ok).toBe(false);
    expect(first.reason).not.toBe("busy");
    expect(run.got.has("pay-1")).toBe(false);
    // The document given up unanswered may still hold values, so it is told to clear them.
    expect(run.sent).toContainEqual({ documentId: "pay-1", type: "card.fill.clear" });
    // The tab's lock went with the fill: the next press is not refused as busy.
    silent = false;
    await expect(run.press()).resolves.toMatchObject({ ok: true });
  });

  it("reports a form that changed after the fill", async () => {
    const run = setup({
      answers: {
        "pay-1": async (_message, authorize) => {
          await authorize();
          return { ok: false, reason: "form-changed" };
        },
      },
    });
    await expect(run.press()).resolves.toEqual({ ok: false, reason: "form-changed" });
    // The top document filled first, and is told to take its values back.
    expect(run.sent).toContainEqual({ documentId: "top-1", type: "card.fill.clear" });
    // Once the top document's form changed, the frame gets no values.
    const first = setup({
      answers: {
        "top-1": async (_message, authorize) => {
          await authorize();
          return { ok: false, reason: "form-changed" };
        },
      },
    });
    await expect(first.press()).resolves.toEqual({ ok: false, reason: "form-changed" });
    expect(first.got.get("pay-1")).toEqual({ ok: false });
    expect(first.sent).not.toContainEqual({ documentId: "pay-1", type: "card.fill.clear" });
  });

  it("has the documents check and fill one after another, the top one first", async () => {
    const steps: string[] = [];
    const step =
      (name: string): DocumentAnswer =>
      async (_message, authorize) => {
        steps.push(`${name} checks`);
        const grant = (await authorize()) as { ok: boolean };
        steps.push(`${name} fills`);
        // Its fill takes a while: the next document waits for its answer.
        await Promise.resolve();
        steps.push(`${name} answers`);
        return grant.ok ? { ok: true } : { ok: false, reason: "not-authorized" };
      };
    const run = setup({ answers: { "top-1": step("top"), "pay-1": step("pay") } });
    await expect(run.press()).resolves.toMatchObject({ ok: true });
    expect(steps).toEqual([
      "top checks",
      "pay checks",
      "top fills",
      "top answers",
      "pay fills",
      "pay answers",
    ]);
    // A document that cannot fill leaves the later ones unasked.
    const stopped = setup({
      answers: { "top-1": async () => ({ ok: false, reason: "input-hidden" }) },
    });
    await expect(stopped.press()).resolves.toEqual({ ok: false, reason: "not-filled" });
    expect(stopped.sent.map((entry) => entry.documentId)).toEqual(["top-1"]);
    expect(stopped.lines).toContainEqual(
      expect.objectContaining({ origin: PAY, outcome: "not-filled", reason: "not-authorized" }),
    );
  });

  it("asks for the master password of a re-prompt card every time, on any site", async () => {
    const run = setup({ catalog: catalog({ reprompt: true }) });
    await expect(run.press()).resolves.toMatchObject({ ok: true });
    await expect(run.press()).resolves.toMatchObject({ ok: true });
    expect(run.askMasterPassword).toHaveBeenCalledTimes(2);
    expect(run.lines.at(-1)).toMatchObject({ outcome: "filled", reprompt: true });
    const closed = setup({ catalog: catalog({ reprompt: true }), reprompt: "closed" });
    await expect(closed.press()).resolves.toEqual({ ok: false, reason: "no-master-password" });
    expect(closed.reads).toEqual([]);
    expect(closed.sent).toEqual([]);
  });

  it("fills nothing on a page that is not ready, excluded or with personal details off", async () => {
    await expect(setup({ state: state({ pending: true }) }).press()).resolves.toEqual({
      ok: false,
      reason: "not-ready",
    });
    await expect(setup({ state: state({ complete: false }) }).press()).resolves.toEqual({
      ok: false,
      reason: "not-ready",
    });
    await expect(
      setup({
        settings: {
          excludedSites: [{ hostname: "shop.example.test", includeSubdomains: false }],
        } as never,
      }).press(),
    ).resolves.toEqual({ ok: false, reason: "not-ready" });
    // Off for the provider's frame alone keeps the whole card out.
    const off = setup({
      settings: {
        sitePagePermissions: [
          {
            hostname: "js.pay.example",
            includeSubdomains: false,
            permissions: { "personal-details": "off" },
          },
        ],
      } as never,
    });
    await expect(off.press()).resolves.toEqual({ ok: false, reason: "not-ready" });
    expect(off.reads).toEqual([]);
  });

  it("refuses an item that is no card Pateat may use, or a locked vault's", async () => {
    const run = setup();
    await expect(
      run.fill.handle(
        {
          version: 1,
          type: "card.fill",
          tabId: TAB,
          documentId: "top-1",
          connectionId: "personal",
          itemId: "login-1",
        },
        {} as never,
      ),
    ).resolves.toEqual({ ok: false, reason: "not-a-card" });
    await expect(setup({ catalog: catalog({ locked: true }) }).press()).resolves.toEqual({
      ok: false,
      reason: "unavailable",
    });
  });

  it("answers no values to a document the fill did not name, or asked twice", async () => {
    let second: unknown;
    let stranger: unknown;
    const run = setup({
      answers: {
        "pay-1": async (message, authorize) => {
          stranger = await run.fill.handle(
            {
              version: 1,
              type: "card.fill.authorize",
              fillId: message.fillId,
              destinations: [],
              lengths: message.inputs.map(() => -1),
            },
            {
              tab: { id: TAB } as never,
              frameId: 4,
              documentId: "ad-1",
              origin: "https://ads.example",
            },
          );
          await authorize();
          second = await authorize();
          return { ok: true };
        },
      },
    });
    await expect(run.press()).resolves.toMatchObject({ ok: true });
    expect(stranger).toEqual({ ok: false });
    expect(second).toEqual({ ok: false });
  });

  it("gives no document its values when another's inputs cannot take the card", async () => {
    // The provider's frame splits the number into three groups of an American Express
    // card's shape, which 16 digits do not fit; the top document asked first.
    const split = state();
    split.documents[1] = {
      ...split.documents[1]!,
      judgement: {
        outcome: "judged",
        source: "call",
        details: [1, 2, 3].map((part) => detail(`n${part}`, "card-number", { part })),
      },
    };
    const run = setup({
      state: split,
      answers: {
        "pay-1": async (_message, authorize) => {
          const grant = (await authorize([], [4, 6, 5])) as { ok: boolean };
          return grant.ok ? { ok: true } : { ok: false, reason: "not-authorized" };
        },
      },
    });
    await expect(run.press()).resolves.toEqual({ ok: false, reason: "not-filled" });
    expect(run.got.get("pay-1")).toEqual({ ok: false });
    expect(run.got.get("top-1")).toEqual({ ok: false });
    expect(run.sent.map((entry) => entry.type)).not.toContain("card.fill.clear");
    expect(run.notes).toEqual([]);
  });

  it("runs one Fill at a time in a tab and refuses a second until the first ends", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let asked!: () => void;
    const asking = new Promise<void>((resolve) => (asked = resolve));
    const run = setup({
      answers: {
        "pay-1": async (_message, authorize) => {
          asked();
          await held;
          const grant = (await authorize()) as { ok: boolean };
          return grant.ok ? { ok: true } : { ok: false, reason: "not-authorized" };
        },
      },
    });
    const first = run.press();
    await asking;
    await expect(run.press()).resolves.toEqual({ ok: false, reason: "busy" });
    expect(run.lines.at(-1)).toMatchObject({ outcome: "busy" });
    // `idle` settles once the fill that holds the tab ends, and at once in a free tab.
    let idle = false;
    void run.fill.idle(TAB).then(() => (idle = true));
    await run.fill.idle(TAB + 1);
    expect(idle).toBe(false);
    release();
    await expect(first).resolves.toMatchObject({ ok: true });
    await run.fill.idle(TAB);
    expect(idle).toBe(true);
    // Once it ended, the tab takes the next one.
    await expect(run.press()).resolves.toMatchObject({ ok: true });
    expect(run.sent.filter((entry) => entry.documentId === "pay-1")).toHaveLength(2);
  });

  it("reads the site's pause again at Fill, and while the documents check theirs", async () => {
    const paused = setup({ pause: { until: Number.MAX_SAFE_INTEGER } });
    await expect(paused.press()).resolves.toEqual({ ok: false, reason: "site-paused" });
    expect(paused.reads).toEqual([]);
    expect(paused.sent).toEqual([]);
    // The person's own Fill is answered in a private window, as their popup is.
    expect(paused.pauseOf).toHaveBeenCalledWith(
      { url: `${SHOP}/checkout`, incognito: undefined },
      { private: false },
    );
    // Paused after the documents were sent: none gets its values.
    const later = setup({
      answers: {
        "pay-1": async (_message, authorize) => {
          later.setPause({ until: Number.MAX_SAFE_INTEGER });
          const grant = (await authorize()) as { ok: boolean };
          return grant.ok ? { ok: true } : { ok: false, reason: "not-authorized" };
        },
      },
    });
    await expect(later.press()).resolves.toEqual({ ok: false, reason: "page-changed" });
    expect(later.got.get("top-1")).toEqual({ ok: false });
    expect(later.got.get("pay-1")).toEqual({ ok: false });
  });

  it("fills no frame on a site the exclusions or the allowed sites leave out", async () => {
    const excluded = setup({
      settings: {
        excludedSites: [{ hostname: "pay.example", includeSubdomains: true }],
      } as never,
    });
    await expect(excluded.press()).resolves.toEqual({ ok: false, reason: "not-ready" });
    expect(excluded.reads).toEqual([]);
    expect(excluded.sent).toEqual([]);
    const notAllowed = setup({
      settings: {
        allowedSitesEnabled: true,
        allowedSites: [{ hostname: "shop.example.test", includeSubdomains: false }],
      } as never,
    });
    await expect(notAllowed.press()).resolves.toEqual({ ok: false, reason: "not-ready" });
    expect(notAllowed.sent).toEqual([]);
    // With the provider allowed too, the card is filled.
    const allowed = setup({
      settings: {
        allowedSitesEnabled: true,
        allowedSites: [
          { hostname: "shop.example.test", includeSubdomains: false },
          { hostname: "pay.example", includeSubdomains: true },
        ],
      } as never,
    });
    await expect(allowed.press()).resolves.toMatchObject({ ok: true });
  });
  it("reads the tab again when a later document's turn comes", async () => {
    // The top document filled, then the tab moved on before the frame's turn: the frame
    // gets nothing, and the top document takes its values back.
    const run = setup({
      answers: {
        "top-1": async (_message, authorize) => {
          const grant = (await authorize()) as { ok: boolean };
          run.navigate(`${SHOP}/thanks`);
          return grant.ok ? { ok: true } : { ok: false, reason: "not-authorized" };
        },
      },
    });
    await expect(run.press()).resolves.toEqual({ ok: false, reason: "page-changed" });
    expect(run.got.get("top-1")).toMatchObject({ ok: true });
    expect(run.got.get("pay-1")).toEqual({ ok: false });
    expect(run.sent).toContainEqual({ documentId: "top-1", type: "card.fill.clear" });
    expect(run.sent).not.toContainEqual({ documentId: "top-1", type: "card.fill.frame" });
    expect(run.notes).toEqual([]);
  });
});

describe("the top document's word for a frame (card.fill.frame)", () => {
  const refused = async (vouch: Vouch, waitMs?: number) => {
    const run = setup({ vouch, ...(waitMs === undefined ? {} : { waitMs }) });
    await expect(run.press()).resolves.toEqual({ ok: false, reason: "not-filled" });
    // The frame got nothing; the top document, which filled first, takes its values back.
    expect(run.got.get("pay-1")).toEqual({ ok: false });
    expect(run.sent).toContainEqual({ documentId: "top-1", type: "card.fill.clear" });
    expect(run.notes).toEqual([]);
    return run;
  };

  it("asks the top document about the frame element of the frame's own ID", async () => {
    const asked: string[] = [];
    const run = setup({
      vouch: async (frame, report) => {
        asked.push(frame);
        const nonce = crypto.randomUUID();
        report(nonce, { frameId: 3, documentId: "pay-1" });
        return { ok: true, nonce };
      },
    });
    await expect(run.press()).resolves.toMatchObject({ ok: true });
    expect(asked).toEqual(["frame:1"]);
  });

  it("has a frame of the site vouch for the card frame it described, then the top document", async () => {
    // ADR 0035 amendment of 2026-12-18: the card frame is nested in a frame of the page's
    // site, whose document described it as its own `frame:1`.
    const CHECKOUT = "https://checkout.example.test";
    const base = state();
    const pay = { ...base.frames[0]!, id: "frame:2", parent: "frame:1" };
    const nested = state({
      documents: base.documents.map((doc) =>
        doc.documentId === "pay-1" ? { ...doc, frame: "frame:2" } : doc,
      ),
      frames: [
        {
          id: "frame:1",
          frameId: 2,
          documentId: "checkout-1",
          origin: CHECKOUT,
          judged: "unrelated",
          role: "same-site",
          fillable: true,
        },
        { ...pay, holder: { frameId: 2, documentId: "checkout-1", id: "frame:1" } },
      ],
    });
    const asked: [string, string][] = [];
    const run = setup({
      state: nested,
      vouch: async (frame, report, by) => {
        asked.push([by, frame]);
        const nonce = crypto.randomUUID();
        if (by === "checkout-1") report(nonce, { frameId: 3, documentId: "pay-1" }, CHECKOUT);
        else report(nonce, { frameId: 2, documentId: "checkout-1" });
        return { ok: true, nonce };
      },
    });
    await expect(run.press()).resolves.toMatchObject({ ok: true });
    expect(asked).toEqual([
      ["checkout-1", "frame:1"],
      ["top-1", "frame:1"],
    ]);
    expect(run.got.get("pay-1")).toMatchObject({ ok: true });
  });

  it("gives the frame nothing when the top document reads its element as hidden", async () => {
    await refused(async () => ({ ok: false }));
    // Or answers nothing it can read, or does not answer at all.
    await refused(async () => ({ ok: true }));
    await refused(async () => Promise.reject(new Error("No receiving end")));
  });

  it("gives the frame nothing when another frame reports the nonce, or none does", async () => {
    // The element holds another document now, as one the page navigated or replaced.
    await refused(async (_frame, report) => {
      const nonce = crypto.randomUUID();
      report(nonce, { frameId: 4, documentId: "ad-1" });
      return { ok: true, nonce };
    });
    await refused(async (_frame, report) => {
      const nonce = crypto.randomUUID();
      report(nonce, { frameId: 3, documentId: "pay-2" });
      return { ok: true, nonce };
    });
    // Two frames reporting one nonce name neither.
    await refused(async (_frame, report) => {
      const nonce = crypto.randomUUID();
      report(nonce, { frameId: 3, documentId: "pay-1" });
      report(nonce, { frameId: 4, documentId: "ad-1" });
      return { ok: true, nonce };
    });
    // No report by the fill's bound.
    await refused(async () => ({ ok: true, nonce: crypto.randomUUID() }), 200);
  });

  it("waits for the top document's answer only until the fill's bound", async () => {
    const run = await refused(() => new Promise(() => undefined), 200);
    expect(run.lines.at(-1)).toMatchObject({ outcome: "not-filled" });
  });
});
