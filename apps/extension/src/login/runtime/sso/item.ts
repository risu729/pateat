import { getItemEligibility, isSsoFieldName } from "@pateat/contracts";
import type { Saved } from "../../sso-choice-model";

/** The item with the fields its policy allows, when it holds an SSO method (ADR 0085). */
export function ssoItem(saved: Saved, connectionId: string, itemId: string) {
  const eligible = getItemEligibility(saved.snapshot.settings, saved.catalog, connectionId, itemId);
  return eligible.eligible && eligible.item.fields.some((field) => isSsoFieldName(field.name))
    ? eligible
    : undefined;
}
