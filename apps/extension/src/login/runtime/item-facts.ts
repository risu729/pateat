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

/**
 * Whether the item's built-in password field holds a value, whatever the account may fill,
 * from the catalog's value-free `empty` flag (ADR 0092, delivery 8): an item whose password
 * the person excluded from filling still has one, so it never takes the `sent` route. No
 * value is read.
 */
export function passwordHeld(
  connection: Pick<VaultConnectionMetadata, "items">,
  itemId: string,
): boolean {
  const item = connection.items.find((entry) => entry.id === itemId);
  return (
    item?.fields.some((field) => field.id === "login.password" && field.empty !== true) ?? true
  );
}

/**
 * Whether the item holds any passkey for the origin, discoverable or not, from one vault
 * search made also where the page's passkey requests are not answered (ADR 0092, delivery
 * 8): the `sent` route is only for an item that holds none. Undefined when the search could
 * not tell, as without a vault search, one that failed or one that could not finish, so
 * the route is not taken (fail closed). The synthetic probe item's configured passkey
 * stands in for the search, as in `itemFacts`.
 */
export async function passkeyHeld(
  rt: Runtime,
  owner: { origin: string; connectionId: string; itemId: string },
): Promise<boolean | undefined> {
  if (probeMode && owner.origin === rt.vars.origin) return rt.vars.probePasskey !== undefined;
  if (!rt.options.passkeys) return undefined;
  const held = await rt.options
    .passkeys({ origin: owner.origin, connectionId: owner.connectionId, itemId: owner.itemId })
    .catch(() => undefined);
  if (!held || held.incomplete) return undefined;
  return held.passkey;
}
