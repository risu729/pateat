import {
  getItemEligibility,
  type LocalSettings,
  type VaultCatalog,
  type VaultItemMetadata,
} from "@pateat/contracts";
import * as v from "valibot";
import { asksAccountDigits, fitsAccountNumber, namesAccountNumber } from "./account-words";
import { bankNameStands } from "./bank-name";
import { cardAccountAnswerSchema } from "./card-fill-wire";
import { judgedTop, type CardTabState } from "./card-form-state";
import type { CardLogin } from "./card-verify";
import { detailValue } from "./details";
import type { LoginFieldScope, LoginFieldSource } from "./vault";

// The last four digits of the bank account a card is paid from, on a card verification form
// (ADR 0035 amendment of 2026-12-25, owner 17:46 UTC, "Automatic when the bank name
// matches"): which vault item gives them is decided here, on the device, from the text that
// belongs to that input itself. No other digit leaves the worker, and nothing is kept.

/** Why no vault item gives the digits, for the log: codes only. */
export type AccountDigitsMiss =
  /** No confirmed login of the tab the page belongs to, whose vault account to look in. */
  | "no-login"
  /** The page did not say what text belongs to the input. */
  | "no-text"
  /** Its text does not say that it asks for the end of a bank account's number. */
  | "other-number"
  | "no-item"
  | "several-items"
  /** The one item is in the trash, excluded, not selected, or waits for a review. */
  | "not-usable"
  | "reprompt"
  | "locked"
  /** No field of the item is named for an account number, or only for the other kind. */
  | "no-field"
  | "several-fields"
  /** The field could not be read, or holds no account number. */
  | "no-value";

/** The vault field the digits are read from. */
export type AccountDigitsSource = {
  connectionId: string;
  itemId: string;
  fieldId: string;
  /** The item's name, for the popup once its digits are in the page. */
  label: string;
};

const accountFields = (item: VaultItemMetadata, texts: readonly string[]) =>
  item.fields.filter(
    (field) =>
      field.id.startsWith("custom.") &&
      (field.kind === "text" || field.kind === "hidden") &&
      namesAccountNumber(field.name, item.label) &&
      fitsAccountNumber(field.name, texts),
  );

/**
 * The one field of the vault account `connectionId` that gives the digits the input with
 * `texts` asks for: in the only item whose name stands in them (`bankNameStands`), the only
 * custom field whose name says it is an account number of the kind they ask for
 * (`fitsAccountNumber`). An item Pateat may not use counts
 * there too, as the page may mean it, and gives nothing: one in the trash or archive, one
 * the item policy leaves out (ADR 0023), or one with Bitwarden's re-prompt.
 */
export function accountDigitsSource(
  settings: LocalSettings,
  catalog: VaultCatalog,
  connectionId: string,
  texts: readonly string[],
): AccountDigitsSource | AccountDigitsMiss {
  const connection = catalog.connections.find((entry) => entry.id === connectionId);
  if (!connection) return "no-login";
  if (connection.state === "locked" || connection.state === "unavailable") return "locked";
  const [item, ...others] = connection.items.filter((entry) => bankNameStands(entry.label, texts));
  if (!item) return "no-item";
  if (others.length) return "several-items";
  const eligibility = getItemEligibility(settings, catalog, connection.id, item.id);
  if (item.inactive || connection.quarantinedItemIds?.includes(item.id) || !eligibility.eligible)
    return "not-usable";
  if (item.reprompt) return "reprompt";
  const [field, ...more] = accountFields(item, texts);
  if (!field) return "no-field";
  if (more.length) return "several-fields";
  if (!eligibility.fieldIds.includes(field.id)) return "not-usable";
  if (field.totpSeed) return "no-value";
  return { connectionId: connection.id, itemId: item.id, fieldId: field.id, label: item.label };
}

/** The settings and catalog a source is found in. */
export type AccountDigitsVault = { settings: LocalSettings; catalog: VaultCatalog };

/** What a card verification form that asks for the digits gets. */
export type AccountDigits = {
  /** The vault field that gives them, or `miss`: why they are left to the person. */
  source?: AccountDigitsSource;
  miss: AccountDigitsMiss;
  /** Whether the page, the login and the vault still name the same source, if there was one. */
  current(vault: AccountDigitsVault): Promise<boolean>;
  /**
   * The last four digits, read now for the page of `scope`, and whose they are; no other
   * digit leaves this function.
   */
  read(
    scope?: LoginFieldScope,
  ): Promise<{ connectionId: string; itemId: string; label: string; last4: string } | undefined>;
};

/**
 * Finds, for the page of a tab's card state, what fills its paying bank account's last four
 * digits: none when it does not ask for them as a check of the card. The page's login names
 * the vault account, and the page itself the text of the input (`card.account`).
 */
export function createAccountDigits(options: {
  login: Pick<CardLogin, "account">;
  fields: LoginFieldSource;
  send(
    target: { tabId: number; frameId: number; documentId: string },
    message: unknown,
  ): Promise<unknown>;
}) {
  return async function accountDigits(
    tabId: number,
    state: CardTabState,
    vault: AccountDigitsVault,
  ): Promise<AccountDigits | undefined> {
    const top = judgedTop(state);
    const input = top?.details.find((detail) => detail.field === "account-last-4");
    if (!state.verifies || top?.purpose !== "verification" || !input) return undefined;
    const { frameId, documentId } = top.document;
    const find = async ({ settings, catalog }: AccountDigitsVault) => {
      const login = await options.login.account(tabId, state.top.page).catch(() => undefined);
      if (!login) return "no-login";
      const message = { version: 1, type: "card.account", target: input.target };
      const answer = v.safeParse(
        cardAccountAnswerSchema,
        await options.send({ tabId, frameId, documentId }, message).catch(() => undefined),
      );
      if (!answer.success || !answer.output.texts.length) return "no-text";
      if (!asksAccountDigits(answer.output)) return "other-number";
      return accountDigitsSource(settings, catalog, login.connectionId, answer.output.texts);
    };
    const found = await find(vault);
    if (typeof found === "string")
      return { miss: found, current: async () => true, read: async () => undefined };
    const { connectionId, itemId, fieldId, label } = found;
    const connectionIn = ({ catalog }: AccountDigitsVault) =>
      catalog.connections.find((entry) => entry.id === connectionId);
    const connection = connectionIn(vault)!;
    return {
      source: found,
      miss: "no-value",
      current: async (now) =>
        connectionIn(now)?.snapshotId === connection.snapshotId &&
        JSON.stringify(await find(now)) === JSON.stringify(found),
      async read(scope) {
        const account = { origin: new URL(state.top.page).origin, connectionId, itemId };
        const value = await options
          .fields({ account, connection, fieldId }, scope)
          .catch(() => undefined);
        const last4 =
          value === undefined ? undefined : detailValue("account-last-4", undefined, value);
        return last4 === undefined ? undefined : { connectionId, itemId, label, last4 };
      },
    };
  };
}
export type FindAccountDigits = ReturnType<typeof createAccountDigits>;
