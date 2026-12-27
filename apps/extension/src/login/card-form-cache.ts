import {
  cardFormAbstentionSchema,
  cardFormDetailSchema,
  cardPurposeSchema,
  cardVerificationForm,
  loginOriginSchema,
  MAX_CARD_FRAMES,
  type CardFormAbstention,
  type CardFormDetail,
  type CardFormRequest,
  type CardFrameRole,
  type CardPurpose,
  type JudgedCardDocument,
  type LoginMarkerTarget,
  type ObservedCandidate,
} from "@pateat/contracts";
import * as v from "valibot";
import type { TrustedRecord } from "../storage";

// The card judgements this device keeps (ADR 0035 amendment of 2026-12-11): one per origin,
// path and kind of document, on the device only, never synced or sent. A judgement covers
// only the inputs and frames it described: a page that shows another one is judged again.

/**
 * The device's card judgements, in `storage.local` for trusted contexts only. `v4` since a
 * judgement also names a holder name split over two inputs and the script it is asked for
 * in (ADR 0035 amendment of 2026-12-27): those kept before would leave it empty for good.
 */
export const CARD_FORM_CACHE_KEY = "pateat.card-forms.v4";
/** Judgements kept at most; the oldest stored goes first. */
export const CARD_FORM_CACHE_LIMIT = 200;
/**
 * How long a read waits at most for the writes started before it: the bound of a wait on
 * their signal (ADR 0082), so a write that never lands does not hold up a tab's look.
 */
export const CARD_FORM_WRITE_WAIT_MS = 1_000;

/** The digest {@link pageMeaning} gives of what a page says it is. */
export const cardMeaningSchema = v.pipe(v.string(), v.regex(/^[0-9a-f]{8}$/u));

/** How a description names one input or frame, the same in every description of a page. */
const keySchema = v.pipe(v.string(), v.minLength(1), v.maxLength(4096));

const { candidate: _candidate, ...detailEntries } = cardFormDetailSchema.pipe[0].entries;

const entrySchema = v.strictObject({
  document: v.picklist(["top", "frame"]),
  origin: loginOriginSchema,
  path: v.pipe(v.string(), v.minLength(1), v.maxLength(4096)),
  storedAt: v.pipe(v.number(), v.integer(), v.minValue(0)),
  /** Every input the judged description listed, by its key ({@link candidateKey}). */
  candidates: v.pipe(v.array(keySchema), v.maxLength(48)),
  /**
   * The top document's frames it listed, by key ({@link frameKeys}), with the role the
   * judgement named, none when it named none. An `unclear` frame is left out, so a page
   * that shows it is judged again.
   */
  frames: v.optional(
    v.pipe(
      v.array(
        v.strictObject({
          key: keySchema,
          role: v.optional(v.picklist(["same-site", "payment-provider", "unrelated"])),
        }),
      ),
      v.maxLength(MAX_CARD_FRAMES),
    ),
  ),
  result: v.variant("outcome", [
    v.strictObject({
      outcome: v.literal("judged"),
      purpose: cardPurposeSchema,
      meaning: cardMeaningSchema,
      details: v.pipe(
        v.array(v.strictObject({ ...detailEntries, candidate: keySchema })),
        v.maxLength(12),
      ),
    }),
    v.strictObject({ outcome: v.literal("abstained"), reason: cardFormAbstentionSchema }),
  ]),
});
export type CardFormCacheEntry = v.InferOutput<typeof entrySchema>;

const cacheSchema = v.strictObject({
  version: v.literal(1),
  entries: v.pipe(v.array(entrySchema), v.maxLength(CARD_FORM_CACHE_LIMIT)),
});

/** One input's key: its role and locator, which name it in every description of its page. */
export const candidateKey = (candidate: Pick<ObservedCandidate, "role" | "target">) =>
  JSON.stringify([candidate.role, candidate.target]);

type RequestFrame = NonNullable<CardFormRequest["frames"]>[number];

/** FNV-1a over `text`, as 8 hex digits. */
function digest(text: string): string {
  let hash = 0x811c9dc5;
  for (const char of text) {
    hash ^= char.codePointAt(0)!;
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, "0");
}

/**
 * Each frame element's key, in `frames`' order: the frame's origin as the browser gave it,
 * the element's `id`, `name` and `title` as the page around it shows them, and, for a frame
 * nested in a listed frame (`parent`; ADR 0035 amendment of 2026-12-18), a digest of that
 * frame's key. A frame of another origin, one whose element the page named otherwise, or
 * one now in another frame or right in the top page, is another frame, so it never takes
 * over a judged frame's role.
 */
export function frameKeys(frames: readonly RequestFrame[] = []): string[] {
  const byId = new Map<string, string>();
  return frames.map((frame) => {
    const key = JSON.stringify([
      frame.origin ?? null,
      frame.elementId ?? null,
      frame.name ?? null,
      frame.title ?? null,
      // The digest of the parent's key, which holds its own parent's: a key stays short
      // however deep its frame is nested.
      ...(frame.parent === undefined ? [] : [digest(byId.get(frame.parent) ?? "")]),
    ]);
    byId.set(frame.id, key);
    return key;
  });
}

/**
 * A short digest of a description's inputs and frames, by their keys: two descriptions
 * with the same one list the same inputs and frames, nested in the same frames, so the page
 * did not change in what a judgement reads of it (FNV-1a over the sorted keys).
 */
export function descriptionSignature(request: Pick<CardFormRequest, "observation" | "frames">) {
  const keys = [
    ...request.observation.candidates.map((candidate) => `c${candidateKey(candidate)}`),
    ...frameKeys(request.frames).map((key) => `f${key}`),
  ].toSorted();
  return `${keys.length}:${digest(keys.join("\n"))}`;
}

/**
 * A digest of what a page says it is, by the title and headings its description carries: the
 * inputs alone do not tell a card issuer's check from a shop's step that asks for the same
 * two values, so a judgement's `purpose` holds only for the same digest ({@link purposeStands}).
 */
export const pageMeaning = ({ observation }: Pick<CardFormRequest, "observation">): string =>
  digest(JSON.stringify([observation.title ?? null, observation.headings ?? []]));

/**
 * Whether a judgement's `purpose` still holds for `request`. It is read only of a card
 * verification form ({@link cardVerificationForm}), so a payment page whose title or headings
 * change is not judged again for that.
 */
export const purposeStands = (
  judged: { meaning: string; details: JudgedCardDocument["details"] },
  request: Pick<CardFormRequest, "document" | "observation">,
): boolean =>
  request.document === "frame" ||
  judged.meaning === pageMeaning(request) ||
  !cardVerificationForm([{ document: "top", details: judged.details }]);

/** One frame's role by its key ({@link frameKeys}), as the tab's state keeps a judgement's. */
export type CardFrameRoleByKey = {
  key: string;
  role: CardFrameRole;
  /** How many frames of the description share the key, when more than one. */
  count?: number | undefined;
};

/** `request`'s frames, each with its key ({@link frameKeys}). */
function keyedFrames(request: Pick<CardFormRequest, "frames">) {
  const keys = frameKeys(request.frames);
  return (request.frames ?? []).map((frame, at) => ({ frame, key: keys[at]! }));
}

/**
 * The one role every entry of a key's group has (or `null` when none has one), by key; a
 * key whose entries differ, one with a role and one without included, maps to `undefined`.
 * Frames that share a key are told apart by nothing a judgement or a key reads, so a role
 * holds for them only when the judgement gave all of them that same role, as Rakuten's
 * card form, whose three frames of `static-content.payment.global.rakuten.com` carry no
 * id, name or title, all `payment-provider` (2026-12-23).
 */
function rolesByKey(
  entries: readonly { key: string; role?: CardFrameRole | undefined }[],
): Map<string, { count: number; role: CardFrameRole | null | undefined }> {
  const groups = new Map<string, { count: number; role: CardFrameRole | null | undefined }>();
  for (const { key, role } of entries) {
    const named = role ?? null;
    const group = groups.get(key);
    if (!group) groups.set(key, { count: 1, role: named });
    else
      groups.set(key, { count: group.count + 1, role: group.role === named ? named : undefined });
  }
  return groups;
}

/**
 * The roles a judgement of `request` named for its frames (`roles`, by the request's frame
 * IDs), by each frame's key, so a later description of the page, whose IDs may differ,
 * reads them back ({@link frameRolesIn}). Frames that share a key keep one entry, only when
 * the judgement named all of them with the same role; an `unclear` one is kept.
 */
export function frameRolesByKey(
  request: Pick<CardFormRequest, "frames">,
  roles: readonly { frame: string; role: CardFrameRole }[],
): CardFrameRoleByKey[] {
  const byId = new Map(roles.map((entry) => [entry.frame, entry.role]));
  const groups = rolesByKey(
    keyedFrames(request).map(({ frame, key }) => ({ key, role: byId.get(frame.id) })),
  );
  return [...groups].flatMap(([key, { count, role }]) =>
    role ? [{ key, role, ...(count > 1 ? { count } : {}) }] : [],
  );
}

/**
 * The roles `kept` holds by key ({@link frameRolesByKey}), in `request`'s frame IDs: each
 * frame of a kept key has its role, every one of several that share it too, only while
 * `request` shows as many frames of that key as were judged; a frame whose key is not
 * kept, or one more or fewer of a shared key, has none, so a frame added later never takes
 * a role (a look that may make no call keeps the roles of a changed page).
 */
export function frameRolesIn(
  request: Pick<CardFormRequest, "frames">,
  kept: readonly CardFrameRoleByKey[] | undefined,
): { frame: string; role: CardFrameRole }[] {
  const roles = new Map((kept ?? []).map((entry) => [entry.key, entry]));
  const frames = keyedFrames(request);
  const counts = rolesByKey(frames);
  return frames.flatMap(({ frame, key }) => {
    const entry = roles.get(key);
    return entry && (entry.count ?? 1) === counts.get(key)?.count
      ? [{ frame: frame.id, role: entry.role }]
      : [];
  });
}

/** One card detail the device fills, with the input it names in the current description. */
export type CardDocumentDetail = Omit<CardFormDetail, "candidate"> & {
  candidate: string;
  target: LoginMarkerTarget;
};

/** A judgement of one document, in the terms of its current description. */
export type CoveredJudgement =
  | {
      outcome: "judged";
      purpose: CardPurpose;
      /** The digest of the title and headings `purpose` was read with ({@link pageMeaning}). */
      meaning: string;
      details: CardDocumentDetail[];
      /** The role the judgement named for each listed frame, by its current ID. */
      frames: { frame: string; role: CardFrameRole }[];
    }
  | { outcome: "abstained"; reason: CardFormAbstention };

/** Each key of `keys` once, or undefined when one repeats and so names no single element. */
function unique<T>(entries: readonly T[], key: (entry: T) => string): Map<string, T> | undefined {
  const map = new Map<string, T>();
  for (const entry of entries) {
    const at = key(entry);
    if (map.has(at)) return undefined;
    map.set(at, entry);
  }
  return map;
}

/**
 * The judgement `entry` holds of the description `request`, when it covers it: every input
 * the request lists is one the judgement described, named by a key no other input of either
 * shares, its `purpose` still holds ({@link purposeStands}), and every frame key the request shows one it described as many times and kept (an
 * `unclear` frame is not), its frames all judged alike ({@link rolesByKey}). Its details and
 * frame roles are given in the request's own IDs; an input the judgement named that the page
 * no longer shows names nothing.
 */
export function coveredJudgement(
  entry: CardFormCacheEntry,
  request: Pick<CardFormRequest, "document" | "observation" | "frames">,
): CoveredJudgement | undefined {
  if (entry.document !== request.document) return undefined;
  if (entry.origin !== request.observation.origin || entry.path !== request.observation.path)
    return undefined;
  const candidates = unique(request.observation.candidates, candidateKey);
  if (!candidates) return undefined;
  const frames = keyedFrames(request);
  const shown = rolesByKey(frames);
  const judgedFrames = rolesByKey(entry.frames ?? []);
  const described = new Set(entry.candidates);
  if (![...candidates.keys()].every((key) => described.has(key))) return undefined;
  // Each frame key the request shows was described as often, and its frames judged alike.
  for (const [key, { count }] of shown) {
    const judgedKey = judgedFrames.get(key);
    if (judgedKey?.count !== count || judgedKey.role === undefined) return undefined;
  }
  if (entry.result.outcome === "abstained") return entry.result;
  if (!purposeStands(entry.result, request)) return undefined;
  return {
    outcome: "judged",
    purpose: entry.result.purpose,
    meaning: entry.result.meaning,
    details: entry.result.details.flatMap(({ candidate: key, ...detail }) => {
      const candidate = candidates.get(key);
      return candidate ? [{ ...detail, candidate: candidate.id, target: candidate.target }] : [];
    }),
    frames: frames.flatMap(({ frame, key }) => {
      const role = judgedFrames.get(key)?.role;
      return role ? [{ frame: frame.id, role }] : [];
    }),
  };
}

/**
 * The entry to keep for a judged or abstained answer to `request`. A frame judged
 * `unclear` is left out (owner, "do not fill, and judge again"), so the page is judged
 * again.
 */
export function cacheEntry(
  request: Pick<CardFormRequest, "document" | "observation" | "frames">,
  result:
    | {
        outcome: "judged";
        purpose: CardPurpose;
        details: readonly CardFormDetail[];
        frames?: readonly { frame: string; role: CardFrameRole }[] | undefined;
      }
    | { outcome: "abstained"; reason: CardFormAbstention },
  storedAt: number,
): CardFormCacheEntry {
  const byId = new Map(
    request.observation.candidates.map((candidate) => [candidate.id, candidate]),
  );
  const roles = new Map(
    result.outcome === "judged"
      ? (result.frames ?? []).map((frame) => [frame.frame, frame.role])
      : [],
  );
  const keys = frameKeys(request.frames);
  // A key one of whose frames is `unclear` is left out whole, so no other frame of it
  // later stands in for the unclear one.
  const unclear = new Set(
    (request.frames ?? []).flatMap((frame, at) =>
      roles.get(frame.id) === "unclear" ? [keys[at]!] : [],
    ),
  );
  const frames = (request.frames ?? []).flatMap((frame, at) => {
    const role = roles.get(frame.id);
    if (role === "unclear" || unclear.has(keys[at]!)) return [];
    return [{ key: keys[at]!, ...(role ? { role } : {}) }];
  });
  return {
    document: request.document,
    origin: request.observation.origin,
    path: request.observation.path,
    storedAt,
    candidates: request.observation.candidates.map(candidateKey),
    ...(request.document === "top" && request.frames ? { frames } : {}),
    result:
      result.outcome === "abstained"
        ? result
        : {
            outcome: "judged",
            purpose: result.purpose,
            meaning: pageMeaning(request),
            details: result.details.flatMap(({ candidate, ...detail }) => {
              const named = byId.get(candidate);
              return named ? [{ ...detail, candidate: candidateKey(named) }] : [];
            }),
          },
  };
}

/**
 * The device's card judgements (`pateat.card-forms.v4`): read once, then kept in memory;
 * writes land in order. Damaged contents hold no judgement and are replaced by the next
 * write. A failed read is tried again at the next use; a failed write keeps the memory as it
 * was, so the page is judged again later.
 */
export function createCardFormCache(record: Pick<TrustedRecord<unknown>, "read" | "write">) {
  let entries: CardFormCacheEntry[] | undefined;
  let writes: Promise<unknown> = Promise.resolve();
  async function load(): Promise<CardFormCacheEntry[]> {
    if (entries) return entries;
    const stored = await record.read();
    const parsed = v.safeParse(cacheSchema, stored);
    entries = parsed.success ? parsed.output.entries : [];
    return entries;
  }
  const same = (entry: CardFormCacheEntry, document: string, origin: string, path: string) =>
    entry.document === document && entry.origin === origin && entry.path === path;
  return {
    /**
     * The judgement kept for this kind of document on this origin and path, if any, once
     * the writes started before it landed or {@link CARD_FORM_WRITE_WAIT_MS} passed.
     */
    async find(document: "top" | "frame", origin: string, path: string) {
      // A judgement stored a moment ago is read, not the memory from before its write; a
      // write that does not land holds the read up to the bound only, and the memory as
      // it was before that write is read.
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        writes,
        new Promise((resolve) => (timer = setTimeout(resolve, CARD_FORM_WRITE_WAIT_MS))),
      ]);
      clearTimeout(timer);
      const kept = await load().catch(() => undefined);
      return kept?.find((entry) => same(entry, document, origin, path));
    },
    /** Keeps `entry` in place of any of its origin, path and kind, dropping the oldest. */
    store(entry: CardFormCacheEntry): Promise<void> {
      const before = writes;
      const write = (async () => {
        await before;
        const kept = await load();
        const next = [
          ...kept.filter((other) => !same(other, entry.document, entry.origin, entry.path)),
          entry,
        ]
          .toSorted((a, b) => a.storedAt - b.storedAt)
          .slice(-CARD_FORM_CACHE_LIMIT);
        await record.write({ version: 1, entries: next });
        entries = next;
      })();
      writes = write.catch(() => undefined);
      return write;
    },
  };
}
export type CardFormCache = ReturnType<typeof createCardFormCache>;
