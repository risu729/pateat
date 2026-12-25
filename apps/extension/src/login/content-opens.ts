import { entryRefusal } from "../page/entry";
import { answerInput } from "../page/identifier-field";
import { queryAll, readingPage } from "../page/shadow";
import { typesText } from "../page/target-state";
import { offerQuietMs, pagePath, showsSignIn } from "./content-dom";

/** What an entry may be, looked at before its text and box are read. */
const controls = "button, input[type=button], [role=button], a[href]";

/**
 * Watches a path where a recipe's first step is stored for a page that shows no field to
 * type in, only controls, one of which may open the sign-in form (ADR 0031 amendment of
 * 2026-12-25), as JetBrains Account's "Continue with email": reported once per path, after
 * the DOM was quiet for the offer's quiet time (ADR 0057). The background decides whether an
 * entry is sought or pressed there.
 */
export function createOpensWatch(page: {
  /** Whether such a page may be reported now: a first step is watched here and none shows. */
  waits: () => boolean;
  /** Whether the page lists accounts, whose own way in is the list (ADR 0028). */
  lists: () => boolean;
  report: (path: string) => void;
}) {
  const reported = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const stop = () => {
    clearTimeout(timer);
    timer = undefined;
  };
  const opens = () =>
    page.waits() &&
    !showsSignIn() &&
    !typesText() &&
    !answerInput(document) &&
    !page.lists() &&
    queryAll(document, controls).some((element) => entryRefusal(element) === undefined);
  /** Starts the quiet wait, unless one runs or the path was reported. */
  function look(): void {
    if (timer === undefined && !reported.has(pagePath()) && page.waits()) wait();
  }
  function wait(): void {
    const path = pagePath();
    timer = setTimeout(() => {
      timer = undefined;
      if (pagePath() !== path) return look();
      if (reported.has(path) || !readingPage(opens)) return;
      reported.add(path);
      page.report(path);
    }, offerQuietMs);
  }
  return {
    look,
    stop,
    waiting: () => timer !== undefined,
    /** Starts a quiet wait that runs again, without reading the page (ADR 0082). */
    changed: () => {
      if (timer === undefined) return;
      stop();
      wait();
    },
    /** Lets every path be reported again, as `login.reconnect` `fresh` does. */
    forget: () => {
      stop();
      reported.clear();
    },
  };
}
