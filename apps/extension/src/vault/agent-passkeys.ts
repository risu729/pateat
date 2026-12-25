import type { SettingsResponse } from "@pateat/contracts";
import type { PasskeySource } from "../passkeys/runtime-shared";
import type { VaultPasskeyCandidate } from "../passkeys/vault";
import { everyNamedUsable, type AgentAccounts } from "./managed-accounts";
import { findLiveSiteCandidates, type LiveUriMatcher } from "./site-candidates";

/**
 * The passkeys of a managed browser once its agent has named accounts (ADR 0093, amendment
 * of 2026-12-24): a request without a login is answered only with those of a named item that
 * matches the site, whatever the saved default is. A login's own item stays as it is.
 */
export function agentPasskeySource({
  source,
  agent,
  settings,
  uris,
}: {
  source: PasskeySource<VaultPasskeyCandidate>;
  agent: AgentAccounts;
  settings(): Promise<SettingsResponse>;
  uris: LiveUriMatcher;
}): PasskeySource<VaultPasskeyCandidate> {
  return {
    ...source,
    async candidates(origin, rpId, signal, only, page) {
      if (only || page?.login) return source.candidates(origin, rpId, signal, only);
      const none = { candidates: [], complete: false };
      const named = await agent.named().catch(() => undefined);
      if (!named) return none;
      if (!named.length) return source.candidates(origin, rpId, signal);
      const saved = await settings();
      if (!saved.ok) return none;
      const { catalog } = saved;
      const local = saved.snapshot.settings;
      if (!everyNamedUsable(local, catalog, named)) return none;
      const site = await findLiveSiteCandidates({
        settings: local,
        catalog,
        url: page?.url ?? origin,
        match: uris,
      });
      if (!site.ok || site.unavailableConnections.length || site.incompleteItems.length)
        return none;
      const found = await source.candidates(origin, rpId, signal);
      if (!found) return undefined;
      const { candidates, complete } = found;
      const own = candidates.filter(({ itemId }) => named.includes(itemId));
      if (!own.length && !site.candidates.some(({ itemId }) => named.includes(itemId)))
        return found;
      return { complete, candidates: own.map((entry) => ({ ...entry, preferred: false })) };
    },
    async sign(candidate, authenticatorData, clientDataHash, signal, page) {
      const named = page.login ? [] : await agent.named();
      const { connectionId, itemId } = candidate;
      // The vault would otherwise hold the choice to the saved default once more.
      const login = named.includes(itemId) ? { connectionId, itemId } : page.login;
      return source.sign(candidate, authenticatorData, clientDataHash, signal, { ...page, login });
    },
  };
}
