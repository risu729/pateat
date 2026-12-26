import { createDefaultSettings, type LocalSettings, type VaultCatalog } from "@pateat/contracts";
import { vi } from "vitest";
import type { FrameArea } from "../page/frame-covered";
import type { CardFillLine } from "./card-deliver";
import { createCardFill, type CardFillDone } from "./card-fill";
import type { CardFillInput } from "./card-fill-wire";
import { createCardFrameReports } from "./card-form-describe";
import type { CardDocumentState, CardTabState } from "./card-form-state";
import type { CardLogin, CardVerifyHooks } from "./card-verify";
import type { PauseState } from "./pause";
import type { LoginFieldScope } from "./vault";

// A synthetic tab for the popup's card Fill in the worker (ADR 0035 amendment of
// 2026-12-11): an Oracle-like checkout, a vault with one card, and documents that answer
// as their content scripts do. A test that imports this mocks `wxt/browser` first. The test
// card number is a well-known test number.

export const TAB = 7;
export const SHOP = "https://shop.example.test";
export const PAY = "https://js.pay.example";
export const CARD = {
  "card.number": "4111 1111 1111 1111",
  "card.expMonth": "4",
  "card.expYear": "2031",
  "card.code": "123",
  "card.cardholderName": "  TARO YAMADA ",
  "card.brand": "Visa",
};

export function catalog(options: { reprompt?: boolean; locked?: boolean } = {}): VaultCatalog {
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

export const detail = (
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
export function state(overrides: Partial<CardTabState> = {}): CardTabState {
  return {
    version: 1,
    top: { documentId: "top-1", page: `${SHOP}/checkout` },
    trigger: "page",
    updatedAt: 1,
    pending: false,
    verifies: false,
    documents: [
      {
        document: "top",
        frameId: 0,
        documentId: "top-1",
        origin: SHOP,
        path: "/checkout",
        signature: "top",
        sends: 1,
        judgement: {
          outcome: "judged",
          source: "call",
          purpose: "payment",
          meaning: "00000000",
          details: [detail("holder", "card-name")],
        },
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
          purpose: "payment",
          meaning: "00000000",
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
export type ReportFrom = (
  nonce: string,
  frame: { frameId: number; documentId: string },
  poster?: string,
) => void;

/**
 * A describing document's answer to `card.fill.frame` for its frame element `frame`, asked
 * with the frame's inputs' `area` when the frame sent one.
 */
export type Vouch = (
  frame: string,
  report: ReportFrom,
  by: string,
  area?: FrameArea,
) => Promise<unknown>;

export type DocumentAnswer = (
  message: { fillId: string; inputs: CardFillInput[] },
  authorize: (destinations?: string[], lengths?: number[], area?: FrameArea) => Promise<unknown>,
) => Promise<unknown>;

export function setup(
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
    /** A card verification form's part (`card-verify.ts`). */
    verify?: CardVerifyHooks;
    /** The tab's login, and the texts of the input for a bank account's last digits, unlabelled. */
    login?: Pick<CardLogin, "account">;
    texts?: () => string[] | undefined;
    /** What fields of other items than the card hold; one that throws cannot be read. */
    values?: Record<string, () => string>;
    /** A vault and settings store of the test's own, in place of the synthetic ones. */
    vault?: Pick<Parameters<typeof createCardFill>[0], "fields" | "settings">;
    /** Sees each read of a field with the page it is for, before it is answered. */
    onRead?(fieldId: string, scope: LoginFieldScope | undefined): void;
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
  /** The inputs each document was told to fill. */
  const asked: CardFillInput[][] = [];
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
  /**
   * The top document's own answer: the element shows, and its frame reports the nonce;
   * asked with an area, it answers it.
   */
  const vouch: Vouch =
    options.vouch ??
    (async (frame, report, _by, area) => {
      const bound = tabState!.frames.find((entry) => entry.id === frame)!;
      const nonce = crypto.randomUUID();
      report(nonce, bound);
      return { ok: true, nonce, ...(area && { area }) };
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
    fields: async ({ fieldId }, scope) => {
      reads.push(fieldId);
      options.onRead?.(fieldId, scope);
      return options.values?.[fieldId]?.() ?? CARD[fieldId as keyof typeof CARD];
    },
    ...options.vault,
    uses: { all: async () => new Map(), note: async (...args) => void notes.push(args) },
    askMasterPassword,
    report: (line) => lines.push(line),
    ...(options.verify ? { verify: options.verify } : {}),
    login: options.login ?? { account: async () => undefined },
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
        area?: FrameArea;
      };
      sent.push({ documentId: target.documentId, type: typed.type });
      if (typed.type === "card.fill.document") asked.push(typed.inputs);
      if (typed.type === "card.fill.frame")
        return vouch(typed.frame, reportFrom, target.documentId, typed.area);
      if (typed.type === "card.account") return { ok: true, labels: [], texts: options.texts?.() };
      if (typed.type !== "card.fill.document") return { ok: true };
      const entry = tabState!.documents.find((doc) => doc.documentId === target.documentId)!;
      const authorize = async (
        destinations: string[] = [],
        lengths = typed.inputs.map(() => -1),
        area?: FrameArea,
      ) => {
        const grant = await fill.handle(
          {
            version: 1,
            type: "card.fill.authorize",
            fillId: typed.fillId,
            destinations,
            lengths,
            ...(area && { area }),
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
  const press = (itemId = "card-1", documentId = "top-1") =>
    fill.handle(
      {
        version: 1,
        type: "card.fill",
        tabId: TAB,
        documentId,
        connectionId: "personal",
        itemId,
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
    asked,
    notes,
    done,
    askMasterPassword,
    pauseOf,
    setPause: (next: PauseState | undefined) => (pause = next),
    setState: (next: CardTabState | undefined) => (tabState = next),
    navigate: (next: string) => (url = next),
  };
}
