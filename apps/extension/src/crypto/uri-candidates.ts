import {
  createBitwardenUriMatcher,
  type BitwardenUriMatchContext,
} from "@risu729/recludat-provider/metadata";
import { countsOnHttpPage, pageMatches } from "./http-page";
import type { RegexRunner } from "./regex";
import type { UriCandidates } from "./wire";

const fail = (code: "invalid-uri-input" | "resource-limit") => ({
  ok: false as const,
  error: { code },
});

/** Match one complete login snapshot. The caller serializes calls to its Regex Worker. */
export async function matchLoginUris(
  binding: Pick<UriCandidates, "connectionId" | "userId" | "snapshotId">,
  targetUrl: string,
  uriContext: BitwardenUriMatchContext,
  loginUris: ReadonlyMap<string, readonly { uri: string | null; match: number | null }[]>,
  regexRunner: RegexRunner,
) {
  // Admit the context and target once; each item then costs only its own URI rules.
  // Regex URIs are answered from `regexResults`. A first pass collects the patterns not
  // answered yet, they run together in the Regex Worker, and only the items that had
  // one are evaluated again with the results.
  const regexResults = new Map<string, boolean>();
  const regexPending = new Set<string>();
  let httpPage = false;
  let waiting = false;
  const matcher = createBitwardenUriMatcher(targetUrl, uriContext, (pattern) => {
    const answer = regexResults.get(pattern);
    // On an `http:` page a pattern not saved with `http://` would not count (ADR 0050).
    if (answer === undefined && (!httpPage || countsOnHttpPage(pattern))) {
      regexPending.add(pattern);
      waiting = true;
    }
    return answer;
  });
  if (!matcher.ok || matcher.data.targetOrigin.length > 8192) return fail("invalid-uri-input");
  httpPage = matcher.data.targetOrigin.startsWith("http://");
  const evaluations = new Map<string, ReturnType<typeof matcher.data.evaluate>>();
  const waitingItems = new Set<string>();
  for (const [itemId, uris] of loginUris) {
    waiting = false;
    evaluations.set(itemId, matcher.data.evaluate(uris));
    if (waiting) waitingItems.add(itemId);
  }
  if (regexPending.size > 0) {
    for (const [pattern, matched] of await regexRunner.run([...regexPending], targetUrl))
      regexResults.set(pattern, matched);
    for (const itemId of waitingItems)
      evaluations.set(itemId, matcher.data.evaluate(loginUris.get(itemId)));
  }
  const result: UriCandidates = {
    connectionId: binding.connectionId,
    userId: binding.userId,
    snapshotId: binding.snapshotId,
    targetOrigin: matcher.data.targetOrigin,
    candidates: [],
    unavailableUris: [],
    unavailableItemIds: [],
  };
  for (const [itemId, uris] of loginUris) {
    const evaluated = evaluations.get(itemId)!;
    // A single oversized item is reported without hiding unrelated candidates.
    if (!evaluated.ok) {
      result.unavailableItemIds.push(itemId);
      continue;
    }
    const matches = pageMatches(result.targetOrigin, evaluated.data.matches, uris);
    if (matches.length) result.candidates.push({ itemId, matches });
    for (const entry of pageMatches(result.targetOrigin, evaluated.data.unavailableUris, uris))
      result.unavailableUris.push({ itemId, ...entry });
    if (result.unavailableUris.length > 100_000) return fail("resource-limit");
  }
  return { ok: true as const, data: result };
}
