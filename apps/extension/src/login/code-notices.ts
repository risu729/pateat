import * as v from "valibot";
import {
  codeNoticeKindSchema,
  codeNoticeReasonSchema,
  codeWaitChannelSchema,
  type CodeNotice,
} from "./code-wait-wire";

// Codes that came for a login's wait and were not typed, and sign-in links that were not
// opened (ADR 0092, "What the person sees", delivery 8): fumi does not notify the person of
// a source the service claimed, so the popup says once, on a page of the site, that one
// came. Only the site, the channel, why it was not typed and when are kept, never the code,
// its sender or its recipient, in `storage.session` so a worker that stops between the code
// and the popup's opening still has it; never sent anywhere.

/** The notices waiting for a popup of their site. */
export const CODE_NOTICES_KEY = "session:pateat.code-notices.v1";
/** A notice no popup showed goes after this long, as the code it tells of is stale. */
export const CODE_NOTICE_MS = 10 * 60_000;
/** Notices kept at most; the oldest goes first. */
const MAX_CODE_NOTICES = 32;

const storedSchema = v.pipe(
  v.array(
    v.strictObject({
      /** The registrable domain of the login's site. */
      site: v.pipe(v.string(), v.minLength(1), v.maxLength(253)),
      channel: codeWaitChannelSchema,
      /**
       * A sign-in link that was not opened (ADR 0092, delivery 8), or a page's choices that were
       * not made (amendment of 2026-12-31); absent for a code.
       */
      kind: codeNoticeKindSchema,
      reason: codeNoticeReasonSchema,
      /** When the code was found not typed, in epoch milliseconds. */
      at: v.pipe(v.number(), v.integer(), v.minValue(0)),
    }),
  ),
  v.maxLength(MAX_CODE_NOTICES),
);
type Stored = v.InferOutput<typeof storedSchema>;

export type CodeNotices = ReturnType<typeof createCodeNotices>;

export function createCodeNotices(
  storage: { getValue(): Promise<unknown>; setValue(value: unknown): Promise<void> },
  now: () => number = Date.now,
) {
  /** One change on the stored list as the last one left it, dropping stale notices. */
  async function apply<T>(edit: (notices: Stored) => { next: Stored; result: T }): Promise<T> {
    const stored = await storage.getValue().catch(() => undefined);
    const parsed = v.safeParse(storedSchema, stored);
    const fresh = (parsed.success ? parsed.output : []).filter(
      (notice) => notice.at <= now() && now() - notice.at < CODE_NOTICE_MS,
    );
    const { next, result } = edit(fresh);
    // The popup asks each second; a list that did not change is not written again.
    if (JSON.stringify(next) !== JSON.stringify(stored ?? []))
      await storage.setValue(next).catch(() => undefined);
    return result;
  }
  // Changes run one at a time.
  let queue: Promise<unknown> = Promise.resolve();
  const change = <T>(edit: (notices: Stored) => { next: Stored; result: T }): Promise<T> => {
    const run = queue.then(() => apply(edit));
    queue = run.catch(() => undefined);
    return run;
  };
  return {
    /** Keeps a notice for the site; a later one for the same site replaces it. */
    add(site: string, notice: CodeNotice): Promise<void> {
      return change((notices) => ({
        next: [
          ...notices.filter((entry) => entry.site !== site),
          {
            site,
            channel: notice.channel,
            ...(notice.kind ? { kind: notice.kind } : {}),
            reason: notice.reason,
            at: now(),
          },
        ].slice(-MAX_CODE_NOTICES),
        result: undefined,
      }));
    },
    /** The site's notice, if one is due, which is then dropped: a popup shows it once. */
    take(site: string): Promise<CodeNotice | undefined> {
      return change((notices) => {
        const found = notices.find((entry) => entry.site === site);
        return {
          next: notices.filter((entry) => entry.site !== site),
          result: found && {
            channel: found.channel,
            ...(found.kind ? { kind: found.kind } : {}),
            reason: found.reason,
          },
        };
      });
    },
  };
}

/** Notices kept in memory only, for a runtime given no storage. */
export function memoryCodeNotices(now?: () => number): CodeNotices {
  let value: unknown;
  return createCodeNotices(
    {
      getValue: async () => value,
      setValue: async (next) => {
        value = next;
      },
    },
    now,
  );
}
