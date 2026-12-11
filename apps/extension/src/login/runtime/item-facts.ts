import {
  loginFieldFacts,
  type LoginItemFacts,
  type VaultConnectionMetadata,
} from "@pateat/contracts";
import { probeMode } from "./constants";
import type { Runtime } from "./state";

/**
 * The item's facts for a new login (ADR 0027): its password and TOTP fields from the
 * catalog's value-free flags and the account's allowed fields, and its passkeys from one
 * vault search. Read once per login; never sent anywhere. Without `passkeys`, as on a site
 * whose passkey requests go to the browser (ADR 0007), the item holds no passkey here and
 * the vault is not searched.
 */
export async function itemFacts(
  rt: Runtime,
  connection: VaultConnectionMetadata,
  owner: { origin: string; connectionId: string; itemId: string; fieldIds: string[] },
  passkeys = true,
): Promise<LoginItemFacts> {
  const item = connection.items.find((entry) => entry.id === owner.itemId);
  const fieldFacts = item
    ? loginFieldFacts(item, owner.fieldIds)
    : { password: false, totp: false };
  // The synthetic probe item names its password field `password`; it holds a value unless
  // the probe says it holds none (ADR 0092, delivery 8).
  if (
    probeMode &&
    owner.origin === rt.vars.origin &&
    owner.fieldIds.includes("password") &&
    !rt.vars.probeNoPassword
  )
    fieldFacts.password = true;
  // Its synthetic `totp` field counts as a TOTP secret only when the probe says so.
  if (
    probeMode &&
    owner.origin === rt.vars.origin &&
    rt.vars.probeTotp &&
    owner.fieldIds.includes("totp")
  )
    fieldFacts.totp = true;
  if (!passkeys) return { ...fieldFacts, passkey: false, discoverablePasskey: false };
  // The synthetic item's configured passkey stands in for the vault search.
  if (probeMode && owner.origin === rt.vars.origin && rt.vars.probePasskey)
    return {
      ...fieldFacts,
      passkey: true,
      discoverablePasskey: rt.vars.probePasskey === "discoverable",
    };
  const held = await Promise.resolve(
    rt.options.passkeys?.({
      origin: owner.origin,
      connectionId: owner.connectionId,
      itemId: owner.itemId,
    }),
  ).catch(() => undefined);
  return {
    ...fieldFacts,
    passkey: held?.passkey === true,
    discoverablePasskey: held?.passkey === true && held.discoverable,
  };
}
