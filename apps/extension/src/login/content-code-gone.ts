import type { LoginFieldTarget } from "@pateat/contracts";
import { visible } from "../page/code-submission";
import { pageChange } from "../page/page-change";
import { pageSigns } from "../page/sign-in-state";
import { matches, pagePath } from "./content-dom";
import type { ContentSession } from "./content-session";

/**
 * Answers `login.code.gone`: whether the page came to show neither the code's `field`, also
 * one it disabled while it checks the code, nor any password input, code input or CAPTCHA
 * within `timeoutMs`, and whether it is on another path than `path` then. The page is read
 * again at each of its changes (ADR 0082). No answer for a document that was cancelled.
 */
export async function codeGone(
  document: Document,
  command: { field: LoginFieldTarget; path: string; timeoutMs: number },
  context: Pick<ContentSession, "cancelled" | "waits">,
): Promise<{ ok: true; moved: boolean } | { ok: false } | undefined> {
  const until = Date.now() + command.timeoutMs;
  while (!context.cancelled) {
    const signs = pageSigns(document);
    if (
      !signs.password &&
      !signs.code &&
      !signs.captcha &&
      !matches(command.field).some((element) => element instanceof HTMLElement && visible(element))
    )
      return { ok: true, moved: pagePath() !== command.path };
    if (Date.now() >= until) return { ok: false };
    // oxlint-disable-next-line no-await-in-loop -- each wait ends at the page's next change
    await pageChange(document, until, context.waits.signal);
  }
  return undefined;
}
