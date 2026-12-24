import { detailLinkKey, detailQuestionKey, type LocalSettings } from "@pateat/contracts";

// How one part of the settings merges between this device's copy and the service's, each
// against the copy they last agreed on (ADR 0013); `settings-sync.ts` says what the parts are.

type DetailLink = NonNullable<LocalSettings["detailLinks"]>[number];

export const same = (left: unknown, right: unknown) =>
  JSON.stringify(left) === JSON.stringify(right);

/**
 * One value merged as an entry is: the service's copy wins when it changed since the
 * base, else a local change, else the service's copy.
 */
export function mergeValue<T>(base: { service: T; local: T }, local: T, service: T): T {
  return same(service, base.service) && !same(local, base.local) ? local : service;
}

/**
 * Per entry, the service's copy wins when it changed since the base, because the service
 * is the source of truth (ADR 0013); otherwise a local change wins; otherwise the
 * service's copy stands, which also applies a merge not yet written locally. Removing
 * an entry is a change.
 */
export function mergeEntries<T>(
  base: { service: T[]; local: T[] },
  local: T[],
  service: T[],
  key: (entry: T) => string,
): T[] {
  const index = (entries: T[]) => new Map(entries.map((entry) => [key(entry), entry]));
  const [bs, bl, l, s] = [index(base.service), index(base.local), index(local), index(service)];
  const merged: T[] = [];
  for (const id of new Set([...s.keys(), ...l.keys(), ...bs.keys(), ...bl.keys()])) {
    const entry =
      same(s.get(id), bs.get(id)) && !same(l.get(id), bl.get(id)) ? l.get(id) : s.get(id);
    if (entry !== undefined) merged.push(entry);
  }
  return merged;
}

/**
 * Detail links merge per link like bindings. Two answers of one login item may also not
 * store the same question; when a local link takes a question the service's copy already
 * gives another field, the service's link stands, and that local link falls back to the
 * service's copy of it, or is left out when the service has none.
 */
export function mergeDetailLinks(
  base: { service: DetailLink[]; local: DetailLink[] },
  local: DetailLink[],
  service: DetailLink[],
): DetailLink[] {
  const merged = mergeEntries(base, local, service, detailLinkKey);
  const serviceLinks = new Map(service.map((link) => [detailLinkKey(link), link]));
  const fromService = (link: DetailLink) => same(link, serviceLinks.get(detailLinkKey(link)));
  const claimed = new Set<string>();
  /** Claims the link's question; false when another link already holds it. */
  const claim = (link: DetailLink) => {
    const question = detailQuestionKey(link);
    if (question === undefined) return true;
    if (claimed.has(question)) return false;
    claimed.add(question);
    return true;
  };
  // The service's links are valid together, so they claim their questions first.
  for (const link of merged.filter(fromService)) claim(link);
  const settled = new Map<DetailLink, DetailLink | undefined>();
  for (const link of merged.filter((entry) => !fromService(entry))) {
    if (claim(link)) continue;
    const fallback = serviceLinks.get(detailLinkKey(link));
    settled.set(link, fallback && claim(fallback) ? fallback : undefined);
  }
  return merged.flatMap((link) => {
    if (!settled.has(link)) return [link];
    const fallback = settled.get(link);
    return fallback ? [fallback] : [];
  });
}
