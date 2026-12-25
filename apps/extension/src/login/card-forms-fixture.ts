import {
  createDefaultSettings,
  type LocalSettings,
  type LoginObservation,
  type VaultCatalog,
} from "@pateat/contracts";
import { vi } from "vitest";
import type { CardFormOutcome } from "../service/card-form";
import { createCardFormCache } from "./card-form-cache";
import { createCardFrameReports } from "./card-form-describe";
import { createCardTabStore, type CardTabState } from "./card-form-state";
import { createCardForms, type CardFormLine } from "./card-forms";
import type { PauseState } from "./pause";

// Synthetic tabs, pages and judgements for the card judgement's worker tests (ADR 0035
// amendment of 2026-12-11). A test that imports this mocks `wxt/browser` first.

export const TAB = 7;
export const SHOP = "https://shop.example.test";
export const PAY = "https://js.pay.example";
export const ADS = "https://ads.example";

export const catalog = (withCard = true, state?: "locked"): VaultCatalog => ({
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

export const observation = (
  origin: string,
  ids: string[],
  path = "/checkout",
): LoginObservation => ({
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

export type FrameDoc = {
  frameId: number;
  documentId: string;
  origin: string | undefined;
  name: string;
  inputs: string[];
  /** Frames inside it, which it describes when the worker asks it for them. */
  frames?: FrameDoc[];
};

/** Every frame of `frames`, those inside them included. */
export const allFrames = (frames: readonly FrameDoc[]): FrameDoc[] =>
  frames.flatMap((frame) => [frame, ...allFrames(frame.frames ?? [])]);

/** A synthetic tab: its top document's inputs and frames, each with its own inputs. */
export function page(
  options: { url?: string; inputs?: string[]; frames?: FrameDoc[]; heading?: string } = {},
) {
  return {
    url: options.url ?? `${SHOP}/checkout?order=1`,
    documentId: "top-1",
    inputs: options.inputs ?? ["holder"],
    /** The top document's only heading, if it has one. */
    heading: options.heading,
    frames: options.frames ?? [
      { frameId: 3, documentId: "pay-1", origin: PAY, name: "card", inputs: ["cardnumber", "exp"] },
      { frameId: 4, documentId: "ad-1", origin: ADS, name: "ad", inputs: ["email"] },
    ],
  };
}
export type Page = ReturnType<typeof page>;

/** What each call answers: the top page's roles by frame name, and each frame's details. */
export const judgedTop = (
  roles: Record<string, string> = { card: "payment-provider", ad: "unrelated" },
) =>
  ((request: { observation: LoginObservation; frames?: { id: string; name?: string }[] }) => ({
    outcome: "judged",
    purpose: "payment",
    details: request.observation.candidates
      .filter((candidate) => candidate.target.value === "holder")
      .map((candidate) => ({ candidate: candidate.id, field: "card-name" })),
    frames: (request.frames ?? []).map((frame) => ({
      frame: frame.id,
      role: roles[frame.name ?? ""] ?? "unclear",
    })),
  })) as (request: unknown) => CardFormOutcome;
export const judgedFrame = (request: { observation: LoginObservation }): CardFormOutcome => ({
  outcome: "judged",
  purpose: "payment",
  details: request.observation.candidates.flatMap(
    (candidate): Extract<CardFormOutcome, { outcome: "judged" }>["details"] =>
      candidate.target.value === "cardnumber"
        ? [{ candidate: candidate.id, field: "card-number" }]
        : candidate.target.value === "exp"
          ? [{ candidate: candidate.id, field: "card-expiry", format: "mm/yy" }]
          : [],
  ),
});

export function setup(
  options: {
    settings?: Partial<LocalSettings>;
    catalog?: VaultCatalog;
    /** The catalog each settings read answers, as a vault locked and unlocked again. */
    vaults?: () => VaultCatalog;
    pause?: unknown;
    connected?: boolean;
    judge?: (request: { document: string }) => Promise<CardFormOutcome> | CardFormOutcome;
    store?: { value: unknown };
    cache?: { value: unknown };
    now?: () => number;
    judged?: (tabId: number) => void;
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
  /** A describing document's frame elements, each posted a nonce its frame reports. */
  const describeFrames = (frames: readonly FrameDoc[], poster: string) => {
    const shown = frames.map((frame, at) => ({
      id: `frame:${at + 1}`,
      name: frame.name,
      box: { x: 0, y: 80 * at, width: 400, height: 60 },
      nonce: crypto.randomUUID(),
    }));
    shown.forEach((frame, at) =>
      reports.report(
        { version: 1, type: "card.frame", nonce: frame.nonce, origin: poster },
        frameSender(frames[at]!) as never,
      ),
    );
    return shown;
  };
  const send = vi.fn(async (target: { documentId: string }, message?: { frames?: number }) => {
    if (target.documentId === tab.documentId) {
      const shown = describeFrames(tab.frames, new URL(tab.url).origin);
      return {
        ok: true,
        document: "top",
        observation: {
          ...observation(new URL(tab.url).origin, tab.inputs),
          ...(tab.heading ? { headings: [tab.heading] } : {}),
        },
        ...(shown.length ? { frames: shown } : {}),
      };
    }
    const frame = allFrames(tab.frames).find((entry) => entry.documentId === target.documentId);
    if (!frame?.origin) return undefined;
    const shown =
      message?.frames === undefined ? [] : describeFrames(frame.frames ?? [], frame.origin);
    return frame.inputs.length || shown.length
      ? {
          ok: true,
          document: "frame",
          observation: observation(frame.origin, frame.inputs, "/elements"),
          ...(shown.length ? { frames: shown } : {}),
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
              catalog: options.vaults?.() ?? vaults,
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
    ...(options.judged ? { judged: options.judged } : {}),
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
