import * as v from "valibot";
import type { TrustedRecord } from "../../storage";
import { path } from "../wire/primitives";

// The pages after a login that led to a page asking for a code sent to the person (ADR 0035
// amendment of 2026-12-25): Pateat waits for such a page's code beside the person's first
// press there, as the site may send it before the code's page loads. Only origins and paths
// as observed (`observedPath`, ADR 0039) are kept, on the device alone: no button, no text,
// and nothing of a private window.

export const CODE_PAGES_KEY = "pateat.code-pages.v1";
/** Pages kept at most; the one that led to a code page longest ago goes first. */
export const MAX_CODE_PAGES = 100;

const codePagesSchema = v.pipe(
  v.array(v.strictObject({ origin: v.pipe(v.string(), v.minLength(1), v.maxLength(300)), path })),
  v.maxLength(MAX_CODE_PAGES),
);
export type CodePage = v.InferOutput<typeof codePagesSchema>[number];
export type CodePages = ReturnType<typeof createCodePages>;

export function createCodePages(record: TrustedRecord<CodePage[]>) {
  const same = (one: CodePage, other: CodePage) =>
    one.origin === other.origin && one.path === other.path;
  const read = async (): Promise<CodePage[]> => {
    const parsed = v.safeParse(codePagesSchema, await record.read().catch(() => undefined));
    return parsed.success ? parsed.output : [];
  };
  // Changes run one at a time.
  let queue: Promise<unknown> = Promise.resolve();
  return {
    /** Whether this page led to a code page before. */
    async leadsToCode(page: CodePage): Promise<boolean> {
      await queue;
      return (await read()).some((entry) => same(entry, page));
    },
    /** Remembers that this page led to a code page, as the latest one that did. */
    rememberCodePage(page: CodePage): Promise<void> {
      const run = queue.then(async () => {
        const pages = await read();
        if (pages[0] && same(pages[0], page)) return undefined;
        await record.write(
          [page, ...pages.filter((entry) => !same(entry, page))].slice(0, MAX_CODE_PAGES),
        );
        return undefined;
      });
      queue = run.catch(() => undefined);
      return run.catch(() => undefined);
    },
  };
}
