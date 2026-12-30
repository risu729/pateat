import { onlyChoicesSince, type SettingsResponse } from "@pateat/contracts";
import { type DestinationAnswer } from "../wire";
import { type Execution } from "./types";
import { sameSiteAs } from "./steps";
import { probeDocument } from "./messages";
import type { Runtime } from "./state";
import { ssoChild } from "./sso-state";
import { ssoScope } from "./sso-scope";
import { itemMatchesUrl } from "./plan";

/**
 * Why a step's form may not submit to `destination`, an HTTP(S) URL off the document's
 * origin (ADR 0051): it must be on the document's site, with no credentials in the URL
 * (`cross-site`), through HTTPS
 * unless the document itself is HTTP (`insecure`), at a site Pateat may act on
 * (`no-site-access`, also for an excluded site), and matched by the login's item under
 * its URI match detection (`item-mismatch`). `unchecked` when the settings changed or the
 * item's rules could not be evaluated now.
 */
export async function destinationRefusal(
  rt: Runtime,
  run: Execution,
  destination: URL,
): Promise<Exclude<DestinationAnswer, { ok: true }>["reason"] | undefined> {
  if (ssoChild(rt.sso, run.metadata)) {
    const parent = rt.sso.flows.get(run.metadata.document.tabId);
    if (
      !parent ||
      parent.childId !== run.metadata.id ||
      destination.origin !== parent.selected.origin
    )
      return "item-mismatch";
    const refusal = await accountDestinationRefusal(
      rt,
      {
        origin: run.live.document.origin,
        account: run.metadata.account,
        policyRevision: run.metadata.policyRevision,
      },
      destination,
    );
    if (refusal) return refusal;
    return (await ssoScope(rt, parent, run.live))?.() ? undefined : "unchecked";
  }
  return accountDestinationRefusal(
    rt,
    {
      origin: run.live.document.origin,
      account: run.metadata.account,
      policyRevision: run.metadata.policyRevision,
    },
    destination,
  );
}

/**
 * The same destination policy for an ordinary step and a document-bound detail fill. `read`
 * gives the settings with the vault's metadata: a caller that has just read the vault may
 * give what that read returned (`heldSettings`).
 */
export async function accountDestinationRefusal(
  rt: Runtime,
  context: {
    origin: string;
    account: { connectionId: string; itemId: string };
    policyRevision: number;
  },
  destination: URL,
  read: () => Promise<SettingsResponse> = () =>
    rt.settings.handle({ version: 1, type: "settings.get" }),
): Promise<Exclude<DestinationAnswer, { ok: true }>["reason"] | undefined> {
  const page = new URL(context.origin);
  // HTTPS, or HTTP from an HTTP document (ADR 0050); the content script sends no other.
  if (
    destination.protocol !== "https:" &&
    (destination.protocol !== "http:" || page.protocol !== "http:")
  )
    return "insecure";
  if (destination.username || destination.password || !sameSiteAs(page.origin)(destination))
    return "cross-site";
  const admission = probeDocument(rt, destination)
    ? "admitted"
    : await rt.sites?.admission(destination).catch(() => "settings-unavailable" as const);
  if (admission === "settings-unavailable") return "unchecked";
  if (admission !== "admitted") return "no-site-access";
  const snapshot = await read().catch(() => undefined);
  if (!snapshot?.ok || !onlyChoicesSince(snapshot.snapshot, context.policyRevision))
    return "unchecked";
  const matched = await itemMatchesUrl(
    rt,
    snapshot,
    context.account,
    destination.href,
    snapshot.catalog,
  );
  if (!("reason" in matched)) return undefined;
  // A Bitwarden connection without a snapshot is one whose vault is not readable now.
  const connection = snapshot.catalog.connections.find(
    (entry) => entry.id === context.account.connectionId,
  );
  const unreadable = connection?.provider === "bitwarden" && !connection.snapshotId;
  return matched.reason === "mismatch" && !unreadable ? "item-mismatch" : "unchecked";
}
