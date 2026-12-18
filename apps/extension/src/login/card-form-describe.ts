import {
  cardFormRequestSchema,
  cardFrameOfPageSite,
  loginOriginSchema,
  MAX_CARD_FRAMES,
  type CardFormRequest,
  type CardFrame,
  type LoginObservation,
} from "@pateat/contracts";
import * as v from "valibot";
import { browser, type Browser } from "wxt/browser";
import { senderDocumentOrigin } from "../messaging/sender";
import { cardDescribedSchema, cardFrameReportSchema, type CardDescribe } from "./card-form-wire";

// The worker's side of describing one document of a payment page for the card judgement
// (ADR 0035 amendment of 2026-12-11): it asks the document, then learns from the browser
// which frame each of the page's frame elements shows, and that frame's origin. Since the
// amendment of 2026-12-18 the documents of frames of the page's site describe their own
// frame elements for the top page's judgement too (`describeCardPage`).

type Sender = Browser.runtime.MessageSender;

/**
 * How long the worker waits, at most, for the frames of a described document to report
 * the nonces it posted them. It waits on the reports and only ends at this bound when a
 * frame has none, as one still loading or without the content script (ADR 0082).
 */
export const CARD_FRAME_REPORT_MS = 1_000;

/**
 * How many levels of documents below the top page describe their frame elements at most
 * (ADR 0035 amendment of 2026-12-18): a frame of the page's site the top page shows, and a
 * frame of the page's site that one shows.
 */
export const MAX_DESCRIBING_DEPTH = 2;

/**
 * How many nonces one watch keeps reports of, counting only reports posted from the origin
 * it watches for: a description posts at most `MAX_CARD_FRAMES`, and the documents of one
 * level of frames of the site, asked at once, at most 64 together (each of the `n` frames
 * described so far may post the `16 - n` left); the rest only a script of that origin
 * could make, which may only make a description drop its frames. A report posted from
 * another origin, as by a frame of another site inside the page, never takes a place.
 */
const MAX_WATCHED_NONCES = MAX_CARD_FRAMES * 4;

/** Which frame of the tab one of the page's frame elements shows. */
export type CardFrameBinding = {
  /** The frame element's ID in the page's description, as `frame:2`, one per page. */
  id: string;
  frameId: number;
  documentId: string;
  /**
   * The frame document's origin as the browser gave it; none when it is opaque or no
   * HTTP(S) origin, and then the frame is not in the request and neither it nor any frame
   * inside it is filled (`cardFrameFillRoles`).
   */
  origin?: string;
  /**
   * The ID of the nearest bound frame around this one: for an element inside a frame of
   * the top page's origin, or of a frame of the page's site that described it; none for a
   * frame of the top page itself.
   */
  parent?: string;
  /**
   * For an element the document of a frame of the page's site described rather than the
   * top document (ADR 0035 amendment of 2026-12-18): that document's frame and document
   * IDs and the element's ID in its own description, which the fill asks it to vouch for.
   */
  holder?: { frameId: number; documentId: string; id: string };
};

/** One document's description, ready for the card judgement's call. */
export type CardDescription = {
  request: Omit<CardFormRequest, "deviceModel">;
  /**
   * For a top document: the frames the page's frame elements show, by their IDs: each the
   * request lists, and each without an origin, which it does not.
   */
  frames: CardFrameBinding[];
};

/**
 * Why a document gave no description: it did not answer (`no-answer`), answered something
 * else (`unexpected-answer`), could not be described (`unsupported-page`,
 * `no-candidates`, `no-locator`), or has nothing to judge (`nothing`): a frame without
 * inputs, or a top document without inputs or a frame the browser named with an HTTP(S)
 * origin.
 */
export type CardDescribeFailure =
  | "no-answer"
  | "unexpected-answer"
  | "unsupported-page"
  | "no-candidates"
  | "no-locator"
  | "nothing";

/** A document's own description, or why it has none. */
export type CardDocumentDescribed =
  | { ok: true; description: CardDescription }
  | { ok: false; reason: CardDescribeFailure };

type Report = {
  frameId: number;
  documentId: string;
  origin: string | undefined;
  /** The origin of the document that posted the nonce, as the frame's message gave it. */
  poster: string;
};

/**
 * The frames' reports of the nonces a describing document posted them (`card.frame`), kept
 * only for a tab whose page is being described or filled: each with the frame's ID,
 * document and origin as the browser's sender gives them and the origin the message that
 * carried the nonce came from, for up to `MAX_WATCHED_NONCES` nonces a watch.
 */
export function createCardFrameReports() {
  const watches = new Map<
    number,
    Set<{ poster: string; reports: Map<string, Report[]>; heard(): void }>
  >();
  return {
    /** The background's `card` area: takes one frame's report, answering nothing. */
    report(request: unknown, sender: Sender): undefined {
      const parsed = v.safeParse(cardFrameReportSchema, request);
      const tabId = sender.tab?.id;
      if (
        !parsed.success ||
        tabId === undefined ||
        typeof sender.frameId !== "number" ||
        sender.frameId === 0 ||
        typeof sender.documentId !== "string"
      )
        return undefined;
      const { nonce, origin: poster } = parsed.output;
      for (const watch of watches.get(tabId) ?? []) {
        // A nonce posted from another origin than the watched document's counts for
        // nothing, so it neither takes one of the watch's places nor wakes it.
        if (poster !== watch.poster) continue;
        if (!watch.reports.has(nonce) && watch.reports.size >= MAX_WATCHED_NONCES) continue;
        const reports = watch.reports.getOrInsertComputed(nonce, () => []);
        // A frame reports each nonce once; the same frame twice is no second frame.
        if (!reports.some((report) => report.documentId === sender.documentId))
          reports.push({
            frameId: sender.frameId,
            documentId: sender.documentId,
            origin: senderDocumentOrigin(sender),
            poster,
          });
        watch.heard();
      }
      return undefined;
    },
    /**
     * Starts keeping `tabId`'s reports of nonces posted from `poster`, the origin of the
     * document that posts them, before that document is asked: a frame may report before
     * its answer arrives. A report of a nonce posted from another origin is not kept: a
     * frame of another site that posts on a nonce it was posted makes no frame inside it
     * take that nonce, and nonces it makes up push out none of the watch's (ADR 0035
     * amendment of 2026-12-18). `frames` waits until each nonce has a report or `boundMs`
     * passed, and gives the frame that reported each, when exactly one did. A nonce two
     * frames reported, which only the describing document's own origin could make, names
     * none. `stop` ends the watch.
     */
    watch(tabId: number, poster: string) {
      let heard = () => undefined as void;
      const watch = { poster, reports: new Map<string, Report[]>(), heard: () => heard() };
      watches.getOrInsertComputed(tabId, () => new Set()).add(watch);
      const posted = (nonce: string) => watch.reports.get(nonce) ?? [];
      return {
        async frames(nonces: readonly string[], boundMs: number): Promise<(Report | undefined)[]> {
          const all = () => nonces.every((nonce) => posted(nonce).length > 0);
          if (!all())
            await new Promise<void>((resolve) => {
              const timer = setTimeout(resolve, boundMs);
              heard = () => {
                if (!all()) return;
                clearTimeout(timer);
                resolve();
              };
            });
          heard = () => undefined;
          return nonces.map((nonce) => {
            const reports = posted(nonce);
            return reports.length === 1 ? reports[0] : undefined;
          });
        },
        stop() {
          const tab = watches.get(tabId);
          tab?.delete(watch);
          if (tab?.size === 0) watches.delete(tabId);
        },
      };
    },
  };
}
export type CardFrameReports = ReturnType<typeof createCardFrameReports>;

/** Sends `card.describe` to one document of a tab. */
export type CardDescribeSend = (
  target: { tabId: number; frameId: number; documentId: string },
  message: CardDescribe,
) => Promise<unknown>;

const sendToDocument: CardDescribeSend = (target, message) =>
  browser.tabs.sendMessage(target.tabId, message, {
    frameId: target.frameId,
    documentId: target.documentId,
  });

type Target = { tabId: number; frameId: number; documentId: string };
type Options = { reports: CardFrameReports; send?: CardDescribeSend; boundMs?: number };

/** A frame element one document described, without its nonce, as that document shows it. */
type ShownFrame = Omit<CardFrame, "origin">;
/** A frame element one document described, bound to the frame it shows. */
type BoundFrame = ShownFrame & { frameId: number; documentId: string; origin?: string };

/**
 * Asks one document to describe itself (`card.describe`), with its frame elements when it
 * is the top document or `frames` asks for them, and binds each frame element to the frame
 * that reported the nonce the document posted it from `poster`, the document's origin as
 * the browser gave it (none binds no frame). An element no frame reported, as one still
 * loading or showing `about:blank`, or whose frame two elements' nonces name, is left out;
 * the parent of one left in skips those left out. `shown` counts every element described.
 */
async function askDocument(
  options: Options,
  target: Target,
  ask: { poster: string | undefined; frames?: number },
): Promise<
  | {
      ok: true;
      document: "top" | "frame";
      observation: LoginObservation;
      frames: BoundFrame[];
      shown: number;
    }
  | { ok: false; reason: CardDescribeFailure }
> {
  const { reports, send = sendToDocument, boundMs = CARD_FRAME_REPORT_MS } = options;
  // A document whose origin the browser did not give binds no frame, so needs no watch.
  const watch = ask.poster === undefined ? undefined : reports.watch(target.tabId, ask.poster);
  try {
    const message: CardDescribe = {
      version: 1,
      type: "card.describe",
      ...(ask.frames === undefined ? {} : { frames: ask.frames }),
    };
    const answer = await send(target, message).catch(() => undefined);
    if (answer === undefined) return { ok: false, reason: "no-answer" };
    const parsed = v.safeParse(cardDescribedSchema, answer);
    if (!parsed.success) return { ok: false, reason: "unexpected-answer" };
    const described = parsed.output;
    if (!described.ok) return { ok: false, reason: described.reason };
    if ((described.document === "top") !== (target.frameId === 0))
      return { ok: false, reason: "unexpected-answer" };
    // A frame that was not asked for its frame elements binds none.
    const shown =
      described.document === "top" || ask.frames !== undefined
        ? (described.frames ?? []).slice(0, ask.frames ?? MAX_CARD_FRAMES)
        : [];
    const found =
      watch === undefined
        ? shown.map(() => undefined)
        : await watch.frames(
            shown.map((frame) => frame.nonce),
            boundMs,
          );
    // A frame two elements' nonces name, which only the describing document's own origin
    // could make, shows neither.
    const shared = (report: Report) =>
      found.filter((other) => other?.documentId === report.documentId).length > 1;
    const frames: BoundFrame[] = [];
    // A frame element's parent left out, as one still loading, gives way to the nearest
    // bound frame around it: every frame the document walked into was of its own origin,
    // so no frame of another site is skipped on the way up.
    const parentOf = (id: string | undefined): string | undefined => {
      for (let at = id; at !== undefined; at = shown.find((frame) => frame.id === at)?.parent)
        if (frames.some((frame) => frame.id === at)) return at;
      return undefined;
    };
    for (const [at, { nonce: _nonce, parent: shownParent, ...frame }] of shown.entries()) {
      const report = found[at];
      if (!report || report.documentId === target.documentId || shared(report)) continue;
      const origin =
        report.origin !== undefined && v.is(loginOriginSchema, report.origin)
          ? report.origin
          : undefined;
      const parent = parentOf(shownParent);
      frames.push({
        ...frame,
        ...(parent === undefined ? {} : { parent }),
        frameId: report.frameId,
        documentId: report.documentId,
        ...(origin === undefined ? {} : { origin }),
      });
    }
    return {
      ok: true,
      document: described.document,
      observation: described.observation,
      frames,
      shown: shown.length,
    };
  } finally {
    watch?.stop();
  }
}

/** A frame's own description for its judgement: its inputs, or `nothing` without any. */
function frameDescription(observation: LoginObservation): CardDocumentDescribed {
  if (!observation.candidates.length) return { ok: false, reason: "nothing" };
  const request = v.safeParse(cardFormRequestSchema, {
    version: 1,
    document: "frame",
    observation,
  });
  return request.success
    ? { ok: true, description: { request: request.output, frames: [] } }
    : { ok: false, reason: "unexpected-answer" };
}

/**
 * Describes one frame's own document for the card judgement (ADR 0035 amendment of
 * 2026-12-11): its answer to `card.describe`, which must say it is a frame's. The request
 * is checked as the service checks it (`cardFormRequestSchema`).
 */
export async function describeCardDocument(
  options: Options,
  target: Target,
): Promise<CardDocumentDescribed> {
  const described = await askDocument(options, target, { poster: undefined });
  if (!described.ok) return described;
  if (described.document === "top") return { ok: false, reason: "unexpected-answer" };
  return frameDescription(described.observation);
}

/** The largest coordinate a description holds, in CSS pixels. */
const maxPixels = 100_000;
const clamp = (value: number) => Math.min(maxPixels, Math.max(-maxPixels, Math.round(value)));

/** One frame element of the page, as the page's description lists it. */
type PageFrame = BoundFrame & {
  /** The levels of describing documents between the top page and the element's own. */
  depth: number;
  /** The origin of the document that described it: the top page's, or its holder's. */
  heldBy: string;
  holder?: CardFrameBinding["holder"];
};

/**
 * Describes a tab's top document and the page's frames for the card judgement (ADR 0035
 * amendments of 2026-12-11 and of 2026-12-18): the top document's own answer to
 * `card.describe`, its frame elements, each bound to the frame whose content script
 * reported the nonce the top page posted it from `pageOrigin`, and the frame elements
 * the documents of frames of the page's site describe, as only the worker can tell which
 * documents those are. A bound frame whose origin is https, of the page's site
 * (`cardFrameOfPageSite`) and not the origin of the document that described it (whose
 * frames of its own origin it walked into already) is asked to describe its frame elements
 * too, down to {@link MAX_DESCRIBING_DEPTH} levels below the top page, one level at a
 * time, and each of its elements bound to the frame that reported the nonce posted from
 * that frame's origin. They join the top page's description as frames nested in it: one
 * ID per page, numbered after the top page's, `parent` the frame that holds them (or the
 * nearest bound one inside it), the box offset by that frame's (roughly: its border and
 * padding are not known), at most `MAX_CARD_FRAMES` frames in all. The request lists each
 * bound frame with an HTTP(S) origin, with `parent` the nearest one listed around it; one
 * without, as a sandboxed frame, keeps its binding only, so neither it nor a frame inside
 * it is filled. `documents` holds, by document ID, the own description of each frame asked
 * to describe its frame elements, which its own judgement reuses. The request is checked
 * as the service checks it (`cardFormRequestSchema`).
 */
export async function describeCardPage(
  options: Options,
  target: Target,
  pageOrigin: string,
): Promise<
  | { ok: true; description: CardDescription; documents: Map<string, CardDocumentDescribed> }
  | { ok: false; reason: CardDescribeFailure }
> {
  const top = await askDocument(options, target, { poster: pageOrigin });
  if (!top.ok) return top;
  if (top.document !== "top") return { ok: false, reason: "unexpected-answer" };
  const entries: PageFrame[] = top.frames.map((frame) => ({
    ...frame,
    depth: 0,
    heldBy: pageOrigin,
  }));
  /** How many frame elements the page's description has used of its `MAX_CARD_FRAMES`. */
  let used = Math.min(top.shown, MAX_CARD_FRAMES);
  const documents = new Map<string, CardDocumentDescribed>();
  const describes = (entry: PageFrame) =>
    entry.depth < MAX_DESCRIBING_DEPTH &&
    entry.origin !== undefined &&
    entry.origin !== entry.heldBy &&
    URL.parse(entry.origin)?.protocol === "https:" &&
    cardFrameOfPageSite(pageOrigin, entry.origin);
  for (let level = entries.filter(describes); level.length && used < MAX_CARD_FRAMES;) {
    const room = MAX_CARD_FRAMES - used;
    // oxlint-disable-next-line no-await-in-loop -- each level's documents are found by the one before
    const answers = await Promise.all(
      level.map((entry) =>
        askDocument(
          options,
          { tabId: target.tabId, frameId: entry.frameId, documentId: entry.documentId },
          { poster: entry.origin, frames: room },
        ),
      ),
    );
    const added: PageFrame[] = [];
    for (const [at, entry] of level.entries()) {
      const answer = answers[at]!;
      if (!answer.ok) {
        documents.set(entry.documentId, answer);
        continue;
      }
      if (answer.document !== "frame") continue;
      documents.set(entry.documentId, frameDescription(answer.observation));
      const base = used;
      const ids = new Map<string, string>();
      for (const frame of answer.frames) {
        const local = Number(frame.id.slice("frame:".length));
        const known = (documentId: string) =>
          documentId === target.documentId ||
          [...entries, ...added].some((other) => other.documentId === documentId);
        if (base + local > MAX_CARD_FRAMES || known(frame.documentId)) continue;
        const id = `frame:${base + local}`;
        ids.set(frame.id, id);
        added.push({
          ...frame,
          id,
          parent: (frame.parent === undefined ? undefined : ids.get(frame.parent)) ?? entry.id,
          box: {
            ...frame.box,
            x: clamp(frame.box.x + entry.box.x),
            y: clamp(frame.box.y + entry.box.y),
          },
          depth: entry.depth + 1,
          heldBy: entry.origin!,
          holder: { frameId: entry.frameId, documentId: entry.documentId, id: frame.id },
        });
      }
      used = Math.min(MAX_CARD_FRAMES, base + answer.shown);
    }
    entries.push(...added);
    level = added.filter(describes);
  }
  const listedParent = (entry: PageFrame): string | undefined => {
    for (
      let at = entries.find((other) => other.id === entry.parent);
      at;
      at = entries.find((other) => other.id === at!.parent)
    )
      if (at.origin !== undefined) return at.id;
    return undefined;
  };
  const listed = entries.flatMap(
    (
      {
        frameId: _frameId,
        documentId: _documentId,
        depth: _depth,
        heldBy: _heldBy,
        holder: _holder,
        parent: _parent,
        ...frame
      },
      at,
    ) => {
      if (frame.origin === undefined) return [];
      const parent = listedParent(entries[at]!);
      return [{ ...frame, ...(parent === undefined ? {} : { parent }) }];
    },
  );
  const frames: CardFrameBinding[] = entries.map((entry) => ({
    id: entry.id,
    frameId: entry.frameId,
    documentId: entry.documentId,
    ...(entry.origin === undefined ? {} : { origin: entry.origin }),
    ...(entry.parent === undefined ? {} : { parent: entry.parent }),
    ...(entry.holder === undefined ? {} : { holder: entry.holder }),
  }));
  const request = v.safeParse(cardFormRequestSchema, {
    version: 1,
    document: "top",
    observation: top.observation,
    ...(listed.length ? { frames: listed } : {}),
  });
  if (!request.success)
    return {
      ok: false,
      reason: top.observation.candidates.length || listed.length ? "unexpected-answer" : "nothing",
    };
  return { ok: true, description: { request: request.output, frames }, documents };
}
